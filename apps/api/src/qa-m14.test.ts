import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_qa_m14_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
/** Konto ohne jeden Bezug zum Verein (z. B. neues Vorstandsmitglied). */
async function loneUser(name: string, email: string) {
  const [u] = await db.insert(s.users).values({ name, email, emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  return u!;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;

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
afterAll(() => app.close());



const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
/** Termin in `days` Tagen, 17 Uhr UTC, 90 Minuten. */
const ev = (days: number, extra: object = {}) => {
  const start = new Date(Date.now() + days * 86400_000); start.setUTCHours(17, 0, 0, 0);
  return { type: "training", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 90 * 60_000).toISOString(), location: "Halle", ...extra };
};
const myEvents = async (agent: any) => (await agent.get("/me/events").expect(200)).body as any[];

const rsvpOf = async (eventId: string, player: string) =>
  (await db.select().from(s.rsvps).where(and(eq(s.rsvps.eventId, eventId), eq(s.rsvps.playerId, player))))[0];

describe("QA M14: Einladung fällt weg, Zusage auch", () => {
  it("ISSUE-001: Spieler aus Teilgruppe genommen: Zusage weg; neues Mitglied bekommt Bescheid zum kommenden Termin", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await playerId("Ben"), carla = await playerId("Carla");
    const g = (await send(coach, "post", `/teams/${ids.u11}/subgroups`, { name: "QA-Gruppe", playerIds: [ben] }).expect(201)).body;
    const e = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(4, { subgroupId: g.id })).expect(201)).body[0];
    await send(await login("eltern1@dummy.test"), "put", `/events/${e.id}/rsvp?player=${ben}`, { status: "yes" }).expect(200);
    expect(await rsvpOf(e.id, ben)).toBeTruthy();
    const carlaParent = await userId("eltern2@dummy.test");
    const before = (await db.select().from(s.notifications).where(and(eq(s.notifications.userId, carlaParent), eq(s.notifications.kind, "event_created")))).length;

    await send(coach, "patch", `/subgroups/${g.id}`, { playerIds: [carla] }).expect(200);

    expect(await rsvpOf(e.id, ben)).toBeUndefined();
    const after = (await db.select().from(s.notifications).where(and(eq(s.notifications.userId, carlaParent), eq(s.notifications.kind, "event_created")))).length;
    expect(after).toBe(before + 1);
    const counts = (await coach.get(`/events/${e.id}/rsvps`).expect(200)).body.counts;
    expect(counts).toEqual({ yes: 0, no: 0, maybe: 0, open: 1 });
  });

  it("ISSUE-002: „alle Termine“ auf „nur nominierte“: Zusagen zu kommenden Terminen ohne Nominierung fallen weg, nominierte bleiben", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const finn = await playerId("Finn");
    const e1 = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(5)).expect(201)).body[0];
    const e2 = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(6)).expect(201)).body[0];
    // Der Trainer antwortet für Finn (darf er im eigenen Team).
    await send(coach, "put", `/events/${e1.id}/rsvp?player=${finn}`, { status: "yes" }).expect(200);
    await send(coach, "put", `/events/${e2.id}/rsvp?player=${finn}`, { status: "yes" }).expect(200);
    await send(coach, "put", `/events/${e2.id}/nominations`, { playerIds: [finn] }).expect(200);

    await send(admin, "patch", `/teams/${ids.u11}/members/${finn}`, { eventsScope: "nominated" }).expect(200);

    expect(await rsvpOf(e1.id, finn)).toBeUndefined();
    expect(await rsvpOf(e2.id, finn)).toBeTruthy();
    await send(admin, "patch", `/teams/${ids.u11}/members/${finn}`, { eventsScope: "all" }).expect(200);
  });
  it("Review: neues Teilgruppenmitglied bei einer Serie: eine Nachricht mit Anzahl statt einer pro Termin", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await playerId("Ben"), carla = await playerId("Carla");
    const g = (await send(coach, "post", `/teams/${ids.u11}/subgroups`, { name: "QA-Serie", playerIds: [ben] }).expect(201)).body;
    const created = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(2, { subgroupId: g.id, weeklyCount: 4 })).expect(201)).body as any[];
    const carlaParent = await userId("eltern2@dummy.test");
    const mine = async () => db.select().from(s.notifications).where(and(eq(s.notifications.userId, carlaParent), eq(s.notifications.kind, "event_created")));
    const before = new Set((await mine()).map((n) => n.id));

    await send(coach, "patch", `/subgroups/${g.id}`, { playerIds: [ben, carla] }).expect(200);

    const fresh = (await mine()).filter((n) => !before.has(n.id) && n.channel === "email");
    expect(fresh.length).toBe(1);
    expect((fresh[0]!.payload as any).count).toBe(4);
    expect((fresh[0]!.payload as any).eventId).toBe(created.sort((x, y) => x.startsAt.localeCompare(y.startsAt))[0].id);
  });
});
