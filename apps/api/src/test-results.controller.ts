import { Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import {
  can, METRIC_KEY, schedulePlayerIds, targetFor, targetGapPct, targetPositionOf, targetVerdict, testAge, testResult, testSettingsSchema, visibleTeamIds,
  type ActorContext, type MetricDefinition, type TargetRow, type TestAgeBasis, type TestPick, type TestVisibility,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";
import { targetsOf, teamContext, testClubSettings } from "./test-targets";

type Recorded = Extract<MetricDefinition, { kind: "recorded" }>;
type Better = "higher" | "lower" | "none";
type TestAction = "test:manage" | "test:record" | "test:view";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const teamQuery = z.object({ from: day.optional(), to: day.optional(), metric: z.string().regex(METRIC_KEY).optional() }).strict();

/**
 * M21 Teil A: Richtwert und Einstufung für einen gezählten Wert. Alter nach Vereinseinstellung (Jahrgang zum Saisonbeginn des Teams oder
 * Alter am Testtag), Richtwert je Position des Spielers und Bereich des Teams (genauester Treffer).
 */
function judge(value: number | null, better: Better, targets: readonly TargetRow[], p: { birthDate: string; position: string | null }, heldOn: string,
  basis: TestAgeBasis, team: { seasonStart: string | null; areaId: string | null } | undefined) {
  const target = targetFor(targets, testAge(p.birthDate, heldOn, basis, team?.seasonStart ?? null), { position: targetPositionOf(p.position), areaId: team?.areaId ?? null });
  if (!target) return null;
  return {
    target: { value: target.value, minValue: target.minValue, label: target.label },
    verdict: value !== null ? targetVerdict(value, target.value, better, target.minValue) : null,
    gapPct: value !== null ? targetGapPct(value, target.value, better) : null,
  };
}

/** Teameinstellung D1 (ohne Zeile: Standard „nur eigene“). */
export async function testSettingsOf(db: Db, teamId: string): Promise<{ playerVisibility: TestVisibility }> {
  const [row] = await db.select().from(s.testSettings).where(eq(s.testSettings.teamId, teamId));
  return { playerVisibility: (row?.playerVisibility as TestVisibility | undefined) ?? "own" };
}

interface Raw { dayId: string; teamId: string; heldOn: string; dayName: string; closed: boolean; metricId: string; playerId: string; attempt: number; value: number }

/**
 * M16 Teil C: Verlauf je Spieler (Profil) und Teamvergleich (Plan docs/M16-Plan.md, „Verlauf und Vergleich“).
 * Nur Kategorie `test` (Versuche an Testtagen); Körpermaße laufen über `players/:id/body` und erscheinen hier nie.
 * Sichtbarkeit (D1): Trainerstab mit `test:view`/`test:record`/`test:manage` sieht das ganze Team. Spieler und Eltern sehen eigene Werte
 * bzw. die ihrer Kinder; steht der Schalter des Teams auf „ganzes Team“, zusätzlich die Testergebnisse der anderen (ohne Richtwert-Urteil).
 */
@ApiTags("tests")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("tests")
export class TestResultsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private may(a: ActorContext, action: TestAction, teamId: string) {
    return can(a, action, { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  private staffSees(a: ActorContext, teamId: string) {
    return this.may(a, "test:view", teamId) || this.may(a, "test:record", teamId) || this.may(a, "test:manage", teamId);
  }

  private async team(a: ActorContext, teamId: string) {
    const [t] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!t || !(can(a, "team:view", { type: "team", clubId: a.clubId, teamId }, new Date()) || this.staffSees(a, teamId))) throw new NotFoundException();
    return t;
  }

  /** Rohversuche an Testtagen (nur Tests des Vereins), optional eingeschränkt. */
  private async raw(clubId: string, where: { playerId?: string; teamId?: string; from?: string; to?: string; metricId?: string }): Promise<Raw[]> {
    const rows = await this.db.select({
      dayId: s.testDays.id, teamId: s.testDays.teamId, heldOn: s.testDays.heldOn, dayName: s.testDays.name, closedAt: s.testDays.closedAt,
      metricId: s.measurements.metricId, playerId: s.measurements.playerId, attempt: s.measurements.attempt, value: s.measurements.value,
    }).from(s.measurements)
      .innerJoin(s.testDays, eq(s.testDays.id, s.measurements.testDayId))
      .innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId))
      .where(and(
        eq(s.measurements.clubId, clubId), eq(s.testDays.clubId, clubId), eq(s.metricDefinitions.category, "test"), isNotNull(s.measurements.testDayId),
        where.playerId ? eq(s.measurements.playerId, where.playerId) : undefined,
        where.teamId ? eq(s.testDays.teamId, where.teamId) : undefined,
        where.from ? gte(s.testDays.heldOn, where.from) : undefined,
        where.to ? lte(s.testDays.heldOn, where.to) : undefined,
        where.metricId ? eq(s.measurements.metricId, where.metricId) : undefined,
      ))
      .orderBy(asc(s.testDays.heldOn), asc(s.testDays.createdAt), asc(s.measurements.attempt));
    return rows.map((r) => ({ ...r, closed: r.closedAt !== null, attempt: r.attempt ?? 1, value: Number(r.value) }));
  }

  private async metrics(clubId: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.db.select().from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "test"), inArray(s.metricDefinitions.id, ids)))
      .orderBy(asc(s.metricDefinitions.sort), asc(s.metricDefinitions.key));
    return rows.map((m) => {
      const d = m.definition as Recorded;
      return {
        id: m.id, key: m.key, name: m.name, short: m.short, unit: m.unit, valueType: m.valueType, better: m.better as Better,
        pick: (d.pick ?? "best") as TestPick, decimals: d.decimals ?? 0, group: d.group ?? null, distance: d.distance ?? null, archived: m.archivedAt !== null,
      };
    });
  }

  /** Versuche je (Testtag, Spieler, Test) zum gezählten Wert zusammenfassen. */
  private static group(raw: Raw[]) {
    const out = new Map<string, { dayId: string; teamId: string; heldOn: string; dayName: string; closed: boolean; metricId: string; playerId: string; attempts: number[] }>();
    for (const r of raw) {
      const k = `${r.dayId}|${r.playerId}|${r.metricId}`;
      const g = out.get(k) ?? { dayId: r.dayId, teamId: r.teamId, heldOn: r.heldOn, dayName: r.dayName, closed: r.closed, metricId: r.metricId, playerId: r.playerId, attempts: [] };
      g.attempts.push(r.value);
      out.set(k, g);
    }
    return [...out.values()];
  }

  /**
   * Verlauf eines Spielers je Test (Profil). Sehen darf, wer das Profil sehen darf; Werte eines Testtags nur, wenn er eigene/Kindes-Werte
   * sind, die Person das Team als Trainerstab sieht oder der Teamschalter auf „ganzes Team“ steht und sie im Team ist.
   */
  @Get("players/:id/tests")
  async player(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const teamIds = await playerTeamIdsAt(this.db, id, now);
    if (!can(a, "player:view", { type: "player", clubId: a.clubId, playerId: id, teamIds }, now)) throw new NotFoundException();
    const own = schedulePlayerIds(a, now).has(id);
    const vis = visibleTeamIds(a, now);
    const all = TestResultsController.group(await this.raw(a.clubId, { playerId: id }));
    const settings = new Map<string, TestVisibility>();
    for (const t of new Set(all.map((g) => g.teamId))) settings.set(t, (await testSettingsOf(this.db, t)).playerVisibility);
    const staffTeams = new Set([...settings.keys()].filter((t) => this.staffSees(a, t)));
    const visible = all.filter((g) => own || staffTeams.has(g.teamId) || (settings.get(g.teamId) === "team" && (vis === "all" || vis.has(g.teamId))));
    // Richtwerte nur für eigene Werte und den Trainerstab (sie verraten die Altersspanne).
    const withTargets = (g: { teamId: string }) => own || staffTeams.has(g.teamId);
    const metrics = await this.metrics(a.clubId, [...new Set(visible.map((g) => g.metricId))]);
    const targets = await targetsOf(this.db, metrics.map((m) => m.id));
    const { ageBasis } = await testClubSettings(this.db, a.clubId);
    const teams = await teamContext(this.db, visible.map((g) => g.teamId));
    const teamNames = new Map((visible.length ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams)
      .where(inArray(s.teams.id, [...new Set(visible.map((g) => g.teamId))])) : []).map((t) => [t.id, t.name]));
    const tests = metrics.map((m) => {
      const points = visible.filter((g) => g.metricId === m.id).map((g) => {
        const value = testResult(g.attempts, m.pick, m.better);
        const j = withTargets(g) ? judge(value, m.better, targets.get(m.id) ?? [], p, g.heldOn, ageBasis, teams.get(g.teamId)) : null;
        return {
          dayId: g.dayId, dayName: g.dayName, heldOn: g.heldOn, teamName: teamNames.get(g.teamId) ?? "", closed: g.closed, attempts: g.attempts, value,
          target: j?.target ?? null, verdict: j?.verdict ?? null, gapPct: j?.gapPct ?? null,
        };
      });
      const { id: _id, ...info } = m;
      return { ...info, points };
    }).filter((t) => t.points.length > 0);
    return { tests };
  }

  /**
   * Teamvergleich: gezählter Wert je Spieler, Test und Testtag im Zeitraum (Plan: `GET /teams/:id/tests?metric=&from=&to=`).
   * Die Oberfläche bildet daraus „letzter Wert“ und den Vergleich zweier Testtage. Ohne Trainerstabsrechte und bei „nur eigene“ nur eigene Zeilen.
   */
  @Get("teams/:id/tests")
  async teamTests(@Param("id", uuidPipe()) teamId: string, @Query() q: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(a, teamId);
    const { from, to, metric } = parse(teamQuery, q);
    const now = new Date();
    const settings = await testSettingsOf(this.db, teamId);
    const staff = this.staffSees(a, teamId);
    const names = staff || settings.playerVisibility === "team";
    const mine = schedulePlayerIds(a, now);
    let metricId: string | undefined;
    if (metric) {
      const [m] = await this.db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions)
        .where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.key, metric), eq(s.metricDefinitions.category, "test")));
      if (!m) throw new NotFoundException();
      metricId = m.id;
    }
    const grouped = TestResultsController.group(await this.raw(a.clubId, { teamId, from, to, metricId }))
      .filter((g) => names || mine.has(g.playerId));
    const days = await this.db.select({ id: s.testDays.id, name: s.testDays.name, heldOn: s.testDays.heldOn, closedAt: s.testDays.closedAt })
      .from(s.testDays).where(and(eq(s.testDays.teamId, teamId), eq(s.testDays.clubId, a.clubId),
        from ? gte(s.testDays.heldOn, from) : undefined, to ? lte(s.testDays.heldOn, to) : undefined))
      .orderBy(asc(s.testDays.heldOn), asc(s.testDays.createdAt));
    const metrics = await this.metrics(a.clubId, [...new Set(grouped.map((g) => g.metricId))]);
    const playerIds = [...new Set(grouped.map((g) => g.playerId))];
    const people = playerIds.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, position: s.players.position })
      .from(s.players).where(and(eq(s.players.clubId, a.clubId), inArray(s.players.id, playerIds), isNull(s.players.anonymizedAt))) : [];
    const known = new Map(people.map((p) => [p.id, p]));
    const numbers = new Map((playerIds.length ? await this.db.select({ p: s.playerNumbers.playerId, n: s.playerNumbers.number }).from(s.playerNumbers)
      .where(and(eq(s.playerNumbers.teamId, teamId), inArray(s.playerNumbers.playerId, playerIds))) : []).map((r) => [r.p, r.n]));
    const targets = await targetsOf(this.db, metrics.map((m) => m.id));
    const { ageBasis } = await testClubSettings(this.db, a.clubId);
    const ctx = (await teamContext(this.db, [teamId])).get(teamId);
    const byId = new Map(metrics.map((m) => [m.id, m]));
    const results = grouped.filter((g) => known.has(g.playerId) && byId.has(g.metricId)).map((g) => {
      const m = byId.get(g.metricId)!;
      const value = testResult(g.attempts, m.pick, m.better);
      const p = known.get(g.playerId)!;
      // Richtwert-Urteil nur für den Trainerstab und eigene Werte (verrät sonst die Altersspanne anderer).
      const j = staff || mine.has(g.playerId) ? judge(value, m.better, targets.get(m.id) ?? [], p, g.heldOn, ageBasis, ctx) : null;
      return {
        playerId: g.playerId, dayId: g.dayId, key: m.key, value, attempts: g.attempts,
        verdict: j?.verdict ?? null, target: j?.target ?? null, gapPct: j?.gapPct ?? null,
      };
    });
    return {
      team: { id: team.id, name: team.name }, complete: names, settings,
      canManage: this.may(a, "test:manage", teamId),
      tests: metrics.map(({ id: _id, ...m }) => m),
      days: days.map((d) => ({ id: d.id, name: d.name, heldOn: d.heldOn, closed: d.closedAt !== null })),
      players: people.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, number: numbers.get(p.id) ?? null, mine: mine.has(p.id) }))
        .sort((x, y) => (x.number ?? 1000) - (y.number ?? 1000) || x.lastName.localeCompare(y.lastName, "de") || x.firstName.localeCompare(y.firstName, "de")),
      results,
    };
  }

  @Get("teams/:id/test-settings")
  async getSettings(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.team(a, teamId);
    return { settings: await testSettingsOf(this.db, teamId), canManage: this.may(a, "test:manage", teamId) };
  }

  @Put("teams/:id/test-settings")
  async putSettings(@Param("id", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(a, teamId);
    if (!this.may(a, "test:manage", teamId)) throw new ForbiddenException();
    const v = parse(testSettingsSchema, body);
    return writeWithAudit(this.db, a, "test:manage", { op: "test_settings", teamId, playerVisibility: v.playerVisibility }, async (tx) => {
      await tx.insert(s.testSettings).values({ teamId, clubId: team.clubId, playerVisibility: v.playerVisibility, updatedAt: new Date(), updatedBy: a.userId })
        .onConflictDoUpdate({ target: s.testSettings.teamId, set: { playerVisibility: v.playerVisibility, updatedAt: new Date(), updatedBy: a.userId } });
      return { settings: v };
    });
  }
}
