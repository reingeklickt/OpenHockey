import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createDb, loadActorContext, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_erinnern_test";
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
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;


const reminders = async (eventId: string) =>
  db.select().from(s.notifications).where(and(eq(s.notifications.kind, "reminder_rsvp"), sql`${s.notifications.payload}->>'eventId' = ${eventId}`));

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

async function newEvent(coach: any, days = 3) {
  const start = new Date(Date.now() + days * 86400_000);
  const r = await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 5400_000).toISOString(), location: "Halle" }).expect(201);
  return (Array.isArray(r.body) ? r.body[0] : r.body.events?.[0] ?? r.body).id as string;
}

describe("Familien erinnern (Design Teil 2)", () => {
  it("Trainer erinnert nur Familien ohne Antwort, ein zweites Mal erst nach der Sperrzeit", async () => {
    const coach = await login("trainer@dummy.test");
    const eventId = await newEvent(coach);
    const parent = await login("eltern@dummy.test");
    const parentId = await userId("eltern@dummy.test");
    await send(parent, "put", `/events/${eventId}/rsvp?player=${await playerId("Anna")}`, { status: "yes" }).expect(200);
    const r = await send(coach, "post", `/events/${eventId}/remind`).expect(201);
    expect(r.body.families).toBeGreaterThan(0);
    const sent = await reminders(eventId);
    expect(sent.length).toBe(r.body.families);
    // Anna hat zugesagt (ihr Bruder spielt in einem anderen Team): ihre Familie bekommt nichts, niemand liest „Anna“.
    expect(sent.filter((n) => n.userId === parentId)).toHaveLength(0);
    expect(sent.every((n) => !((n.payload as { children: string[] }).children).some((c) => c.startsWith("Anna")))).toBe(true);
    const again = await send(coach, "post", `/events/${eventId}/remind`).expect(409);
    expect(again.body.message).toMatch(/schon erinnert/);
    expect((await reminders(eventId)).length).toBe(sent.length);
    const audit = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "event:update"), sql`${s.auditLog.subject}->>'op' = 'remind'`, sql`${s.auditLog.subject}->>'eventId' = ${eventId}`));
    expect(audit.length).toBe(1);
    // Die Terminseite kennt die Sperre und zeigt „erinnert um …“ statt des Knopfs; Eltern sehen den Zeitpunkt nicht.
    const ev = await coach.get(`/events/${eventId}`).expect(200);
    expect(ev.body.remindedAt).toBe(new Date(r.body.remindedAt).toISOString());
    expect(ev.body.remindCooldownHours).toBe(12);
    expect((await parent.get(`/events/${eventId}`).expect(200)).body.remindedAt).toBeNull();
  });

  // Regression: ISSUE-001 — offene Kinder ohne Elternkonto meldeten „Alle Familien haben schon geantwortet“
  // Found by /qa on 2026-12-18
  // Report: openhockey/qa-18-12-design-teil3-5/QA-Design-Teil-3-5.md
  it("Offene Kinder ohne Elternkonto: Meldung nennt den Grund statt „alle haben geantwortet“", async () => {
    const coach = await login("trainer@dummy.test");
    const eventId = await newEvent(coach, 5);
    const [kid] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Ohne", lastName: "Familie", birthDate: "2016-05-01" }).returning();
    await db.insert(s.teamMemberships).values({ playerId: kid!.id, teamId: ids.u11, validFrom: new Date(Date.now() - 86400_000) });
    const coachId = await userId("trainer@dummy.test");
    const others = (await db.select({ id: s.teamMemberships.playerId }).from(s.teamMemberships).where(eq(s.teamMemberships.teamId, ids.u11)))
      .map((r) => r.id).filter((id) => id !== kid!.id);
    await db.insert(s.rsvps).values(others.map((playerId) => ({ eventId, playerId, status: "yes" as const, answeredByUserId: coachId })));
    const r = await send(coach, "post", `/events/${eventId}/remind`).expect(409);
    expect(r.body.message).not.toMatch(/schon geantwortet/);
    expect(r.body.message).toMatch(/kein Elternkonto|kein Konto/);
    expect((await reminders(eventId)).length).toBe(0);
  });

  it("Eltern dürfen nicht erinnern, abgesagte Termine nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const eventId = await newEvent(coach, 4);
    await send(await login("eltern@dummy.test"), "post", `/events/${eventId}/remind`).expect(403);
    await send(coach, "post", `/events/${eventId}/cancel`).expect(201);
    await send(coach, "post", `/events/${eventId}/remind`).expect(409);
    expect((await reminders(eventId)).length).toBe(0);
  });
});
