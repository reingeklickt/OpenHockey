import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  ageOn, can, dayBefore, localDate, localToUtc, mayGrantAs, SENSITIVE_PURPOSES, visiblePlayerIds, WELLNESS_BASELINE_DAYS, WELLNESS_MIN_BASELINE, wellnessDeviation, wellnessQuestions, VITAL_MIN_AGE,
  type ActorContext, type SensitivePurpose,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, seedMetricTemplate, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { assertModule, MODULE_OFF_TEXT, RequiresModule } from "./module-key";
import { openTimedRounds } from "./survey-rounds";
import { consentStates, deletePurposeValues, insertConsent, minorsAllowed, mayRevokeOwnConsent, minorsAllowedFor, offeredPurposes, revokeAndDelete, revokeOnlyChildren, revokeOwnConsent, shownConsentText, staffReadable } from "./sensitive-consent";
import { pushEnabled, type Config } from "./config";
import { clubTimezone } from "./event-access";
import { logSensitiveAccess } from "./sensitive-log";
import { CONFIG, DB } from "./tokens";

const setupSchema = z.object({
  timeLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Uhrzeit als HH:MM", abort: true }).default("08:00"),
  openHours: z.number().int().min(1).max(24).default(12),
}).strict();
const settingsSchema = z.object({ minors: z.boolean() }).strict();
const purposeSchema = z.enum(SENSITIVE_PURPOSES);
const MODULE_OF: Record<SensitivePurpose, "wellness" | "load" | "fitness" | "vital"> = { wellness: "wellness", load: "load", "fitness:csv": "fitness", "fitness:polar": "fitness", vital: "vital" };

/**
 * v0.9.0 Teil E Wellness (Modul `wellness`). Check-in je Team einrichten (`survey:manage`), Vereinsschalter für Minderjährige
 * (`club:settings`) und die Einwilligung der betroffenen Person (Spieler selbst, für Minderjährige ein Elternteil).
 * Ohne gültige Einwilligung wird niemand gefragt und nichts gespeichert; der Widerruf löscht die Werte sofort.
 */
/** Der Schalter für Minderjährige gilt für Wellness und Belastung; er ist da, sobald eines der beiden Module an ist. */
function anySensitiveModule(a: ActorContext) {
  if (!SENSITIVE_PURPOSES.some((p) => a.modules.has(MODULE_OF[p]))) throw new NotFoundException(MODULE_OFF_TEXT);
}

@ApiTags("wellness")
@Controller()
@UseGuards(AuthGuard)
export class WellnessController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}


  private async activeCheckIn(clubId: string, teamId: string) {
    const [sv] = await this.db.select().from(s.surveys).where(and(eq(s.surveys.clubId, clubId), eq(s.surveys.teamId, teamId), eq(s.surveys.kind, "wellness"), isNull(s.surveys.archivedAt)));
    return sv ?? null;
  }

  /** Stand je Team: eingerichtet?, wie viele haben eingewilligt? Für Trainerstab mit `survey:manage` oder `wellness:view`. */
  @Get("teams/:teamId/wellness")
  @RequiresModule("wellness")
  async team(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const r = { type: "team" as const, clubId: a.clubId, teamId };
    const canManage = can(a, "survey:manage", r, now);
    const canView = can(a, "wellness:view", r, now);
    if (!canManage && !canView) throw new ForbiddenException();
    const sv = await this.activeCheckIn(a.clubId, teamId);
    const players = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.teamMemberships)
      .innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(eq(s.teamMemberships.teamId, teamId), sql`${s.teamMemberships.validFrom} <= now()`, sql`(${s.teamMemberships.validTo} is null or ${s.teamMemberships.validTo} > now())`, isNull(s.players.anonymizedAt)));
    const st = await consentStates(this.db, a.clubId, players, "wellness", now);
    const [last] = sv ? await this.db.select({ id: s.surveyRounds.id, opensAt: s.surveyRounds.opensAt }).from(s.surveyRounds)
      .where(and(eq(s.surveyRounds.surveyId, sv.id), sql`${s.surveyRounds.opensAt} <= now()`)).orderBy(sql`${s.surveyRounds.opensAt} desc`).limit(1) : [];
    return {
      canManage, canView, minorsAllowed: await minorsAllowed(this.db, a.clubId),
      survey: sv ? { id: sv.id, timeLocal: sv.timeLocal, openHours: sv.openHours, startsOn: sv.startsOn, lastRoundId: last?.id ?? null, lastOpensAt: last?.opensAt ?? null } : null,
      players: players.length, consented: [...st.values()].filter((v) => v === "ok").length,
    };
  }

  /** Täglichen Check-in für ein Team einrichten (einer je Team). Fragen aus der Wellness-Vorlage des Vereinskatalogs. */
  @Post("teams/:teamId/wellness")
  @RequiresModule("wellness")
  async setup(@Param("teamId", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = parse(setupSchema, body ?? {});
    const now = new Date();
    if (!can(a, "survey:manage", { type: "team", clubId: a.clubId, teamId }, now)) throw new ForbiddenException();
    const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    if (await this.activeCheckIn(a.clubId, teamId)) throw new ConflictException("Für dieses Team gibt es schon einen Wellness-Check-in.");
    await seedMetricTemplate(this.db, a.clubId);
    const ms = await this.db.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.templateKey }).from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.category, "wellness"), isNull(s.metricDefinitions.archivedAt)));
    const questions = wellnessQuestions(new Map(ms.flatMap((m) => (m.key ? [[m.key, m.id] as [string, string]] : []))));
    if (!questions.length) throw new ConflictException("Alle Wellness-Werte sind im Wertekatalog ausgeblendet.");
    const tz = await clubTimezone(this.db, a.clubId);
    const sv = await writeWithAudit(this.db, a, "survey:manage", { op: "wellness:setup", teamId }, async (tx) => {
      const [sv] = await tx.insert(s.surveys).values({
        clubId: a.clubId, teamId, kind: "wellness", title: "Wellness-Check-in", anonymous: false, results: "staff", schedule: "daily",
        timeLocal: v.timeLocal, openHours: v.openHours, startsOn: localDate(now, tz), createdBy: a.userId,
      }).returning();
      await tx.insert(s.surveyQuestions).values(questions.map((q, i) => ({
        surveyId: sv!.id, clubId: a.clubId, sort: (i + 1) * 10, type: q.type, label: q.label, min: q.min ?? null, max: q.max ?? null,
        minLabel: q.minLabel ?? null, maxLabel: q.maxLabel ?? null, options: [], required: q.required ?? false, metricId: q.metricId ?? null,
      })));
      return sv!;
    });
    const opened = await openTimedRounds(this.db, sv, tz, now, { pushEnabled: pushEnabled(this.cfg) });
    return { id: sv.id, opened: opened.rounds };
  }

  @Get("club/wellness-settings")
  async settings(@Req() req: any) {
    const a = requireActor(req);
    anySensitiveModule(a);
    return { minors: await minorsAllowed(this.db, a.clubId), canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  /** Ausschalten nimmt Minderjährigen die Grundlage: ihre Zustimmungen enden und ihre Werte werden gelöscht. */
  @Put("club/wellness-settings")
  async setSettings(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    anySensitiveModule(a);
    const now = new Date();
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, now)) throw new ForbiddenException();
    const v = parse(settingsSchema, body);
    const before = await minorsAllowed(this.db, a.clubId);
    return writeWithAudit(this.db, a, "club:settings", { op: "wellness-settings", minors: v.minors }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      await tx.update(s.clubSettings).set({ wellnessMinors: v.minors }).where(eq(s.clubSettings.clubId, a.clubId));
      let cleared = 0;
      if (before && !v.minors) {
        const minors = await tx.select({ id: s.players.id }).from(s.players)
          .where(and(eq(s.players.clubId, a.clubId), sql`${s.players.birthDate} > (current_date - interval '18 years')`)).orderBy(s.players.id);
        // Vitalwerte hängen nicht am Vereinsschalter (`minorsAllowedFor`): ihre Einwilligungen und Werte bleiben.
        for (const p of minors) for (const purpose of SENSITIVE_PURPOSES.filter((x) => x !== "vital")) cleared += await revokeAndDelete(tx, a.clubId, p.id, purpose, now);
      }
      return { minors: v.minors, canEdit: true, cleared };
    });
  }

  /** Für wen die angemeldete Person einwilligen kann (eigener Spieler, Kinder) und der Stand je Zweck. */
  @Get("me/wellness-consents")
  async mine(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const purposes = await offeredPurposes(this.db, a.clubId, SENSITIVE_PURPOSES.filter((p) => a.modules.has(MODULE_OF[p])));
    if (!purposes.length) return { purposes: [], minorsAllowed: false, players: [] };
    const ids = [...visiblePlayerIds(a, now)].filter((id) => this.role(a, id, now) !== null);
    const players = ids.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName, birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.players).where(and(inArray(s.players.id, ids), isNull(s.players.anonymizedAt))) : [];
    const given = players.length ? await this.db.select({ playerId: s.consents.playerId, purpose: s.consents.purpose }).from(s.consents)
      .where(and(inArray(s.consents.playerId, players.map((p) => p.id)), eq(s.consents.guardianUserId, a.userId), isNull(s.consents.revokedAt))) : [];
    const out = [];
    for (const p of players) {
      const role = this.role(a, p.id, now)!;
      const entry: Record<string, unknown> = { playerId: p.id, firstName: p.firstName, self: role === "own" };
      for (const purpose of purposes) {
        // M21 (D3): Vitalwerte erst ab 14 Jahren; jünger gibt es nichts einzuwilligen.
        const tooYoung = purpose === "vital" && ageOn(new Date(p.birthDate), now) < VITAL_MIN_AGE;
        const state = tooYoung ? "too_young" : (await consentStates(this.db, a.clubId, [p], purpose, now)).get(p.id)!;
        entry[purpose] = {
          state, mine: given.some((g) => g.playerId === p.id && g.purpose === purpose),
          canGrant: !tooYoung && mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now) && state !== "minors_off",
        };
      }
      out.push(entry);
    }
    // Ab der Altersgrenze: eine früher gegebene Einwilligung bleibt widerrufbar, sonst nichts.
    for (const p of await revokeOnlyChildren(this.db, a, now)) {
      if (!p.given.some((g) => (purposes as string[]).includes(g.purpose))) continue;
      const entry: Record<string, unknown> = { playerId: p.id, firstName: p.firstName, self: false, revokeOnly: true };
      // Nur die eigenen Zustimmungen, ohne Stand: der verriete, ob das Kind oder das andere Elternteil zugestimmt hat.
      for (const purpose of purposes) if (p.given.some((g) => g.purpose === purpose)) entry[purpose] = { mine: true, canGrant: false };
      out.push(entry);
    }
    return { purposes, minorsAllowed: await minorsAllowed(this.db, a.clubId), players: out };
  }

  /** Als wer die Person für den Spieler handelt: selbst oder als Elternteil (Regel `consent:answer`). */
  private role(a: ActorContext, playerId: string, now: Date): "own" | "parent" | null {
    if (a.ownPlayer?.playerId === playerId) return "own";
    return can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId, teamIds: [] }, now) ? "parent" : null;
  }

  private async playerFor(a: ActorContext, playerId: string, now: Date) {
    const role = this.role(a, playerId, now);
    if (!role) throw new NotFoundException();
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    return { p, role };
  }

  @Put("me/wellness-consents/:playerId/:purpose")
  @HttpCode(200)
  async grant(@Param("playerId", uuidPipe()) playerId: string, @Param("purpose") rawPurpose: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const purpose = parse(purposeSchema, rawPurpose, "purpose");
    assertModule(a, MODULE_OF[purpose]);
    const now = new Date();
    const { p, role } = await this.playerFor(a, playerId, now);
    if (!mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now)) throw new ForbiddenException("Volljährige Athleten willigen selbst ein.");
    if (purpose === "vital" && ageOn(new Date(p.birthDate), now) < VITAL_MIN_AGE) throw new ForbiddenException("Vitalwerte gibt es erst ab 14 Jahren.");
    if (role === "parent" && !(await minorsAllowedFor(this.db, a.clubId, purpose))) throw new ForbiddenException("Der Verein nutzt diesen Bereich nicht für Minderjährige.");
    if (!(await offeredPurposes(this.db, a.clubId, [purpose])).length) throw new ConflictException("Der Verein hat diesen Anbieter nicht eingerichtet.");
    const textVersion = shownConsentText(body, purpose);
    await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "grant", purpose }, (tx) => insertConsent(tx, a.userId, playerId, purpose, textVersion, now));
    return { state: (await consentStates(this.db, a.clubId, [p], purpose, now)).get(p.id) };
  }

  /** Widerruf durch den Spieler oder ein Elternteil: alle Zustimmungen zu diesem Zweck enden, die Werte werden gelöscht. */
  @Delete("me/wellness-consents/:playerId/:purpose")
  @HttpCode(200)
  async revoke(@Param("playerId", uuidPipe()) playerId: string, @Param("purpose") rawPurpose: string, @Req() req: any) {
    const a = requireActor(req);
    const purpose = parse(purposeSchema, rawPurpose, "purpose");
    const now = new Date();
    if (await mayRevokeOwnConsent(this.db, a, playerId, purpose, now)) {
      await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose }, async (tx) => {
        if (await revokeOwnConsent(tx, a, playerId, purpose, now)) await deletePurposeValues(tx, a.clubId, playerId, purpose);
      });
      return { ok: true }; // keine Anzahl: das Elternteil darf die Werte nicht mehr sehen
    }
    await this.playerFor(a, playerId, now);
    // Kein Audit-Eintrag mit Werten: nur, dass widerrufen wurde und wie viele Werte gelöscht sind.
    const deleted = await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose }, (tx) => revokeAndDelete(tx, a.clubId, playerId, purpose, now));
    return { deleted };
  }

  // ---------- Teil F: Auswertung ----------

  private async wellnessMetrics(clubId: string) {
    return this.db.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.key, name: s.metricDefinitions.name, short: s.metricDefinitions.short,
      unit: s.metricDefinitions.unit, better: s.metricDefinitions.better, definition: s.metricDefinitions.definition })
      .from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "wellness"), isNull(s.metricDefinitions.archivedAt)))
      .orderBy(s.metricDefinitions.sort);
  }

  /** Tageswerte (Mittel je Kalendertag in der Vereinszeitzone) je Spieler und Wert in einem Zeitraum. */
  private async dailyValues(clubId: string, playerIds: string[], metricIds: string[], fromDay: string, toDay: string, only?: SQL) {
    if (!playerIds.length || !metricIds.length) return [];
    const tz = await clubTimezone(this.db, clubId);
    const day = sql<string>`to_char((${s.measurements.measuredAt} at time zone ${tz})::date, 'YYYY-MM-DD')`;
    return this.db.select({ playerId: s.measurements.playerId, metricId: s.measurements.metricId, day, value: sql<string>`avg(${s.measurements.value})` })
      .from(s.measurements)
      .where(and(eq(s.measurements.clubId, clubId), inArray(s.measurements.playerId, playerIds), inArray(s.measurements.metricId, metricIds),
        sql`(${s.measurements.measuredAt} at time zone ${tz})::date between ${fromDay}::date and ${toDay}::date`, only))
      // Nach Spaltennummer gruppieren: derselbe Ausdruck mit neuem Parameter gälte sonst als anderer Ausdruck.
      .groupBy(sql`1, 2, 3`).orderBy(sql`3`);
  }

  private view(m: Awaited<ReturnType<WellnessController["wellnessMetrics"]>>[number]) {
    const d = m.definition as { min?: number; max?: number; decimals?: number };
    return { key: m.key, name: m.name, short: m.short, unit: m.unit, better: m.better, min: d.min ?? null, max: d.max ?? null, decimals: d.decimals ?? 0 };
  }

  /** Eigener Verlauf (Spieler, Eltern) bzw. für `wellness:view` im Team des Spielers. Letzte 4 oder 12 Wochen. */
  @Get("players/:id/wellness")
  @RequiresModule("wellness")
  async history(@Param("id", uuidPipe()) id: string, @Query("weeks") weeks: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const w = weeks === "12" ? 12 : 4;
    const [p] = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const own = this.role(a, id, now) !== null;
    const teamIds = own ? [] : await playerTeamIdsAt(this.db, id, now);
    if (!own && !teamIds.some((t) => can(a, "wellness:view", { type: "team", clubId: a.clubId, teamId: t }, now))) throw new NotFoundException();
    const metrics = await this.wellnessMetrics(a.clubId);
    const tz = await clubTimezone(this.db, a.clubId);
    const to = localDate(now, tz);
    // Kalendertage vom Vereinstag aus, nicht 24-Stunden-Schritte: Sonst fehlt oder zählt bei Zeitumstellung ein Tag (#348).
    const from = dayBefore(to, w * 7 - 1);
    // Ohne gültige Einwilligung (z. B. neues eigenes Spielerkonto) sieht nur die betroffene Seite die Werte.
    const rows = await this.dailyValues(a.clubId, [id], metrics.map((m) => m.id), from, to, own ? undefined : await staffReadable(this.db, a.clubId, [p], "wellness", now));
    if (rows.length) await logSensitiveAccess(this.db, a, "wellness", "player", [id], now);
    return {
      weeks: w, from, to,
      metrics: metrics.map((m) => ({ ...this.view(m), points: rows.filter((r) => r.metricId === m.id).map((r) => ({ day: r.day, value: Number(r.value) })) })),
    };
  }

  /**
   * Tagesübersicht des Teams (nur `wellness:view`): wer hat am Tag geantwortet, Werte je Spieler und ob ein Wert deutlich vom
   * eigenen Mittel der 28 Tage davor abweicht. Keine Rangliste, keine festen Normwerte.
   */
  @Get("teams/:teamId/wellness/day")
  @RequiresModule("wellness")
  async day(@Param("teamId", uuidPipe()) teamId: string, @Query("date") date: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "wellness:view", { type: "team", clubId: a.clubId, teamId }, now)) throw new ForbiddenException();
    const tz = await clubTimezone(this.db, a.clubId);
    const day = date ?? localDate(now, tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00Z`))) throw invalidInput("Datum als JJJJ-MM-TT");
    const at = new Date(`${day}T12:00:00Z`);
    // Alle, die an diesem Tag (Vereinszeitzone) irgendwann im Team waren: Wer morgens antwortet und mittags wechselt,
    // fehlt sonst je nach Uhrzeit des Wechsels (vorher galt der Kader um 12:00 UTC).
    const nextDay = new Date(at.getTime() + 86400_000).toISOString().slice(0, 10);
    const dayStart = localToUtc(`${day}T00:00`, tz);
    const dayEnd = localToUtc(`${nextDay}T00:00`, tz);
    const roster = await this.db
      .select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(eq(s.teamMemberships.teamId, teamId), sql`${s.teamMemberships.validFrom} < ${dayEnd}`,
        sql`(${s.teamMemberships.validTo} is null or ${s.teamMemberships.validTo} > ${dayStart})`, isNull(s.players.anonymizedAt)));
    const players = [...new Map(roster.map((p) => [p.id, p])).values()].sort((x, y) => x.firstName.localeCompare(y.firstName, "de"));
    const metrics = await this.wellnessMetrics(a.clubId);
    const from = new Date(at.getTime() - WELLNESS_BASELINE_DAYS * 86400_000).toISOString().slice(0, 10);
    const rows = await this.dailyValues(a.clubId, players.map((p) => p.id), metrics.map((m) => m.id), from, day, await staffReadable(this.db, a.clubId, players, "wellness", now));
    const st = await consentStates(this.db, a.clubId, players, "wellness", now);
    await logSensitiveAccess(this.db, a, "wellness", "team", rows.filter((r) => r.day === day).map((r) => r.playerId), now);
    return {
      date: day, metrics: metrics.map((m) => this.view(m)),
      players: players.filter((p) => st.get(p.id) === "ok" || rows.some((r) => r.playerId === p.id)).map((p) => {
        const mine = rows.filter((r) => r.playerId === p.id);
        const values = Object.fromEntries(metrics.map((m) => {
          const today = mine.find((r) => r.metricId === m.id && r.day === day);
          if (!today) return [m.key, null];
          const hist = mine.filter((r) => r.metricId === m.id && r.day < day).map((r) => Number(r.value));
          const v = Number(today.value);
          return [m.key, { value: v, baseline: hist.length >= WELLNESS_MIN_BASELINE, deviation: wellnessDeviation(hist, v, m.better as "higher" | "lower" | "none", 1) }];
        }));
        return { playerId: p.id, name: `${p.firstName} ${p.lastName}`.trim(), answered: mine.some((r) => r.day === day), values };
      }),
    };
  }
}
