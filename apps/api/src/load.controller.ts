import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  can, dailySeries, dayBefore, LOAD_CHRONIC_DAYS, LOAD_DEFAULT_ZONES, LOAD_METHODS, LOAD_KEYS, LOAD_MIN_DAYS, LOAD_MIN_DAYS_RANGE, loadContextTeams, loadQuestions, loadZonesValid, localDate, localToUtc, mayAnswerForPlayer, mergeCloudLoad, playerLoad, restDayId, SURVEY_EVENT_TYPES,
  type ActorContext, type LoadMethod, type LoadSettings,
} from "@openhockey/shared";
import { invitedPairs, schema as s, seedMetricTemplate, teamPlayersAt, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, isUuid, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { consentedIds, consentStates, minorsAllowed, staffReadable } from "./sensitive-consent";
import { clubTimezone } from "./event-access";
import { logSensitiveAccess } from "./sensitive-log";
import { DB } from "./tokens";

const setupSchema = z.object({
  eventTypes: z.array(z.enum(SURVEY_EVENT_TYPES)).min(1).max(3).default(["training", "game", "tournament"]),
  openHours: z.number().int().min(1).max(72).default(24),
}).strict();
const settingsSchema = z.object({
  method: z.enum(LOAD_METHODS),
  low: z.number().min(0.1).max(5), high: z.number().min(0.1).max(5), veryHigh: z.number().min(0.1).max(5),
  minDays: z.number().refine((n) => Number.isInteger(n) && n >= LOAD_MIN_DAYS_RANGE.min && n <= LOAD_MIN_DAYS_RANGE.max, "Mindestens erfasste Tage: ganze Zahl von 14 bis 28").default(LOAD_MIN_DAYS),
}).strict();
const dayList = z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-TT")).max(LOAD_CHRONIC_DAYS);
/** `rest`: war ein Ruhetag; `open`: doch keine Angabe (nimmt einen bestätigten Ruhetag zurück). */
const restSchema = z.object({ rest: dayList.default([]), open: dayList.default([]) }).strict();

/**
 * Erster Tag des Auswertungszeitraums, vom Vereinstag `to` aus gerechnet. Nicht vom UTC-Datum: das liegt kurz nach Mitternacht
 * noch auf dem Vortag, der Zeitraum wäre dann einen Tag zu lang.
 */
const windowStart = (to: string) => dayBefore(to, LOAD_CHRONIC_DAYS * 2);
/** Erster der letzten 28 Tage (heute zählt mit). */
const restFrom = (to: string) => dayBefore(to, LOAD_CHRONIC_DAYS - 1);

/** Voreinstellung: Team ohne eigene Einstellungen und Spieler ohne Team. */
const defaultSettings = (): LoadSettings => ({ method: "ewma", zones: { ...LOAD_DEFAULT_ZONES }, minDays: LOAD_MIN_DAYS });

/**
 * v0.9.0 Teil G Belastung (Modul `load`). Nach Training und Spiel fragt ein Fragebogen eigener Art (`session_load`) Anstrengung
 * und Minuten ab; die Belastung der Einheit rechnet der Server beim Speichern. Das Verhältnis akut zu chronisch wird beim Lesen
 * gerechnet (packages/shared/src/load.ts). Lesen: betroffene Person und Eltern (eigene Werte), im Team `load:view`.
 */
@ApiTags("load")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("load")
export class LoadController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private team(a: ActorContext, teamId: string) { return { type: "team" as const, clubId: a.clubId, teamId }; }

  private async settingsOf(teamId: string): Promise<LoadSettings> {
    const [r] = await this.db.select().from(s.loadSettings).where(eq(s.loadSettings.teamId, teamId));
    return r ? { method: r.method as LoadMethod, zones: { low: Number(r.low), high: Number(r.high), veryHigh: Number(r.veryHigh) }, minDays: r.minDays } : defaultSettings();
  }

  /** Teams des Spielers heute, das Standardteam für die Berechnung zuerst (Regel: `loadContextTeams`). */
  private async contextTeams(playerId: string, now: Date) {
    const rows = await this.db.select({ id: s.teams.id, name: s.teams.name, kind: s.teamMemberships.kind, validFrom: s.teamMemberships.validFrom }).from(s.teamMemberships)
      .innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId))
      .where(and(eq(s.teamMemberships.playerId, playerId), lte(s.teamMemberships.validFrom, now), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
    return loadContextTeams(rows);
  }

  private async activeSurvey(clubId: string, teamId: string) {
    const [sv] = await this.db.select().from(s.surveys).where(and(eq(s.surveys.clubId, clubId), eq(s.surveys.teamId, teamId), eq(s.surveys.kind, "session_load"), isNull(s.surveys.archivedAt)));
    return sv ?? null;
  }

  /** Einheiten je Spieler (Tag in Vereinszeit, Wert = Belastung der Einheit), Zeitraum bis `to`. */
  private async sessions(clubId: string, playerIds: string[], from: string, to: string, only?: SQL) {
    if (!playerIds.length) return [];
    const tz = await clubTimezone(this.db, clubId);
    const [m] = await this.db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.templateKey, LOAD_KEYS.session)));
    if (!m) return [];
    const day = sql<string>`to_char((${s.measurements.measuredAt} at time zone ${tz})::date, 'YYYY-MM-DD')`;
    return mergeCloudLoad(await this.db.select({ playerId: s.measurements.playerId, day, value: s.measurements.value, source: s.measurements.source }).from(s.measurements)
      .where(and(eq(s.measurements.clubId, clubId), eq(s.measurements.metricId, m.id), inArray(s.measurements.playerId, playerIds),
        sql`(${s.measurements.measuredAt} at time zone ${tz})::date between ${from}::date and ${to}::date`, only)));
  }

  @Get("teams/:teamId/load/setup")
  async status(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const canManage = can(a, "survey:manage", this.team(a, teamId), now);
    const canView = can(a, "load:view", this.team(a, teamId), now);
    if (!canManage && !canView) throw new ForbiddenException();
    const sv = await this.activeSurvey(a.clubId, teamId);
    const players = await teamPlayersAt(this.db, teamId, now);
    const st = await consentStates(this.db, a.clubId, players, "load", now);
    return {
      canManage, canView, survey: sv ? { id: sv.id, eventTypes: sv.eventTypes, openHours: sv.openHours } : null,
      players: players.length, consented: [...st.values()].filter((v) => v === "ok").length, settings: await this.settingsOf(teamId),
      minorsAllowed: await minorsAllowed(this.db, a.clubId),
    };
  }

  /** Abfrage nach Training und Spiel einrichten (eine je Team). */
  @Post("teams/:teamId/load/setup")
  async setup(@Param("teamId", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = parse(setupSchema, body ?? {});
    const now = new Date();
    if (!can(a, "survey:manage", this.team(a, teamId), now)) throw new ForbiddenException();
    const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    if (await this.activeSurvey(a.clubId, teamId)) throw new ConflictException("Für dieses Team wird die Belastung schon abgefragt.");
    await seedMetricTemplate(this.db, a.clubId);
    const ms = await this.db.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.templateKey }).from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.category, "load"), isNull(s.metricDefinitions.archivedAt)));
    const questions = loadQuestions(new Map(ms.flatMap((m) => (m.key ? [[m.key, m.id] as [string, string]] : []))));
    if (!questions.length) throw new ConflictException("Anstrengung oder Dauer ist im Wertekatalog ausgeblendet.");
    const tz = await clubTimezone(this.db, a.clubId);
    const sv = await writeWithAudit(this.db, a, "survey:manage", { op: "load:setup", teamId }, async (tx) => {
      const [sv] = await tx.insert(s.surveys).values({
        clubId: a.clubId, teamId, kind: "session_load", title: "Belastung nach Training und Spiel", anonymous: false, results: "staff", schedule: "after_event",
        timeLocal: null, openHours: v.openHours, startsOn: localDate(now, tz), eventTypes: [...new Set(v.eventTypes)], createdBy: a.userId,
      }).returning();
      await tx.insert(s.surveyQuestions).values(questions.map((q, i) => ({
        surveyId: sv!.id, clubId: a.clubId, sort: (i + 1) * 10, type: q.type, label: q.label, min: q.min ?? null, max: q.max ?? null,
        minLabel: q.minLabel ?? null, maxLabel: q.maxLabel ?? null, options: [], required: q.required ?? false, metricId: q.metricId ?? null,
      })));
      return sv!;
    });
    return { id: sv.id };
  }

  @Put("teams/:teamId/load/settings")
  async setSettings(@Param("teamId", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "survey:manage", this.team(a, teamId), new Date())) throw new ForbiddenException();
    const v = parse(settingsSchema, body);
    if (!loadZonesValid(v)) throw invalidInput("Bereiche aufsteigend: niedrig < hoch < sehr hoch");
    const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    await writeWithAudit(this.db, a, "survey:manage", { op: "load:settings", teamId, ...v }, async (tx) => {
      const row = { method: v.method, low: String(v.low), high: String(v.high), veryHigh: String(v.veryHigh), minDays: v.minDays, updatedAt: new Date(), updatedBy: a.userId };
      await tx.insert(s.loadSettings).values({ teamId, clubId: a.clubId, ...row }).onConflictDoUpdate({ target: s.loadSettings.teamId, set: row });
    });
    return this.settingsOf(teamId);
  }

  /** Belastung des Teams heute: je Spieler Woche, akut, chronisch, Verhältnis und Bereich. Nur `load:view`. */
  @Get("teams/:teamId/load")
  async teamLoad(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "load:view", this.team(a, teamId), now)) throw new ForbiddenException();
    const tz = await clubTimezone(this.db, a.clubId);
    const to = localDate(now, tz);
    const from = windowStart(to);
    const players = (await teamPlayersAt(this.db, teamId, now)).sort((x, y) => x.firstName.localeCompare(y.firstName, "de"));
    const rows = await this.sessions(a.clubId, players.map((p) => p.id), from, to, await staffReadable(this.db, a.clubId, players, "load", now));
    const cfg = await this.settingsOf(teamId);
    await logSensitiveAccess(this.db, a, "load", "team", rows.map((r) => r.playerId), now);
    return {
      date: to, settings: cfg,
      players: players.filter((p) => rows.some((r) => r.playerId === p.id)).map((p) => ({
        playerId: p.id, name: `${p.firstName} ${p.lastName}`.trim(),
        ...playerLoad(rows.filter((r) => r.playerId === p.id).map((r) => ({ day: r.day, value: Number(r.value) })), to, cfg.method, cfg.zones, cfg.minDays),
      })),
    };
  }

  /**
   * Verlauf eines Spielers: Tagesbelastung der letzten 8 Wochen und die Kennzahl heute (eigene Person, Eltern, `load:view`).
   * Gerechnet wird mit den Einstellungen genau eines Teams (#319): `team` oder sonst das Standardteam. `context` nennt es samt
   * Einstellungen, `teams` die wählbaren. Der Trainerstab wählt nur unter Teams, deren Belastung er sehen darf.
   */
  @Get("players/:id/load")
  async ofPlayer(@Param("id", uuidPipe()) id: string, @Query("team") team: string | undefined, @Req() req: Parameters<typeof requireActor>[0]) {
    const a = requireActor(req);
    if (team !== undefined && !isUuid(team)) throw invalidInput("Ungültige ID");
    const now = new Date();
    const [p] = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const own = a.ownPlayer?.playerId === id || can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId: id, teamIds: [] }, now);
    const teams = (await this.contextTeams(id, now)).filter((t) => own || can(a, "load:view", this.team(a, t.id), now));
    if (!own && !teams.length) throw new NotFoundException();
    const chosen = team === undefined ? teams[0] : teams.find((t) => t.id === team);
    if (team !== undefined && !chosen) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const to = localDate(now, tz);
    const from = windowStart(to);
    // Ohne gültige Einwilligung sieht nur die betroffene Seite die Werte (wie bei Wellness).
    const rows = (await this.sessions(a.clubId, [id], from, to, own ? undefined : await staffReadable(this.db, a.clubId, [p], "load", now))).map((r) => ({ day: r.day, value: Number(r.value) }));
    if (rows.length) await logSensitiveAccess(this.db, a, "load", "player", [id], now);
    const cfg = chosen ? await this.settingsOf(chosen.id) : defaultSettings();
    const canConfirm = mayAnswerForPlayer(a, id, now) && (await consentedIds(this.db, a.clubId, [p], "load", now)).has(id);
    return {
      from, to, daily: dailySeries(rows, from, to), ...playerLoad(rows, to, cfg.method, cfg.zones, cfg.minDays),
      context: { team: chosen ?? null, settings: cfg }, teams,
      restDays: canConfirm ? await this.restDays(a.clubId, id, rows, to, tz) : null,
    };
  }

  /**
   * #280: vergangene Tage der letzten 28 ohne Einheit, für die Bestätigung als Ruhetag. `session` warnt vor Tagen, an denen der Spieler
   * zu Training oder Spiel eingeladen war oder Trainingsminuten ohne Anstrengung vorliegen: Dort fehlt eher eine Antwort.
   */
  private async restDays(clubId: string, playerId: string, rows: { day: string; value: number }[], to: string, tz: string) {
    const from = restFrom(to), start = localToUtc(`${from}T00:00`, tz), end = localToUtc(`${to}T00:00`, tz);
    // Auch Teams, die der Spieler in diesen Wochen verlassen hat. Ob er zum Termin eingeladen war, prüft `invitedPairs`.
    const teamIds = (await this.db.selectDistinct({ id: s.teamMemberships.teamId }).from(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, playerId),
      lt(s.teamMemberships.validFrom, end), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, start))))).map((r) => r.id);
    const events = teamIds.length ? await this.db.select({ id: s.events.id, startsAt: s.events.startsAt }).from(s.events)
      .where(and(inArray(s.events.teamId, teamIds), inArray(s.events.type, [...SURVEY_EVENT_TYPES]), ne(s.events.status, "cancelled"), gte(s.events.startsAt, start), lt(s.events.startsAt, end))) : [];
    const invited = await invitedPairs(this.db, events.map((e) => e.id), [playerId]);
    const minutes = await this.db.select({ at: s.measurements.measuredAt }).from(s.measurements).innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId))
      .where(and(eq(s.measurements.clubId, clubId), eq(s.measurements.playerId, playerId), eq(s.metricDefinitions.templateKey, LOAD_KEYS.minutes), gt(s.measurements.value, "0"),
        gte(s.measurements.measuredAt, start), lt(s.measurements.measuredAt, end)));
    const session = new Set([...events.filter((e) => invited.has(`${e.id}:${playerId}`)).map((e) => e.startsAt), ...minutes.map((m) => m.at)].map((x) => localDate(x, tz)));
    const confirmed = new Set((await this.db.select({ e: s.measurements.externalId }).from(s.measurements)
      .where(and(eq(s.measurements.clubId, clubId), eq(s.measurements.playerId, playerId), eq(s.measurements.source, "manual"), gte(s.measurements.measuredAt, start), sql`${s.measurements.externalId} like 'rest:%'`))).map((r) => r.e));
    return dailySeries(rows, from, dayBefore(to, 1)).flatMap((value, i) => {
      const day = dayBefore(to, LOAD_CHRONIC_DAYS - 1 - i);
      const rest = value === 0 && confirmed.has(restDayId(day));
      return value === null || rest ? [{ day, rest, session: session.has(day) }] : [];
    });
  }

  /** #280: Ruhetage bestätigen oder zurücknehmen (Spieler selbst oder Eltern, mit gültiger Einwilligung). Nur vergangene Tage der letzten 28. */
  @Put("players/:id/load/rest-days")
  async setRestDays(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Parameters<typeof requireActor>[0]) {
    const a = requireActor(req);
    const v = parse(restSchema, body);
    const now = new Date();
    const [p] = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p || !mayAnswerForPlayer(a, id, now)) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const to = localDate(now, tz);
    const allowed = new Set(Array.from({ length: LOAD_CHRONIC_DAYS - 1 }, (_, i) => dayBefore(to, i + 1)));
    if ([...v.rest, ...v.open].some((d) => !allowed.has(d))) throw invalidInput("Ruhetage gehen nur für vergangene Tage der letzten vier Wochen.");
    if (v.rest.some((d) => v.open.includes(d))) throw invalidInput("Jeder Tag nur einmal");
    await seedMetricTemplate(this.db, a.clubId);
    const [m] = await this.db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.templateKey, LOAD_KEYS.session)));
    if (!m) throw new NotFoundException();
    const mine = and(eq(s.measurements.clubId, a.clubId), eq(s.measurements.playerId, id), eq(s.measurements.metricId, m.id), eq(s.measurements.source, "manual"));
    await this.db.transaction(async (tx) => {
      // Spieler und laufende Zustimmungen festhalten, in der Reihenfolge des Widerrufs (`endConsents`): Ein gleichzeitiger Widerruf
      // löscht sonst vor dem Speichern, und der Ruhetag bliebe stehen.
      const [still] = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, id), isNull(s.players.anonymizedAt))).for("update");
      if (!still) throw new NotFoundException();
      await tx.select({ id: s.consents.id }).from(s.consents).where(and(eq(s.consents.playerId, id), eq(s.consents.purpose, "load"), isNull(s.consents.revokedAt))).for("share");
      if (!(await consentedIds(tx, a.clubId, [p], "load", now)).has(id)) throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
      if (v.open.length) await tx.delete(s.measurements).where(and(mine, inArray(s.measurements.externalId, v.open.map(restDayId))));
      if (v.rest.length) await tx.insert(s.measurements).values([...new Set(v.rest)].map((d) => ({
        clubId: a.clubId, metricId: m.id, playerId: id, measuredAt: localToUtc(`${d}T12:00`, tz), value: "0", source: "manual", externalId: restDayId(d), recordedBy: a.userId,
      }))).onConflictDoNothing();
    });
    return { ok: true };
  }
}
