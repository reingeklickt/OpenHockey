import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { NotificationWorker } from "./notifications";

const DB = "openhockey_qa_loeschung_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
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
const player = async (first: string) => (await db.select().from(s.players).where(eq(s.players.firstName, first)))[0]!;
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);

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
  worker = app.get(NotificationWorker);
});
afterAll(() => app?.close());


// Regressionstests aus /qa des Löschablaufs (11.12.).
describe("Löschablauf (/qa)", () => {
  it("ISSUE-001: Konto löschen sagt die eigenen künftigen Fahrten mit Mitfahrern ab und informiert deren Eltern", async () => {
    const [driver] = await db.select().from(s.users).where(eq(s.users.email, "eltern1@dummy.test"));
    const anna = await player("Anna");
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: inHours(30), endsAt: inHours(31), location: "Halle" }).returning();
    const [cp] = await db.insert(s.carpools).values({ eventId: ev!.id, driverUserId: driver!.id, seats: 3, departurePlace: "Parkplatz Nord", departsAt: inHours(29) }).returning();
    await db.insert(s.carpoolRiders).values({ carpoolId: cp!.id, playerId: anna.id, requestedBy: driver!.id });
    await worker.runOnce(); outbox.length = 0;
    await send(await login("eltern1@dummy.test"), "post", "/me/delete", { password: "dummy-passwort" }).expect(201);
    expect(await db.select().from(s.carpools).where(eq(s.carpools.id, cp!.id))).toHaveLength(0);
    await worker.runOnce();
    const mail = outbox.find((m) => m.to === "eltern@dummy.test" && /Fahrgemeinschaft/.test(m.subject));
    expect(mail?.text).toContain("Anna");
    expect(mail?.text).toContain("Parkplatz Nord");
    expect(mail?.text).not.toContain("Elternteil 1"); // Name der gelöschten Person steht nicht in der Mail
  });

  it("ISSUE-002: offener Löschantrag steht in den Stammdaten", async () => {
    const paul = await player("Paul");
    const admin = await login("admin@dummy.test");
    expect((await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === paul.id).erasureRequestedAt).toBeNull();
    const parent = await login("eltern@dummy.test");
    await send(parent, "post", `/players/${paul.id}/erasure-request`).expect(201);
    const first = (await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === paul.id).erasureRequestedAt;
    expect(first).toBeTruthy();
    await send(parent, "post", `/players/${paul.id}/erasure-request`).expect(201); // Wiederholung ändert das Datum nicht
    expect((await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === paul.id).erasureRequestedAt).toBe(first);
  });

  it("ISSUE-003: Personenliste zeigt anonymisierte Kinder nicht mehr bei den Eltern", async () => {
    const paul = await player("Paul");
    const admin = await login("admin@dummy.test");
    await send(admin, "post", `/players/${paul.id}/anonymize`).expect(201);
    const petra = (await admin.get("/admin/users").expect(200)).body.users.find((u: any) => u.email === "eltern@dummy.test");
    expect(petra.children.map((c: any) => c.firstName)).toEqual(["Anna"]);
  });

  it("ISSUE-004: Konto löschen meldet dem Trainerstab Helferdienste, die dadurch wieder offen sind", async () => {
    const [helper] = await db.select().from(s.users).where(eq(s.users.email, "eltern2@dummy.test"));
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "game", startsAt: inHours(50), endsAt: inHours(52), location: "Halle" }).returning();
    const [trainer] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const [task] = await db.insert(s.helperTasks).values({ eventId: ev!.id, kind: "Kuchen", slots: 1, createdBy: trainer!.id }).returning();
    await db.insert(s.helperSignups).values({ taskId: task!.id, userId: helper!.id, forPlayerId: (await player("Carla")).id });
    await worker.runOnce(); outbox.length = 0;
    await send(await login("eltern2@dummy.test"), "post", "/me/delete", { password: "dummy-passwort" }).expect(201);
    await worker.runOnce();
    const mail = outbox.find((m) => m.to === "trainer@dummy.test" && /Helferdienst/.test(m.subject));
    expect(mail?.text).toContain("Kuchen");
    expect(mail?.text).not.toContain("Elternteil 2");
    expect(outbox.filter((m) => m.to === "trainer@dummy.test" && /Helferdienst/.test(m.subject))).toHaveLength(1);
  });


  it("ISSUE-004b: Team ohne Trainerstab – frei gewordener Helferdienst geht an die Admins", async () => {
    const [helper] = await db.select().from(s.users).where(eq(s.users.email, "manager@dummy.test"));
    const [trainer] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const [team] = await db.insert(s.teams).values({ clubId: ids.clubId, seasonId: (await db.select().from(s.teams).where(eq(s.teams.id, ids.u11)))[0]!.seasonId, name: "Ohne Trainer", ageGroup: "U9" }).returning();
    const [ev] = await db.insert(s.events).values({ teamId: team!.id, type: "game", startsAt: inHours(70), endsAt: inHours(72), location: "Halle" }).returning();
    const [task] = await db.insert(s.helperTasks).values({ eventId: ev!.id, kind: "Kasse", slots: 1, createdBy: trainer!.id }).returning();
    await db.insert(s.helperSignups).values({ taskId: task!.id, userId: helper!.id });
    await worker.runOnce(); outbox.length = 0;
    await send(await login("manager@dummy.test"), "post", "/me/delete", { password: "dummy-passwort" }).expect(201);
    await worker.runOnce();
    expect(outbox.find((m) => m.to === "admin@dummy.test" && /Helferdienst/.test(m.subject))?.text).toContain("Kasse");
  });
  it("ISSUE-005: Admin kann einen Löschantrag ablehnen, ein neuer Antrag danach ist wieder neu", async () => {
    const emil = await player("Emil");
    const [link] = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.playerId, emil.id));
    const [u] = await db.select().from(s.users).where(eq(s.users.id, link!.parentUserId));
    const parent = await login(u!.email);
    const admin = await login("admin@dummy.test");
    const open = async () => (await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === emil.id).erasureRequestedAt;
    await send(admin, "post", `/players/${emil.id}/erasure-request/decline`).expect(404); // kein offener Antrag
    await send(parent, "post", `/players/${emil.id}/erasure-request`).expect(201);
    expect(await open()).toBeTruthy();
    await send(await login("kader@dummy.test"), "post", `/players/${emil.id}/erasure-request/decline`).expect(403);
    await send(admin, "post", `/players/${emil.id}/erasure-request/decline`).expect(201);
    expect(await open()).toBeNull();
    // Neuer Antrag nach der Ablehnung: wieder eine Mail an die Admins
    await worker.runOnce(); outbox.length = 0;
    expect((await send(parent, "post", `/players/${emil.id}/erasure-request`).expect(201)).body.alreadyRequested).toBe(false);
    await worker.runOnce();
    expect(outbox.filter((m) => m.to === "admin@dummy.test" && /Löschantrag/.test(m.subject))).toHaveLength(1);
    expect(await open()).toBeTruthy();
  });
});
