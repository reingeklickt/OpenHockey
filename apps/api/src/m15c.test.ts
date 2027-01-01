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
import { randomUUID } from "node:crypto";

const DB = "openhockey_m15c_test";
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

async function finishedGame() {
  const coach = await login("trainer@dummy.test");
  const ev = await event(ids.u11, new Date(Date.now() - 2 * DAY));
  const g = (await send(coach, "post", `/events/${ev}/games`, { opponent: "EV Statistik" }).expect(201)).body;
  const [anna, ben, carla] = await Promise.all(["Anna", "Ben", "Carla"].map(playerId));
  await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 1, clockSec: 100, seq: 1, strength: "even",
    players: [{ playerId: anna, role: "scorer" }, { playerId: ben, role: "assist1" }] }).expect(200);
  await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 2, clockSec: 200, seq: 2, strength: "pp",
    players: [{ playerId: carla, role: "scorer" }, { playerId: anna, role: "assist1" }] }).expect(200);
  await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "against", period: 3, clockSec: 50, seq: 3, opponentNumber: 9 }).expect(200);
  await send(coach, "post", `/games/${g.id}/status`, { status: "final" }).expect(200);
  return { coach, g, anna, ben, carla };
}

describe("M15 Teil C: Statistik", () => {
  it("Trainer sieht alle Zeilen mit Toren, Vorlagen und Punkten; Teamwerte und Abschnitte", async () => {
    const { coach, anna } = await finishedGame();
    const r = (await coach.get(`/teams/${ids.u11}/stats`).expect(200)).body;
    expect(r.complete).toBe(true);
    expect(r.canManage).toBe(true);
    const a = r.skaters.find((x: any) => x.playerId === anna);
    expect(a.name).toBe("Anna Muster");
    expect(a.values).toMatchObject({ goals: 1, assists: 1, points: 2, ppa: 1 });
    expect(r.skaters.map((x: any) => x.name)).toEqual(expect.arrayContaining(["Ben Beispiel", "Carla Test"]));
    expect(r.teamValues).toMatchObject({ t_gp: 1, t_w: 1, t_gf: 2, t_ga: 1 });
    expect(r.games).toHaveLength(1);
    expect(r.games[0]).toMatchObject({ opponent: "EV Statistik", result: "win" });
  });

  it("D4: Eltern sehen bei „nur eigene“ nur ihr Kind, nach Umschalten auf „ganzes Team“ alle, auch im Spielbericht", async () => {
    const { coach, g, anna } = await finishedGame();
    const parent = await login("eltern@dummy.test");
    let r = (await parent.get(`/teams/${ids.u11}/stats`).expect(200)).body;
    expect(r.complete).toBe(false);
    expect(r.canManage).toBe(false);
    expect(r.skaters.map((x: any) => x.playerId)).toEqual([anna]);
    expect(r.teamValues.t_gf).toBeGreaterThan(0);
    let ev = (await parent.get(`/games/${g.id}/events`).expect(200)).body;
    const names = (e: any) => e.events.flatMap((x: any) => x.players.map((p: any) => p.name)).filter(Boolean);
    expect(names(ev)).not.toContain("Ben Beispiel");

    await send(parent, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "team", captured: [], shownMetrics: [] }).expect(403);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "team", captured: ["goal", "shot"], shownMetrics: ["goals", "points"] }).expect(200);
    r = (await parent.get(`/teams/${ids.u11}/stats`).expect(200)).body;
    expect(r.complete).toBe(true);
    expect(r.skaters.length).toBeGreaterThan(1);
    ev = (await parent.get(`/games/${g.id}/events`).expect(200)).body;
    expect(names(ev)).toContain("Ben Beispiel");
    expect(ev.live).toBeUndefined();
    const live = (await coach.get(`/games/${g.id}/events`).expect(200)).body.live;
    expect(live.captured).toEqual(["goal", "shot"]);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: [], shownMetrics: [] }).expect(200);
  });

  it("Einstellungen: unbekannte Werte und Knöpfe abgelehnt, Lesen für Team sichtbar", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: [], shownMetrics: ["gibtsnicht"] }).expect(400);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: ["tally:gibtsnicht"], shownMetrics: [] }).expect(400);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "alle", captured: [], shownMetrics: [] }).expect(400);
    const r = (await coach.get(`/teams/${ids.u11}/stat-settings`).expect(200)).body;
    expect(r.canManage).toBe(true);
    expect(r.metrics.some((m: any) => m.key === "goals")).toBe(true);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/teams/${ids.u11}/stat-settings`).expect(404);
    await foreign.get(`/teams/${ids.u11}/stats`).expect(404);
  });

  it("Spielerprofil: Werte je Team für Eltern des Kindes, fremder Verein 404", async () => {
    const { anna } = await finishedGame();
    const parent = await login("eltern@dummy.test");
    const r = (await parent.get(`/players/${anna}/stats`).expect(200)).body;
    expect(r.teams.length).toBe(1);
    expect(r.teams[0].values.goals).toBeGreaterThanOrEqual(1);
    const other = await login("eltern1@dummy.test");
    await other.get(`/players/${anna}/stats`).expect(404);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/players/${anna}/stats`).expect(404);
  });
});

describe("M15 Teil C2: Katalog, Spieleübersicht, Spielplan per CSV", () => {
  it("Katalog: Admin legt eigenen Knopf an, Standardwerte nur umbenennen, Trainer darf nicht", async () => {
    const admin = await login("admin@dummy.test");
    const coach = await login("trainer@dummy.test");
    expect((await coach.get("/metrics").expect(200)).body.metrics.length).toBeGreaterThan(50);
    await send(coach, "post", "/metrics", { key: "checks", name: "Checks", short: "Ch", valueType: "count", definition: { kind: "event_count", type: "tally", role: ["actor"], tallyKey: "checks" } }).expect(403);
    const tally = { key: "checks", name: "Checks", short: "Ch", valueType: "count", definition: { kind: "event_count", type: "tally", role: ["actor"], tallyKey: "checks" } };
    await send(admin, "post", "/metrics", { ...tally, definition: { ...tally.definition, tallyKey: "andere" } }).expect(400);
    await send(admin, "post", "/metrics", { ...tally, key: "goals2", definition: { kind: "event_count", type: "goal", role: ["scorer"] } }).expect(400);
    expect((await send(admin, "post", "/metrics", tally).expect(201)).body).toMatchObject({ key: "checks", standard: false, origin: "event" });
    await send(admin, "post", "/metrics", tally).expect(409);
    await send(admin, "post", "/metrics", { key: "ratio_x", name: "Quote", short: "Q", valueType: "percent", definition: { kind: "combine", op: "ratio", terms: ["gibtsnicht", "goals"] } }).expect(400);
    expect((await send(admin, "patch", "/metrics/goals", { name: "Treffer", short: "Tr" }).expect(200)).body).toMatchObject({ name: "Treffer", standard: true });
    await send(admin, "patch", "/metrics/goals", { definition: { kind: "recorded", agg: "sum" } }).expect(400);
    await send(admin, "patch", "/metrics/goals", { valueType: "time" }).expect(400);
    await send(admin, "patch", "/metrics/gibtsnicht", { name: "x" }).expect(404);
    await send(admin, "patch", "/metrics/goals", { name: "Tore", short: "T" }).expect(200);
    // eigener Knopf: im Team auswählbar und auf der Live-Seite sichtbar, Ereignis zählt in der Statistik
    const s1 = (await coach.get(`/teams/${ids.u11}/stat-settings`).expect(200)).body;
    expect(s1.tallies.map((t: any) => t.tallyKey)).toContain("checks");
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: ["goal", "tally:checks"], shownMetrics: [] }).expect(200);
    const { g, anna } = await finishedGame();
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "tally", side: "for", period: 1, seq: 9, tallyKey: "checks", players: [{ playerId: anna, role: "actor" }] }).expect(200);
    const st = (await coach.get(`/teams/${ids.u11}/stats`).expect(200)).body;
    expect(st.skaters.find((x: any) => x.playerId === anna).values.checks).toBe(1);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: [], shownMetrics: [] }).expect(200);
    await send(admin, "patch", "/metrics/checks", { archived: true }).expect(200);
    expect((await coach.get(`/teams/${ids.u11}/stat-settings`).expect(200)).body.tallies).toHaveLength(0);
    // ausgeblendete Werte und Knöpfe fallen beim Speichern still weg, statt das Speichern zu sperren
    const saved = (await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: ["goal", "tally:checks"], shownMetrics: ["goals", "checks"] }).expect(200)).body;
    expect(saved.settings).toMatchObject({ captured: ["goal"], shownMetrics: ["goals"] });
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: [], shownMetrics: [] }).expect(200);
    const foreign = await login("admin@fremd.test");
    await send(foreign, "patch", "/metrics/checks", { name: "x" }).expect(404);
  });

  it("Spielplan per CSV: Vorschau, Fehler, Import ohne Doppel, Übersicht", async () => {
    const coach = await login("trainer@dummy.test");
    const parent = await login("eltern@dummy.test");
    const y = new Date().getUTCFullYear() + 1;
    const csv = `datum;uhrzeit;gegner;heim;halle;wettbewerb\n01.10.${y};18:00;EV Nord;heim;Eishalle;Liga\n08.10.${y};17:30;ERC Süd;auswärts;;Liga\n`;
    await send(parent, "post", `/teams/${ids.u11}/games/import`, { csv }).expect(403);
    await parent.get(`/teams/${ids.u11}/games`).expect(403);
    const bad = (await send(coach, "post", `/teams/${ids.u11}/games/import`, { csv: `${csv}31.02.${y};18:00;X;heim;;\n01.11.${y};18:00;=HYPERLINK();heim;;\n`, dryRun: false }).expect(201)).body;
    expect(bad.dryRun).toBe(true);
    expect(bad.errors.map((e: any) => e.line)).toEqual([4, 5]);
    // /qa 31.12.: gleiche Grenzen wie beim Anlegen eines Termins, sonst meldet ein Vertipper im Jahr der ganzen Mannschaft ein Spiel.
    const far = (await send(coach, "post", `/teams/${ids.u11}/games/import`, { csv: `${csv}01.10.2099;18:00;Fern;heim;;\n01.10.1999;18:00;Uralt;heim;;\n`, dryRun: false }).expect(201)).body;
    expect(far).toMatchObject({ dryRun: true, new: 2, errors: [{ line: 4, message: expect.stringContaining("Beginn muss zwischen 2020") }, { line: 5 }] });
    const preview = (await send(coach, "post", `/teams/${ids.u11}/games/import`, { csv }).expect(201)).body;
    expect(preview).toMatchObject({ dryRun: true, new: 2, exists: 0 });
    expect((await coach.get(`/teams/${ids.u11}/games`).expect(200)).body.games.some((x: any) => x.opponent === "EV Nord")).toBe(false);
    const done = (await send(coach, "post", `/teams/${ids.u11}/games/import`, { csv, dryRun: false }).expect(201)).body;
    expect(done).toMatchObject({ dryRun: false, created: 2 });
    const again = (await send(coach, "post", `/teams/${ids.u11}/games/import`, { csv: csv.replace("18:00", "19:00"), dryRun: false }).expect(201)).body;
    expect(again).toMatchObject({ created: 0, exists: 2 });
    const list = (await coach.get(`/teams/${ids.u11}/games`).expect(200)).body;
    const nord = list.games.find((x: any) => x.opponent === "EV Nord");
    expect(nord).toMatchObject({ home: true, location: "Eishalle", imported: true, competition: { name: "Liga" } });
    expect(list.games.find((x: any) => x.opponent === "ERC Süd")).toMatchObject({ home: false, location: "Auswärts bei ERC Süd" });
    expect(list).toMatchObject({ canManage: true, canImport: true });
    // QA ISSUE-003: Anzahl der Spiele je Wettbewerb (zeigte immer 0)
    const comps = (await coach.get(`/teams/${ids.u11}/competitions`).expect(200)).body.competitions;
    expect(comps.find((c: any) => c.name === "Liga").games).toBe(2);
    // Termin ist ein Spiel-Termin mit genau diesem Spiel
    expect((await coach.get(`/events/${nord.eventId}/games`).expect(200)).body.games).toHaveLength(1);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/teams/${ids.u11}/games`).expect(404);
    await send(foreign, "post", `/teams/${ids.u11}/games/import`, { csv }).expect(404);
  });
});
