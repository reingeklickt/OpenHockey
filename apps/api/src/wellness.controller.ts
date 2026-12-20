import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  can, localDate, mayGrantAs, SENSITIVE_PURPOSES, visiblePlayerIds, wellnessQuestions, type ActorContext, type SensitivePurpose,
} from "@openhockey/shared";
import { schema as s, seedMetricTemplate, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor, uuidPipe } from "./http";
import { assertModule, RequiresModule } from "./module-key";
import { openTimedRounds } from "./survey-rounds";
import { consentStates, minorsAllowed, revokeAndDelete } from "./sensitive-consent";
import { pushEnabled, type Config } from "./config";
import { clubTimezone } from "./event-access";
import { CONFIG, DB } from "./tokens";

const setupSchema = z.object({
  timeLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Uhrzeit als HH:MM", abort: true }).default("08:00"),
  openHours: z.number().int().min(1).max(24).default(12),
}).strict();
const settingsSchema = z.object({ minors: z.boolean() }).strict();
const purposeSchema = z.enum(SENSITIVE_PURPOSES);
const MODULE_OF: Record<SensitivePurpose, "wellness"> = { wellness: "wellness" };

/**
 * v0.9.0 Teil E Wellness (Modul `wellness`). Check-in je Team einrichten (`survey:manage`), Vereinsschalter für Minderjährige
 * (`club:settings`) und die Einwilligung der betroffenen Person (Spieler selbst, für Minderjährige ein Elternteil).
 * Ohne gültige Einwilligung wird niemand gefragt und nichts gespeichert; der Widerruf löscht die Werte sofort.
 */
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
  @RequiresModule("wellness")
  async settings(@Req() req: any) {
    const a = requireActor(req);
    return { minors: await minorsAllowed(this.db, a.clubId), canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  /** Ausschalten nimmt Minderjährigen die Grundlage: ihre Zustimmungen enden und ihre Werte werden gelöscht. */
  @Put("club/wellness-settings")
  @RequiresModule("wellness")
  async setSettings(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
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
          .where(and(eq(s.players.clubId, a.clubId), sql`${s.players.birthDate} > (current_date - interval '18 years')`));
        for (const p of minors) for (const purpose of SENSITIVE_PURPOSES) cleared += await revokeAndDelete(tx, a.clubId, p.id, purpose, now);
      }
      return { minors: v.minors, canEdit: true, cleared };
    });
  }

  /** Für wen die angemeldete Person einwilligen kann (eigener Spieler, Kinder) und der Stand je Zweck. */
  @Get("me/wellness-consents")
  async mine(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const purposes = SENSITIVE_PURPOSES.filter((p) => a.modules.has(MODULE_OF[p]));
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
        const state = (await consentStates(this.db, a.clubId, [p], purpose, now)).get(p.id)!;
        entry[purpose] = {
          state, mine: given.some((g) => g.playerId === p.id && g.purpose === purpose),
          canGrant: mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now) && state !== "minors_off",
        };
      }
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
  async grant(@Param("playerId", uuidPipe()) playerId: string, @Param("purpose") rawPurpose: string, @Req() req: any) {
    const a = requireActor(req);
    const purpose = parse(purposeSchema, rawPurpose, "purpose");
    assertModule(a, MODULE_OF[purpose]);
    const now = new Date();
    const { p, role } = await this.playerFor(a, playerId, now);
    if (!mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now)) throw new ForbiddenException("Volljährige Spieler willigen selbst ein.");
    if (role === "parent" && !(await minorsAllowed(this.db, a.clubId))) throw new ForbiddenException("Der Verein nutzt diesen Bereich nicht für Minderjährige.");
    await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "grant", purpose }, async (tx) => {
      const has = await tx.select({ id: s.consents.id }).from(s.consents).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, purpose),
        eq(s.consents.guardianUserId, a.userId), isNull(s.consents.revokedAt)));
      if (!has.length) await tx.insert(s.consents).values({ playerId, guardianUserId: a.userId, purpose, grantedAt: now });
    });
    return { state: (await consentStates(this.db, a.clubId, [p], purpose, now)).get(p.id) };
  }

  /** Widerruf durch den Spieler oder ein Elternteil: alle Zustimmungen zu diesem Zweck enden, die Werte werden gelöscht. */
  @Delete("me/wellness-consents/:playerId/:purpose")
  @HttpCode(200)
  async revoke(@Param("playerId", uuidPipe()) playerId: string, @Param("purpose") rawPurpose: string, @Req() req: any) {
    const a = requireActor(req);
    const purpose = parse(purposeSchema, rawPurpose, "purpose");
    const now = new Date();
    await this.playerFor(a, playerId, now);
    // Kein Audit-Eintrag mit Werten: nur, dass widerrufen wurde und wie viele Werte gelöscht sind.
    const deleted = await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose }, (tx) => revokeAndDelete(tx, a.clubId, playerId, purpose, now));
    return { deleted };
  }
}
