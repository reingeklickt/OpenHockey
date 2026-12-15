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

const DB = "openhockey_m10_test";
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
afterAll(() => app.close());



const pid = async (first: string) => (await db.select().from(s.players).where(and(eq(s.players.clubId, ids.clubId), eq(s.players.firstName, first))))[0]!.id;
let anna: string, ben: string, paul: string;
beforeAll(async () => { anna = await pid("Anna"); ben = await pid("Ben"); paul = await pid("Paul"); });

describe("M10 Teil A: sportliche Angaben", () => {
  it("Trainer setzt Position und Schusshand für sein Team, nicht für ein fremdes Team; Profil zeigt sie", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "patch", `/players/${anna}/sport`, { position: "defense", shoots: "left" }).expect(200);
    const prof = (await coach.get(`/players/${anna}/profile`).expect(200)).body;
    expect(prof.sport).toMatchObject({ position: "defense", shoots: "left", heightCm: null });
    expect(prof.edit).toMatchObject({ sport: true, selfFields: [], bodyMetrics: false });
    // Paul ist in der U13: Trainer der U11 sieht ihn nicht
    await send(coach, "patch", `/players/${paul}/sport`, { position: "forward" }).expect(404);
    // Ungültige Werte, leere Änderung, unbekannte Felder
    await send(coach, "patch", `/players/${anna}/sport`, { position: "keeper" }).expect(400);
    await send(coach, "patch", `/players/${anna}/sport`, {}).expect(400);
    await send(coach, "patch", `/players/${anna}/sport`, { firstName: "X" }).expect(400);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "profile:sport"));
    expect(audit.length).toBeGreaterThan(0);
  });

  it("Größe und Gewicht nur bei eingeschaltetem Vereinsschalter; Ausschalten löscht die Werte", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 150 }).expect(400);
    await send(coach, "put", "/club/profile-settings", { bodyMetricsEnabled: true, selfEditFields: [] }).expect(403);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: false, selfEditFields: ["body"] }).expect(400);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: true, selfEditFields: [] }).expect(200);
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 300 }).expect(400);
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 152, weightKg: 41 }).expect(200);
    expect((await coach.get(`/players/${anna}/profile`).expect(200)).body.sport).toMatchObject({ heightCm: 152, weightKg: 41 });
    // Eltern sehen die Werte ihres Kindes
    expect((await (await login("eltern@dummy.test")).get(`/players/${anna}/profile`).expect(200)).body.sport).toMatchObject({ heightCm: 152 });
    const off = (await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: false, selfEditFields: [] }).expect(200)).body;
    expect(off.cleared).toBe(1);
    const [row] = await db.select().from(s.players).where(eq(s.players.id, anna));
    expect(row).toMatchObject({ heightCm: null, weightKg: null, position: "defense" });
  });

  it("Selbstpflege: Eltern nur mit Freigabe des Vereins und nur freigegebene Felder; nie für fremde Kinder", async () => {
    const parent = await login("eltern@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(parent, "patch", `/players/${anna}/sport`, { shoots: "right" }).expect(403);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: true, selfEditFields: ["shoots", "body"] }).expect(200);
    expect((await parent.get(`/players/${anna}/profile`).expect(200)).body.edit).toMatchObject({ sport: false, selfFields: ["shoots", "body"] });
    await send(parent, "patch", `/players/${anna}/sport`, { shoots: "right", heightCm: 153 }).expect(200);
    await send(parent, "patch", `/players/${anna}/sport`, { position: "goalie" }).expect(403);
    await send(parent, "patch", `/players/${ben}/sport`, { shoots: "right" }).expect(404);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "profile:self"));
    expect(audit.length).toBe(1);
    // Trainer sehen keine Selbstpflege-Felder, sie dürfen ohnehin alles
    expect((await (await login("trainer@dummy.test")).get(`/players/${anna}/profile`).expect(200)).body.edit.selfFields).toEqual([]);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: false, selfEditFields: [] }).expect(200);
  });

  it("Rückennummern: eindeutig im Team, nur für Spieler im Team, im Kader und Profil sichtbar", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", `/teams/${ids.u11}/numbers/${anna}`, { number: 7 }).expect(200);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${anna}`, { number: 9 }).expect(200);
    const dup = await send(coach, "put", `/teams/${ids.u11}/numbers/${ben}`, { number: 9 }).expect(409);
    expect(dup.body.message).toContain("9");
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ben}`, { number: 100 }).expect(400);
    // Paul ist nicht in der U11, U13 sieht der Trainer nicht
    await send(coach, "put", `/teams/${ids.u11}/numbers/${paul}`, { number: 3 }).expect(404);
    await send(coach, "put", `/teams/${ids.u13}/numbers/${paul}`, { number: 3 }).expect(404);
    // Eltern dürfen keine Nummern vergeben (sehen den Kader nicht)
    await send(await login("eltern@dummy.test"), "put", `/teams/${ids.u11}/numbers/${anna}`, { number: 5 }).expect(404);
    // Kaderverantwortliche dürfen in allen Teams
    await send(await login("kader@dummy.test"), "put", `/teams/${ids.u13}/numbers/${paul}`, { number: 9 }).expect(200);
    const ov = (await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body;
    expect(ov.players.find((p: any) => p.id === anna)).toMatchObject({ number: 9, position: "defense" });
    const prof = (await coach.get(`/players/${anna}/profile`).expect(200)).body;
    expect(prof.sport.numbers).toEqual([{ teamId: ids.u11, teamName: "U11 A", number: 9 }]);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${anna}`, { number: null }).expect(200);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ben}`, { number: 9 }).expect(200);
  });

  it("Auskunft enthält die Angaben, Anonymisieren entfernt sie samt Nummern", async () => {
    const admin = await login("admin@dummy.test");
    const exp = (await admin.get(`/players/${ben}/export`).expect(200));
    const data = JSON.parse(exp.text);
    expect(data.jerseyNumbers).toEqual([{ team: "U11 A", number: 9 }]);
    expect(data.player).toHaveProperty("position");
    await db.update(s.players).set({ position: "goalie", shoots: "left" }).where(eq(s.players.id, ben));
    await send(admin, "post", `/players/${ben}/anonymize`).expect(201);
    const [row] = await db.select().from(s.players).where(eq(s.players.id, ben));
    expect(row).toMatchObject({ position: null, shoots: null, heightCm: null, weightKg: null });
    expect(await db.select().from(s.playerNumbers).where(eq(s.playerNumbers.playerId, ben))).toEqual([]);
  });

  it("fremder Verein: alles 404", async () => {
    const [other] = await db.insert(s.players).values({ clubId: ids.otherClubId, firstName: "Fremd", lastName: "B", birthDate: "2015-01-01" }).returning();
    const admin = await login("admin@dummy.test");
    await send(admin, "patch", `/players/${other!.id}/sport`, { position: "forward" }).expect(404);
    await send(admin, "put", `/teams/${ids.u11}/numbers/${other!.id}`, { number: 1 }).expect(404);
  });
});
