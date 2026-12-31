import { Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  can, computeStats, gameResult, metricDefinitionSchema, schedulePlayerIds, statSettingsSchema, visibleTeamIds,
  type ActorContext, type MetricDefinition, type StatValues,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { loadStats, playerSeasonStats, statsCatalog } from "./player-season-stats";
import { DB } from "./tokens";

type Settings = { playerVisibility: "own" | "team"; captured: string[]; shownMetrics: string[] };
const DEFAULT_SETTINGS: Settings = { playerVisibility: "own", captured: [], shownMetrics: [] };
const querySchema = z.object({ competition: z.string().uuid().optional() }).strict();

/** Einstellungen je Team (ohne Zeile: Standard „nur eigene“, alle Knöpfe, Vorlage). Auch für Spielbericht und Live-Seite. */
export async function statSettingsOf(db: Db, teamId: string): Promise<Settings> {
  const [row] = await db.select().from(s.teamStatSettings).where(eq(s.teamStatSettings.teamId, teamId));
  return row ? { playerVisibility: row.playerVisibility as Settings["playerVisibility"], captured: row.captured, shownMetrics: row.shownMetrics } : DEFAULT_SETTINGS;
}

/**
 * M15 Teil C: Statistik (Feldspieler, Torhüter, Team) aus den Rohdaten der beendeten Spiele, gerechnet mit `computeStats`.
 * Sichtbarkeit nach D4: Trainerstab (`stats:view`), Erfassende und Spielverwaltung sehen alle Namen; Spieler und Eltern im Team
 * sehen bei „nur eigene“ nur ihre eigenen Zeilen, bei „ganzes Team“ alle. Teamwerte (ohne Namen) sieht, wer das Team sieht.
 */
@ApiTags("stats")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("games")
export class StatsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private may(a: ActorContext, action: "stats:view" | "game:record" | "game:manage", teamId: string) {
    return can(a, action, { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  private async team(a: ActorContext, teamId: string) {
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team || !can(a, "team:view", { type: "team", clubId: a.clubId, teamId }, new Date())) throw new NotFoundException();
    return team;
  }

  private metricsView(rows: (typeof s.metricDefinitions.$inferSelect)[]) {
    return rows.map((m) => ({
      key: m.key, name: m.name, short: m.short, unit: m.unit, valueType: m.valueType, better: m.better, scope: m.scope, positions: m.positions,
      standard: m.templateKey !== null, archived: m.archivedAt !== null,
    }));
  }

  @Get("teams/:id/stats")
  async stats(@Param("id", uuidPipe()) teamId: string, @Query() q: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(a, teamId);
    const { competition } = parse(querySchema, q);
    const settings = await statSettingsOf(this.db, teamId);
    const all = this.may(a, "stats:view", teamId) || this.may(a, "game:record", teamId) || this.may(a, "game:manage", teamId);
    const now = new Date();
    const mine = schedulePlayerIds(a, now);
    const names = all || settings.playerVisibility === "team";

    const cat = await statsCatalog(this.db, a.clubId);
    const metrics = cat.map((m) => ({ key: m.key, definition: m.definition as MetricDefinition }));
    const data = await loadStats(this.db, a.clubId, { teamIds: [teamId], competitionId: competition });
    const result = computeStats({ games: data.games, events: data.events, lineups: data.lineups, measurements: data.measurements, metrics });

    // Spieler mit Namen, Nummer und Position im Team; Spieler und Eltern bei „nur eigene“ nur die eigenen Zeilen.
    const visible = [...result.players.keys()].filter((pid) => names || mine.has(pid));
    const people = visible.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, position: s.players.position, anonymizedAt: s.players.anonymizedAt })
      .from(s.players).where(and(eq(s.players.clubId, a.clubId), inArray(s.players.id, visible))) : [];
    const [numbers, positions] = visible.length ? await Promise.all([
      this.db.select().from(s.playerNumbers).where(and(eq(s.playerNumbers.teamId, teamId), inArray(s.playerNumbers.playerId, visible))),
      this.db.select({ playerId: s.teamMemberships.playerId, position: s.teamMemberships.position }).from(s.teamMemberships)
        .where(and(eq(s.teamMemberships.teamId, teamId), inArray(s.teamMemberships.playerId, visible))),
    ]) : [[], []];
    const num = new Map(numbers.map((n) => [n.playerId, n.number]));
    const pos = new Map(positions.filter((p) => p.position).map((p) => [p.playerId, p.position!]));
    const goalieIds = new Set(data.lineups.filter((l) => l.slot === "G").map((l) => l.playerId));
    const rows = people.map((p) => {
      const position = pos.get(p.id) ?? p.position ?? null;
      return {
        playerId: p.id, name: p.anonymizedAt ? "Ehemalige Person" : `${p.firstName} ${p.lastName}`.trim(), number: num.get(p.id) ?? null, position,
        mine: mine.has(p.id), goalie: position === "goalie" || goalieIds.has(p.id), values: result.players.get(p.id)!,
      };
    }).sort((x, y) => x.name.localeCompare(y.name, "de"));

    // Spiele mit Ergebnis und Teamwerten je Spiel (für die Teamansicht).
    const perGame = data.meta.map((m) => {
      const g = data.games.find((x) => x.id === m.id)!;
      const one = computeStats({ games: [g], events: data.events, lineups: data.lineups, measurements: [], metrics });
      return { ...m, score: g.goalsFor === null ? null : { goalsFor: g.goalsFor, goalsAgainst: g.goalsAgainst, overtime: g.overtime }, result: gameResult(g), values: pick(one.team, cat) };
    });
    const competitions = await this.db.select({ id: s.competitions.id, name: s.competitions.name, archived: s.competitions.archivedAt })
      .from(s.competitions).where(eq(s.competitions.teamId, teamId)).orderBy(asc(s.competitions.name));

    return {
      team: { id: team.id, name: team.name }, complete: names, canManage: this.may(a, "game:manage", teamId), settings,
      competitions: competitions.map((c) => ({ id: c.id, name: c.name, archived: c.archived !== null })),
      metrics: this.metricsView(cat), skaters: rows.filter((r) => !r.goalie || (r.values.gp ?? 0) > (r.values.g_gp ?? 0)),
      goalies: rows.filter((r) => r.goalie), teamValues: pick(result.team, cat), periods: result.periods,
      // Für die Beschriftung (Drittel/Verlängerung); bei gemischter Einteilung der Spiele nur die Nummer.
      regularPeriods: new Set(data.games.map((g) => g.periods)).size === 1 ? data.games[0]!.periods : null, games: perGame,
    };
  }

  /** Werte eines Spielers je Team (Spielerprofil). Sehen darf, wer das Profil sehen darf; gerechnet nur über sichtbare Teams. */
  @Get("players/:id/stats")
  async playerStats(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId)));
    const now = new Date();
    if (!p || p.anonymizedAt) throw new NotFoundException();
    const teamIds = await playerTeamIdsAt(this.db, id, now);
    if (!can(a, "player:view", { type: "player", clubId: a.clubId, playerId: id, teamIds }, now)) throw new NotFoundException();
    const v = visibleTeamIds(a, now);
    const own = schedulePlayerIds(a, now).has(id);
    const { catalog, teams } = await playerSeasonStats(this.db, p, (t) => own || v === "all" || v.has(t));
    return catalog.length ? { metrics: this.metricsView(catalog), teams } : { teams: [] };
  }

  @Get("teams/:id/stat-settings")
  async getSettings(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.team(a, teamId);
    const settings = await statSettingsOf(this.db, teamId);
    const cat = await statsCatalog(this.db, a.clubId);
    return { canManage: this.may(a, "game:manage", teamId), settings, metrics: this.metricsView(cat.filter((m) => m.archivedAt === null)), tallies: talliesOf(cat) };
  }

  @Put("teams/:id/stat-settings")
  async putSettings(@Param("id", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(a, teamId);
    if (!this.may(a, "game:manage", teamId)) throw new ForbiddenException();
    const parsed = parse(statSettingsSchema, body);
    const cat = await statsCatalog(this.db, a.clubId);
    const all = new Set(cat.map((m) => m.key));
    const unknown = parsed.shownMetrics.find((k) => !all.has(k));
    if (unknown) throw invalidInput(`Unbekannter Wert „${unknown}“`);
    // Inzwischen ausgeblendete Werte und Knöpfe fallen still weg (sonst ließe sich die Einstellung nach dem Ausblenden nicht mehr speichern).
    const active = new Set(cat.filter((m) => m.archivedAt === null).map((m) => m.key));
    const tallies = new Set(talliesOf(cat).map((t) => `tally:${t.tallyKey}`));
    const anyTally = new Set(cat.map((m) => `tally:${m.key}`));
    const badButton = parsed.captured.find((c) => c.startsWith("tally:") && !anyTally.has(c));
    if (badButton) throw invalidInput("Unbekannter eigener Knopf");
    const input = { ...parsed, shownMetrics: parsed.shownMetrics.filter((k) => active.has(k)), captured: parsed.captured.filter((c) => !c.startsWith("tally:") || tallies.has(c)) };
    return writeWithAudit(this.db, a, "game:manage", { op: "stat_settings", teamId, playerVisibility: input.playerVisibility }, async (tx) => {
      await tx.insert(s.teamStatSettings).values({ teamId, clubId: team.clubId, ...input, updatedAt: new Date(), updatedBy: a.userId })
        .onConflictDoUpdate({ target: s.teamStatSettings.teamId, set: { ...input, updatedAt: new Date(), updatedBy: a.userId } });
      return { settings: input };
    });
  }
}

/** Nur die Werte, die es im Katalog gibt (Teamansicht: alle Schlüssel; die Oberfläche filtert nach Umfang). */
function pick(values: StatValues, cat: { key: string; scope: string }[]): StatValues {
  const out: StatValues = {};
  for (const m of cat) if (m.scope === "team") out[m.key] = values[m.key] ?? null;
  return out;
}

/** Eigene Knöpfe: Katalogeinträge, die Ereignisse vom Typ `tally` zählen. */
export function talliesOf(cat: { key: string; name: string; short: string; archivedAt: Date | null; definition: unknown }[]) {
  return cat.filter((m) => m.archivedAt === null).flatMap((m) => {
    const d = metricDefinitionSchema.safeParse(m.definition);
    return d.success && d.data.kind === "event_count" && d.data.type === "tally" && d.data.tallyKey ? [{ key: m.key, name: m.name, short: m.short, tallyKey: d.data.tallyKey }] : [];
  });
}
