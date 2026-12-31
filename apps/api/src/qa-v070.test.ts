import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

// /qa v0.7.0 (19.12.)
const DB = "openhockey_qa_v070_test";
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
const updates = async (eventId: string) =>
  db.select().from(s.notifications).where(and(eq(s.notifications.kind, "event_updated"), sql`${s.notifications.payload}->>'eventId' = ${eventId}`));
async function event(startsAt: Date, type: "training" | "game" = "game") {
  const [e] = await db.insert(s.events).values({ teamId: ids.u11, type, startsAt, endsAt: new Date(startsAt.getTime() + 2 * 3600_000), location: "Eishalle" }).returning();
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
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("ISSUE-001: Nachträgliche Korrektur eines vergangenen Termins", () => {
  it("schickt keine „Geändert“-Nachricht, wenn der Termin vorher und nachher vorbei ist", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await event(new Date(Date.now() - 3 * DAY));
    const start = new Date(Date.now() - 3 * DAY + 3600_000);
    await send(coach, "patch", `/events/${id}`, { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 2 * 3600_000).toISOString(), location: "Andere Halle" }).expect(200);
    expect(await updates(id)).toHaveLength(0);
  });

  it("benachrichtigt weiter, wenn der Termin noch bevorsteht", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await event(new Date(Date.now() + 3 * DAY));
    await send(coach, "patch", `/events/${id}`, { location: "Andere Halle" }).expect(200);
    expect((await updates(id)).length).toBeGreaterThan(0);
  });
});

describe("ISSUE-003: Tore je Abschnitt kennen die Zahl der regulären Abschnitte", () => {
  it("liefert regularPeriods, damit die Verlängerung nicht als „4“ erscheint", async () => {
    const coach = await login("trainer@dummy.test");
    const ev = await event(new Date(Date.now() - 2 * DAY));
    const g = (await send(coach, "post", `/events/${ev}/games`, { opponent: "EV Verlängerung" }).expect(201)).body;
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "against", period: 1, clockSec: 100, seq: 1, opponentNumber: 7 }).expect(200);
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 4, clockSec: 60, seq: 2, strength: "even",
      players: [{ playerId: await playerId("Anna"), role: "scorer" }] }).expect(200);
    await send(coach, "put", `/games/${g.id}/events/${randomUUID()}`, { type: "goal", side: "for", period: 3, clockSec: 60, seq: 3, strength: "even",
      players: [{ playerId: await playerId("Ben"), role: "scorer" }] }).expect(200);
    await send(coach, "post", `/games/${g.id}/status`, { status: "final" }).expect(200);
    const r = (await coach.get(`/teams/${ids.u11}/stats`).expect(200)).body;
    expect(r.periods.map((p: any) => p.period)).toEqual([1, 3, 4]);
    expect(r.regularPeriods).toBe(3);
  });
});
