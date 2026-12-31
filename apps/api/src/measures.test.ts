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

// #93: Maßnahmen über mehrere Teams (Lehrgang, Turnier, Fahrt)
const DB = "openhockey_measures_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
const player = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!;
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };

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

describe("#93 Maßnahmen", () => {
  let measureId = "";

  it("Admin legt einen Lehrgang für U11 und U13 an; Trainer darf das nicht", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.post("/measures").send({ title: "Lehrgang", kind: "camp", startsOn: day(10), endsOn: day(12), teamIds: [ids.u11] }).expect(403);
    const adm = await login("admin@dummy.test");
    await adm.post("/measures").send({ title: "X", kind: "camp", startsOn: day(12), endsOn: day(10), teamIds: [ids.u11] }).expect(400);
    // Team aus einem fremden Verein gibt es hier nicht.
    const [foreign] = await db.insert(s.teams).values({ clubId: ids.otherClubId, seasonId: (await db.select().from(s.seasons).where(eq(s.seasons.clubId, ids.otherClubId)))[0]?.id
      ?? (await db.insert(s.seasons).values({ clubId: ids.otherClubId, name: "S", startDate: "2026-08-01", endDate: "2027-07-31" }).returning())[0]!.id, name: "Fremd", ageGroup: "U11" }).returning();
    await adm.post("/measures").send({ title: "X", kind: "camp", startsOn: day(10), endsOn: day(12), teamIds: [foreign!.id] }).expect(400);
    const r = await adm.post("/measures").send({ title: "Sichtungslehrgang", kind: "camp", startsOn: day(10), endsOn: day(12), location: "Sportschule", teamIds: [ids.u11, ids.u13] }).expect(201);
    measureId = r.body.id;
    const me = (await adm.get("/me").expect(200)).body;
    expect(me.canManageMeasures).toBe(true);
  });

  it("Teilnehmer nur aus den Teams, Personen aus dem Verein; Antworten bleiben beim Ersetzen", async () => {
    const adm = await login("admin@dummy.test");
    const c = (await adm.get(`/measures/${measureId}/candidates`).expect(200)).body;
    expect(c.teams.map((t: any) => t.name)).toEqual(["U11 A", "U13 A"]);
    expect(c.teams[0].players).toHaveLength(10);
    expect(c.teams[0].staff.map((x: any) => x.name)).toEqual(["Maria Manager", "Tom Trainer"]);
    const anna = await player("Anna"), paul = await player("Paul"), ben = await player("Ben");
    const coachId = await userId("trainer@dummy.test");
    const fremd = await userId("admin@fremd.test");
    await adm.put(`/measures/${measureId}/participants`).send({ playerIds: [anna.id], staff: [{ userId: fremd }] }).expect(404);
    await adm.put(`/measures/${measureId}/participants`).send({ playerIds: [anna.id, paul.id, ben.id], staff: [{ userId: coachId, function: "Leitung" }] }).expect(200);
    const d1 = (await adm.get(`/measures/${measureId}`).expect(200)).body;
    const annaRow = d1.players.find((p: any) => p.firstName === "Anna");
    await adm.patch(`/measure-participants/${annaRow.id}`).send({ status: "confirmed" }).expect(200);
    const r = (await adm.put(`/measures/${measureId}/participants`).send({ playerIds: [anna.id, paul.id], staff: [{ userId: coachId, function: "Leitung" }] }).expect(200)).body;
    expect(r).toMatchObject({ players: 2, staff: 1, added: 0, removed: 1 });
    const d2 = (await adm.get(`/measures/${measureId}`).expect(200)).body;
    expect(d2.players.map((p: any) => p.firstName).sort()).toEqual(["Anna", "Paul"]);
    expect(d2.players.find((p: any) => p.firstName === "Anna").status).toBe("confirmed");
    expect(d2.staff).toEqual([expect.objectContaining({ name: "Tom Trainer", function: "Leitung", status: "invited" })]);
    expect(d2.counts).toEqual({ invited: 2, confirmed: 1, declined: 0 });
  });

  it("Eltern sehen nur Rahmen, Termine und ihr Kind, sagen für es zu; fremde Eltern sehen nichts", async () => {
    const adm = await login("admin@dummy.test");
    const start = new Date(`${day(10)}T08:00:00Z`);
    await adm.post(`/measures/${measureId}/events`).send({ title: "Anreise", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3600_000).toISOString(), location: "Bahnhof" }).expect(201);
    // Außerhalb des Zeitraums (eine Woche später) geht nicht.
    const late = new Date(`${day(20)}T08:00:00Z`);
    await adm.post(`/measures/${measureId}/events`).send({ title: "Zu spät", startsAt: late.toISOString(), endsAt: new Date(late.getTime() + 3600_000).toISOString() }).expect(400);
    await adm.post(`/measures/${measureId}/tasks`).send({ title: "Unterkunft buchen", dueOn: day(-1) }).expect(201);

    const parent = await login("eltern@dummy.test");
    const list = (await parent.get("/measures").expect(200)).body;
    expect(list.canManage).toBe(false);
    expect(list.measures).toHaveLength(1);
    expect(list.measures[0].tasks).toBeNull();
    expect(list.measures[0].mine.map((x: any) => x.status).sort()).toEqual(["confirmed", "invited"]);
    const d = (await parent.get(`/measures/${measureId}`).expect(200)).body;
    expect(d.level).toBe("own");
    expect(d.players).toBeNull();
    expect(d.tasks).toBeNull();
    expect(d.events.map((e: any) => e.title)).toEqual(["Anreise"]);
    const paulRow = d.mine.find((x: any) => x.name === "Paul");
    expect(paulRow.canAnswer).toBe(true);
    await parent.patch(`/measure-participants/${paulRow.id}`).send({ status: "declined" }).expect(200);
    await parent.post(`/measures/${measureId}/events`).send({ title: "x", startsAt: start.toISOString(), endsAt: start.toISOString() }).expect(403);

    const other = await login("eltern3@dummy.test");
    expect((await other.get("/measures").expect(200)).body.measures).toEqual([]);
    await other.get(`/measures/${measureId}`).expect(404);
    await other.patch(`/measure-participants/${paulRow.id}`).send({ status: "confirmed" }).expect(404);
  });

  it("Trainerstab der Teams liest alles, Aufgabe: nur wer sie hat, ändert den Status", async () => {
    const adm = await login("admin@dummy.test");
    const managerId = await userId("manager@dummy.test");
    const t = (await adm.post(`/measures/${measureId}/tasks`).send({ title: "Bus organisieren", assigneeUserId: managerId, dueOn: day(5) }).expect(201)).body;
    const coach = await login("trainer@dummy.test");
    const d = (await coach.get(`/measures/${measureId}`).expect(200)).body;
    expect(d.level).toBe("full");
    expect(d.tasks.map((x: any) => x.title)).toEqual(["Unterkunft buchen", "Bus organisieren"]);
    expect(d.tasks[0].overdue).toBe(true);
    expect(d.progress).toEqual({ total: 2, done: 0, overdue: 1 });
    await coach.patch(`/measure-tasks/${t.id}`).send({ status: "done" }).expect(403);
    const manager = await login("manager@dummy.test");
    await manager.patch(`/measure-tasks/${t.id}`).send({ title: "Anders" }).expect(403);
    await manager.patch(`/measure-tasks/${t.id}`).send({ status: "done" }).expect(200);
    const [row] = await db.select().from(s.measureTasks).where(eq(s.measureTasks.id, t.id));
    expect(row!.status).toBe("done");
    expect(row!.doneAt).not.toBeNull();
    // Trainer nimmt selbst teil und sagt für sich zu.
    const self = d.mine.find((x: any) => x.self);
    await coach.patch(`/measure-participants/${self.id}`).send({ status: "confirmed" }).expect(200);
  });

  it("Team entfernen nimmt dessen Spieler heraus; Löschen räumt alles ab; Modul aus = 404", async () => {
    const adm = await login("admin@dummy.test");
    await adm.patch(`/measures/${measureId}`).send({ teamIds: [ids.u11] }).expect(200);
    const d = (await adm.get(`/measures/${measureId}`).expect(200)).body;
    expect(d.players.map((p: any) => p.firstName)).toEqual(["Anna"]);
    expect(d.staff).toHaveLength(1);
    // Spieler-Anonymisieren löscht die Teilnahme; die Auskunft nennt sie vorher.
    const anna = await player("Anna");
    const exp = await adm.get(`/players/${anna.id}/export`).expect(200);
    expect(JSON.parse(exp.text).measures).toEqual([expect.objectContaining({ title: "Sichtungslehrgang", status: "confirmed" })]);
    await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "measures", enabled: false });
    await adm.get("/measures").expect(404);
    await db.delete(s.clubModules).where(and(eq(s.clubModules.clubId, ids.clubId), eq(s.clubModules.moduleId, "measures")));
    await adm.delete(`/measures/${measureId}`).expect(200);
    expect(await db.select().from(s.measureParticipants)).toEqual([]);
    expect(await db.select().from(s.measureTasks)).toEqual([]);
  });
});

describe("#93 Maßnahmen: Grenzen", () => {
  it("Höchstdauer gilt auch, wenn nur ein Datum geändert wird", async () => {
    const adm = await login("admin@dummy.test");
    const r = (await adm.post("/measures").send({ title: "Kurz", kind: "trip", startsOn: day(10), endsOn: day(11), teamIds: [ids.u11] }).expect(201)).body;
    await adm.patch(`/measures/${r.id}`).send({ endsOn: day(200) }).expect(400);
    await adm.patch(`/measures/${r.id}`).send({ endsOn: day(30) }).expect(200);
  });
});
