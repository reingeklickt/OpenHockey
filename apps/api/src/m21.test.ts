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

const DB = "openhockey_m21_test";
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
const metricId = async (key: string, clubId = ids.clubId) =>
  (await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.key, key))))[0]!.id;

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

const day = async (agent: any, heldOn: string, name: string, keys = ["test_sprint_30", "test_broad_jump"]) =>
  (await send(agent, "post", "/test-days", { teamId: ids.u11, heldOn, name, metricKeys: keys }).expect(201)).body.id as string;
const put = (agent: any, dayId: string, player: string, key: string, attempt: number, value: number) =>
  send(agent, "put", `/test-days/${dayId}/results/${player}/${key}/${attempt}`, { value }).expect(200);

describe("M21 Teil A: Mindest- und Zielwert, Altersklasse, Position, Bereich", () => {
  let anna: string, ben: string, area: string, d: string;

  beforeAll(async () => {
    const coach = await login("trainer@dummy.test");
    anna = await playerId("Anna"); // geb. 2016-01-15, U11
    ben = await playerId("Ben"); // geb. 2016-02-15
    await db.update(s.players).set({ position: "goalie" }).where(eq(s.players.id, ben));
    [{ id: area }] = await db.insert(s.areas).values({ clubId: ids.clubId, name: "Damen" }).returning({ id: s.areas.id }) as [{ id: string }];
    // Testtag im März: am Testtag sind beide 11, nach Jahrgang (Saisonbeginn 2026) 10.
    d = await day(coach, "2027-03-01", "Frühjahr", ["test_pullups"]);
    await put(coach, d, anna, "test_pullups", 1, 8);
    await put(coach, d, ben, "test_pullups", 1, 3);
  });

  it("Mindestwert muss auf der schlechteren Seite liegen, Bereich muss zum Verein gehören", async () => {
    const admin = await login("admin@dummy.test");
    const path = "/tests/catalog/test_pullups/targets";
    await send(admin, "put", path, { targets: [{ ageFrom: 9, ageTo: 10, value: 10, minValue: 12 }] }).expect(400);
    await send(admin, "put", path, { targets: [{ ageFrom: 9, ageTo: 10, value: 10, areaId: "00000000-0000-4000-8000-000000000000" }] }).expect(400);
    await send(admin, "put", path, { targets: [{ ageFrom: 9, ageTo: 10, value: 10, minValue: 5 }, { ageFrom: 9, ageTo: 10, value: 4, minValue: 2, position: "goalie" }] }).expect(200);
  });

  it("Einstufung nach Jahrgang, Position und drei Stufen; Testtag-Alter per Einstellung", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const verdicts = async () => {
      const r = (await coach.get(`/teams/${ids.u11}/tests`).expect(200)).body.results;
      return Object.fromEntries(r.map((x: any) => [x.playerId, [x.verdict, x.target?.value ?? null, x.gapPct]]));
    };
    // Anna (Feldspielerin, 10 nach Jahrgang): 8 zwischen Mindest 5 und Ziel 10. Ben (Torhüter): 3 zwischen 2 und 4.
    expect((await verdicts())[anna]).toEqual(["on_track", 10, -20]);
    expect((await verdicts())[ben]).toEqual(["on_track", 4, -25]);
    await send(coach, "put", "/tests/settings", { ageBasis: "day", ageClasses: null }).expect(403);
    await send(admin, "put", "/tests/settings", { ageBasis: "day", ageClasses: null }).expect(200);
    // Am Testtag 11: kein Richtwert für 9–10.
    expect((await verdicts())[anna]).toEqual([null, null, null]);
    await send(admin, "put", "/tests/settings", { ageBasis: "class", ageClasses: [{ name: "Klein", ageFrom: 4, ageTo: 10 }, { name: "Groß", ageFrom: 11, ageTo: 99 }] }).expect(200);
    const cat = (await coach.get("/tests/catalog").expect(200)).body;
    expect(cat.settings).toEqual({ ageBasis: "class", ageClasses: [{ name: "Klein", ageFrom: 4, ageTo: 10 }, { name: "Groß", ageFrom: 11, ageTo: 99 }], custom: true });
    expect(cat.areas.map((x: any) => x.name)).toContain("Damen");
    await send(admin, "put", "/tests/settings", { ageBasis: "class", ageClasses: [{ name: "A", ageFrom: 4, ageTo: 10 }, { name: "B", ageFrom: 10, ageTo: 12 }] }).expect(400);
    await send(admin, "put", "/tests/settings", { ageBasis: "class", ageClasses: null }).expect(200);
  });

  it("Richtwert je Bereich gilt nur für Teams des Bereichs", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/tests/catalog/test_pullups/targets", {
      targets: [{ ageFrom: 9, ageTo: 10, value: 10, minValue: 5 }, { ageFrom: 9, ageTo: 10, value: 7, areaId: area }],
    }).expect(200);
    const annaVerdict = async () => (await coach.get(`/teams/${ids.u11}/tests`).expect(200)).body.results.find((x: any) => x.playerId === anna);
    expect((await annaVerdict()).verdict).toBe("on_track");
    await db.update(s.teams).set({ areaId: area }).where(eq(s.teams.id, ids.u11));
    expect((await annaVerdict()).verdict).toBe("reached");
    const prof = (await coach.get(`/players/${anna}/tests`).expect(200)).body;
    expect(prof.tests[0].points[0]).toMatchObject({ verdict: "reached", target: { value: 7, minValue: null }, gapPct: expect.closeTo(14.3, 1) });
    await db.update(s.teams).set({ areaId: null }).where(eq(s.teams.id, ids.u11));
  });
});
