import { eq, inArray, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { addDaysKeepLocalTime, localDate, localToUtc } from "@openhockey/shared";
import * as s from "./schema";
import { TESTS, TEST_TEAMS, type HistoryTeam } from "./seed-testverein-history";
import { recordClosedRatings } from "./test-ratings";
import type { Tx } from "./write";

/**
 * Testverein, dritter Teil: die abgeschlossene Vorsaison (Teams, Kader, Trainerstab, Trainings, Spielplan mit Ergebnissen, Dienste,
 * Leistungstest) und der ganze Spielplan der laufenden Saison, dazu Vereinswechsel in der Wechselfrist, Lizenzen des Trainerstabs
 * sowie allgemeine und individuelle Trainingspläne. Alles erfunden, auch Fristen und Lizenznamen.
 */
export interface SeasonDef { name: string; startDate: string; endDate: string; transferFrom: string; transferTo: string }
type VenueKey = "main" | "small";
type Venue = { id: string; name: string };

/** Spieltag und Anwurf je Team. Heimspiele überschneiden sich so weder untereinander noch mit den Eiszeiten. */
const KICKOFF: Record<string, { sunday: boolean; time: string; venue: VenueKey }> = {
  u11: { sunday: false, time: "11:15", venue: "small" }, u13: { sunday: false, time: "13:45", venue: "small" }, girls: { sunday: false, time: "16:15", venue: "small" },
  u15: { sunday: false, time: "14:00", venue: "main" },
  u17: { sunday: true, time: "09:30", venue: "main" }, u20: { sunday: true, time: "12:15", venue: "main" }, f1: { sunday: true, time: "15:00", venue: "main" }, h1: { sunday: true, time: "18:00", venue: "main" },
  f1b: { sunday: true, time: "14:15", venue: "small" }, h2: { sunday: true, time: "17:00", venue: "small" },
};
const DAY = 86_400_000;
const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/** Erster und letzter Spieltag (Samstage): Mitte September bis Mitte März. */
function matchWeekends(season: { startDate: string }): string[] {
  const year = Number(season.startDate.slice(0, 4));
  let sat = `${year}-09-10`;
  while (new Date(sat).getUTCDay() !== 6) sat = plusDays(sat, 1);
  const out: string[] = [];
  for (; sat <= `${year + 1}-03-20`; sat = plusDays(sat, 7)) out.push(sat);
  return out;
}

export interface Fixture { date: string; time: string; home: boolean; opponent: string; venue: VenueKey }
/** Spiel eines Teams am Wochenende ab `saturday`: jeder gegen jeden, Hin- und Rückrunde im Wechsel (gilt für alle drei Seed-Teile). */
export function fixtureOn(season: { startDate: string }, key: string, teamIndex: number, saturday: string, opponents: readonly string[]): Fixture {
  const kick = KICKOFF[key]!;
  const week = Math.max(0, Math.round((Date.parse(saturday) - Date.parse(matchWeekends(season)[0]!)) / (7 * DAY)));
  const leg = Math.floor(week / opponents.length);
  return {
    date: kick.sunday ? plusDays(saturday, 1) : saturday, time: kick.time, venue: kick.venue,
    home: (week + teamIndex + leg) % 2 === 0, opponent: opponents[(week + teamIndex) % opponents.length]!,
  };
}
export const periodMinutesOf = (key: string) => (["u13", "u11", "girls"].includes(key) ? 15 : 20);

/** Spieler des laufenden Kaders mit dem, was die Vorsaison braucht. */
export interface SeasonsPlayer { id: string; team: string; birthYear: number; female: boolean; number: number; answeredBy: string }
export interface SeasonsInput {
  clubId: string;
  timezone: string;
  now: Date;
  rand: () => number;
  season: SeasonDef & { id: string };
  previous: SeasonDef;
  /** Reihenfolge wie in den anderen Seed-Teilen (sie bestimmt den Spielplan). */
  teams: (HistoryTeam & { ageGroup: string; areaId: string; years: [number, number]; leagueName: string | null; series: string[] })[];
  staff: { userId: string; teamId: string; role: (typeof s.staffRoleEnum.enumValues)[number]; title: string }[];
  players: SeasonsPlayer[];
  /** Diese Spieler bleiben unverändert (feste Logins und deren Kinder), bekommen aber individuelle Pläne. */
  known: string[];
  opponents: readonly string[];
  venues: Record<VenueKey, Venue>;
  people: { youth: string; squad: string };
  isFreeDay: (date: string) => boolean;
  /** Erfundener Name für Abgänge: Vor- und Nachname. */
  name: (female: boolean) => [string, string];
}
export interface SeasonsCounts { previousTeams: number; seasonGames: number; seasonTrainings: number; duties: number; transfersIn: number; transfersOut: number; licensedStaff: number; plans: number; individualPlans: number }

const OFF_ICE = [
  { title: "Rumpfstabilität", description: "Unterarmstütz vorn und seitlich, je 30 Sekunden, drei Runden.", durationMin: 10, tags: ["athletik"] },
  { title: "Antritt aus der Hocke", description: "Zehn Meter Vollgas, zurückgehen, acht Wiederholungen.", durationMin: 10, tags: ["athletik", "antritt"] },
  { title: "Hüfte und Leiste beweglich halten", description: "Ausfallschritt mit Drehung, tiefe Hocke halten, ruhig atmen.", durationMin: 8, tags: ["athletik", "beweglichkeit"] },
  { title: "Schuss auf der Platte", description: "50 Schüsse aus dem Handgelenk, danach 25 aus dem Zug. Ziel vorher ansagen.", durationMin: 15, tags: ["schuss", "zuhause"] },
  { title: "Scheibenführung mit dem Ball", description: "Enge und weite Bögen um fünf Hütchen, Kopf oben.", durationMin: 10, tags: ["technik", "zuhause"] },
];
const CLUB_TEMPLATES: { title: string; note: string; items: string[] }[] = [
  { title: "Technik und Passen", note: "Für alle Altersklassen, Abstände anpassen.", items: ["Einlaufen mit Scheibe", "Achterlauf um die Bullykreise", "Passen im Dreieck", "Kleinfeldspiel drei gegen drei"] },
  { title: "Angriff und Abschluss", note: "Tempo hochhalten, kurze Schlangen.", items: ["Einlaufen mit Scheibe", "Schuss aus dem Lauf", "Zwei gegen eins", "Kleinfeldspiel drei gegen drei"] },
  { title: "Defensive und Spielaufbau", note: "Ab U13.", items: ["Einlaufen mit Scheibe", "Eins gegen eins aus der Ecke", "Aufbau aus der eigenen Zone", "Überzahl in der Aufstellung"] },
  { title: "Torhüter-Einheit", note: "Parallel zum Mannschaftstraining auf einem Tor.", items: ["Torhüter: Seitwärtsbewegung", "Schuss aus dem Lauf", "Hüfte und Leiste beweglich halten"] },
  { title: "Athletik an Land", note: "Sporthalle, ohne Geräte.", items: ["Rumpfstabilität", "Antritt aus der Hocke", "Hüfte und Leiste beweglich halten"] },
];
const INDIVIDUAL = [
  { title: "Schuss und Antritt", note: "Dreimal pro Woche zu Hause, gern mit einem Partner.", items: ["Schuss auf der Platte", "Antritt aus der Hocke", "Rumpfstabilität"] },
  { title: "Scheibenführung und Beweglichkeit", note: "Zwei kurze Einheiten pro Woche zusätzlich.", items: ["Scheibenführung mit dem Ball", "Hüfte und Leiste beweglich halten"] },
  { title: "Torhüter: Beine und Beweglichkeit", note: "Vor jedem Training zehn Minuten.", items: ["Torhüter: Seitwärtsbewegung", "Hüfte und Leiste beweglich halten", "Rumpfstabilität"] },
];
/** Zugänge der laufenden Saison: Team und Tag des Wechsels in der Wechselfrist (ab dem 1. August mitten in der Vorbereitung). */
const JOINING: [team: string, monthDay: string][] = [["h1", "06-12"], ["h1", "07-03"], ["f1", "06-20"], ["u20", "07-15"], ["u20", "08-14"], ["u17", "07-28"], ["u15", "08-07"], ["u13", "08-21"]];
/** Abgänge: Team der Vorsaison, Tag des Wechsels, Geburtsjahr. */
const LEAVING: [team: string, monthDay: string, birthYear: number][] = [["h1", "06-05", 1998], ["h2", "06-18", 1995], ["f1", "07-01", 2001], ["u20", "06-25", 2006], ["u17", "07-10", 2009], ["u15", "07-22", 2011]];

export async function seedTestvereinSeasons(tx: Tx, h: SeasonsInput): Promise<SeasonsCounts> {
  const { clubId, timezone: tz, now, rand, season, previous, teams } = h;
  const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const shuffled = <T>(xs: readonly T[]): T[] => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const insertAll = async <T extends PgTable>(table: T, rows: T["$inferInsert"][]) => {
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(table).values(rows.slice(i, i + 1000) as never);
  };
  const midnight = (date: string) => new Date(`${date}T00:00:00Z`);
  const coach = (t: HistoryTeam) => t.coaches[0]!;
  const byKey = new Map(teams.map((t) => [t.key, t]));
  const seasonStart = midnight(season.startDate);
  const previousStart = midnight(previous.startDate);

  // ---------- Vorsaison: Teams, Trainerstab ----------
  const [prevSeason] = await tx.insert(s.seasons).values({ clubId, ...previous }).returning();
  const prevRows = await tx.insert(s.teams).values(teams.map((t) => ({ clubId, seasonId: prevSeason!.id, name: t.name, ageGroup: t.ageGroup, areaId: t.areaId, archivedAt: seasonStart }))).returning();
  const prevTeam = new Map(teams.map((t, i) => [t.key, prevRows[i]!.id]));
  for (const t of teams) await tx.update(s.teams).set({ previousTeamId: prevTeam.get(t.key)! }).where(eq(s.teams.id, t.id));
  const keyOf = new Map(teams.map((t) => [t.id, t.key]));
  // Jede achte Person ist erst seit dieser Saison dabei.
  await tx.insert(s.staffAssignments).values(h.staff.filter((_, i) => i % 8 !== 7).map((x) => ({ ...x, teamId: prevTeam.get(keyOf.get(x.teamId)!)!, validFrom: previousStart, validTo: seasonStart })));

  // ---------- Vereinswechsel ----------
  const transfers: (typeof s.playerClubTransfers.$inferInsert)[] = [];
  const year = season.startDate.slice(0, 4);
  const joined = new Set<string>();
  JOINING.forEach(([key, md], i) => {
    const p = h.players.filter((x) => x.team === key && !joined.has(x.id) && !h.known.includes(x.id)).at(-1);
    if (!p) return;
    joined.add(p.id);
    transfers.push({ playerId: p.id, direction: "in", otherClub: h.opponents[i % h.opponents.length]!, transferredOn: `${year}-${md}`, note: "Freigabe liegt vor (Testdaten)", createdBy: h.people.squad });
  });
  for (const t of transfers) {
    if (t.transferredOn > season.startDate) await tx.update(s.teamMemberships).set({ validFrom: midnight(t.transferredOn) }).where(eq(s.teamMemberships.playerId, t.playerId));
  }

  // Letztes Jahr spielte der Nachwuchs einen Jahrgang tiefer; wer gerade aufgerückt ist, war im jüngeren Team.
  const youth = teams.filter((t) => t.league || t.players.length).filter((t) => /^(u\d+|ls)$/.test(t.key));
  const lastTeamOf = (p: SeasonsPlayer): string | null => {
    if (p.team === "girls" || p.female && ["f1", "f1b"].includes(p.team)) return p.team;
    const match = youth.find((t) => p.birthYear >= t.years[0] - 1 && p.birthYear <= t.years[1] - 1);
    if (match) return match.key;
    return youth.some((t) => t.key === p.team) ? null : p.team;
  };
  const prevPlayers = new Map<string, { id: string; answeredBy: string | null }[]>(teams.map((t) => [t.key, []]));
  const memberships: (typeof s.teamMemberships.$inferInsert)[] = [];
  const numbers: (typeof s.playerNumbers.$inferInsert)[] = [];
  const taken = new Map<string, Set<number>>(teams.map((t) => [t.key, new Set()]));
  const place = (key: string, playerId: string, wish: number, answeredBy: string | null, validTo: Date) => {
    const used = taken.get(key)!;
    let n = wish;
    while (used.has(n)) n = (n % 98) + 1;
    used.add(n);
    prevPlayers.get(key)!.push({ id: playerId, answeredBy });
    memberships.push({ playerId, teamId: prevTeam.get(key)!, validFrom: previousStart, validTo, kind: "primary" });
    numbers.push({ teamId: prevTeam.get(key)!, playerId, number: n });
  };
  for (const p of h.players) {
    const key = joined.has(p.id) ? null : lastTeamOf(p);
    if (key) place(key, p.id, p.number, p.answeredBy, seasonStart);
  }
  // Zwei Spieler kamen schon im Sommer davor.
  for (const key of ["h1", "u17"]) {
    const p = prevPlayers.get(key)!.find((x) => !h.known.includes(x.id));
    if (p) transfers.push({ playerId: p.id, direction: "in", otherClub: h.opponents[5]!, transferredOn: `${Number(year) - 1}-07-08`, createdBy: h.people.squad });
  }
  const leavers = await tx.insert(s.players).values(LEAVING.map(([key, , birthYear], i) => {
    const [firstName, lastName] = h.name(key === "f1");
    return { clubId, firstName, lastName, birthDate: `${birthYear}-0${1 + i}-1${i}`, position: (["forward", "defense"] as const)[i % 2]!, shoots: "left" as const };
  })).returning();
  LEAVING.forEach(([key, md], i) => {
    const left = `${year}-${md}`;
    place(key, leavers[i]!.id, 60 + i, null, midnight(left));
    transfers.push({ playerId: leavers[i]!.id, direction: "out", otherClub: h.opponents[(i + 3) % h.opponents.length]!, transferredOn: left, createdBy: h.people.squad });
  });
  await insertAll(s.teamMemberships, memberships);
  await insertAll(s.playerNumbers, numbers);
  await insertAll(s.playerClubTransfers, transfers);

  // ---------- Spielerpässe (M23) ----------
  // Erfundener Verband und Nummern. Der Zustand folgt der Reihenfolge: jeder 25. Pass ist im Sommer abgelaufen, jeder 24. fehlt.
  const passEnd = Number(season.endDate.slice(0, 4));
  await insertAll(s.playerPasses, h.players.filter((p, i) => p.team !== "ls" && i % 24 !== 23).map((p, i) => ({
    clubId, playerId: p.id, association: "Eishockeyverband Musterland", number: String(4100 + i).padStart(7, "0"),
    validFrom: `${passEnd - 3}-08-01`, validTo: `${i % 25 === 24 ? passEnd - 1 : passEnd + (i % 2)}-07-31`, updatedBy: h.people.squad,
  })));

  // ---------- Trainings: Vorsaison ganz, laufende Saison vor und nach den Wochen der anderen Teile ----------
  const events: (typeof s.events.$inferInsert & { id: string })[] = [];
  const trainings = (t: SeasonsInput["teams"][number], teamId: string, from: string, to: string, size: number, series: string[]) => {
    for (let date = from; date <= to; date = plusDays(date, 1)) {
      if (h.isFreeDay(date)) continue;
      const weekday = new Date(date).getUTCDay() || 7;
      t.ice.forEach((slot, k) => {
        if (slot.weekday !== weekday) return;
        const endsAt = localToUtc(`${date}T${slot.to}`, tz);
        const past = endsAt < now;
        events.push({
          id: crypto.randomUUID(), teamId, type: "training", startsAt: localToUtc(`${date}T${slot.from}`, tz), endsAt, location: slot.venue.name, venueId: slot.venue.id, seriesId: series[k], createdBy: coach(t),
          // Von älteren Trainings bleiben nur die Zahlen, keine Namen (wie nach der Löschfrist).
          ...(past && { createdAt: midnight(from), attendancePresent: Math.round(size * (0.68 + rand() * 0.27)), attendanceTotal: size }),
        });
      });
    }
  };
  const training = (def: SeasonDef) => ({ from: `${def.startDate.slice(0, 4)}-08-17`, to: `${def.endDate.slice(0, 4)}-03-31` });
  const older = localDate(addDaysKeepLocalTime(now, -43, tz), tz);
  const later = localDate(addDaysKeepLocalTime(now, 22, tz), tz);
  for (const t of teams) {
    const prev = training(previous), cur = training(season);
    trainings(t, prevTeam.get(t.key)!, prev.from, prev.to, prevPlayers.get(t.key)!.length, t.ice.map(() => crypto.randomUUID()));
    trainings(t, t.id, cur.from, older < cur.to ? older : cur.to, t.players.length, t.ice.map(() => crypto.randomUUID()));
    trainings(t, t.id, later > cur.from ? later : cur.from, cur.to, t.players.length, t.series);
  }
  const seasonTrainings = events.length;

  // ---------- Spielplan beider Saisons ----------
  const leagues = teams.filter((t) => t.leagueName);
  const prevComps = await tx.insert(s.competitions).values(leagues.map((t) => ({ clubId, teamId: prevTeam.get(t.key)!, seasonId: prevSeason!.id, name: `${t.leagueName} ${previous.name}`, kind: "league" }))).returning();
  const curComps = new Map((await tx.select().from(s.competitions).where(eq(s.competitions.seasonId, season.id))).filter((c) => c.kind === "league").map((c) => [c.teamId, c.id]));
  const planned = new Set((await tx.select({ teamId: s.events.teamId, startsAt: s.events.startsAt }).from(s.events)
    .where(sql`${s.events.type} = 'game' and ${inArray(s.events.teamId, teams.map((t) => t.id))}`)).map((e) => `${e.teamId}|${localDate(e.startsAt, tz)}`));
  const games: (typeof s.games.$inferInsert)[] = [];
  const duties: { eventId: string; past: boolean; createdBy: string; helpers: { id: string; answeredBy: string | null }[] }[] = [];
  for (const [def, isPrevious] of [[previous, true], [season, false]] as const) {
    const saturdays = matchWeekends(def);
    leagues.forEach((t, ti) => saturdays.forEach((sat) => {
      const f = fixtureOn(def, t.key, ti, sat, h.opponents);
      const teamId = isPrevious ? prevTeam.get(t.key)! : t.id;
      if (h.isFreeDay(f.date) || planned.has(`${teamId}|${f.date}`)) return;
      const eventId = crypto.randomUUID();
      const startsAt = localToUtc(`${f.date}T${f.time}`, tz);
      const endsAt = new Date(startsAt.getTime() + 150 * 60_000);
      const past = endsAt < now;
      const venue = f.home ? h.venues[f.venue] : null;
      events.push({ id: eventId, teamId, type: "game", startsAt, endsAt, location: venue?.name ?? `Auswärts bei ${f.opponent}`, venueId: venue?.id ?? null, createdBy: coach(t), ...(past && { createdAt: midnight(def.startDate) }) });
      const goalsFor = between(0, 7);
      let goalsAgainst = between(0, 6);
      if (goalsFor === goalsAgainst) goalsAgainst += goalsAgainst === 0 ? 1 : -1; // Ligaspiele ohne Unentschieden
      const extra = Math.abs(goalsFor - goalsAgainst) === 1 && rand() < 0.4 ? (rand() < 0.6 ? "ot" : "so") : null;
      games.push({
        clubId, eventId, teamId, competitionId: (isPrevious ? prevComps[ti]!.id : curComps.get(t.id)) ?? null, opponent: f.opponent, home: f.home, periodMinutes: periodMinutesOf(t.key), createdBy: coach(t),
        ...(past && { status: "final", goalsFor, goalsAgainst, scoreSource: "manual", overtime: extra, finishedAt: endsAt }),
      });
      if (f.home) duties.push({ eventId, past, createdBy: coach(t), helpers: isPrevious ? prevPlayers.get(t.key)! : t.players });
    }));
  }
  await insertAll(s.events, events);
  await insertAll(s.games, games);

  // ---------- Dienste bei jedem Heimspiel: vergangene sind besetzt, künftige offen ----------
  const rows = await tx.select({ id: s.events.id, teamId: s.events.teamId, endsAt: s.events.endsAt }).from(s.events)
    .where(sql`${s.events.type} in ('game', 'tournament') and ${s.events.venueId} is not null and ${inArray(s.events.teamId, teams.map((t) => t.id))} and not exists (select 1 from ${s.helperTasks} where ${s.helperTasks.eventId} = ${s.events.id})`);
  const known = new Set(duties.map((d) => d.eventId));
  for (const e of rows) {
    if (known.has(e.id)) continue;
    const t = teams.find((x) => x.id === e.teamId)!;
    duties.push({ eventId: e.id, past: e.endsAt < now, createdBy: coach(t), helpers: t.players });
  }
  const tasks: (typeof s.helperTasks.$inferInsert & { id: string })[] = [];
  const signups: (typeof s.helperSignups.$inferInsert)[] = [];
  for (const d of duties) {
    const seen = new Set<string>();
    const free = shuffled(d.helpers).filter((p) => p.answeredBy && !seen.has(p.answeredBy) && seen.add(p.answeredBy));
    for (const [kind, slots] of [["Kampfgericht", 2], ["Kasse", 1], ["Kiosk", 2]] as const) {
      const id = crypto.randomUUID();
      tasks.push({ id, eventId: d.eventId, kind, slots, createdBy: d.createdBy });
      if (d.past) for (const p of free.splice(0, slots)) signups.push({ taskId: id, userId: p.answeredBy!, forPlayerId: p.id });
    }
  }
  await insertAll(s.helperTasks, tasks);
  await insertAll(s.helperSignups, signups);

  // ---------- Leistungstest der Vorsaison: ein Durchgang, passend zu den Werten von heute ----------
  const metrics = new Map((await tx.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.clubId, clubId))).map((m) => [m.key, m.id]));
  const current = await tx.select().from(s.measurements).where(eq(s.measurements.clubId, clubId));
  const first = new Map<string, number>();
  for (const m of current.filter((x) => x.attempt === 1).sort((a, b) => b.measuredAt.getTime() - a.measuredAt.getTime())) first.set(`${m.playerId}|${m.metricId}`, Number(m.value));
  const heldOn = plusDays(previous.startDate, 25);
  const measurements: (typeof s.measurements.$inferInsert)[] = [];
  for (const key of TEST_TEAMS) {
    const t = byKey.get(key)!;
    const at = localToUtc(`${heldOn}T17:30`, tz);
    const [day] = await tx.insert(s.testDays).values({ clubId, teamId: prevTeam.get(key)!, heldOn, name: `Leistungstest ${previous.name}`, closedAt: new Date(at.getTime() + 3 * 3600_000), createdBy: coach(t) }).returning();
    await tx.insert(s.testDayMetrics).values(TESTS.map((x, sort) => ({ testDayId: day!.id, metricId: metrics.get(x.key)!, clubId, sort })));
    const young = !["h1", "f1"].includes(key);
    for (const p of prevPlayers.get(key)!) for (const x of TESTS) {
      const v = first.get(`${p.id}|${metrics.get(x.key)!}`);
      if (v === undefined) continue;
      const progress = ((x.at20 - x.at12) / 8) * (young ? 0.7 + rand() * 0.6 : 0.2 * rand());
      measurements.push({ clubId, metricId: metrics.get(x.key)!, playerId: p.id, measuredAt: at, value: (v - progress).toFixed(x.decimals), testDayId: day!.id, attempt: 1, recordedBy: coach(t), recordedAt: at });
    }
  }
  await insertAll(s.measurements, measurements);
  await recordClosedRatings(tx, clubId);

  // ---------- Lizenzen des Trainerstabs ----------
  const licences = new Map<string, { name: string; validUntil?: string }[]>();
  h.staff.forEach((x, i) => {
    const key = keyOf.get(x.teamId)!;
    const list = licences.get(x.userId) ?? [];
    const add = (name: string, validUntil?: string) => { if (!list.some((l) => l.name === name)) list.push({ name, ...(validUntil && { validUntil }) }); };
    if (x.role === "head_coach" || x.role === "assistant_coach") {
      if (!list.some((l) => l.name.startsWith("Trainerlizenz"))) {
        const level = x.role === "head_coach" ? (["h1", "f1", "u20"].includes(key) ? "A" : key === "ls" || key === "u9" ? "C" : "B") : "C";
        // Eine von sieben läuft noch in der Saison ab, damit man die Verlängerung im Blick behalten kann.
        add(`Trainerlizenz ${level}`, i % 7 === 3 ? plusDays(season.startDate, 180) : `${Number(year) + 1 + (i % 3)}-12-31`);
      }
      if (x.title === "Torwarttrainer") add("Zertifikat Torwarttraining");
      add("Erste-Hilfe-Kurs", `${Number(year) + 1 + (i % 2)}-06-30`);
    } else if (x.role === "caretaker") add("Erste-Hilfe-Kurs", `${Number(year) + 1 + (i % 2)}-06-30`);
    if (list.length) licences.set(x.userId, list);
  });
  await tx.insert(s.personProfiles).values([...licences].map(([userId, list]) => ({ userId, clubId, licenses: list })));

  // ---------- Trainingspläne: Vorlagen des Vereins, Einheiten der Teams, individuelle Pläne ----------
  await tx.insert(s.exercises).values(OFF_ICE.map((e) => ({ clubId, authorUserId: h.people.youth, ...e })));
  const exercise = new Map((await tx.select().from(s.exercises).where(eq(s.exercises.clubId, clubId))).map((e) => [e.title, e]));
  let plans = 0;
  let individualPlans = 0;
  const addPlan = async (plan: Omit<typeof s.trainingPlans.$inferInsert, "clubId">, items: string[], playerIds: string[] = []) => {
    const [row] = await tx.insert(s.trainingPlans).values({ clubId, ...plan }).returning();
    await tx.insert(s.trainingPlanItems).values(items.map((title, sort) => ({ planId: row!.id, sort, exerciseId: exercise.get(title)!.id, titleSnapshot: title, durationMin: exercise.get(title)!.durationMin })));
    if (playerIds.length) await tx.insert(s.trainingPlanPlayers).values(playerIds.map((playerId) => ({ planId: row!.id, playerId })));
    if (playerIds.length) individualPlans++; else plans++;
  };
  for (const x of CLUB_TEMPLATES) await addPlan({ title: x.title, note: x.note, isTemplate: true, createdBy: h.people.youth }, x.items);
  const general = CLUB_TEMPLATES.slice(0, 3);
  // Individuelle Pläne hängen am übernächsten Training: Spieler und Eltern sehen Pläne nur dort.
  const planEvent = new Map<string, string>();
  for (const [ti, t] of teams.entries()) {
    const next = (await tx.select().from(s.events).where(eq(s.events.teamId, t.id))).filter((e) => e.type === "training" && e.startsAt > now && e.note === null)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(1, 5); // die erste hat schon „Einheit der Woche“
    if (next[0]) planEvent.set(t.id, next[0].id);
    for (const [i, e] of next.entries()) {
      const x = general[(ti + i) % general.length]!;
      await addPlan({ teamId: t.id, eventId: e.id, title: x.title, visibleToPlayers: true, createdBy: coach(t) }, x.items);
    }
    if (t.leagueName) await addPlan({ teamId: t.id, title: `Spielvorbereitung ${t.name}`, note: "Letzte Einheit vor dem Wochenende.", isTemplate: true, createdBy: coach(t) }, ["Einlaufen mit Scheibe", "Zwei gegen eins", "Überzahl in der Aufstellung"]);
    if (!["h1", "f1", "u20", "u17", "u15", "u13"].includes(t.key)) continue;
    const goalie = t.players.find((p) => p.position === "goalie" && !h.known.includes(p.id));
    if (goalie) await addPlan({ teamId: t.id, eventId: planEvent.get(t.id), title: `Individuell: ${INDIVIDUAL[2]!.title}`, note: INDIVIDUAL[2]!.note, visibleToPlayers: true, createdBy: coach(t) }, INDIVIDUAL[2]!.items, [goalie.id]);
    for (const [i, p] of t.players.filter((x) => x.position !== "goalie" && !h.known.includes(x.id)).slice(0, 2).entries()) {
      await addPlan({ teamId: t.id, eventId: planEvent.get(t.id), title: `Individuell: ${INDIVIDUAL[i]!.title}`, note: INDIVIDUAL[i]!.note, visibleToPlayers: true, createdBy: coach(t) }, INDIVIDUAL[i]!.items, [p.id]);
    }
  }
  for (const id of h.known) {
    const t = teams.find((x) => x.players.some((p) => p.id === id));
    if (t) await addPlan({ teamId: t.id, eventId: planEvent.get(t.id), title: `Individuell: ${INDIVIDUAL[0]!.title}`, note: INDIVIDUAL[0]!.note, visibleToPlayers: true, createdBy: coach(t) }, INDIVIDUAL[0]!.items, [id]);
  }

  return {
    previousTeams: prevRows.length, seasonGames: games.length, seasonTrainings, duties: tasks.length, transfersIn: transfers.filter((t) => t.direction === "in").length,
    transfersOut: leavers.length, licensedStaff: licences.size, plans, individualPlans,
  };
}
