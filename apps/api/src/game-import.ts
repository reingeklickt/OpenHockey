import { and, eq, inArray, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { localDate } from "@openhockey/shared";
import { enqueueEventNotifications, eventRecipients, schema as s, type Db, type Tx } from "@openhockey/db";
import { invalidInput } from "./http";

/**
 * M23 Teil B (F7): der eine Weg, auf dem Spiele von außen angelegt werden. Aufrufer: Spielplan-CSV unter „Spiele“, Datenimport und
 * Vorschläge aus einem Anschluss. Prüfen der Eingaben, Rechte und Nachrichten bleiben beim Aufrufer.
 */
type Game = typeof s.games.$inferSelect;
type Ev = typeof s.events.$inferSelect;

/** Fügt viele Zeilen in Blöcken ein (Postgres begrenzt die Zahl der Parameter je Anweisung). */
export const insertAll = async (rows: unknown[], insert: (part: never[]) => Promise<unknown>) => {
  for (let i = 0; i < rows.length; i += 500) await insert(rows.slice(i, i + 500) as never[]);
};

/**
 * Sperrt Teams, bis die Transaktion endet: Zwei gleichzeitige Importe laufen nacheinander, der zweite sieht die Spiele des ersten.
 * `no key update`, damit Einträge, die nur auf das Team verweisen, nicht warten.
 */
export async function lockTeams(tx: Tx, teamIds: string[]) {
  if (teamIds.length) await tx.select({ id: s.teams.id }).from(s.teams).where(inArray(s.teams.id, teamIds)).orderBy(s.teams.id).for("no key update");
}

export interface WantedGame {
  teamId: string;
  /** Tag in der Zeitzone des Vereins. */
  day: string;
  startsAt: Date;
  opponent: string;
  externalId: string;
  /** Die Kennung ist eine Spielnummer: Zwei verschiedene Nummern sind nie dasselbe Spiel. */
  numbered: boolean;
}

/**
 * Sucht zu jedem Spiel das vorhandene: zuerst über die Kennung, dann über Team, Tag und Gegner. Jedes vorhandene Spiel gehört zu
 * höchstens einem gesuchten, zuerst zählt die gleiche Anfangszeit. Mehrere Treffer: `ambiguous`, der Aufrufer fragt nach.
 */
export async function findGames<T extends WantedGame>(q: Db | Tx, clubId: string, tz: string, wanted: T[]): Promise<Map<T, Game | "ambiguous">> {
  const found = new Map<T, Game | "ambiguous">();
  const teamIds = [...new Set(wanted.map((w) => w.teamId))];
  if (!teamIds.length) return found;
  const existing = await q.select({ g: s.games, startsAt: s.events.startsAt }).from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId))
    .where(and(eq(s.games.clubId, clubId), inArray(s.games.teamId, teamIds)));
  const byId = new Map(existing.filter((x) => x.g.externalId).map((x) => [x.g.externalId!, x.g]));
  const key = (teamId: string, day: string, opponent: string) => `${teamId}|${day}|${opponent.trim().toLowerCase()}`;
  const byMatch = new Map<string, { g: Game; at: number }[]>();
  for (const x of existing) {
    const at = x.g.startsAt ?? x.startsAt, k = key(x.g.teamId, localDate(at, tz), x.g.opponent);
    byMatch.set(k, [...(byMatch.get(k) ?? []), { g: x.g, at: at.getTime() }]);
  }
  const taken = new Set<string>();
  for (const w of wanted) { const g = byId.get(w.externalId); if (g) { found.set(w, g); taken.add(g.id); } }
  for (const sameTime of [true, false]) {
    for (const w of wanted) {
      if (found.has(w)) continue;
      const hits = (byMatch.get(key(w.teamId, w.day, w.opponent)) ?? []).filter((x) => !taken.has(x.g.id) && (!sameTime || x.at === w.startsAt.getTime())
        && !(w.numbered && x.g.externalId?.startsWith(`csv:${w.teamId}:id:`)));
      if (hits.length > 1) { if (!sameTime) found.set(w, "ambiguous"); continue; }
      if (hits[0]) { found.set(w, hits[0].g); taken.add(hits[0].g.id); }
    }
  }
  return found;
}
export const AMBIGUOUS_GAME = "An dem Tag gibt es mehrere Spiele gegen diesen Gegner, bitte Uhrzeit und Spielnummer prüfen";

export interface NewGame {
  team: { id: string; seasonId: string };
  startsAt: Date;
  endsAt: Date;
  opponent: string;
  home: boolean | null;
  location: string;
  venueId?: string | null;
  /** Name des Wettbewerbs, leer = keiner. */
  competition: string | null;
  /** Art eines neu angelegten Wettbewerbs. Bei `tournament` wird auch der Termin ein Turnier. */
  kind?: string;
  externalId: string | null;
  result?: { status: string; goalsFor: number; goalsAgainst: number; overtime: string | null; scoreSource: string; finishedAt: Date };
}

/**
 * Kennung des aktiven Wettbewerbs je Team und Name, fehlende werden angelegt. Ein archivierter mit gleichem Namen bleibt archiviert
 * (wie beim Anlegen am Termin).
 */
export async function ensureCompetitions(tx: Tx, clubId: string, wanted: { team: { id: string; seasonId: string }; name: string | null; kind?: string }[]): Promise<(teamId: string, name: string | null) => string | null> {
  const key = (teamId: string, name: string) => `${teamId}|${name.toLowerCase()}`;
  const teamIds = [...new Set(wanted.filter((w) => w.name).map((w) => w.team.id))];
  const comps = new Map(teamIds.length ? (await tx.select().from(s.competitions).where(and(eq(s.competitions.clubId, clubId), inArray(s.competitions.teamId, teamIds), isNull(s.competitions.archivedAt)))).map((c) => [key(c.teamId, c.name), c.id]) : []);
  for (const w of wanted) {
    if (!w.name || comps.has(key(w.team.id, w.name))) continue;
    const [c] = await tx.insert(s.competitions).values({ clubId, teamId: w.team.id, seasonId: w.team.seasonId, name: w.name, kind: w.kind ?? "league" }).returning({ id: s.competitions.id });
    comps.set(key(w.team.id, w.name), c!.id);
  }
  return (teamId, name) => (name ? comps.get(key(teamId, name)) ?? null : null);
}

/** Legt je Spiel einen Termin mit Spiel an, fehlende Wettbewerbe dazu. Reihenfolge der Antwort wie die Eingabe. */
export async function createGames(tx: Tx, actor: { clubId: string; userId: string }, wanted: NewGame[]): Promise<{ gameId: string; event: Pick<Ev, "id" | "type" | "startsAt" | "endsAt" | "location"> }[]> {
  const compOf = await ensureCompetitions(tx, actor.clubId, wanted.map((w) => ({ team: w.team, name: w.competition, kind: w.kind })));
  const rows = wanted.map((w) => ({
    w, gameId: randomUUID(),
    event: { id: randomUUID(), teamId: w.team.id, type: w.kind === "tournament" ? "tournament" as const : "game" as const, startsAt: w.startsAt, endsAt: w.endsAt, location: w.location, venueId: w.venueId ?? null, createdBy: actor.userId },
  }));
  await insertAll(rows.map((r) => r.event), (part) => tx.insert(s.events).values(part));
  await insertAll(rows.map(({ w, gameId, event }) => ({
    id: gameId, clubId: actor.clubId, eventId: event.id, teamId: w.team.id, competitionId: compOf(w.team.id, w.competition), opponent: w.opponent, home: w.home,
    source: "import", externalId: w.externalId, createdBy: actor.userId, ...w.result,
  })), (part) => tx.insert(s.games).values(part));
  return rows.map(({ gameId, event }) => ({ gameId, event }));
}

/** Ort, wenn die Quelle keinen nennt. `home` null (neutral oder unbekannt) ist kein Heimspiel. */
export const defaultLocation = (home: boolean | null, opponent: string) => (home === null ? "Ort offen" : home ? "Heimspiel" : `Auswärts bei ${opponent}`);

/** Neue Spiele melden wie eine Terminserie einmal: erster kommender Termin und Anzahl. Nachgetragene Spiele melden nichts. */
export async function notifyNewGames(tx: Tx, actor: { clubId: string; userId: string }, team: { id: string; name: string }, events: Pick<Ev, "id" | "type" | "startsAt" | "endsAt" | "location">[], tz: string, now: Date, pushEnabled: boolean) {
  const future = events.filter((e) => e.endsAt >= now).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
  const first = future[0];
  if (!first) return;
  const recipients = await eventRecipients(tx, team.id, actor.clubId, first.startsAt > now ? first.startsAt : now, now, actor.userId, { id: first.id, subgroupId: null });
  await enqueueEventNotifications(tx, actor.clubId, "event_created", recipients, {
    eventId: first.id, teamName: team.name, type: first.type, startsAt: first.startsAt.toISOString(), location: first.location, note: null, timezone: tz, count: future.length,
  }, { pushEnabled });
}

/** Anwurf eines Turnierspiels liegt im Zeitraum des Termins (sonst stünde z. B. ein Spiel vom Vorjahr am Turnier). */
export function checkStart(startsAt: string | null | undefined, event: Pick<Ev, "type" | "startsAt" | "endsAt">) {
  if (!startsAt) return;
  if (event.type !== "tournament") throw invalidInput("Eigene Anwurfzeit nur bei Turnieren");
  const t = new Date(startsAt).getTime();
  if (t < event.startsAt.getTime() || t >= event.endsAt.getTime()) throw invalidInput("Der Anwurf muss im Zeitraum des Turniers liegen");
}
