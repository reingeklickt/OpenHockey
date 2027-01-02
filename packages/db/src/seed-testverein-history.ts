import type { PgTable } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";
import { addDaysKeepLocalTime, localDate, localToUtc, PENALTY_MINUTES } from "@openhockey/shared";
import * as s from "./schema";
import { fixtureOn, periodMinutesOf } from "./seed-testverein-seasons";
import { recordClosedRatings } from "./test-ratings";
import type { Tx } from "./write";

/**
 * Testverein, zweiter Teil: was in einem Verein im Lauf der Saison entsteht. Vergangene Trainings mit Anwesenheit, beendete
 * Ligaspiele mit Aufstellung und Spielereignissen, Übungen und Trainingspläne, Testtage mit Ergebnissen, Mitteilungen mit
 * Abstimmung, eine Umfrage, ein Trainingslager, Dienste, Fahrgemeinschaften, Ausfälle und ein Antrag auf Teamwechsel.
 *
 * Alles erfunden. Bewusst nicht dabei: Gesundheit, Wellness, Belastung, Vitalwerte und Video (standardmäßig aus, brauchen
 * Einwilligungen bzw. Dateien).
 */
export interface HistoryTeam {
  key: string;
  id: string;
  name: string;
  league: boolean;
  /** Wöchentliche Eiszeiten: ISO-Wochentag, Beginn, Ende, Halle. */
  ice: { weekday: number; from: string; to: string; venue: { id: string; name: string } }[];
  coaches: string[];
  lead: string | null;
  /** Nur Stammspieler. `answeredBy`: Konto, das für den Spieler antwortet (Eltern oder er selbst). */
  players: { id: string; birthYear: number; position: "goalie" | "defense" | "forward" | null; answeredBy: string }[];
}
export interface HistoryInput {
  clubId: string;
  timezone: string;
  seasonStart: string;
  now: Date;
  rand: () => number;
  teams: HistoryTeam[];
  opponents: readonly string[];
  venues: Record<"main" | "small", { id: string; name: string }>;
  people: { chair: string; squad: string; youth: string };
  groups: { board: string };
  isFreeDay: (date: string) => boolean;
}
export interface HistoryCounts { trainings: number; finishedGames: number; measurements: number }

const WEEKS = 6;
/** Teams mit Testtagen: Tests und plausible Werte für 12- und 20-Jährige (dazwischen linear). */
export const TEST_TEAMS = ["h1", "f1", "u20", "u17", "u15"];
export const TESTS: { key: string; at12: number; at20: number; attempts: number; decimals: number }[] = [
  { key: "test_sprint_ice_fwd", at12: 5.4, at20: 4.3, attempts: 2, decimals: 2 },
  { key: "test_sprint_30", at12: 5.5, at20: 4.4, attempts: 2, decimals: 2 },
  { key: "test_broad_jump", at12: 165, at20: 235, attempts: 3, decimals: 0 },
  { key: "test_pushups", at12: 22, at20: 46, attempts: 1, decimals: 0 },
];
const EXERCISES: { title: string; description: string; durationMin: number; tags: string[] }[] = [
  { title: "Einlaufen mit Scheibe", description: "Zwei Kreise in Gegenrichtung, Scheibe eng führen, auf Pfiff Tempo wechseln.", durationMin: 8, tags: ["aufwärmen", "technik"] },
  { title: "Achterlauf um die Bullykreise", description: "Übersetzen vorwärts, zweite Runde rückwärts. Auf tiefe Knie achten.", durationMin: 8, tags: ["schlittschuhlaufen"] },
  { title: "Passen im Dreieck", description: "Drei Athleten, feste Abstände, Pass und nachlaufen. Nach zwei Minuten die Richtung wechseln.", durationMin: 10, tags: ["passen"] },
  { title: "Schuss aus dem Lauf", description: "Anlaufen über außen, Abschluss vor dem Bullykreis, danach vors Tor zum Abpraller.", durationMin: 12, tags: ["schuss"] },
  { title: "Eins gegen eins aus der Ecke", description: "Trainer spielt die Scheibe in die Ecke, zwei Athleten kämpfen darum, Abschluss erlaubt.", durationMin: 10, tags: ["zweikampf"] },
  { title: "Zwei gegen eins", description: "Angriff ab der roten Linie. Verteidiger nimmt den Pass weg, Torhüter den Schützen.", durationMin: 12, tags: ["angriff", "verteidigung"] },
  { title: "Aufbau aus der eigenen Zone", description: "Fünf gegen null, dann mit zwei Störern. Erster Pass über die Außen.", durationMin: 12, tags: ["taktik"] },
  { title: "Überzahl in der Aufstellung", description: "Fünf gegen vier, zuerst ohne Druck, dann im Spieltempo.", durationMin: 15, tags: ["taktik", "überzahl"] },
  { title: "Torhüter: Seitwärtsbewegung", description: "Schieben von Pfosten zu Pfosten mit Schuss nach jedem Stopp.", durationMin: 10, tags: ["torhüter"] },
  { title: "Kleinfeldspiel drei gegen drei", description: "Quer zum Eis, Wechsel alle 40 Sekunden.", durationMin: 15, tags: ["spielform"] },
];

export async function seedTestvereinHistory(tx: Tx, h: HistoryInput): Promise<HistoryCounts> {
  const { clubId, timezone: tz, now, rand, teams } = h;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const shuffled = <T>(xs: readonly T[]): T[] => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  // Postgres erlaubt höchstens 65.535 Parameter je Anweisung.
  const insertAll = async <T extends PgTable>(table: T, rows: T["$inferInsert"][]) => {
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(table).values(rows.slice(i, i + 1000) as never);
  };
  const startOfToday = localToUtc(`${localDate(now, tz)}T00:00`, tz);
  const dateAt = (days: number) => localDate(addDaysKeepLocalTime(startOfToday, days, tz), tz);
  const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
  const byKey = new Map(teams.map((t) => [t.key, t]));
  const coach = (t: HistoryTeam) => t.coaches[0]!;

  // ---------- Vergangene Termine: Trainings und Ligaspiele ----------
  const events: (typeof s.events.$inferInsert & { id: string; startsAt: Date; endsAt: Date })[] = [];
  const attendance: (typeof s.attendance.$inferInsert)[] = [];
  const rsvps: (typeof s.rsvps.$inferInsert)[] = [];
  const reply = (eventId: string, p: HistoryTeam["players"][number], came: boolean, startsAt: Date) => {
    if (rand() < 0.08) return; // ein paar antworten nie
    rsvps.push({ eventId, playerId: p.id, status: came ? "yes" : "no", answeredByUserId: p.answeredBy, answeredAt: new Date(startsAt.getTime() - between(20, 120) * 3600_000) });
  };
  let trainings = 0;
  for (const t of teams) {
    // Wie zuverlässig jemand kommt, bleibt über die Wochen gleich (sonst sehen alle Berichte gleich aus).
    const habit = new Map(t.players.map((p) => [p.id, 0.65 + rand() * 0.33]));
    const series = t.ice.map(() => crypto.randomUUID());
    for (let d = -7 * WEEKS; d < 0; d++) {
      const date = dateAt(d);
      if (date < h.seasonStart || h.isFreeDay(date)) continue;
      t.ice.forEach((slot, k) => {
        if (slot.weekday !== weekday(date)) return;
        const id = crypto.randomUUID();
        const startsAt = localToUtc(`${date}T${slot.from}`, tz);
        const endsAt = localToUtc(`${date}T${slot.to}`, tz);
        let present = 0;
        for (const p of t.players) {
          const came = rand() < habit.get(p.id)!;
          if (came) present++;
          attendance.push({ eventId: id, playerId: p.id, status: came ? "present" : rand() < 0.8 ? "excused" : "unexcused", recordedByUserId: coach(t), recordedAt: endsAt });
          reply(id, p, came, startsAt);
        }
        events.push({
          id, teamId: t.id, type: "training", startsAt, endsAt, location: slot.venue.name, venueId: slot.venue.id, seriesId: series[k], createdBy: coach(t),
          createdAt: localToUtc(`${h.seasonStart}T12:00`, tz), attendancePresent: present, attendanceTotal: t.players.length,
        });
        trainings++;
      });
    }
  }

  const saturdays = Array.from({ length: 7 * WEEKS }, (_, i) => dateAt(-1 - i)).filter((d) => weekday(d) === 6 && d >= h.seasonStart).reverse();
  const competitions = new Map((await tx.select().from(s.competitions).where(eq(s.competitions.clubId, clubId))).map((c) => [c.teamId, c.id]));
  const games: (typeof s.games.$inferInsert & { id: string })[] = [];
  const lineups: (typeof s.gameLineups.$inferInsert)[] = [];
  const gameEvents: (typeof s.gameEvents.$inferInsert)[] = [];
  const gamePlayers: (typeof s.gameEventPlayers.$inferInsert)[] = [];
  teams.filter((t) => t.league).forEach((t, ti) => {
    saturdays.forEach((saturday) => {
      const { date, time, home, opponent, venue } = fixtureOn({ startDate: h.seasonStart }, t.key, ti, saturday, h.opponents);
      if (h.isFreeDay(date) || date >= dateAt(0)) return;
      const eventId = crypto.randomUUID();
      const gameId = crypto.randomUUID();
      const startsAt = localToUtc(`${date}T${time}`, tz);
      const endsAt = new Date(startsAt.getTime() + 150 * 60_000);
      const periodMinutes = periodMinutesOf(t.key);
      const goalies = shuffled(t.players.filter((p) => p.position === "goalie")).slice(0, 2);
      const defense = shuffled(t.players.filter((p) => p.position === "defense")).slice(0, 6);
      const forwards = shuffled(t.players.filter((p) => p.position === "forward")).slice(0, 12);
      const dressed = [...goalies, ...defense, ...forwards];
      const inGame = new Set(dressed.map((p) => p.id));
      for (const p of t.players) reply(eventId, p, inGame.has(p.id), startsAt);
      goalies.forEach((p, i) => lineups.push({ gameId, clubId, playerId: p.id, slot: "G", goalieOrder: i + 1 }));
      defense.forEach((p, i) => lineups.push({ gameId, clubId, playerId: p.id, slot: i % 2 ? "RD" : "LD", line: Math.floor(i / 2) + 1 }));
      forwards.forEach((p, i) => lineups.push({ gameId, clubId, playerId: p.id, slot: (["LW", "C", "RW"] as const)[i % 3]!, line: Math.floor(i / 3) + 1 }));

      // Ereignisse: Zeiten auslosen, sortieren, dann nummerieren. Die Live-Statistik rechnet daraus alle Werte.
      type Ev = Pick<typeof s.gameEvents.$inferInsert, "type" | "side" | "strength" | "shotResult" | "penaltyKind" | "penaltyMinutes" | "opponentNumber"> & { players: [string, string][] };
      const skaters = [...defense, ...forwards];
      const plan: Ev[] = [];
      const scorers = (): [string, string][] => {
        const [a, b, c] = shuffled(rand() < 0.75 ? forwards : skaters);
        const assists = rand();
        return [[a!.id, "scorer"], ...(assists < 0.8 && b ? [[b.id, "assist1"] as [string, string]] : []), ...(assists < 0.45 && c ? [[c.id, "assist2"] as [string, string]] : [])];
      };
      const goalsFor = between(0, 6);
      let goalsAgainst = between(0, 6);
      if (goalsFor === goalsAgainst) goalsAgainst += goalsAgainst === 0 ? 1 : -1; // Ligaspiele ohne Unentschieden
      for (let i = 0; i < goalsFor; i++) plan.push({ type: "goal", side: "for", strength: rand() < 0.2 ? "pp" : "even", shotResult: "goal", players: scorers() });
      for (let i = 0; i < goalsAgainst; i++) plan.push({ type: "goal", side: "against", strength: rand() < 0.2 ? "sh" : "even", shotResult: "goal", players: [[goalies[0]!.id, "goalie_on_ice"]] });
      for (let i = between(10, 18); i > 0; i--) plan.push({ type: "shot", side: "for", shotResult: "saved", players: [[pick(skaters).id, "shooter"]] });
      for (let i = between(10, 18); i > 0; i--) plan.push({ type: "shot", side: "against", shotResult: "saved", players: [[goalies[0]!.id, "goalie_on_ice"]] });
      for (let i = between(2, 5); i > 0; i--) {
        const own = rand() < 0.5;
        plan.push({ type: "penalty", side: own ? "for" : "against", penaltyKind: "minor", penaltyMinutes: PENALTY_MINUTES.minor, opponentNumber: own ? null : between(2, 29), players: own ? [[pick(skaters).id, "penalized"]] : [] });
      }
      plan.map((e) => ({ e, sec: between(5, 3 * periodMinutes * 60 - 5) })).sort((a, b) => a.sec - b.sec).forEach(({ e: { players, ...e }, sec }, seq) => {
        const id = crypto.randomUUID();
        const period = Math.floor(sec / (periodMinutes * 60)) + 1;
        gameEvents.push({ id, clubId, gameId, ...e, period, clockSec: sec % (periodMinutes * 60), seq, source: "report", recordedBy: coach(t), recordedAt: endsAt });
        for (const [playerId, role] of players) gamePlayers.push({ eventId: id, clubId, playerId, role });
      });

      events.push({
        id: eventId, teamId: t.id, type: "game", startsAt, endsAt, location: home ? h.venues[venue].name : `Auswärts bei ${opponent}`, venueId: home ? h.venues[venue].id : null,
        createdBy: coach(t), createdAt: localToUtc(`${h.seasonStart}T12:00`, tz),
      });
      games.push({ id: gameId, clubId, eventId, teamId: t.id, competitionId: competitions.get(t.id) ?? null, opponent, home, periodMinutes, status: "final", goalsFor, goalsAgainst, finishedAt: endsAt, createdBy: coach(t) });
    });
  });

  await insertAll(s.events, events);
  await insertAll(s.attendance, attendance);
  await insertAll(s.rsvps, rsvps);
  await insertAll(s.games, games);
  await insertAll(s.gameLineups, lineups);
  await insertAll(s.gameEvents, gameEvents);
  await insertAll(s.gameEventPlayers, gamePlayers);

  // ---------- Kommende Termine: Trainingspläne, Dienste, Fahrgemeinschaften ----------
  const exerciseRows = await tx.insert(s.exercises).values(EXERCISES.map((e) => ({ clubId, authorUserId: coach(byKey.get("h1")!), ...e }))).returning();
  // Immer zuerst das Aufwärmen, dann vier Übungen. Gemischt werden alle, damit die übrigen Zufallsdaten gleich bleiben.
  const warmUp = (e: { tags: string[] }) => e.tags.includes("aufwärmen");
  const planItems = (planId: string) => [...exerciseRows.filter(warmUp), ...shuffled(exerciseRows).filter((e) => !warmUp(e)).slice(0, 4)]
    .map((e, sort) => ({ planId, sort, exerciseId: e.id, titleSnapshot: e.title, durationMin: e.durationMin }));
  const [template] = await tx.insert(s.trainingPlans).values({ clubId, title: "Grundlagen-Einheit", note: "Vorlage für alle Teams.", isTemplate: true, createdBy: h.people.youth }).returning();
  await tx.insert(s.trainingPlanItems).values(planItems(template!.id));
  for (const t of teams) {
    const upcoming = (await tx.select().from(s.events).where(eq(s.events.teamId, t.id))).filter((e) => e.startsAt > now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const training = upcoming.find((e) => e.type === "training");
    if (training) {
      const [plan] = await tx.insert(s.trainingPlans).values({ clubId, teamId: t.id, eventId: training.id, title: "Einheit der Woche", visibleToPlayers: true, createdBy: coach(t) }).returning();
      await tx.insert(s.trainingPlanItems).values(planItems(plan!.id));
    }
    // Dienste beim nächsten Heimspiel: ein Teil ist schon übernommen, der Rest bleibt offen.
    const homeGame = upcoming.find((e) => e.type === "game" && e.venueId);
    if (homeGame) {
      const helpers = shuffled(t.players.filter((p, i, all) => all.findIndex((q) => q.answeredBy === p.answeredBy) === i));
      const tasks = await tx.select().from(s.helperTasks).where(eq(s.helperTasks.eventId, homeGame.id));
      const signups = tasks.sort((a, b) => a.kind.localeCompare(b.kind)).slice(0, 2).flatMap((task) => {
        const p = helpers.pop();
        return p ? [{ taskId: task.id, userId: p.answeredBy, forPlayerId: p.id }] : [];
      });
      if (signups.length) await tx.insert(s.helperSignups).values(signups);
    }
    const awayGame = upcoming.find((e) => e.type === "game" && !e.venueId);
    if (awayGame && t.players.length > 6) {
      const [driver, ...riders] = shuffled(t.players);
      const [car] = await tx.insert(s.carpools).values({
        eventId: awayGame.id, driverUserId: driver!.answeredBy, seats: 4, departurePlace: "Parkplatz an der Nordhalle", departsAt: new Date(awayGame.startsAt.getTime() - 2 * 3600_000), note: "Platz für Taschen ist da.",
      }).returning();
      await tx.insert(s.carpoolRiders).values([driver!, ...riders.slice(0, 2)].map((p) => ({ carpoolId: car!.id, playerId: p.id, requestedBy: p.answeredBy })));
    }
  }

  // ---------- Leistungstests: ein Testtag zu Saisonbeginn, einer vor drei Wochen ----------
  const metrics = new Map((await tx.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.clubId, clubId))).map((m) => [m.key, m.id]));
  const measurements: (typeof s.measurements.$inferInsert)[] = [];
  const seasonDay = new Date(`${h.seasonStart}T00:00:00Z`);
  const firstTest = localDate(addDaysKeepLocalTime(seasonDay, 24, tz), tz);
  const testDates = [{ name: "Saisonbeginn", date: firstTest }, { name: "Zwischenstand", date: dateAt(-21) }].filter((x) => x.date < dateAt(0) && x.date >= h.seasonStart);
  for (const key of TEST_TEAMS) {
    const t = byKey.get(key)!;
    const talent = new Map(t.players.map((p) => [p.id, rand() - 0.5]));
    for (const [round, day] of testDates.entries()) {
      const at = localToUtc(`${day.date}T17:30`, tz);
      const [row] = await tx.insert(s.testDays).values({ clubId, teamId: t.id, heldOn: day.date, name: `Leistungstest ${day.name}`, closedAt: new Date(at.getTime() + 3 * 3600_000), createdBy: coach(t) }).returning();
      await tx.insert(s.testDayMetrics).values(TESTS.map((x, sort) => ({ testDayId: row!.id, metricId: metrics.get(x.key)!, clubId, sort })));
      for (const p of t.players) {
        if (rand() < 0.1) continue; // war am Testtag nicht da
        const age = Math.min(20, Math.max(12, Number(day.date.slice(0, 4)) - p.birthYear));
        for (const x of TESTS) {
          const gain = x.at20 - x.at12;
          const level = x.at12 + (gain * (age - 12)) / 8 + gain * (0.5 * talent.get(p.id)! + 0.06 * round);
          for (let attempt = 1; attempt <= x.attempts; attempt++) {
            measurements.push({
              clubId, metricId: metrics.get(x.key)!, playerId: p.id, measuredAt: at, value: (level + gain * 0.06 * (rand() - 0.5)).toFixed(x.decimals),
              testDayId: row!.id, attempt, recordedBy: coach(t), recordedAt: at,
            });
          }
        }
      }
    }
  }
  await insertAll(s.measurements, measurements);
  await recordClosedRatings(tx, clubId);

  // ---------- Mitteilungen und Abstimmung ----------
  const u15 = byKey.get("u15")!;
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const announce = async (a: Omit<typeof s.announcements.$inferInsert, "clubId" | "clientId">, target: { teamId?: string; groupId?: string }) => {
    const [row] = await tx.insert(s.announcements).values({ clubId, clientId: crypto.randomUUID(), ...a }).returning();
    await tx.insert(s.announcementTargets).values({ announcementId: row!.id, clubId, ...target });
    return row!.id;
  };
  await announce({ authorUserId: h.people.chair, title: "Willkommen im Testverein", body: "Alle Personen, Orte und Ergebnisse sind erfunden. Probiert gern alles aus.", createdAt: ago(20) }, {});
  await announce({ authorUserId: h.people.chair, title: "Tagesordnung der nächsten Vorstandssitzung", body: "1. Eiszeiten\n2. Trainingslager\n3. Verschiedenes", createdAt: ago(6) }, { groupId: h.groups.board });
  const pollId = await announce({
    authorUserId: u15.lead ?? coach(u15), title: "Mannschaftsabend der U15", body: "Bitte stimmt ab, was wir machen.", createdAt: ago(3),
    pollQuestion: "Was machen wir beim Mannschaftsabend?", pollClosesAt: new Date(now.getTime() + 7 * 86_400_000),
  }, { teamId: u15.id });
  const options = await tx.insert(s.pollOptions).values(["Pizza und Film", "Kegeln", "Schlittenfahren"].map((label, sort) => ({ announcementId: pollId, label, sort }))).returning();
  const voters = u15.players.slice(0, 14);
  await tx.insert(s.pollBallots).values(voters.map((p) => ({ announcementId: pollId, voterKey: `p:${p.id}`, answeredByUserId: p.answeredBy, answeredAt: ago(2) })));
  await tx.insert(s.pollVotes).values(voters.map((p) => ({ optionId: pick(options).id, voterKey: `p:${p.id}` })));
  await insertAll(s.announcementReads, [...new Set(voters.map((p) => p.answeredBy))].map((userId) => ({ announcementId: pollId, userId, readAt: ago(2) })));

  // ---------- Umfrage der U20 (abgeschlossen) ----------
  const u20 = byKey.get("u20")!;
  const [survey] = await tx.insert(s.surveys).values({
    clubId, teamId: u20.id, title: "Rückmeldung zum Trainingsbetrieb", schedule: "once", timeLocal: "18:00", openHours: 72, startsOn: dateAt(-10), createdBy: coach(u20), createdAt: ago(11),
  }).returning();
  const [rating, wish] = await tx.insert(s.surveyQuestions).values([
    { surveyId: survey!.id, clubId, sort: 0, type: "scale", label: "Wie zufrieden bist du mit den Eiszeiten?", min: 1, max: 5, minLabel: "gar nicht", maxLabel: "sehr", required: true },
    { surveyId: survey!.id, clubId, sort: 1, type: "text", label: "Was sollen wir öfter üben?" },
  ]).returning();
  const opensAt = localToUtc(`${dateAt(-10)}T18:00`, tz);
  const [round] = await tx.insert(s.surveyRounds).values({ surveyId: survey!.id, clubId, opensAt, closesAt: new Date(opensAt.getTime() + 72 * 3600_000), remindedAt: opensAt }).returning();
  const answered = u20.players.slice(0, 17);
  await tx.insert(s.surveyResponses).values(answered.map((p) => ({ roundId: round!.id, clubId, playerId: p.id, answeredByUserId: p.answeredBy, answeredAt: new Date(opensAt.getTime() + between(1, 60) * 3600_000) })));
  await tx.insert(s.surveyAnswers).values(answered.flatMap((p, i) => [
    { roundId: round!.id, clubId, questionId: rating!.id, responsePlayerId: p.id, valueNum: String(between(2, 5)) },
    ...(i % 3 === 0 ? [{ roundId: round!.id, clubId, questionId: wish!.id, responsePlayerId: p.id, valueText: pick(["Schuss aus dem Lauf", "Überzahl", "Mehr Spielformen"]) }] : []),
  ]));

  // ---------- Trainingslager als Maßnahme ----------
  const camp = dateAt(40);
  const [measure] = await tx.insert(s.measures).values({ clubId, title: "Trainingslager U15 und U17", kind: "camp", startsOn: camp, endsOn: dateAt(43), location: "Sportheim Bergblick (erfunden)", createdBy: h.people.youth }).returning();
  const u17 = byKey.get("u17")!;
  await tx.insert(s.measureTeams).values([u15, u17].map((t) => ({ measureId: measure!.id, teamId: t.id })));
  await tx.insert(s.measureParticipants).values([
    ...[...u15.players.slice(0, 12), ...u17.players.slice(0, 10)].map((p) => {
      const r = rand();
      const status = r < 0.6 ? "confirmed" as const : r < 0.75 ? "declined" as const : "invited" as const;
      return { measureId: measure!.id, playerId: p.id, status, ...(status === "invited" ? {} : { answeredByUserId: p.answeredBy, answeredAt: ago(between(1, 5)) }) };
    }),
    { measureId: measure!.id, userId: coach(u15), function: "Leitung", status: "confirmed" as const, answeredByUserId: coach(u15), answeredAt: ago(5) },
    { measureId: measure!.id, userId: coach(u17), function: "Training", status: "confirmed" as const, answeredByUserId: coach(u17), answeredAt: ago(4) },
  ]);
  await tx.insert(s.measureEvents).values([
    { measureId: measure!.id, title: "Anreise", startsAt: localToUtc(`${camp}T10:00`, tz), endsAt: localToUtc(`${camp}T13:00`, tz), location: "Abfahrt an der Nordhalle" },
    { measureId: measure!.id, title: "Eistraining", startsAt: localToUtc(`${dateAt(41)}T09:00`, tz), endsAt: localToUtc(`${dateAt(41)}T11:00`, tz) },
  ]);
  await tx.insert(s.measureTasks).values([
    { measureId: measure!.id, title: "Unterkunft bestätigen", assigneeUserId: h.people.youth, dueOn: dateAt(-2), status: "done", doneAt: ago(2) },
    { measureId: measure!.id, title: "Bus anfragen", assigneeUserId: u15.lead, dueOn: dateAt(10), status: "in_progress" },
    { measureId: measure!.id, title: "Packliste verschicken", assigneeUserId: coach(u17), dueOn: dateAt(25) },
  ]);

  // ---------- Ausfälle und ein offener Antrag auf Teamwechsel ----------
  await tx.insert(s.availabilityNotices).values([u15, u17, byKey.get("h1")!].map((t) => {
    const p = pick(t.players);
    return { playerId: p.id, untilDate: dateAt(between(5, 16)), createdBy: p.answeredBy };
  }));
  const u13 = byKey.get("u13")!;
  await tx.insert(s.transferRequests).values({ playerId: pick(u13.players.filter((p) => p.position === "forward")).id, fromTeamId: u13.id, toTeamId: u15.id, requestedBy: coach(u13), note: "Trainiert schon regelmäßig mit.", createdAt: ago(4) });

  return { trainings, finishedGames: games.length, measurements: measurements.length };
}
