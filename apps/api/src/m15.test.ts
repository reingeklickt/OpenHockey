import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { anonymizePlayer } from "./privacy.controller";

const DB = "openhockey_m15_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "patch" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
async function event(teamId: string, startsAt: Date, type: "training" | "game" | "tournament" = "game") {
  const [e] = await db.insert(s.events).values({ teamId, type, startsAt, endsAt: new Date(startsAt.getTime() + 2 * 3600_000), location: "Eishalle" }).returning();
  return e!.id;
}

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const [u] = await db.insert(s.users).values({ name: "Bea Betreuer", email: "betreuer@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  await db.insert(s.staffAssignments).values({ userId: u!.id, teamId: ids.u11, role: "caretaker" });
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("M15 Teil A: Wettbewerbe", () => {
  it("Trainer legt an und archiviert; Betreuer, Eltern und fremdes Team nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const c = (await send(coach, "post", `/teams/${ids.u11}/competitions`, { name: "Landesliga U11", kind: "league" }).expect(201)).body;
    expect(c).toMatchObject({ name: "Landesliga U11", kind: "league", archived: false });
    const [row] = await db.select().from(s.competitions).where(eq(s.competitions.id, c.id));
    const [team] = await db.select().from(s.teams).where(eq(s.teams.id, ids.u11));
    expect(row!.seasonId).toBe(team!.seasonId);
    await send(coach, "post", `/teams/${ids.u11}/competitions`, { name: "X", kind: "bundesliga" }).expect(400);
    await send(coach, "post", `/teams/${ids.u13}/competitions`, { name: "Fremd", kind: "cup" }).expect(403);
    const care = await login("betreuer@dummy.test");
    await care.get(`/teams/${ids.u11}/competitions`).expect(403);
    const parent = await login("eltern@dummy.test");
    await parent.get(`/teams/${ids.u11}/competitions`).expect(403);
    expect((await send(coach, "patch", `/competitions/${c.id}`, { archived: true }).expect(200)).body.archived).toBe(true);
    const list = (await coach.get(`/teams/${ids.u11}/competitions`).expect(200)).body.competitions;
    expect(list.find((x: any) => x.id === c.id).archived).toBe(true);
    const other = await login("admin@fremd.test");
    await send(other, "patch", `/competitions/${c.id}`, { name: "Gekapert" }).expect(404);
  });
});

describe("M15 Teil A: Spiele am Termin", () => {
  it("ein Spiel je Spiel-Termin, mehrere beim Turnier, keines beim Training", async () => {
    const coach = await login("trainer@dummy.test");
    const gameDay = await event(ids.u11, new Date(Date.now() + 3 * DAY));
    const comp = (await send(coach, "post", `/teams/${ids.u11}/competitions`, { name: "Pokal", kind: "cup" }).expect(201)).body;
    const g = (await send(coach, "post", `/events/${gameDay}/games`, { opponent: "EHC Nachbarstadt", home: false, competitionId: comp.id }).expect(201)).body;
    expect(g).toMatchObject({ opponent: "EHC Nachbarstadt", home: false, periods: 3, periodMinutes: 20, status: "scheduled", score: null, competition: { name: "Pokal" } });
    await send(coach, "post", `/events/${gameDay}/games`, { opponent: "Zweites Spiel" }).expect(409);
    const list = (await coach.get(`/events/${gameDay}/games`).expect(200)).body;
    expect(list.canAdd).toBe(false);
    expect(list.games).toHaveLength(1);

    const tour = await event(ids.u11, new Date(Date.now() + 4 * DAY), "tournament");
    await send(coach, "post", `/events/${tour}/games`, { opponent: "A", home: null, startsAt: new Date(Date.now() + 4 * DAY + 3600_000).toISOString() }).expect(201);
    await send(coach, "post", `/events/${tour}/games`, { opponent: "B", home: null, periods: 2, periodMinutes: 15 }).expect(201);
    expect((await coach.get(`/events/${tour}/games`).expect(200)).body.games.map((x: any) => x.opponent)).toEqual(["B", "A"]);

    const training = await event(ids.u11, new Date(Date.now() + 5 * DAY), "training");
    await send(coach, "post", `/events/${training}/games`, { opponent: "Niemand" }).expect(409);
    // Anwurfzeit nur beim Turnier; Wettbewerb eines anderen Teams nicht.
    const gd2 = await event(ids.u11, new Date(Date.now() + 6 * DAY));
    await send(coach, "post", `/events/${gd2}/games`, { opponent: "X", startsAt: new Date().toISOString() }).expect(400);
    const adminA = await login("admin@dummy.test");
    const u13comp = (await send(adminA, "post", `/teams/${ids.u13}/competitions`, { name: "U13-Liga", kind: "league" }).expect(201)).body;
    await send(coach, "post", `/events/${gd2}/games`, { opponent: "X", competitionId: u13comp.id }).expect(400);
  });

  it("/qa: Anwurf liegt im Zeitraum des Turniers und wandert mit dem Termin", async () => {
    const coach = await login("trainer@dummy.test");
    const start = new Date(Date.now() + 20 * DAY);
    const tour = await event(ids.u11, start, "tournament"); // 2 Stunden
    const at = (ms: number) => new Date(start.getTime() + ms).toISOString();
    await send(coach, "post", `/events/${tour}/games`, { opponent: "Vorjahr", startsAt: at(-365 * DAY) }).expect(400);
    await send(coach, "post", `/events/${tour}/games`, { opponent: "Danach", startsAt: at(2 * 3600_000) }).expect(400);
    const g = (await send(coach, "post", `/events/${tour}/games`, { opponent: "Passt", startsAt: at(3600_000) }).expect(201)).body;
    await send(coach, "patch", `/games/${g.id}`, { startsAt: at(-60_000) }).expect(400);
    // Termin einen Tag später: der Anwurf geht mit. Kürzer, sodass er draußen liegt: Anwurf wieder offen.
    await send(coach, "patch", `/events/${tour}`, { startsAt: at(DAY), endsAt: at(DAY + 2 * 3600_000) }).expect(200);
    let list = (await coach.get(`/events/${tour}/games`).expect(200)).body;
    expect(list.games[0].startsAt).toBe(at(DAY + 3600_000));
    await send(coach, "patch", `/events/${tour}`, { endsAt: at(DAY + 1800_000) }).expect(200);
    list = (await coach.get(`/events/${tour}/games`).expect(200)).body;
    expect(list.games[0].startsAt).toBeNull();
  });

  it("Ergebnis von Hand, Beendet braucht Endstand, Verlängerung braucht Sieger", async () => {
    const coach = await login("trainer@dummy.test");
    const ev = await event(ids.u11, new Date(Date.now() - 2 * DAY));
    const g = (await send(coach, "post", `/events/${ev}/games`, { opponent: "ESC Gast", overtimeMinutes: 5 }).expect(201)).body;
    await send(coach, "patch", `/games/${g.id}`, { status: "final" }).expect(400);
    await send(coach, "patch", `/games/${g.id}`, { score: { goalsFor: 2, goalsAgainst: 2, overtime: "so" } }).expect(400);
    const r = (await send(coach, "patch", `/games/${g.id}`, { status: "final", score: { goalsFor: 4, goalsAgainst: 3, overtime: "ot" } }).expect(200)).body;
    expect(r).toMatchObject({ status: "final", score: { goalsFor: 4, goalsAgainst: 3, overtime: "ot", source: "manual" } });
    // Eltern sehen Spiel und Ergebnis, ändern nichts.
    const parent = await login("eltern@dummy.test");
    const seen = (await parent.get(`/events/${ev}/games`).expect(200)).body;
    expect(seen.canManage).toBe(false);
    expect(seen.games[0].score.goalsFor).toBe(4);
    await send(parent, "patch", `/games/${g.id}`, { opponent: "Anders" }).expect(403);
    await send(parent, "delete", `/games/${g.id}`).expect(403);
    const other = await login("admin@fremd.test");
    await other.get(`/events/${ev}/games`).expect(404);
    await send(other, "patch", `/games/${g.id}`, { opponent: "Anders" }).expect(404);
    // Betreuer sieht, pflegt aber nicht.
    const care = await login("betreuer@dummy.test");
    expect((await care.get(`/events/${ev}/games`).expect(200)).body.canManage).toBe(false);
    await send(care, "patch", `/games/${g.id}`, { opponent: "Anders" }).expect(403);
  });

  it("Modul aus: 404, Daten bleiben", async () => {
    const coach = await login("trainer@dummy.test");
    const adminA = await login("admin@dummy.test");
    const ev = await event(ids.u11, new Date(Date.now() + 8 * DAY));
    await send(coach, "post", `/events/${ev}/games`, { opponent: "Modultest" }).expect(201);
    await send(adminA, "put", "/club/modules/games", { enabled: false }).expect(200);
    await coach.get(`/events/${ev}/games`).expect(404);
    await send(adminA, "put", "/club/modules/games", { enabled: true }).expect(200);
    expect((await coach.get(`/events/${ev}/games`).expect(200)).body.games).toHaveLength(1);
  });
});

describe("M15 Teil A: Aufstellung", () => {
  it("Vorschlag aus Zusagen und Teilgruppe „1. Reihe“, Speichern, nur Eingeladene", async () => {
    const coach = await login("trainer@dummy.test");
    const ev = await event(ids.u11, new Date(Date.now() + 10 * DAY));
    const [anna, ben, carla, david, emil] = await Promise.all(["Anna", "Ben", "Carla", "David", "Emil"].map(playerId));
    await db.update(s.players).set({ position: "goalie" }).where(eq(s.players.id, anna!));
    await db.update(s.players).set({ position: "forward" }).where(eq(s.players.id, ben!));
    await db.update(s.players).set({ position: "forward" }).where(eq(s.players.id, carla!));
    await db.update(s.players).set({ position: "defense" }).where(eq(s.players.id, david!));
    const [coachUser] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    await db.insert(s.rsvps).values([anna!, ben!, carla!, david!].map((p) => ({ eventId: ev, playerId: p, status: "yes" as const, answeredByUserId: coachUser!.id })));
    await db.insert(s.rsvps).values({ eventId: ev, playerId: emil!, status: "no", answeredByUserId: coachUser!.id });
    const [sg] = await db.insert(s.teamSubgroups).values({ teamId: ids.u11, clubId: ids.clubId, name: "2. Reihe" }).returning();
    await db.insert(s.teamSubgroupMembers).values({ subgroupId: sg!.id, playerId: carla! });
    const g = (await send(coach, "post", `/events/${ev}/games`, { opponent: "Aufstellungstest" }).expect(201)).body;

    const sug = (await coach.get(`/games/${g.id}/lineup/suggestion`).expect(200)).body.entries;
    expect(sug.find((e: any) => e.playerId === anna)).toMatchObject({ slot: "G", goalieOrder: 1 });
    expect(sug.find((e: any) => e.playerId === carla)).toMatchObject({ line: 2, slot: "LW" });
    expect(sug.find((e: any) => e.playerId === ben)).toMatchObject({ line: 1, slot: "LW" });
    expect(sug.find((e: any) => e.playerId === emil)).toBeUndefined();

    await send(coach, "put", `/games/${g.id}/lineup`, { entries: sug }).expect(200);
    const l = (await coach.get(`/games/${g.id}/lineup`).expect(200)).body;
    expect(l).toMatchObject({ canManage: true, complete: true, saved: true });
    expect(l.entries).toHaveLength(4);
    expect(l.candidates.length).toBe(10);

    // Gast aus einem anderen Team (M14: „nur nominierte“) erst nach Nominierung.
    const paul = await playerId("Paul");
    await db.insert(s.teamMemberships).values({ playerId: paul, teamId: ids.u11, validFrom: new Date("2026-08-01T00:00:00Z"), kind: "guest", eventsScope: "nominated" });
    await send(coach, "put", `/games/${g.id}/lineup`, { entries: [...sug, { playerId: paul, slot: "X" }] }).expect(400);
    await db.insert(s.eventNominations).values({ eventId: ev, playerId: paul });
    await send(coach, "put", `/games/${g.id}/lineup`, { entries: [...sug, { playerId: paul, slot: "X" }] }).expect(200);
    // Doppelt besetzter Platz: verständliche Meldung statt Datenbankfehler.
    const dup = await send(coach, "put", `/games/${g.id}/lineup`, { entries: [{ playerId: ben, line: 1, slot: "C" }, { playerId: carla, line: 1, slot: "C" }] }).expect(400);
    expect(JSON.stringify(dup.body)).toContain("doppelt");

    // Eltern sehen nur ihre Kinder (Anna, Gast Paul), keine Auswahl; Betreuer sieht alle Namen (Zusagen mit Namen), pflegt nicht.
    const parent = await login("eltern@dummy.test");
    const pl = (await parent.get(`/games/${g.id}/lineup`).expect(200)).body;
    expect(pl.complete).toBe(false);
    expect(pl.entries.map((e: any) => e.playerId).sort()).toEqual([anna, paul].sort());
    expect(pl.candidates).toEqual([]);
    await parent.get(`/games/${g.id}/lineup/suggestion`).expect(403);
    await send(parent, "put", `/games/${g.id}/lineup`, { entries: [] }).expect(403);
    const care = await login("betreuer@dummy.test");
    expect((await care.get(`/games/${g.id}/lineup`).expect(200)).body.entries.length).toBe(5);
    await send(care, "put", `/games/${g.id}/lineup`, { entries: [] }).expect(403);
    // Eltern eines anderen Kindes ohne Platz in der Aufstellung: leere Liste.
    const parent9 = await login("eltern9@dummy.test");
    expect((await parent9.get(`/games/${g.id}/lineup`).expect(200)).body.entries).toEqual([]);
    const other = await login("admin@fremd.test");
    await other.get(`/games/${g.id}/lineup`).expect(404);

    // /review: Wer nicht mehr eingeladen ist, verliert auch den Platz in der Aufstellung (Nominierung zurück, Teilgruppe am Termin).
    await send(coach, "put", `/events/${ev}/nominations`, { playerIds: [] }).expect(200);
    let left = (await coach.get(`/games/${g.id}/lineup`).expect(200)).body.entries.map((e: any) => e.playerId);
    expect(left).not.toContain(paul);
    expect(left).toContain(carla);
    await send(coach, "patch", `/events/${ev}`, { subgroupId: sg!.id }).expect(200);
    left = (await coach.get(`/games/${g.id}/lineup`).expect(200)).body.entries.map((e: any) => e.playerId);
    expect(left).toEqual([carla]);
  });

  it("/review: Art des Termins und „Beendet“ bleiben stimmig", async () => {
    const coach = await login("trainer@dummy.test");
    const t = await event(ids.u11, new Date(Date.now() - 12 * DAY), "tournament");
    const g1 = (await send(coach, "post", `/events/${t}/games`, { opponent: "Turnier A", startsAt: new Date(Date.now() - 12 * DAY).toISOString() }).expect(201)).body;
    const g2 = (await send(coach, "post", `/events/${t}/games`, { opponent: "Turnier B" }).expect(201)).body;
    await send(coach, "patch", `/events/${t}`, { type: "game" }).expect(409);
    await send(coach, "patch", `/events/${t}`, { type: "training" }).expect(409);
    await send(coach, "delete", `/games/${g2.id}`).expect(204);
    await send(coach, "patch", `/events/${t}`, { type: "game" }).expect(200);
    // Eigene Anwurfzeit gibt es nur beim Turnier.
    expect((await coach.get(`/events/${t}/games`).expect(200)).body.games[0]).toMatchObject({ id: g1.id, startsAt: null });
    await send(coach, "patch", `/events/${t}`, { type: "training" }).expect(409);
    // Endstand im selben Aufruf löschen oder einem beendeten Spiel wegnehmen geht nicht.
    await send(coach, "patch", `/games/${g1.id}`, { status: "final", score: null }).expect(400);
    await send(coach, "patch", `/games/${g1.id}`, { status: "final", score: { goalsFor: 1, goalsAgainst: 0 } }).expect(200);
    await send(coach, "patch", `/games/${g1.id}`, { score: null }).expect(400);
    await send(coach, "patch", `/games/${g1.id}`, { status: "scheduled", score: null }).expect(200);
  });

  it("Datenbank hält Mandanten getrennt: Spieler eines fremden Vereins nicht in der Aufstellung", async () => {
    const ev = await event(ids.u11, new Date(Date.now() + 11 * DAY));
    const [g] = await db.insert(s.games).values({ clubId: ids.clubId, eventId: ev, teamId: ids.u11, opponent: "FK-Test" }).returning();
    const [foreign] = await db.insert(s.players).values({ clubId: ids.otherClubId, firstName: "Fremd", lastName: "Athleten", birthDate: "2015-01-01" }).returning();
    await expect(db.insert(s.gameLineups).values({ gameId: g!.id, clubId: ids.clubId, playerId: foreign!.id, slot: "X" })).rejects.toThrow();
    // Spiel nicht an einem Termin eines anderen Teams.
    await expect(db.insert(s.games).values({ clubId: ids.clubId, eventId: ev, teamId: ids.u13, opponent: "FK-Test" })).rejects.toThrow();
  });

  it("Auskunft nennt Aufstellungen; Anonymisieren behält vergangene, löscht künftige", async () => {
    const coach = await login("trainer@dummy.test");
    const ida = await playerId("Ida");
    await db.update(s.players).set({ position: "forward" }).where(eq(s.players.id, ida));
    const past = await event(ids.u11, new Date(Date.now() - 3 * DAY));
    const future = await event(ids.u11, new Date(Date.now() + 12 * DAY));
    const gp = (await send(coach, "post", `/events/${past}/games`, { opponent: "Vergangen" }).expect(201)).body;
    const gf = (await send(coach, "post", `/events/${future}/games`, { opponent: "Künftig" }).expect(201)).body;
    for (const g of [gp, gf]) await send(coach, "put", `/games/${g.id}/lineup`, { entries: [{ playerId: ida, line: 3, slot: "C" }] }).expect(200);
    const adminA = await login("admin@dummy.test");
    const exp = (await adminA.get(`/players/${ida}/export`).expect(200)).body;
    expect(exp.lineups.map((x: any) => x.opponent)).toEqual(["Vergangen", "Künftig"]);
    expect(exp.lineups[0]).toMatchObject({ line: 3, slot: "C", dressed: true });
    const [admin] = await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"));
    await db.transaction((tx) => anonymizePlayer(tx, ida, admin!.id));
    const rows = await db.select().from(s.gameLineups).where(eq(s.gameLineups.playerId, ida));
    expect(rows.map((r) => r.gameId)).toEqual([gp.id]);
  });
});
