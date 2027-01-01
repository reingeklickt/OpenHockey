import { hashPassword } from "better-auth/crypto";
import { inArray, sql } from "drizzle-orm";
import { addDaysKeepLocalTime, ADULT_AGE, ageOn, localDate, localToUtc } from "@openhockey/shared";
import { createDb, type Db } from "./client";
import * as s from "./schema";
import { seedMetricTemplate } from "./metrics";
import { seedTestvereinHistory, type HistoryCounts } from "./seed-testverein-history";
import { fixtureOn, periodMinutesOf, seedTestvereinSeasons, type SeasonsCounts } from "./seed-testverein-seasons";

/**
 * Großer Testverein mit erfundenen Personen: drei Abteilungen (Herren, Frauen, Nachwuchs), zwölf Teams von der Laufschule
 * bis zur ersten Mannschaft, Vorstand mit Ämtern, Jugendleitung, Trainerstab je Team, Eltern, Hallen, Eiszeiten,
 * Trainings der nächsten drei Wochen, Ligaspiele mit Helferdiensten und einige Zusagen. Dazu der bisherige Saisonverlauf
 * (`seed-testverein-history.ts`): Anwesenheit, Ergebnisse, Statistik, Leistungstests, Mitteilungen und mehr. Vorsaison, ganzer
 * Spielplan, Vereinswechsel, Lizenzen und Trainingspläne kommen aus `seed-testverein-seasons.ts`.
 *
 * Alle Namen, Orte, Adressen und Gegner sind erfunden. Die Daten sind bei jedem Lauf gleich (fester Zufallsstartwert),
 * nur die Termine hängen am Tag des Anlegens, damit sie in der Zukunft liegen. Verweigert den Start in Produktion.
 * Läuft neben dem kleinen Dummy-Verein (`seed.ts`) und bricht ab, wenn es den Testverein schon gibt.
 */
export const TESTVEREIN_NAME = "EC Talsee Falken";
export const TESTVEREIN_DOMAIN = "testverein.test";
const TZ = "Europe/Berlin";
/** Wie der Standard von club_settings.parent_proxy_age_limit (der Seed setzt keinen eigenen Wert). */
const PARENT_PROXY_AGE = 16;
/** Wechselfrist: erfundener Zeitraum zum Ausprobieren, keine Vorgabe eines Verbands. */
const SEASON = { name: "2026/27", startDate: "2026-08-01", endDate: "2027-07-31", transferFrom: "2026-06-01", transferTo: "2026-08-31" } as const;
const PREVIOUS_SEASON = { name: "2025/26", startDate: "2025-08-01", endDate: "2026-07-31", transferFrom: "2025-06-01", transferTo: "2025-08-31" } as const;

type Position = "goalie" | "defense" | "forward";
type StaffRole = (typeof s.staffRoleEnum.enumValues)[number];

interface TeamDef {
  key: string;
  name: string;
  ageGroup: string;
  area: "Herren" | "Frauen" | "Nachwuchs";
  /** Torhüter, Verteidiger, Stürmer; `null` = ohne Positionen (Laufschule, U9 teilweise). */
  roster: [number, number, number] | { unassigned: number; goalies: number };
  /** Geburtsjahre des Kaders. */
  years: [number, number];
  female?: boolean;
  /** Mischteam: etwa jedes vierte Kind ein Mädchen. */
  mixed?: boolean;
  staff: { role: StaffRole; title: string }[];
  /** Wöchentliche Eiszeiten: [ISO-Wochentag, Beginn, Ende, Halle]. */
  ice: [number, string, string, VenueKey][];
  league?: string;
}
type VenueKey = "main" | "small" | "hall";

const COACH = { role: "head_coach", title: "Cheftrainer" } as const;
const CO = { role: "assistant_coach", title: "Co-Trainer" } as const;
const GOALIE_COACH = { role: "assistant_coach", title: "Torwarttrainer" } as const;
const LEAD = { role: "team_manager", title: "Mannschaftsleitung" } as const;
const CARE = { role: "caretaker", title: "Betreuung" } as const;

/** Aufbau nach einem typischen Eishockeyverein mit Herren-, Frauen- und Nachwuchsabteilung. */
const TEAMS: TeamDef[] = [
  { key: "h1", name: "Herren 1", ageGroup: "Herren", area: "Herren", roster: [3, 8, 13], years: [1990, 2006], staff: [COACH, CO, GOALIE_COACH, LEAD, CARE], ice: [[2, "20:00", "21:30", "main"], [4, "20:00", "21:30", "main"], [5, "19:30", "20:45", "main"]], league: "Landesliga" },
  { key: "h2", name: "Herren 2", ageGroup: "Herren", area: "Herren", roster: [2, 7, 11], years: [1986, 2006], staff: [COACH, LEAD, CARE], ice: [[1, "21:00", "22:15", "main"], [3, "21:30", "22:45", "main"]], league: "Bezirksliga" },
  { key: "f1", name: "Frauen 1", ageGroup: "Frauen", area: "Frauen", roster: [3, 7, 12], years: [1992, 2007], female: true, staff: [COACH, CO, LEAD, CARE], ice: [[2, "18:30", "20:00", "small"], [4, "18:30", "20:00", "small"], [6, "17:00", "18:15", "main"]], league: "Frauen-Bundesliga" },
  { key: "f1b", name: "Frauen 1b", ageGroup: "Frauen", area: "Frauen", roster: [2, 6, 10], years: [1988, 2009], female: true, staff: [COACH, LEAD], ice: [[3, "20:00", "21:15", "small"]], league: "Frauen-Landesliga" },
  { key: "girls", name: "Mädchen", ageGroup: "U16", area: "Frauen", roster: [2, 4, 8], years: [2011, 2015], female: true, staff: [COACH, CARE], ice: [[5, "17:00", "18:15", "small"]], league: "Mädchenliga" },
  { key: "u20", name: "U20", ageGroup: "U20", area: "Nachwuchs", roster: [3, 8, 13], years: [2007, 2009], mixed: true, staff: [COACH, CO, LEAD, CARE], ice: [[1, "19:00", "20:30", "main"], [3, "19:00", "20:30", "main"], [5, "18:15", "19:30", "main"]], league: "Junioren-Regionalliga" },
  { key: "u17", name: "U17", ageGroup: "U17", area: "Nachwuchs", roster: [3, 7, 12], years: [2010, 2011], mixed: true, staff: [COACH, CO, LEAD, CARE], ice: [[2, "17:15", "18:30", "main"], [4, "17:15", "18:30", "main"], [6, "10:00", "11:15", "main"]], league: "Jugend-Landesliga" },
  { key: "u15", name: "U15", ageGroup: "U15", area: "Nachwuchs", roster: [3, 8, 16], years: [2012, 2013], mixed: true, staff: [COACH, LEAD, CARE, CARE, CARE], ice: [[1, "17:00", "18:15", "main"], [3, "17:00", "18:15", "main"], [5, "16:00", "17:00", "small"]], league: "Schüler-Landesliga" },
  { key: "u13", name: "U13", ageGroup: "U13", area: "Nachwuchs", roster: [2, 7, 11], years: [2014, 2015], mixed: true, staff: [COACH, CO, LEAD, CARE], ice: [[2, "16:00", "17:15", "small"], [4, "16:00", "17:15", "small"], [6, "11:30", "12:45", "main"]], league: "Knaben-Liga" },
  { key: "u11", name: "U11", ageGroup: "U11", area: "Nachwuchs", roster: [2, 6, 10], years: [2016, 2017], mixed: true, staff: [COACH, CO, CARE], ice: [[1, "16:00", "17:00", "small"], [3, "16:00", "17:00", "small"], [6, "09:00", "10:00", "small"]], league: "Kleinschüler-Spielrunde" },
  { key: "u9", name: "U9", ageGroup: "U9", area: "Nachwuchs", roster: { unassigned: 14, goalies: 2 }, years: [2018, 2019], mixed: true, staff: [COACH, CO, CARE], ice: [[2, "15:00", "16:00", "small"], [6, "10:00", "11:00", "small"]] },
  { key: "ls", name: "Laufschule", ageGroup: "Laufschule", area: "Nachwuchs", roster: { unassigned: 14, goalies: 0 }, years: [2019, 2021], mixed: true, staff: [{ role: "head_coach", title: "Laufschulleitung" }, { role: "assistant_coach", title: "Laufschultrainer" }, CARE], ice: [[6, "08:00", "09:00", "small"]] },
];

const MALE = ["Alexander", "Ben", "Christian", "Daniel", "Elias", "Felix", "Florian", "Jan", "Jonas", "Julian", "Kai", "Leon", "Lukas", "Luca", "Maximilian", "Moritz", "Nico", "Niklas", "Noah", "Oliver", "Paul", "Philipp", "Robin", "Samuel", "Sebastian", "Simon", "Stefan", "Theo", "Tim", "Tobias", "Valentin", "Vincent", "Yannik", "Anton", "Emil", "Finn", "Henry", "Jakob", "Linus", "Malte", "Mats", "Ole", "Raphael", "Till", "Matthias", "Markus", "Thomas", "Andreas", "Michael", "Martin", "Frank", "Jens", "Dirk", "Sven", "Carsten", "Ralf"];
const FEMALE = ["Anna", "Carla", "Clara", "Emilia", "Emma", "Ella", "Greta", "Hanna", "Ida", "Isabel", "Johanna", "Julia", "Lara", "Lea", "Lena", "Lina", "Luisa", "Mara", "Marie", "Mia", "Nele", "Paula", "Pia", "Romy", "Sara", "Sophie", "Tilda", "Vanessa", "Zoe", "Alina", "Charlotte", "Frieda", "Jule", "Katharina", "Leonie", "Nora", "Ronja", "Svenja", "Andrea", "Claudia", "Katrin", "Nicole", "Sabine", "Sandra", "Silke", "Stefanie", "Tanja", "Petra"];
const LAST = ["Albrecht", "Bauer", "Beck", "Berger", "Brandt", "Dietrich", "Engel", "Fischer", "Frank", "Fuchs", "Graf", "Hahn", "Hartmann", "Heinrich", "Herrmann", "Hofmann", "Huber", "Jäger", "Kaiser", "Keller", "Klein", "Koch", "König", "Krause", "Krüger", "Kuhn", "Lang", "Lehmann", "Lorenz", "Ludwig", "Maier", "Martin", "Meyer", "Möller", "Neumann", "Otto", "Peters", "Pohl", "Richter", "Roth", "Sauer", "Schäfer", "Schmid", "Schreiber", "Schröder", "Schulz", "Schuster", "Seidel", "Sommer", "Stein", "Vogel", "Wagner", "Walter", "Weber", "Weiß", "Werner", "Winkler", "Wolf", "Zimmermann", "Arnold", "Böhm", "Brunner", "Ebert", "Friedrich", "Haas", "Jung", "Kraft", "Lindner", "Marx", "Nowak", "Pfeiffer", "Ritter", "Simon", "Thiel", "Ullrich", "Voigt", "Wendt", "Ziegler"];
const OPPONENTS = ["EHC Musterberg", "ESV Beispielhausen", "EC Nebelfeld", "SC Wolkenstadt", "ERC Sternhain", "EV Talbrunn", "EHC Mondsee-Nord", "ESC Kieselbach"];

/** Kleiner, fester Zufallsgenerator (mulberry32): gleiche Daten bei jedem Lauf. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ascii = (x: string) =>
  x.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export interface TestvereinResult {
  clubId: string;
  teams: Record<string, string>;
  counts: { users: number; players: number; events: number; games: number } & HistoryCounts & SeasonsCounts;
}

export async function seedTestverein(db: Db): Promise<TestvereinResult> {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_SEED !== "1") {
    throw new Error("Seed ist in Produktion gesperrt (nur erfundene Testdaten).");
  }
  const existing = await db.select({ id: s.clubs.id }).from(s.clubs).where(sql`lower(${s.clubs.name}) = lower(${TESTVEREIN_NAME})`);
  if (existing.length) throw new Error(`Den Testverein „${TESTVEREIN_NAME}“ gibt es schon (ID ${existing[0]!.id}). Nichts angelegt.`);

  const rand = rng(20262027);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pw = await hashPassword("dummy-passwort");

  return db.transaction(async (tx) => {
    // ---------- Konten ----------
    const usedEmails = new Set<string>();
    let userCount = 0;
    const user = async (name: string, email?: string) => {
      let mail = email ?? `${ascii(name).replace(/-/g, ".")}@${TESTVEREIN_DOMAIN}`;
      for (let n = 2; usedEmails.has(mail); n++) mail = mail.replace(/(\d*)@/, `${n}@`);
      usedEmails.add(mail);
      const [u] = await tx.insert(s.users).values({ name, email: mail, emailVerified: true }).returning();
      await tx.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: pw });
      userCount++;
      return u!;
    };
    const adultName = (female = rand() < 0.4) => `${pick(female ? FEMALE : MALE)} ${pick(LAST)}`;

    // ---------- Verein, Saison, Abteilungen ----------
    const [club] = await tx.insert(s.clubs).values({ name: TESTVEREIN_NAME, timezone: TZ }).returning();
    const clubId = club!.id;
    await tx.insert(s.clubSettings).values({
      clubId, color: "#1D5C8C", accentColors: ["#FFFFFF", "#D9A21B"], formerReviewMonths: 24,
      consentText: "Ich bin einverstanden, dass der Verein Fotos vom Training und von Spielen auf der Vereinsseite zeigt (Testtext).",
      consentVersion: 1,
    });
    await seedMetricTemplate(tx, clubId);
    const [season] = await tx.insert(s.seasons).values({ clubId, ...SEASON }).returning();
    const areaRows = await tx.insert(s.areas).values([
      { clubId, name: "Herren", sort: 1 }, { clubId, name: "Frauen", sort: 2 }, { clubId, name: "Nachwuchs", sort: 3 },
    ]).returning();
    const areaId = Object.fromEntries(areaRows.map((a) => [a.name, a.id])) as Record<TeamDef["area"], string>;

    // ---------- Hallen ----------
    const venueRows = await tx.insert(s.venues).values([
      { clubId, name: "Nordhalle", kind: "ice", address: "Am Eisweiher 1, 00000 Talsee (erfunden)" },
      { clubId, name: "Südhalle", kind: "ice", address: "Am Eisweiher 3, 00000 Talsee (erfunden)" },
      { clubId, name: "Sporthalle Schulzentrum", kind: "hall", address: "Schulweg 8, 00000 Talsee (erfunden)" },
    ]).returning();
    const venue: Record<VenueKey, (typeof venueRows)[number]> = { main: venueRows[0]!, small: venueRows[1]!, hall: venueRows[2]! };

    // ---------- Teams ----------
    const teamRows = await tx.insert(s.teams).values(
      TEAMS.map((t) => ({ clubId, seasonId: season!.id, name: t.name, ageGroup: t.ageGroup, areaId: areaId[t.area] })),
    ).returning();
    const teamId: Record<string, string> = Object.fromEntries(TEAMS.map((t, i) => [t.key, teamRows[i]!.id]));

    // ---------- Vorstand und Ämter (feste Logins für die wichtigsten Rollen) ----------
    const chair = await user("Martina Seefeld", `vorsitz@${TESTVEREIN_DOMAIN}`);
    const finance = await user("Rainer Kluge", `finanzen@${TESTVEREIN_DOMAIN}`);
    const sport = await user("Sabine Eckhardt", `kader@${TESTVEREIN_DOMAIN}`);
    const admin = await user("Alexander Vogt", `admin@${TESTVEREIN_DOMAIN}`);
    const youth = await user("Jana Wiesner", `jugend@${TESTVEREIN_DOMAIN}`);
    const youthDeputy = await user("Holger Brandl", `jugend2@${TESTVEREIN_DOMAIN}`);
    const media = await user("Lisa Kranich", `medien@${TESTVEREIN_DOMAIN}`);
    await tx.insert(s.clubRoles).values([
      { userId: admin.id, clubId, role: "admin" },
      { userId: chair.id, clubId, role: "admin" },
      { userId: sport.id, clubId, role: "squad_manager" },
    ]);

    const since = new Date(`${SEASON.startDate}T00:00:00Z`);
    const group = async (g: { name: string; description: string; visibility: "group" | "team" | "club"; areaId?: string; teamId?: string; sort: number },
      fns: string[], members: [string, number][], grants: { fn?: number; action: string }[]) => {
      const [row] = await tx.insert(s.groups).values({ clubId, ...g }).returning();
      const fnRows = fns.length
        ? await tx.insert(s.groupFunctions).values(fns.map((name, i) => ({ groupId: row!.id, name, sort: i }))).returning()
        : [];
      if (members.length) {
        await tx.insert(s.groupMembers).values(members.map(([userId, fn]) => ({ groupId: row!.id, userId, functionId: fnRows[fn]?.id ?? null, validFrom: since })));
      }
      if (grants.length) {
        await tx.insert(s.groupGrants).values(grants.map((x) => ({ groupId: row!.id, functionId: x.fn === undefined ? null : fnRows[x.fn]!.id, action: x.action })));
      }
      return row!;
    };
    const board = await group(
      { name: "Vorstand", description: "Geschäftsführender Vorstand des Vereins", visibility: "club", sort: 1 },
      ["Vorsitz", "Finanzen", "Spielbetrieb und Passwesen", "Verwaltung", "Jugend und Nachwuchs"],
      [[chair.id, 0], [finance.id, 1], [sport.id, 2], [admin.id, 3], [youth.id, 4]],
      [{ action: "announcement:send" }, { action: "contacts:view" }],
    );
    await group(
      { name: "Öffentlichkeitsarbeit", description: "Vereinsseite und soziale Medien", visibility: "club", sort: 2 },
      ["Social Media"], [[media.id, 0]], [{ action: "announcement:send" }, { action: "event:view" }],
    );
    await group(
      { name: "Jugendleitung", description: "Leitung der Nachwuchsabteilung", visibility: "club", areaId: areaId.Nachwuchs, sort: 3 },
      ["Jugendleitung", "Stellvertretung"], [[youth.id, 0], [youthDeputy.id, 1]],
      ["team:view", "event:view", "player:view", "rsvp:view_names", "contacts:view", "announcement:send", "attendance:view"].map((action) => ({ action })),
    );

    // ---------- Trainerstab ----------
    const coachesByTeam: Record<string, string[]> = {};
    const staffRows: { userId: string; teamId: string; role: StaffRole; title: string; validFrom: Date }[] = [];
    let ownTrainerU15 = false;
    let ownLeadU15 = false;
    for (const t of TEAMS) {
      coachesByTeam[t.key] = [];
      for (const st of t.staff) {
        let email: string | undefined;
        if (t.key === "u15" && st.role === "head_coach" && !ownTrainerU15) { email = `trainer@${TESTVEREIN_DOMAIN}`; ownTrainerU15 = true; }
        if (t.key === "u15" && st.role === "team_manager" && !ownLeadU15) { email = `manager@${TESTVEREIN_DOMAIN}`; ownLeadU15 = true; }
        const u = await user(adultName(t.female ? rand() < 0.6 : undefined), email);
        staffRows.push({ userId: u.id, teamId: teamId[t.key]!, role: st.role, title: st.title, validFrom: since });
        if (st.role === "head_coach" || st.role === "assistant_coach") coachesByTeam[t.key]!.push(u.id);
      }
    }
    // Wie im echten Vereinsleben: der U9-Cheftrainer hilft auch in der Laufschule, der U20-Co-Trainer trainiert die Herren 2 mit.
    staffRows.push({ userId: coachesByTeam.u9![0]!, teamId: teamId.ls!, role: "assistant_coach", title: "Laufschultrainer", validFrom: since });
    staffRows.push({ userId: coachesByTeam.u20![1]!, teamId: teamId.h2!, role: "assistant_coach", title: "Co-Trainer", validFrom: since });
    await tx.insert(s.staffAssignments).values(staffRows);

    // ---------- Spieler, Familien, Kader ----------
    interface P { first: string; last: string; birth: string; female: boolean; team: string; position: Position | null }
    const plan: P[] = [];
    for (const t of TEAMS) {
      const positions: (Position | null)[] = Array.isArray(t.roster)
        ? [...Array(t.roster[0]).fill("goalie"), ...Array(t.roster[1]).fill("defense"), ...Array(t.roster[2]).fill("forward")]
        : [...Array(t.roster.goalies).fill("goalie"), ...Array(t.roster.unassigned).fill(null)];
      for (const position of positions) {
        const female = t.female ? true : t.mixed ? rand() < 0.25 : false;
        const year = t.years[0] + Math.floor(rand() * (t.years[1] - t.years[0] + 1));
        const month = 1 + Math.floor(rand() * 12);
        const day = 1 + Math.floor(rand() * 28);
        plan.push({
          first: pick(female ? FEMALE : MALE), last: pick(LAST), female, team: t.key, position,
          birth: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        });
      }
    }
    // Wer antwortet für wen: Eltern handeln nur bis zur Altersgrenze des Vereins (Standard 16, club_settings), ab dann
    // braucht der Spieler ein eigenes Konto (QA 20.12.: sonst hatten die 16- und 17-Jährigen niemanden, der zusagen kann).
    const now = new Date();
    const withParent = (p: P) => ageOn(new Date(`${p.birth}T00:00:00Z`), now) < PARENT_PROXY_AGE;
    // Geschwister: jedes neunte Nachwuchskind bekommt den Nachnamen eines Kindes aus einem anderen Team (gleiche Familie),
    // beide noch im Elternalter und mit verschiedenen Vornamen.
    const siblingOf = new Map<number, number>();
    plan.forEach((p, i) => {
      if (!withParent(p) || i % 9 !== 8) return;
      const j = plan.findIndex((q, k) => k < i && withParent(q) && q.team !== p.team && q.first !== p.first && !siblingOf.has(k) && ![...siblingOf.values()].includes(k));
      if (j >= 0) { p.last = plan[j]!.last; siblingOf.set(i, j); }
    });

    const playerRows = await tx.insert(s.players).values(plan.map((p) => ({
      clubId, firstName: p.first, lastName: p.last, birthDate: p.birth, position: p.position,
      shoots: p.position && p.position !== "goalie" ? (rand() < 0.6 ? "left" as const : "right" as const) : null,
    }))).returning();

    await tx.insert(s.teamMemberships).values(playerRows.map((p, i) => ({ playerId: p.id, teamId: teamId[plan[i]!.team]!, validFrom: since, kind: "primary" as const })));
    // Rückennummern je Team, eindeutig im Team (Torhüter 1, 30–35).
    const numbers: { teamId: string; playerId: string; number: number }[] = [];
    for (const t of TEAMS) {
      const used = new Set<number>();
      let goalieNo = 1;
      playerRows.forEach((p, i) => {
        if (plan[i]!.team !== t.key) return;
        let n: number;
        if (plan[i]!.position === "goalie") { n = goalieNo === 1 ? 1 : 29 + goalieNo; goalieNo++; }
        else { do { n = 2 + Math.floor(rand() * 97); } while (used.has(n) || n === 1 || (n >= 30 && n <= 35)); }
        used.add(n);
        numbers.push({ teamId: teamId[t.key]!, playerId: p.id, number: n });
      });
    }
    await tx.insert(s.playerNumbers).values(numbers);

    // Zweitteams: die besten U17-Spieler spielen auch U20 (nur nominierte Termine), Frauen 1b hilft in Frauen 1 aus,
    // Mädchen aus U13/U15 spielen zusätzlich im Mädchenteam (alle Termine).
    const idxOf = (team: string, pred: (p: P) => boolean = () => true, n = 99) =>
      plan.map((p, i) => [p, i] as const).filter(([p]) => p.team === team && pred(p)).slice(0, n).map(([, i]) => i);
    const secondary = [
      ...idxOf("u17", (p) => p.position !== "goalie", 4).map((i) => ({ i, team: "u20", scope: "nominated" as const })),
      ...idxOf("f1b", (p) => p.position === "forward", 3).map((i) => ({ i, team: "f1", scope: "nominated" as const })),
      ...[...idxOf("u15", (p) => p.female), ...idxOf("u13", (p) => p.female)].slice(0, 5).map((i) => ({ i, team: "girls", scope: "all" as const })),
    ];
    if (secondary.length) {
      await tx.insert(s.teamMemberships).values(secondary.map((x) => ({
        playerId: playerRows[x.i]!.id, teamId: teamId[x.team]!, validFrom: since, kind: "secondary" as const, eventsScope: x.scope,
      })));
    }

    // Teilgruppe „Torhüter“ in jedem Team mit Torhütern.
    for (const t of TEAMS) {
      const goalies = idxOf(t.key, (p) => p.position === "goalie");
      if (!goalies.length) continue;
      const [sg] = await tx.insert(s.teamSubgroups).values({ clubId, teamId: teamId[t.key]!, name: "Torhüter", sort: 1 }).returning();
      await tx.insert(s.teamSubgroupMembers).values(goalies.map((i) => ({ subgroupId: sg!.id, playerId: playerRows[i]!.id })));
    }

    // Spielerkonten ab der Altersgrenze; Eltern für alle darunter (Geschwister teilen sich ein Elternteil).
    // Feste Logins: spieler@ (Herren 1), spielerin@ (Frauen 1), eltern@ (zwei Kinder in zwei Teams).
    const answerer = new Map<string, string>(); // playerId -> userId, der zusagt
    const parentOfIndex = new Map<number, string>();
    const fixedParentFor = siblingOf.values().next().value; // älteres Kind des ersten Geschwisterpaars
    let fixedH1 = false;
    let fixedF1 = false;
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i]!;
      const pl = playerRows[i]!;
      if (!withParent(p)) {
        let email: string | undefined;
        if (p.team === "h1" && !fixedH1) { email = `spieler@${TESTVEREIN_DOMAIN}`; fixedH1 = true; }
        if (p.team === "f1" && !fixedF1) { email = `spielerin@${TESTVEREIN_DOMAIN}`; fixedF1 = true; }
        const u = await user(`${p.first} ${p.last}`, email);
        await tx.update(s.players).set({ userId: u.id }).where(sql`${s.players.id} = ${pl.id}`);
        answerer.set(pl.id, u.id);
        // QA 21.12.: auch 16- und 17-Jährige haben Eltern. Die handeln nicht mehr stellvertretend (Altersgrenze), aber ohne
        // ihre Zustimmung gilt keine Einwilligung für Gesundheit, Wellness oder Video (Minderjährige brauchen ein Elternteil).
        if (ageOn(new Date(`${p.birth}T00:00:00Z`), now) < ADULT_AGE) {
          const parent = await user(`${pick(rand() < 0.6 ? FEMALE : MALE)} ${p.last}`);
          await tx.insert(s.parentPlayerLinks).values({ parentUserId: parent.id, playerId: pl.id, validFrom: since });
        }
        continue;
      }
      const sib = siblingOf.get(i);
      let parentId = sib !== undefined ? parentOfIndex.get(sib) : undefined;
      if (!parentId) {
        // QA 21.12.: Elternteil heißt nie wie eines der eigenen Kinder (eltern@ hieß „Paula Ziegler“ wie die Tochter).
        const kids = new Set([p.first, ...[...siblingOf].filter(([, older]) => older === i).map(([younger]) => plan[younger]!.first)]);
        let first = pick(rand() < 0.6 ? FEMALE : MALE);
        while (kids.has(first)) first = pick(rand() < 0.6 ? FEMALE : MALE);
        const u = await user(`${first} ${p.last}`, i === fixedParentFor ? `eltern@${TESTVEREIN_DOMAIN}` : undefined);
        parentId = u.id;
      }
      parentOfIndex.set(i, parentId);
      await tx.insert(s.parentPlayerLinks).values({ parentUserId: parentId, playerId: pl.id, validFrom: since });
      answerer.set(pl.id, parentId);
    }

    // ---------- Eiszeiten und Trainings der nächsten drei Wochen ----------
    const today = localDate(new Date(), TZ);
    const slotRows: (typeof s.iceSlots.$inferInsert)[] = [];
    for (const t of TEAMS) {
      for (const [weekday, from, to, v] of t.ice) {
        slotRows.push({ venueId: venue[v].id, teamId: teamId[t.key]!, weekday, startsAt: from, endsAt: to, validFrom: SEASON.startDate, validTo: SEASON.endDate });
      }
    }
    await tx.insert(s.iceSlots).values(slotRows);

    const startOfToday = localToUtc(`${today}T00:00`, TZ);
    const events: (typeof s.events.$inferInsert)[] = [];
    const seriesByTeam: Record<string, string[]> = {};
    const isoWeekday = (d: Date) => { const w = new Date(`${localDate(d, TZ)}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
    const creator = (key: string) => coachesByTeam[key]![0]!;
    for (const t of TEAMS) {
      // Athletik mittwochs nacheinander in derselben Halle.
      const athleticsAt: Record<string, [number, string, string]> = { u17: [3, "16:00", "17:00"], f1: [3, "17:00", "18:00"], h1: [3, "18:00", "19:00"] };
      const athletics = athleticsAt[t.key] ?? null;
      const series = [...t.ice.map(() => crypto.randomUUID()), crypto.randomUUID()];
      seriesByTeam[t.key] = series;
      for (let d = 1; d <= 21; d++) {
        const day = addDaysKeepLocalTime(startOfToday, d, TZ);
        const date = localDate(day, TZ);
        if (isTrainingFreeDay(date)) continue; // QA 21.12.: kein Training an Heiligabend, Feiertagen und Silvester
        const wd = isoWeekday(day);
        t.ice.forEach(([weekday, from, to, v], k) => {
          if (weekday !== wd) return;
          events.push({ teamId: teamId[t.key]!, type: "training", startsAt: localToUtc(`${date}T${from}`, TZ), endsAt: localToUtc(`${date}T${to}`, TZ), location: venue[v].name, venueId: venue[v].id, seriesId: series[k], createdBy: creator(t.key) });
        });
        if (athletics && athletics[0] === wd && !t.ice.some(([w]) => w === wd)) {
          events.push({ teamId: teamId[t.key]!, type: "training", startsAt: localToUtc(`${date}T${athletics[1]}`, TZ), endsAt: localToUtc(`${date}T${athletics[2]}`, TZ), location: venue.hall.name, venueId: venue.hall.id, seriesId: series.at(-1), note: "Athletiktraining", createdBy: creator(t.key) });
        }
      }
    }

    // ---------- Wettbewerbe und Spiele (an den nächsten drei Wochenenden) ----------
    interface G { team: string; date: string; time: string; home: boolean; opponent: string; venue: VenueKey }
    const gamesPlan: G[] = [];
    const weekends: string[] = [];
    for (let d = 1; d <= 21 && weekends.length < 3; d++) {
      const day = addDaysKeepLocalTime(startOfToday, d, TZ);
      if (isoWeekday(day) === 6) weekends.push(localDate(day, TZ));
    }
    const nextDay = (date: string) => localDate(addDaysKeepLocalTime(localToUtc(`${date}T12:00`, TZ), 1, TZ), TZ);
    TEAMS.filter((t) => t.league).forEach((t, ti) => {
      weekends.forEach((sat) => gamesPlan.push({ team: t.key, ...fixtureOn(SEASON, t.key, ti, sat, OPPONENTS) }));
    });
    const gameEventIdx: number[] = [];
    for (const g of gamesPlan) {
      const start = localToUtc(`${g.date}T${g.time}`, TZ);
      gameEventIdx.push(events.length);
      events.push({
        teamId: teamId[g.team]!, type: "game", startsAt: start, endsAt: new Date(start.getTime() + 150 * 60_000),
        location: g.home ? venue[g.venue].name : `Auswärts bei ${g.opponent}`, venueId: g.home ? venue[g.venue].id : null,
        note: g.home ? "Treffpunkt 60 Minuten vor Spielbeginn in der Kabine." : "Abfahrt an der Nordhalle, Fahrgemeinschaften bitte eintragen.",
        createdBy: creator(g.team),
      });
    }
    // Turnier der U9 am zweiten Wochenende (mehrere Spiele an einem Termin), sonntags früh in der Südhalle.
    if (weekends[1]) {
      const start = localToUtc(`${nextDay(weekends[1])}T08:00`, TZ);
      gameEventIdx.push(events.length);
      events.push({ teamId: teamId.u9!, type: "tournament", startsAt: start, endsAt: new Date(start.getTime() + 6 * 3600_000), location: venue.small.name, venueId: venue.small.id, note: "Heimturnier mit vier Mannschaften", createdBy: creator("u9") });
    }
    const eventRows = events.length ? await tx.insert(s.events).values(events).returning() : [];

    const compRows = await tx.insert(s.competitions).values(
      TEAMS.filter((t) => t.league).map((t) => ({ clubId, teamId: teamId[t.key]!, seasonId: season!.id, name: `${t.league} ${SEASON.name}`, kind: "league" })),
    ).returning();
    const compByTeam = new Map(compRows.map((c) => [c.teamId, c.id]));
    const [cupComp] = await tx.insert(s.competitions).values({ clubId, teamId: teamId.u9!, seasonId: season!.id, name: "Heimturnier U9", kind: "tournament" }).returning();
    const gameRows: (typeof s.games.$inferInsert)[] = gamesPlan.map((g, k) => {
      const ev = eventRows[gameEventIdx[k]!]!;
      return { clubId, eventId: ev.id, teamId: ev.teamId, competitionId: compByTeam.get(ev.teamId) ?? null, opponent: g.opponent, home: g.home, periodMinutes: periodMinutesOf(g.team), createdBy: creator(g.team) };
    });
    const tournament = weekends[1] ? eventRows[gameEventIdx.at(-1)!] : undefined;
    if (tournament) {
      ["EHC Musterberg", "EC Nebelfeld", "SC Wolkenstadt"].forEach((opponent, k) => {
        gameRows.push({ clubId, eventId: tournament.id, teamId: tournament.teamId, competitionId: cupComp!.id, opponent, home: null, startsAt: new Date(tournament.startsAt.getTime() + k * 100 * 60_000), periods: 2, periodMinutes: 12, createdBy: creator("u9") });
      });
    }
    if (gameRows.length) await tx.insert(s.games).values(gameRows);

    // Helferdienste bei Heimspielen: Kampfgericht, Kasse, Kiosk.
    const homeEvents = gamesPlan.map((g, k) => (g.home ? eventRows[gameEventIdx[k]!]! : null)).filter((e) => e !== null);
    const tasks: (typeof s.helperTasks.$inferInsert)[] = [];
    for (const ev of homeEvents) {
      const key = TEAMS.find((t) => teamId[t.key] === ev.teamId)!.key;
      tasks.push(
        { eventId: ev.id, kind: "Kampfgericht", slots: 2, createdBy: creator(key) },
        { eventId: ev.id, kind: "Kasse", slots: 1, createdBy: creator(key) },
        { eventId: ev.id, kind: "Kiosk", slots: 2, note: "Kuchenspenden gern gesehen", createdBy: creator(key) },
      );
    }
    if (tasks.length) await tx.insert(s.helperTasks).values(tasks);

    // Zusagen: für den jeweils nächsten Termin jedes Teams haben rund zwei Drittel geantwortet.
    const rsvps: (typeof s.rsvps.$inferInsert)[] = [];
    for (const t of TEAMS) {
      const next = eventRows.filter((e) => e.teamId === teamId[t.key]).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
      if (!next) continue;
      idxOf(t.key).forEach((i) => {
        const r = rand();
        if (r > 0.68) return;
        const pid = playerRows[i]!.id;
        rsvps.push({ eventId: next.id, playerId: pid, status: r < 0.55 ? "yes" : r < 0.62 ? "maybe" : "no", answeredByUserId: answerer.get(pid)! });
      });
    }
    if (rsvps.length) await tx.insert(s.rsvps).values(rsvps);

    // ---------- Bisheriger Saisonverlauf (eigener Zufallsstart: ändert an den Daten oben nichts) ----------
    const iceVenues = { main: { id: venue.main.id, name: venue.main.name }, small: { id: venue.small.id, name: venue.small.name } };
    const teamsForSeed = TEAMS.map((t) => ({
      key: t.key, id: teamId[t.key]!, name: t.name, league: !!t.league, coaches: coachesByTeam[t.key]!,
      lead: staffRows.find((r) => r.teamId === teamId[t.key] && r.role === "team_manager")?.userId ?? null,
      ice: t.ice.map(([weekday, from, to, v]) => ({ weekday, from, to, venue: venue[v] })),
      players: idxOf(t.key).map((i) => ({ id: playerRows[i]!.id, birthYear: Number(plan[i]!.birth.slice(0, 4)), position: plan[i]!.position, answeredBy: answerer.get(playerRows[i]!.id)! })),
      ageGroup: t.ageGroup, areaId: areaId[t.area], years: t.years, leagueName: t.league ?? null, series: seriesByTeam[t.key]!,
    }));
    const history = await seedTestvereinHistory(tx, {
      clubId, timezone: TZ, seasonStart: SEASON.startDate, now, rand: rng(20270101), opponents: OPPONENTS, isFreeDay: isTrainingFreeDay,
      venues: iceVenues, people: { chair: chair.id, squad: sport.id, youth: youth.id }, groups: { board: board.id }, teams: teamsForSeed,
    });

    // ---------- Vorsaison, ganzer Spielplan, Vereinswechsel, Lizenzen, Trainingspläne (wieder eigener Zufallsstart) ----------
    const nameRand = rng(20252026);
    const numberOf = new Map(numbers.map((n) => [n.playerId, n.number]));
    const knownUsers = new Set((await tx.select({ id: s.users.id }).from(s.users).where(inArray(s.users.email, ["eltern", "spieler", "spielerin"].map((x) => `${x}@${TESTVEREIN_DOMAIN}`)))).map((u) => u.id));
    const seasons = await seedTestvereinSeasons(tx, {
      clubId, timezone: TZ, now, rand: rng(20250801), season: { ...SEASON, id: season!.id }, previous: PREVIOUS_SEASON, teams: teamsForSeed, staff: staffRows, opponents: OPPONENTS, venues: iceVenues,
      players: playerRows.map((p, i) => ({ id: p.id, team: plan[i]!.team, birthYear: Number(plan[i]!.birth.slice(0, 4)), female: plan[i]!.female, number: numberOf.get(p.id)!, answeredBy: answerer.get(p.id)! })),
      known: playerRows.filter((p) => knownUsers.has(answerer.get(p.id)!)).map((p) => p.id), people: { youth: youth.id, squad: sport.id }, isFreeDay: isTrainingFreeDay,
      name: (female) => [female ? FEMALE : MALE, LAST].map((xs) => xs[Math.floor(nameRand() * xs.length)]!) as [string, string],
    });

    await tx.insert(s.auditLog).values({ clubId, actorId: null, action: "club:create", subject: { name: TESTVEREIN_NAME, seed: "testverein" } });
    return { clubId, teams: teamId, counts: { users: userCount, players: playerRows.length + seasons.transfersOut, events: eventRows.length, games: gameRows.length, ...history, ...seasons } };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { db, pool } = createDb();
  seedTestverein(db)
    .then((r) => {
      console.log(`Testverein „${TESTVEREIN_NAME}“ angelegt: ${r.counts.players} Athleten, ${r.counts.users} Konten, ${r.counts.events} Termine, ${r.counts.games} Spiele, dazu ${r.counts.trainings} vergangene Trainings, ${r.counts.finishedGames} beendete Spiele und ${r.counts.measurements} Testwerte.`);
      console.log(`Zwei Saisons: ${r.counts.seasonGames} weitere Spiele und ${r.counts.seasonTrainings} weitere Trainings, ${r.counts.duties} Dienste, ${r.counts.transfersIn} Zugänge und ${r.counts.transfersOut} Abgänge, ${r.counts.licensedStaff} Personen mit Lizenz, ${r.counts.plans} Trainingspläne und ${r.counts.individualPlans} individuelle.`);
      console.log(`Logins (Passwort dummy-passwort): admin@, vorsitz@, kader@, jugend@, trainer@ (U15), manager@ (U15), eltern@, spieler@, spielerin@ … @${TESTVEREIN_DOMAIN}`);
      return pool.end();
    })
    .catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; return pool.end(); });
}

/** Ostersonntag (gregorianisch, Algorithmus nach Meeus/Jones/Butcher) als JJJJ-MM-TT. */
function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Testverein: bundesweite Feiertage plus Heiligabend und Silvester sind trainingsfrei (nur Seed, kein Vereinskalender). */
export function isTrainingFreeDay(date: string): boolean {
  const year = Number(date.slice(0, 4));
  if (["01-01", "05-01", "10-03", "12-24", "12-25", "12-26", "12-31"].includes(date.slice(5))) return true;
  const easter = new Date(`${easterSunday(year)}T12:00:00Z`).getTime();
  return [-2, 1, 39, 50].some((off) => new Date(easter + off * 86_400_000).toISOString().slice(0, 10) === date);
}
