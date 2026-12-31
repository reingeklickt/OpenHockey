import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_views_test";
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


const H = 3600_000;
let anna: string, paul: string, ben: string, past: string, future: string;
/** Erwartete Beteiligung direkt aus der Datenbank: vergangene, nicht abgesagte U11-Termine und Zusagen „ja“. */
async function expected(player: string) {
  const evs = (await db.select().from(s.events).where(eq(s.events.teamId, ids.u11))).filter((e) => e.status !== "cancelled" && e.endsAt < new Date());
  const yes = (await db.select().from(s.rsvps).where(and(eq(s.rsvps.playerId, player), eq(s.rsvps.status, "yes")))).filter((r) => evs.some((e) => e.id === r.eventId));
  return { yes: yes.length, total: evs.length };
}
const pid = async (first: string) => (await db.select().from(s.players).where(and(eq(s.players.clubId, ids.clubId), eq(s.players.firstName, first))))[0]!.id;

beforeAll(async () => {
  anna = await pid("Anna"); paul = await pid("Paul"); ben = await pid("Ben");
  const [admin] = await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"));
  const now = Date.now();
  const [p] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: new Date(now - 48 * H), endsAt: new Date(now - 46 * H), location: "Halle" }).returning();
  await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: new Date(now - 30 * H), endsAt: new Date(now - 28 * H), location: "Halle", status: "cancelled" });
  const [f] = await db.insert(s.events).values({ teamId: ids.u11, type: "game", startsAt: new Date(now + 72 * H), endsAt: new Date(now + 74 * H), location: "Stadion" }).returning();
  past = p!.id; future = f!.id;
  await db.insert(s.rsvps).values([
    { eventId: past, playerId: anna, status: "yes", answeredByUserId: admin!.id },
    { eventId: past, playerId: ben, status: "no", answeredByUserId: admin!.id },
    { eventId: future, playerId: anna, status: "maybe", answeredByUserId: admin!.id },
  ]);
  await db.insert(s.helperTasks).values({ eventId: future, kind: "Kuchen", slots: 2, createdBy: admin!.id });
});

describe("M9 Teil D: GET /events (Kalender)", () => {
  const range = () => `from=${new Date(Date.now() - 5 * 86400_000).toISOString()}&to=${new Date(Date.now() + 10 * 86400_000).toISOString()}`;

  it("Admin sieht alle Teams, Trainer nur sein Team, Eltern die Teams ihrer Kinder", async () => {
    const admin = (await (await login("admin@dummy.test")).get(`/events?${range()}`).expect(200)).body;
    expect(admin.events.some((e: any) => e.id === past)).toBe(true);
    expect(admin.truncated).toBe(false);
    expect(admin.events.find((e: any) => e.id === future)).toMatchObject({ teamName: "U11 A", canEdit: true, status: "planned" });
    const coach = (await (await login("trainer@dummy.test")).get(`/events?${range()}`).expect(200)).body;
    expect(new Set(coach.events.map((e: any) => e.teamId))).toEqual(new Set([ids.u11]));
    const parent = (await (await login("eltern@dummy.test")).get(`/events?${range()}`).expect(200)).body;
    expect(parent.events.every((e: any) => e.canEdit === false)).toBe(true);
  });

  it("Teamfilter: fremdes oder nicht sichtbares Team 404, abgesagte Termine bleiben drin", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/events?${range()}&team=${ids.u13}`).expect(404);
    const u11 = (await coach.get(`/events?${range()}&team=${ids.u11}`).expect(200)).body;
    expect(u11.events.some((e: any) => e.status === "cancelled")).toBe(true);
    const fremd = await login("admin@fremd.test");
    expect((await fremd.get(`/events?${range()}`).expect(200)).body.events).toEqual([]);
    await fremd.get(`/events?${range()}&team=${ids.u11}`).expect(404);
  });

  it("Zeitraum muss gültig und höchstens 45 Tage lang sein; Grenzen: [from, to)", async () => {
    const admin = await login("admin@dummy.test");
    await admin.get("/events").expect(400);
    await admin.get("/events?from=x&to=y").expect(400);
    const t = Date.now();
    await admin.get(`/events?from=${new Date(t).toISOString()}&to=${new Date(t - 1).toISOString()}`).expect(400);
    await admin.get(`/events?from=${new Date(t).toISOString()}&to=${new Date(t + 46 * 86400_000).toISOString()}`).expect(400);
    const [f] = await db.select().from(s.events).where(eq(s.events.id, future));
    // Endet ein Termin genau bei from, gehört er nicht dazu; beginnt er genau bei to, auch nicht.
    const atEnd = (await admin.get(`/events?from=${f!.endsAt.toISOString()}&to=${new Date(f!.endsAt.getTime() + H).toISOString()}`).expect(200)).body;
    expect(atEnd.events.some((e: any) => e.id === future)).toBe(false);
    const atStart = (await admin.get(`/events?from=${new Date(f!.startsAt.getTime() - H).toISOString()}&to=${f!.startsAt.toISOString()}`).expect(200)).body;
    expect(atStart.events.some((e: any) => e.id === future)).toBe(false);
  });
});

describe("M9 Teil D: GET /teams/:id/overview (Kader)", () => {
  it("Trainer des Teams sieht Kader, Beteiligung (ohne abgesagte) und die nächsten 14 Tage, aber kein Geburtsdatum", async () => {
    const o = (await (await login("trainer@dummy.test")).get(`/teams/${ids.u11}/overview`).expect(200)).body;
    expect(o.team.name).toBe("U11 A");
    expect(o.players.find((p: any) => p.id === anna).participation).toEqual(await expected(anna));
    expect(o.players.find((p: any) => p.id === ben).participation).toEqual(await expected(ben));
    expect((await expected(anna)).yes).toBeGreaterThan((await expected(ben)).yes); // „nein“ zählt nicht
    expect(JSON.stringify(o)).not.toMatch(/birthDate|email|parents/);
    const f = o.upcoming.find((e: any) => e.id === future);
    expect(f.counts.maybe).toBe(1);
    expect(f.counts.yes + f.counts.maybe + f.counts.no + f.counts.open).toBe(o.players.length);
    expect(f.freeHelperSlots).toBe(2);
  });

  it("Admin und Kader dürfen, Trainer anderes Team, Eltern und fremder Verein bekommen 404", async () => {
    await (await login("admin@dummy.test")).get(`/teams/${ids.u13}/overview`).expect(200);
    await (await login("kader@dummy.test")).get(`/teams/${ids.u11}/overview`).expect(200);
    await (await login("trainer@dummy.test")).get(`/teams/${ids.u13}/overview`).expect(404);
    await (await login("eltern@dummy.test")).get(`/teams/${ids.u11}/overview`).expect(404);
    await (await login("admin@fremd.test")).get(`/teams/${ids.u11}/overview`).expect(404);
  });
});

describe("M9 Teil D: GET /players/:id/profile", () => {
  it("Trainer: Name, Teams, Termine mit Antwort, Beteiligung, Ausfall; kein Geburtsdatum, keine Eltern, kein Konto", async () => {
    const p = (await (await login("trainer@dummy.test")).get(`/players/${anna}/profile`).expect(200)).body;
    expect(p).toMatchObject({ firstName: "Anna", manage: null, canEditAvailability: true });
    expect(p.teams.map((t: any) => t.name)).toEqual(["U11 A"]);
    expect(p.next.find((e: any) => e.id === future).answer).toBe("maybe");
    expect(p.last.find((e: any) => e.id === past).answer).toBe("yes");
    expect(p.participation).toEqual(await expected(anna));
    expect(JSON.stringify(p)).not.toMatch(/birthDate|@/);
  });

  it("Admin und Kader sehen zusätzlich Geburtsdatum, Eltern und Kontostatus", async () => {
    const p = (await (await login("kader@dummy.test")).get(`/players/${anna}/profile`).expect(200)).body;
    expect(p.manage.birthDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p.manage.parents.map((x: any) => x.email)).toContain("eltern@dummy.test");
    expect(p.manage.account).toBeNull();
  });

  it("Eltern sehen ihr Kind (ohne Verwaltungsdaten), nicht fremde Kinder; Trainer kein Kind aus fremdem Team; fremder Verein 404", async () => {
    const parent = await login("eltern@dummy.test");
    const own = (await parent.get(`/players/${anna}/profile`).expect(200)).body;
    expect(own.manage).toBeNull();
    await parent.get(`/players/${ben}/profile`).expect(404);
    await (await login("trainer@dummy.test")).get(`/players/${paul}/profile`).expect(404);
    await (await login("admin@fremd.test")).get(`/players/${anna}/profile`).expect(404);
    await (await login("admin@dummy.test")).get(`/players/00000000-0000-4000-8000-000000000000/profile`).expect(404);
  });
});
