import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { computeStats, type MetricDefinition, type StatsEvent, type StatsGame } from "@openhockey/shared";
import { schema as s, seedMetricTemplate, type Db, type Tx } from "@openhockey/db";

/** Rechenteil der Statistik ohne Rechteprüfung: für die Statistikseiten (`stats.controller.ts`) und die Karrieredatei (`career.ts`). */
export async function statsCatalog(q: Db | Tx, clubId: string) {
  await seedMetricTemplate(q, clubId);
  // M16: nur Spielwerte (Tests und Körpermaße gehören nicht in die Statistik und nicht in `shownMetrics`).
  return q.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "game")))
    .orderBy(asc(s.metricDefinitions.sort), asc(s.metricDefinitions.key));
}

/** Rohdaten beendeter Spiele laden: Spiele, gültige Ereignisse mit Beteiligten, Aufstellungen, Messwerte. */
export async function loadStats(q: Db | Tx, clubId: string, where: { teamIds: string[]; competitionId?: string }) {
  if (!where.teamIds.length) return { games: [], events: [], lineups: [], measurements: [], meta: [] };
  const rows = await q.select({ g: s.games, startsAt: s.events.startsAt, teamName: s.teams.name, competition: s.competitions.name })
    .from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId)).innerJoin(s.teams, eq(s.teams.id, s.games.teamId))
    .leftJoin(s.competitions, eq(s.competitions.id, s.games.competitionId))
    .where(and(eq(s.games.clubId, clubId), inArray(s.games.teamId, where.teamIds), eq(s.games.status, "final"),
      where.competitionId ? eq(s.games.competitionId, where.competitionId) : undefined))
    .orderBy(asc(s.events.startsAt));
  const ids = rows.map((r) => r.g.id);
  if (!ids.length) return { games: [], events: [], lineups: [], measurements: [], meta: [] };
  // Nacheinander: Die Karrieredatei ruft das in einer Transaktion auf, dort geht immer nur eine Abfrage.
  const evs = await q.select().from(s.gameEvents).where(and(inArray(s.gameEvents.gameId, ids), isNull(s.gameEvents.deletedAt)));
  const parts = await q.select({ eventId: s.gameEventPlayers.eventId, playerId: s.gameEventPlayers.playerId, role: s.gameEventPlayers.role })
    .from(s.gameEventPlayers).innerJoin(s.gameEvents, eq(s.gameEvents.id, s.gameEventPlayers.eventId))
    .where(and(inArray(s.gameEvents.gameId, ids), isNull(s.gameEvents.deletedAt)));
  const lineups = await q.select().from(s.gameLineups).where(inArray(s.gameLineups.gameId, ids));
  const ms = await q.select({ gameId: s.measurements.gameId, playerId: s.measurements.playerId, value: s.measurements.value, measuredAt: s.measurements.measuredAt, key: s.metricDefinitions.key })
    .from(s.measurements).innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId))
    .where(and(inArray(s.measurements.gameId, ids), isNotNull(s.measurements.gameId)));
  const byEvent = new Map<string, { playerId: string; role: string }[]>();
  for (const p of parts) byEvent.set(p.eventId, [...(byEvent.get(p.eventId) ?? []), { playerId: p.playerId, role: p.role }]);
  const games: StatsGame[] = rows.map(({ g }) => ({
    id: g.id, periods: g.periods, periodMinutes: g.periodMinutes, overtimeMinutes: g.overtimeMinutes,
    goalsFor: g.goalsFor, goalsAgainst: g.goalsAgainst, overtime: g.overtime as StatsGame["overtime"],
  }));
  const events: StatsEvent[] = evs.map((e) => ({
    gameId: e.gameId, type: e.type, side: e.side, period: e.period, clockSec: e.clockSec, seq: e.seq, strength: e.strength, emptyNet: e.emptyNet,
    shotKind: e.shotKind, shotResult: e.shotResult, penaltyKind: e.penaltyKind, penaltyMinutes: e.penaltyMinutes, coincidental: e.coincidental,
    tallyKey: e.tallyKey, players: byEvent.get(e.id) ?? [],
  }));
  return {
    games, events,
    lineups: lineups.map((l) => ({ gameId: l.gameId, playerId: l.playerId, slot: l.slot, dressed: l.dressed, goalieOrder: l.goalieOrder })),
    measurements: ms.map((m) => ({ gameId: m.gameId, playerId: m.playerId, metricKey: m.key, value: Number(m.value), measuredAt: m.measuredAt })),
    meta: rows.map((r) => ({ id: r.g.id, teamId: r.g.teamId, teamName: r.teamName, startsAt: r.g.startsAt ?? r.startsAt, opponent: r.g.opponent, home: r.g.home, competition: r.competition })),
  };
}

/**
 * Werte eines Spielers je Team und Saison, in denen er aufgestellt oder an einem Ereignis beteiligt war. `mayTeam` entscheidet, welche
 * Teams der Aufrufer zeigen darf. Ohne Team kommt auch kein Katalog.
 */
export async function playerSeasonStats(q: Db | Tx, p: Pick<typeof s.players.$inferSelect, "id" | "clubId" | "position">, mayTeam: (teamId: string) => boolean) {
  const inLineup = await q.select({ teamId: s.games.teamId }).from(s.gameLineups).innerJoin(s.games, eq(s.games.id, s.gameLineups.gameId))
    .where(and(eq(s.gameLineups.playerId, p.id), eq(s.games.clubId, p.clubId)));
  const inEvents = await q.select({ teamId: s.games.teamId }).from(s.gameEventPlayers).innerJoin(s.gameEvents, eq(s.gameEvents.id, s.gameEventPlayers.eventId))
    .innerJoin(s.games, eq(s.games.id, s.gameEvents.gameId)).where(and(eq(s.gameEventPlayers.playerId, p.id), eq(s.games.clubId, p.clubId)));
  const ids = [...new Set([...inLineup, ...inEvents].map((t) => t.teamId))].filter(mayTeam);
  if (!ids.length) return { catalog: [], teams: [] };
  const catalog = await statsCatalog(q, p.clubId);
  const metrics = catalog.map((m) => ({ key: m.key, definition: m.definition as MetricDefinition }));
  const info = await q.select({ id: s.teams.id, name: s.teams.name, season: s.seasons.name }).from(s.teams).innerJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId))
    .where(inArray(s.teams.id, ids));
  const teams = [];
  for (const t of info) {
    const data = await loadStats(q, p.clubId, { teamIds: [t.id] });
    if (!data.games.length) continue;
    const values = computeStats({ games: data.games, events: data.events, lineups: data.lineups, measurements: data.measurements, metrics }).players.get(p.id);
    if (!values) continue;
    const [m] = await q.select({ position: s.teamMemberships.position }).from(s.teamMemberships).where(and(eq(s.teamMemberships.teamId, t.id), eq(s.teamMemberships.playerId, p.id)));
    teams.push({ teamId: t.id, teamName: t.name, season: t.season, position: m?.position ?? p.position ?? null, goalie: data.lineups.some((l) => l.playerId === p.id && l.slot === "G"), values });
  }
  return { catalog, teams };
}
