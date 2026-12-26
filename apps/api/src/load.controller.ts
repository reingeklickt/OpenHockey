import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  can, dailySeries, LOAD_CHRONIC_DAYS, LOAD_DEFAULT_ZONES, LOAD_METHODS, LOAD_KEYS, loadQuestions, loadZonesValid, localDate, mergeCloudLoad, playerLoad, SURVEY_EVENT_TYPES,
  type ActorContext, type LoadMethod, type LoadZones,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, seedMetricTemplate, teamPlayersAt, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { consentStates, minorsAllowed, staffReadable } from "./sensitive-consent";
import { clubTimezone } from "./event-access";
import { DB } from "./tokens";

const setupSchema = z.object({
  eventTypes: z.array(z.enum(SURVEY_EVENT_TYPES)).min(1).max(3).default(["training", "game", "tournament"]),
  openHours: z.number().int().min(1).max(72).default(24),
}).strict();
const settingsSchema = z.object({
  method: z.enum(LOAD_METHODS),
  low: z.number().min(0.1).max(5), high: z.number().min(0.1).max(5), veryHigh: z.number().min(0.1).max(5),
}).strict();

const DAY = 86_400_000;
/**
 * Erster Tag des Auswertungszeitraums, vom Vereinstag `to` aus gerechnet. Nicht vom UTC-Datum: das liegt kurz nach Mitternacht
 * noch auf dem Vortag, der Zeitraum wäre dann einen Tag zu lang.
 */
const windowStart = (to: string) => new Date(Date.parse(`${to}T12:00:00Z`) - LOAD_CHRONIC_DAYS * 2 * DAY).toISOString().slice(0, 10);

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

  private async settingsOf(teamId: string): Promise<{ method: LoadMethod; zones: LoadZones }> {
    const [r] = await this.db.select().from(s.loadSettings).where(eq(s.loadSettings.teamId, teamId));
    return r ? { method: r.method as LoadMethod, zones: { low: Number(r.low), high: Number(r.high), veryHigh: Number(r.veryHigh) } } : { method: "ewma", zones: { ...LOAD_DEFAULT_ZONES } };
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
      const row = { method: v.method, low: String(v.low), high: String(v.high), veryHigh: String(v.veryHigh), updatedAt: new Date(), updatedBy: a.userId };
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
    return {
      date: to, settings: cfg,
      players: players.filter((p) => rows.some((r) => r.playerId === p.id)).map((p) => ({
        playerId: p.id, name: `${p.firstName} ${p.lastName}`.trim(),
        ...playerLoad(rows.filter((r) => r.playerId === p.id).map((r) => ({ day: r.day, value: Number(r.value) })), to, cfg.method, cfg.zones),
      })),
    };
  }

  /** Verlauf eines Spielers: Tagesbelastung der letzten 8 Wochen und die Kennzahl heute (eigene Person, Eltern, `load:view`). */
  @Get("players/:id/load")
  async ofPlayer(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [p] = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const own = a.ownPlayer?.playerId === id || can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId: id, teamIds: [] }, now);
    const teamIds = await playerTeamIdsAt(this.db, id, now);
    if (!own && !teamIds.some((t) => can(a, "load:view", this.team(a, t), now))) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const to = localDate(now, tz);
    const from = windowStart(to);
    // Ohne gültige Einwilligung sieht nur die betroffene Seite die Werte (wie bei Wellness).
    const rows = (await this.sessions(a.clubId, [id], from, to, own ? undefined : await staffReadable(this.db, a.clubId, [p], "load", now))).map((r) => ({ day: r.day, value: Number(r.value) }));
    const cfg = teamIds[0] ? await this.settingsOf(teamIds[0]) : { method: "ewma" as const, zones: { ...LOAD_DEFAULT_ZONES } };
    return { from, to, daily: dailySeries(rows, from, to), ...playerLoad(rows, to, cfg.method, cfg.zones) };
  }
}
