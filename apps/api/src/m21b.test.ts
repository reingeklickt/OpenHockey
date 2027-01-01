import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { runRetention } from "./retention";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { revokeAndDelete } from "./sensitive-consent";
import { setupApp } from "./setup";

const DB = "openhockey_m21b_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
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


describe("M21 Teil B: Körper- und Vitalwerte", () => {
  let anna: string, ben: string, carla: string;

  beforeAll(async () => {
    anna = await playerId("Anna"); // geb. 2016, unter 14
    ben = await playerId("Ben");
    carla = (await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId)))[2]!.id;
    // Ben und Carla sind 15 (Eltern noch Stellvertretung), damit Vitalwerte erlaubt sind.
    await db.update(s.players).set({ birthDate: "2011-05-01" }).where(eq(s.players.id, ben));
    await db.update(s.players).set({ birthDate: "2011-06-01" }).where(eq(s.players.id, carla));
  });

  it("Modul aus = 404, eingeschaltet ohne Einwilligung kein Speichern", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/players/${ben}/vitals`).expect(404);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/vital", { enabled: true }).expect(200);
    const r = (await coach.get(`/players/${ben}/vitals`).expect(200)).body;
    expect(r).toEqual(expect.objectContaining({ consent: "needs_parent", oldEnough: true, canEdit: false, entries: [] }));
    expect(r.definitions.map((d: any) => d.key)).toEqual(expect.arrayContaining(["vital_body_fat", "vital_resting_hr", "vital_bp_sys"]));
    await send(coach, "post", `/players/${ben}/vitals`, { values: { vital_resting_hr: 58 } }).expect(403);
  });

  it("unter 14 gibt es nichts einzuwilligen", async () => {
    const parent = await login("eltern@dummy.test");
    const mine = (await parent.get("/me/wellness-consents").expect(200)).body;
    expect(mine.purposes).toContain("vital");
    expect(mine.players.find((p: any) => p.playerId === anna).vital).toEqual(expect.objectContaining({ state: "too_young", canGrant: false }));
    await send(parent, "put", `/me/wellness-consents/${anna}/vital`).expect(403);
  });

  it("mit Einwilligung: eintragen, Paarregel Blutdruck, Protokoll nur für Trainerstab, andere Eltern sehen nichts", async () => {
    const p1 = await login("eltern1@dummy.test");
    expect((await send(p1, "put", `/me/wellness-consents/${ben}/vital`, { textVersion: 1 }).expect(200)).body.state).toBe("ok");
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", `/players/${ben}/vitals`, { values: { vital_bp_sys: 120 } }).expect(400);
    await send(coach, "post", `/players/${ben}/vitals`, { values: { vital_resting_hr: 400 } }).expect(400);
    await send(coach, "post", `/players/${ben}/vitals`, { measuredOn: "2026-12-01", values: { vital_resting_hr: 58, vital_bp_sys: 118, vital_bp_dia: 72 } }).expect(201);
    // Gleicher Tag ersetzt den Wert.
    await send(p1, "post", `/players/${ben}/vitals`, { measuredOn: "2026-12-01", values: { vital_resting_hr: 56 } }).expect(201);
    const own = (await p1.get(`/players/${ben}/vitals`).expect(200)).body;
    expect(own.entries.filter((e: any) => e.key === "vital_resting_hr")).toEqual([expect.objectContaining({ value: 56, measuredOn: "2026-12-01" })]);
    const logBefore = await db.select().from(s.vitalAccessLog).where(and(eq(s.vitalAccessLog.playerId, ben), eq(s.vitalAccessLog.action, "view")));
    expect(logBefore).toHaveLength(0); // Eltern lesen ohne Protokoll
    await coach.get(`/players/${ben}/vitals`).expect(200);
    const logAfter = await db.select().from(s.vitalAccessLog).where(and(eq(s.vitalAccessLog.playerId, ben), eq(s.vitalAccessLog.action, "view")));
    expect(logAfter).toHaveLength(1);
    await (await login("eltern2@dummy.test")).get(`/players/${ben}/vitals`).expect(404);
    await (await login("admin@dummy.test")).get(`/players/${ben}/vitals`).expect(404);
    // Blutdruck auch beim Löschen nur als Paar: der untere Wert geht mit, der Puls bleibt.
    const sys = own.entries.find((e: any) => e.key === "vital_bp_sys");
    await send(p1, "delete", `/players/${ben}/vitals/${sys.id}`).expect(200);
    expect((await p1.get(`/players/${ben}/vitals`).expect(200)).body.entries.map((e: any) => e.key)).toEqual(["vital_resting_hr"]);
    await send(p1, "post", `/players/${ben}/vitals`, { measuredOn: "2026-12-01", values: { vital_bp_sys: 118, vital_bp_dia: 72 } }).expect(201);
    // Auskunft enthält das Protokoll.
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.clubId, ids.clubId));
    // Keine Werte im Audit-Log. Ohne Zeitstempel und Ids: „…:04.118Z“ oder eine UUID mit „118“ ließ den Test zufällig scheitern.
    const contents = JSON.stringify(audit.map((x) => ({ action: x.action, subject: x.subject }))).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<id>");
    expect(contents).toContain("vital_bp_sys");
    expect(contents).not.toContain("118");
  });

  it("Widerruf löscht alle Vitalwerte, Löschlauf nach zwei Jahren und ohne Einwilligung", async () => {
    const p1 = await login("eltern1@dummy.test");
    const r = (await send(p1, "delete", `/me/wellness-consents/${ben}/vital`).expect(200)).body;
    expect(r.deleted).toBeGreaterThanOrEqual(3);
    expect((await p1.get(`/players/${ben}/vitals`).expect(200)).body.entries).toEqual([]);

    const p2 = await login("eltern2@dummy.test");
    await send(p2, "put", `/me/wellness-consents/${carla}/vital`, { textVersion: 1 }).expect(200);
    await send(p2, "post", `/players/${carla}/vitals`, { measuredOn: "2026-12-01", values: { vital_body_fat: 14.5 } }).expect(201);
    const later = new Date("2029-01-01T00:00:00Z");
    expect((await runRetention(db, new Date())).vital).toBe(0);
    expect((await runRetention(db, later)).vital).toBe(1);
  });

  it("Widerruf, während ein Wert ersetzt wird: kein Wert bleibt, und beide blockieren sich nicht", async () => {
    const p1 = await login("eltern1@dummy.test");
    const entry = { measuredOn: "2026-12-01", values: { vital_resting_hr: 58 } };
    await send(p1, "put", `/me/wellness-consents/${ben}/vital`, { textVersion: 1 }).expect(200);
    await send(p1, "post", `/players/${ben}/vitals`, entry).expect(201);
    let saving: Promise<{ status: number }> | undefined;
    // Der Widerruf hält die Spielerzeile; das Eintragen kommt dazwischen und muss auf ihn warten.
    await db.transaction(async (tx) => {
      await tx.select().from(s.players).where(eq(s.players.id, ben)).for("update");
      saving = send(p1, "post", `/players/${ben}/vitals`, entry).then((r: { status: number }) => r);
      await vi.waitFor(async () => expect((await db.execute(sql`select 1 from pg_stat_activity where datname = ${DB} and wait_event_type = 'Lock'`)).rows).toHaveLength(1), 5000);
      expect(await revokeAndDelete(tx, ids.clubId, ben, "vital", new Date())).toBe(1);
    });
    expect((await saving!).status).toBe(403);
    expect(await db.select().from(s.measurements).where(and(eq(s.measurements.playerId, ben), eq(s.measurements.source, "manual"), eq(s.measurements.value, "58")))).toEqual([]);
  });
});

describe("M21 Teil B: Löschlauf nach Einwilligungsstand", () => {
  it("löscht Vitalwerte, sobald die Einwilligung nicht mehr gilt (eigenes Konto ohne eigene Zustimmung)", async () => {
    const ben = await playerId("Ben");
    const p1 = await login("eltern1@dummy.test");
    await send(p1, "put", `/me/wellness-consents/${ben}/vital`, { textVersion: 1 }).expect(200);
    await send(p1, "post", `/players/${ben}/vitals`, { values: { vital_resting_hr: 60 } }).expect(201);
    expect((await runRetention(db, new Date())).vital).toBe(0);
    // Der Vereinsschalter „Wellness auch für Minderjährige“ betrifft Vitalwerte nicht: Ausschalten lässt sie stehen.
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(200);
    expect((await send(admin, "put", "/club/wellness-settings", { minors: false }).expect(200)).body.cleared).toBe(0);
    expect((await p1.get(`/players/${ben}/vitals`).expect(200)).body).toEqual(expect.objectContaining({ consent: "ok", entries: [expect.objectContaining({ value: 60 })] }));
    // Ben bekommt ein eigenes Spielerkonto: ab 14 muss er selbst zustimmen, die Zeile der Eltern bleibt aber unwiderrufen.
    const [u] = await db.insert(s.users).values({ name: "Ben Beispiel", email: "ben-m21b@dummy.test", emailVerified: true }).returning();
    await db.update(s.players).set({ userId: u!.id }).where(eq(s.players.id, ben));
    // Schon vor dem Löschlauf sieht der Trainerstab nichts mehr, und es entsteht kein Protokolleintrag über einen Lesezugriff.
    const coach = await login("trainer@dummy.test");
    const views = () => db.select().from(s.vitalAccessLog).where(and(eq(s.vitalAccessLog.playerId, ben), eq(s.vitalAccessLog.action, "view")));
    const before = (await views()).length;
    expect((await coach.get(`/players/${ben}/vitals`).expect(200)).body).toEqual(expect.objectContaining({ canEdit: false, entries: [] }));
    expect(await views()).toHaveLength(before);
    expect((await runRetention(db, new Date())).vital).toBe(1);
    await db.update(s.players).set({ userId: null }).where(eq(s.players.id, ben));
  });
});

describe("M21 Teil B: Testprogramme je Altersklasse", () => {
  it("Vorschläge kommen einmal, Programm passend zur Altersklasse; pflegen nur mit metric:manage", async () => {
    const coach = await login("trainer@dummy.test");
    const list = (await coach.get(`/teams/${ids.u11}/test-days`).expect(200)).body;
    const names = list.programs.map((p: any) => p.name);
    expect(names).toEqual(["Grundlagen Kinder", "Grundlagen U13", "Aufbau U15", "Aufbau U17", "Leistung ab U20"]);
    // Kraft mit Zusatzgewicht erst ab U17
    expect(list.programs.find((p: any) => p.name === "Aufbau U15").keys).not.toContain("test_squat_3rm");
    expect(list.programs.find((p: any) => p.name === "Aufbau U17").keys).toContain("test_squat_3rm");
    // U11 nach Jahrgang: die meisten Spieler 9–10 → Kinderprogramm
    expect(list.suggestedProgramId).toBe(list.programs.find((p: any) => p.name === "Grundlagen Kinder").id);
    expect((await coach.get("/tests/programs").expect(200)).body.programs).toHaveLength(5);

    await send(coach, "post", "/tests/programs", { name: "Eigenes", ageFrom: 9, ageTo: 10, keys: ["test_sprint_30"] }).expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "post", "/tests/programs", { name: "Eigenes", ageFrom: 9, ageTo: 10, keys: ["gibt_es_nicht"] }).expect(400);
    await send(admin, "post", "/tests/programs", { name: "Eigenes", ageFrom: 10, ageTo: 9, keys: ["test_sprint_30"] }).expect(400);
    const { id } = (await send(admin, "post", "/tests/programs", { name: "Eigenes", ageFrom: 9, ageTo: 10, keys: ["test_sprint_30", "test_pullups"] }).expect(201)).body;
    // Enger als das Kinderprogramm (4–10) bei gleicher Spielerzahl → Vorschlag wechselt
    expect((await coach.get(`/teams/${ids.u11}/test-days`).expect(200)).body.suggestedProgramId).toBe(id);
    await send(admin, "put", `/tests/programs/${id}`, { name: "Eigenes 2", ageFrom: 9, ageTo: 10, keys: ["test_pullups"] }).expect(200);
    const mine = (await admin.get("/tests/programs").expect(200)).body.programs.find((p: any) => p.id === id);
    expect(mine).toEqual(expect.objectContaining({ name: "Eigenes 2", keys: ["test_pullups"], template: false }));
    await send(admin, "delete", `/tests/programs/${id}`).expect(200);
    // #369: Umbenennen behält einen inzwischen ausgeblendeten Test, neu hinein kommt er nicht.
    const x = (await send(admin, "post", "/tests/programs", { name: "X", ageFrom: 9, ageTo: 10, keys: ["test_sprint_30", "test_pullups"] }).expect(201)).body.id;
    const keysOf = async () => (await admin.get("/tests/programs").expect(200)).body.programs.find((p: { id: string }) => p.id === x).keys;
    await send(admin, "patch", "/tests/catalog/test_pullups", { archived: true }).expect(200);
    await send(admin, "put", `/tests/programs/${x}`, { name: "Y", ageFrom: 9, ageTo: 10, keys: await keysOf() }).expect(200);
    await send(admin, "patch", "/tests/catalog/test_pullups", { archived: false }).expect(200);
    expect(await keysOf()).toEqual(["test_sprint_30", "test_pullups"]);
    await send(admin, "put", `/tests/programs/${x}`, { name: "Y", ageFrom: 9, ageTo: 10, keys: ["test_sprint_30"] }).expect(200);
    await send(admin, "patch", "/tests/catalog/test_pullups", { archived: true }).expect(200);
    await send(admin, "put", `/tests/programs/${x}`, { name: "Y", ageFrom: 9, ageTo: 10, keys: ["test_sprint_30", "test_pullups"] }).expect(400);
    await send(admin, "patch", "/tests/catalog/test_pullups", { archived: false }).expect(200);
    await send(admin, "delete", `/tests/programs/${x}`).expect(200);
    // Anderer Verein sieht nichts davon und bekommt eigene Vorschläge
    const other = await db.select().from(s.testPrograms).where(eq(s.testPrograms.clubId, ids.otherClubId));
    expect(other).toHaveLength(0);
  });
});
