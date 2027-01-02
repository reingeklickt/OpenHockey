import "reflect-metadata";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray } from "drizzle-orm";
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

/** Uhr der API stellen (nur `Date`): Testtage liegen fest im März 2027, die Verteilung zählt nur bis zum heutigen Vereinstag. */
const at = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
afterEach(() => { vi.useRealTimers(); });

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

  it("Verlauf nennt den Richtwert je Testtag: Wechsel der Altersklasse, Lücke ohne Richtwert, anderer Bereich (#320)", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/tests/settings", { ageBasis: "day", ageClasses: null }).expect(200);
    await send(admin, "put", "/tests/catalog/test_plank/targets", {
      targets: [{ ageFrom: 10, ageTo: 10, value: 60, minValue: 30 }, { ageFrom: 12, ageTo: 12, value: 90 }, { ageFrom: 12, ageTo: 12, value: 70, minValue: 50, areaId: area }],
    }).expect(200);
    const made: string[] = [];
    try {
      // Anna, geb. 15.01.2016: am Testtag 10, 11 (kein Richtwert), 12.
      for (const [d2, v] of [["2026-10-01", 50], ["2027-03-01", 65], ["2028-02-01", 75]] as const) {
        made.push(await day(coach, d2, `Verlauf ${d2}`, ["test_plank"]));
        await put(coach, made.at(-1)!, anna, "test_plank", 1, v);
      }
      const seen = async () => (await coach.get(`/players/${anna}/tests`).expect(200)).body.tests.find((t: { key: string }) => t.key === "test_plank").points.map((x: { heldOn: string; target: { value: number; minValue: number | null } | null; verdict: string | null }) => [x.heldOn, x.target?.value ?? null, x.target?.minValue ?? null, x.verdict]);
      expect(await seen()).toEqual([["2026-10-01", 60, 30, "on_track"], ["2027-03-01", null, null, null], ["2028-02-01", 90, null, "missed"]]);
      await db.update(s.teams).set({ areaId: area }).where(eq(s.teams.id, ids.u11));
      expect((await seen())[2]).toEqual(["2028-02-01", 70, 50, "reached"]);
    } finally {
      await db.update(s.teams).set({ areaId: null }).where(eq(s.teams.id, ids.u11));
      await db.delete(s.testDays).where(inArray(s.testDays.id, made));
      await send(admin, "put", "/tests/catalog/test_plank/targets", { targets: [] }).expect(200);
      await send(admin, "put", "/tests/settings", { ageBasis: "class", ageClasses: null }).expect(200);
    }
  });
});

describe("M21 Teil C: Soll-Ist", () => {
  it("CSV nur für den Trainerstab, mit Stufe und Abstand; Export im Audit-Log", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await coach.get(`/teams/${ids.u11}/tests/target-export`).expect(200)).body;
    expect(r.filename).toMatch(/^soll-ist-.*\.csv$/);
    const lines = r.csv.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toMatch(/^Nr\.;Athlet;Test;Einheit;Testtag;Wert;Ziel am Testtag;Mindestwert am Testtag;Stufe am Testtag;Abstand am Testtag %;Bewertung am Testtag;/);
    expect(lines[0]).toContain(";Ziel heute;Mindestwert heute;Stufe heute;Abstand heute %;");
    expect(lines.some((l: string) => l.includes("Klimmzüge") && /Ziel erreicht|Mindestwert erreicht|unter Mindestwert/.test(l))).toBe(true);
    await (await login("eltern1@dummy.test")).get(`/teams/${ids.u11}/tests/target-export`).expect(404);
    const audit = await db.select().from(s.auditLog).where(and(eq(s.auditLog.clubId, ids.clubId), eq(s.auditLog.action, "tests:export")));
    expect(audit).toHaveLength(1);
  });

  it("zwei Testtage am selben Tag: CSV und Verteilung nehmen den später angelegten, wie die Seite; ohne Mindestwert heißt es „Ziel nicht erreicht“", async () => {
    at("2027-03-10T12:00:00Z");
    const anna = await playerId("Anna");
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/tests/catalog/test_plank/targets", { targets: [{ ageFrom: 4, ageTo: 99, value: 90 }] }).expect(200);
    const first = await day(coach, "2027-03-05", "Vormittag", ["test_plank"]);
    const second = await day(coach, "2027-03-05", "Nachmittag", ["test_plank"]);
    await put(coach, first, anna, "test_plank", 1, 50);
    await put(coach, second, anna, "test_plank", 1, 70);
    const csv = (await coach.get(`/teams/${ids.u11}/tests/target-export`).expect(200)).body.csv as string;
    const line = csv.split("\r\n").find((l) => l.includes("Anna") && l.includes("2027-03-05"))!;
    expect(line).toContain(";70;90;;Ziel nicht erreicht;");
    // Verteilung: vier weitere Werte unter 60, Anna zählt mit 70 (größter Wert) statt 50.
    const more = (await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId))).filter((p) => p.firstName !== "Anna").slice(0, 4);
    for (const p of more) await put(coach, second, p.id, "test_plank", 1, 40);
    const dist = (await admin.get("/tests/catalog/test_plank/distribution").expect(200)).body.classes.find((c: any) => c.n >= 5);
    expect(dist.stats.p90).toBeGreaterThan(50);
  });

  it("Verteilung je Altersklasse nur für metric:manage und erst ab 5 Spielern", async () => {
    at("2027-03-10T12:00:00Z");
    const coach = await login("trainer@dummy.test");
    await coach.get("/tests/catalog/test_pullups/distribution").expect(403);
    const admin = await login("admin@dummy.test");
    const few = (await admin.get("/tests/catalog/test_pullups/distribution").expect(200)).body;
    const cls = few.classes.find((c: any) => c.n > 0);
    expect(cls.n).toBeLessThan(5);
    expect(cls.stats).toBeNull();
    // Drei weitere U11-Spieler bekommen Werte → ab 5 gibt es Median und Perzentile.
    const d2 = await day(coach, "2027-03-02", "Nachtest", ["test_pullups"]);
    const more = (await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId))).filter((p) => !["Anna", "Ben"].includes(p.firstName)).slice(0, 3);
    for (const [i, p] of more.entries()) await put(coach, d2, p.id, "test_pullups", 1, 4 + i);
    const many = (await admin.get("/tests/catalog/test_pullups/distribution").expect(200)).body;
    const c2 = many.classes.find((c: any) => c.n >= 5);
    expect(c2.stats).toEqual(expect.objectContaining({ n: 5, median: 5 }));
    // #213: Ein Testtag von morgen zählt erst ab morgen, nach dem Kalendertag des Vereins (Europe/Berlin), nicht nach UTC.
    const players = (await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId)));
    const d3 = await day(coach, "2027-03-11", "Morgen", ["test_pullups"]);
    for (const p of [...more, ...players.filter((x) => ["Anna", "Ben"].includes(x.firstName))]) await put(coach, d3, p.id, "test_pullups", 1, 30);
    const median = async () => (await admin.get("/tests/catalog/test_pullups/distribution").expect(200)).body.classes.find((c: any) => c.n >= 5).stats.median;
    at("2027-03-10T22:30:00Z"); // 23:30 Uhr am 10.03.
    expect(await median()).toBe(5);
    at("2027-03-10T23:30:00Z"); // 00:30 Uhr am 11.03.
    expect(await median()).toBe(30);
    await admin.get("/tests/catalog/gibt_es_nicht/distribution").expect(404);
  });
});
