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
import { anonymizePlayer } from "./privacy.controller";

const DB = "openhockey_m15b_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let conn: ReturnType<typeof createDb>;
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
  // #355: Auch ein Abbruch schließt, was schon offen ist, und lässt nur den ursprünglichen Fehler stehen.
  await admin.pool.query(`create database ${DB}`).finally(() => admin.pool.end());
  await runMigrations(URL);
  conn = createDb(URL);
  db = conn.db;
  ids = await seedDummy(db);
  const [u] = await db.insert(s.users).values({ name: "Bea Betreuer", email: "betreuer@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  await db.insert(s.staffAssignments).values({ userId: u!.id, teamId: ids.u11, role: "caretaker" });
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });


async function setup(daysFromNow = -1) {
  const coach = await login("trainer@dummy.test");
  const ev = await event(ids.u11, new Date(Date.now() + daysFromNow * DAY));
  const g = (await send(coach, "post", `/events/${ev}/games`, { opponent: "EV Live" }).expect(201)).body;
  return { coach, ev, g };
}

describe("M15 Teil B: Live-Erfassung", () => {
  it("Tor mit zwei Vorlagen; gleiches PUT zweimal ergibt eine Zeile; Endstand aus Ereignissen", async () => {
    const { coach, ev, g } = await setup();
    const [anna, ben, carla] = await Promise.all(["Anna", "Ben", "Carla"].map(playerId));
    const id = randomUUID();
    const goal = { type: "goal", side: "for", period: 1, clockSec: 300, seq: 1, strength: "pp",
      players: [{ playerId: anna, role: "scorer" }, { playerId: ben, role: "assist1" }, { playerId: carla, role: "assist2" }] };
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, goal).expect(200)).body).toMatchObject({ created: true, revision: 1 });
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, goal).expect(200)).body.created).toBe(false);
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "against", period: 2, seq: 2, opponentNumber: 17 }).expect(200);
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 4, seq: 3, players: [{ playerId: ben, role: "scorer" }] }).expect(200);
    const list = (await coach.get(`/games/${g.id}/events`).expect(200)).body;
    expect(list.events).toHaveLength(3);
    expect(list.game.score).toEqual({ goalsFor: 2, goalsAgainst: 1, overtime: "ot" });
    expect(list.events[0].players.map((p: any) => p.name)).toContain("Anna Muster");
    expect((await coach.get(`/events/${ev}/games`).expect(200)).body.games[0].score).toMatchObject({ goalsFor: 2, goalsAgainst: 1, source: "events" });
    // Dieselbe ID in einem anderen Spiel: nie umhängen.
    const other = await setup();
    await send(other.coach, "put", `/games/${other.g.id}/events/${id}`, goal).expect(409);
    // Ungültig: dritte Vorlage, Spieler ohne Einladung (Paul, U13), Strafe ohne Art
    const paul = await playerId("Paul");
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { ...goal, players: [{ playerId: paul, role: "scorer" }] }).expect(400);
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "penalty", side: "for", period: 1, seq: 9 }).expect(400);
  });

  it("Rechte: Betreuer erfasst, Eltern sehen nur die eigene Beteiligung, fremder Verein 404, Modul aus 404", async () => {
    const { coach, g } = await setup();
    const [anna, ben] = await Promise.all(["Anna", "Ben"].map(playerId));
    const care = await login("betreuer@dummy.test");
    await send(care, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 1, seq: 1, players: [{ playerId: ben, role: "scorer" }, { playerId: anna, role: "assist1" }] }).expect(200);
    await send(care, "post", `/games/${g.id}/status`, { status: "live" }).expect(200);
    const parent = await login("eltern@dummy.test"); // Petra: Mutter von Anna
    await send(parent, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "shot", side: "for", period: 1, seq: 2, shotResult: "saved" }).expect(403);
    const seen = (await parent.get(`/games/${g.id}/events`).expect(200)).body;
    expect(seen.complete).toBe(false);
    expect(seen.canRecord).toBe(false);
    expect(seen.events[0].players).toEqual([{ playerId: anna, role: "assist1", name: "Anna Muster" }]);
    expect(seen.others).toEqual([]);
    // Trainer sieht, dass der Betreuer gerade auch erfasst.
    const c = (await coach.get(`/games/${g.id}/events`).expect(200)).body;
    expect(c.others).toEqual(["Bea"]);
    expect(c.events[0].players).toHaveLength(2);
    // Auswahl für die Erfassung: Betreuer ja (eingeladene U11 mit Namen), Eltern nicht; Spielkarte zeigt, wer erfassen darf.
    const roster = (await care.get(`/games/${g.id}/roster`).expect(200)).body.players;
    expect(roster.map((p: any) => p.name)).toContain("Anna Muster");
    expect(roster.map((p: any) => p.name)).not.toContain("Paul Probe");
    await parent.get(`/games/${g.id}/roster`).expect(403);
    expect(c.game.eventId).toBeTruthy();
    expect((await care.get(`/events/${c.game.eventId}/games`).expect(200)).body.canRecord).toBe(true);
    expect((await parent.get(`/events/${c.game.eventId}/games`).expect(200)).body.canRecord).toBe(false);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/games/${g.id}/events`).expect(404);
    await send(foreign, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "shot", side: "for", period: 1, seq: 2, shotResult: "saved" }).expect(404);
    await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "games", enabled: false });
    await coach.get(`/games/${g.id}/events`).expect(404);
    await db.delete(s.clubModules).where(and(eq(s.clubModules.clubId, ids.clubId), eq(s.clubModules.moduleId, "games")));
  });

  it("/review: dasselbe Konto korrigiert im Bericht, altes Handy sendet ohne Stand nach: abgelehnt, Korrektur bleibt", async () => {
    const { coach, g } = await setup();
    const ben = await playerId("Ben");
    const id = randomUUID();
    const goal = { type: "goal", side: "for", period: 1, seq: 1, players: [{ playerId: ben, role: "scorer" }] };
    await send(coach, "put", `/games/${g.id}/events/${id}`, goal).expect(200);
    // Gleicher Inhalt ohne Stand noch einmal: nichts tun, Stand bleibt 1.
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, goal).expect(200)).body).toMatchObject({ revision: 1, created: false });
    await send(coach, "put", `/games/${g.id}/events/${id}`, { ...goal, source: "report", period: 2, revision: 1 }).expect(200);
    // Das alte Handy (Antwort nie bekommen) sendet seine erste Fassung ohne Stand: 409, auch beim Löschen.
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, goal).expect(409)).body.code).toBe("changed");
    await send(coach, "delete", `/games/${g.id}/events/${id}`).expect(409);
    const after = (await coach.get(`/games/${g.id}/events`).expect(200)).body;
    expect(after.events[0]).toMatchObject({ period: 2, source: "report", revision: 2 });
  });

  it("Korrektur im Spielbericht gegen altes Handy: Stand, Löschen markiert, Nachsenden nach Löschen 409", async () => {
    const { coach, g } = await setup();
    const ben = await playerId("Ben");
    const care = await login("betreuer@dummy.test");
    const id = randomUUID();
    const goal = { type: "goal", side: "for", period: 1, seq: 1, players: [{ playerId: ben, role: "scorer" }] };
    await send(care, "put", `/games/${g.id}/events/${id}`, goal).expect(200);
    const t0 = (await coach.get(`/games/${g.id}/events`).expect(200)).body.serverTime;
    // Trainer korrigiert im Bericht ohne Stand: fremde Zeile, 409; mit Stand: geht.
    await send(coach, "put", `/games/${g.id}/events/${id}`, { ...goal, source: "report", period: 2 }).expect(409);
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, { ...goal, source: "report", period: 2, revision: 1 }).expect(200)).body.revision).toBe(2);
    // Altes Handy des Betreuers sendet den alten Stand nach: abgelehnt, Korrektur bleibt.
    await send(care, "put", `/games/${g.id}/events/${id}`, goal).expect(409);
    await send(coach, "delete", `/games/${g.id}/events/${id}?revision=1`).expect(409);
    await send(coach, "delete", `/games/${g.id}/events/${id}?revision=2`).expect(204);
    await send(coach, "delete", `/games/${g.id}/events/${id}?revision=2`).expect(204);
    const after = (await coach.get(`/games/${g.id}/events`).expect(200)).body;
    expect(after.events).toEqual([]);
    expect(after.game.score).toEqual({ goalsFor: 0, goalsAgainst: 0, overtime: null });
    // Zweites Gerät mit `since` sieht die Löschung.
    const delta = (await care.get(`/games/${g.id}/events?since=${encodeURIComponent(t0)}`).expect(200)).body;
    expect(delta.events).toEqual([expect.objectContaining({ id, deleted: true })]);
    await send(care, "put", `/games/${g.id}/events/${id}`, goal).expect(409);
  });

  it("Beendet: nicht in der Zukunft, Live-Nachsenden 24 Stunden, Spielbericht danach weiter", async () => {
    const future = await setup(3);
    await send(future.coach, "post", `/games/${future.g.id}/status`, { status: "final" }).expect(400);
    await send(future.coach, "patch", `/games/${future.g.id}`, { status: "final", score: { goalsFor: 1, goalsAgainst: 0 } }).expect(400);
    const { coach, g } = await setup();
    expect((await send(coach, "post", `/games/${g.id}/status`, { status: "final" }).expect(200)).body).toMatchObject({ status: "final", score: { goalsFor: 0, goalsAgainst: 0 } });
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "shot", side: "for", period: 3, seq: 5, shotResult: "missed" }).expect(200);
    await db.update(s.games).set({ finishedAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(s.games.id, g.id));
    const late = await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "shot", side: "for", period: 3, seq: 6, shotResult: "missed" }).expect(409);
    expect(JSON.stringify(late.body)).toContain("Spielbericht");
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "shot", side: "for", period: 3, seq: 6, shotResult: "missed", source: "report" }).expect(200);
    // QA Teil A: Endstand nach Verlängerung mit zwei Toren Abstand gibt es nicht.
    await send(coach, "patch", `/games/${g.id}`, { score: { goalsFor: 3, goalsAgainst: 1, overtime: "ot" } }).expect(400);
  });

  it("Wertekatalog mit Vorlage Eishockey; eigener Knopf nur mit Katalogeintrag", async () => {
    const { coach, g } = await setup();
    const m = (await coach.get("/metrics").expect(200)).body.metrics;
    expect(m.find((x: any) => x.key === "points")).toMatchObject({ short: "P", standard: true, definition: { kind: "combine", op: "sum", terms: ["goals", "assists"] } });
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "tally", side: "for", period: 1, seq: 1, tallyKey: "checks" }).expect(400);
    await db.insert(s.metricDefinitions).values({ clubId: ids.clubId, key: "checks", name: "Checks", short: "Ch", valueType: "count", origin: "event", definition: { kind: "event_count", type: "tally", tallyKey: "checks", role: ["actor"] } });
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "tally", side: "for", period: 1, seq: 1, tallyKey: "checks" }).expect(200);
    // Fremder Verein hat seinen eigenen Katalog: der Knopf des anderen Vereins zählt dort nicht.
    const rows = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.otherClubId), eq(s.metricDefinitions.key, "checks")));
    expect(rows).toEqual([]);
  });

  it("Auskunft nennt Ereignisse mit Rolle; Anonymisieren lässt Ereignisse und Endstand stehen", async () => {
    const { coach, g } = await setup();
    const hans = await playerId("Hannes");
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 1, seq: 1, players: [{ playerId: hans, role: "scorer" }] }).expect(200);
    const adminA = await login("admin@dummy.test");
    const exp = (await adminA.get(`/players/${hans}/export`).expect(200)).body;
    expect(exp.gameEvents).toEqual([expect.objectContaining({ opponent: "EV Live", type: "goal", role: "scorer" })]);
    expect(exp.measurements).toEqual([]);
    const [admin] = await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"));
    await db.transaction((tx) => anonymizePlayer(tx, hans, admin!.id));
    const after = (await coach.get(`/games/${g.id}/events`).expect(200)).body;
    expect(after.game.score.goalsFor).toBe(1);
    expect(after.events[0].players[0]).toMatchObject({ playerId: hans, role: "scorer", name: "Gelöscht" });
  });

  // Regression: ISSUE-001 — Korrektur kam an, Antwort ging verloren: das Nachsenden derselben Korrektur gab 409 „geändert“
  // Found by /qa on 2026-12-18
  // Report: openhockey/qa-18-12-m15b/QA-M15-Teil-B.md
  it("Nachsenden derselben Korrektur nach verlorener Antwort ist kein Konflikt, eine andere schon", async () => {
    const { coach, g } = await setup();
    const ben = await playerId("Ben");
    const id = randomUUID();
    const goal = { type: "goal", side: "for", period: 1, seq: 1, players: [{ playerId: ben, role: "scorer" }] };
    await send(coach, "put", `/games/${g.id}/events/${id}`, goal).expect(200);
    const fix = { ...goal, period: 2, revision: 1 };
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, fix).expect(200)).body.revision).toBe(2);
    expect((await send(coach, "put", `/games/${g.id}/events/${id}`, fix).expect(200)).body).toMatchObject({ revision: 2, created: false });
    await send(coach, "put", `/games/${g.id}/events/${id}`, { ...fix, period: 3 }).expect(409);
    // Ein anderes Konto mit demselben alten Stand bleibt ein Konflikt.
    const care = await login("betreuer@dummy.test");
    await send(care, "put", `/games/${g.id}/events/${id}`, fix).expect(409);
    // Dieselbe Korrektur mit derselben ID in einem anderen Spiel bleibt ein Konflikt (nie umhängen, auch nicht still).
    const other = await setup();
    await send(other.coach, "put", `/games/${other.g.id}/events/${id}`, fix).expect(409);
  });

  // Regression: ISSUE-003 — Spielzeit 20:30 im 20-Minuten-Drittel wurde gespeichert
  // Found by /qa on 2026-12-18
  // Report: openhockey/qa-18-12-m15b/QA-M15-Teil-B.md
  it("Spielzeit nach dem Ende des Drittels wird abgelehnt", async () => {
    const { coach, g } = await setup();
    const late = await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "against", period: 3, seq: 1, clockSec: 1230, source: "report" }).expect(400);
    expect(JSON.stringify(late.body)).toContain("20 Minuten");
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "against", period: 3, seq: 2, clockSec: 1200, source: "report" }).expect(200);
  });
});
