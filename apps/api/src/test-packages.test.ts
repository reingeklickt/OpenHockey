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

const DB = "openhockey_testpakete_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let admin: any, coach: any, areaId: string;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const send = (agent: any, method: "post" | "put" | "patch", path: string, body: object) => agent[method](path).set("Origin", ORIGIN).send(body);

/** Erfundene Werte, keine Zahlen eines Verbands. */
const own = {
  key: "verband_probe", name: "Probelauf", short: "PrL", unit: "s", valueType: "time", better: "lower", attempts: 2, pick: "best",
  min: 1, max: 20, decimals: 1, group: "athletic", prescribed: true, ageFrom: 6, ageTo: 10,
};
const pack = (x: object = {}) => ({
  format: "openhockey-testpaket", version: 1, name: "Probepaket", source: "erfunden",
  tests: [own, { key: "test_broad_jump", existing: true, prescribed: true, ageFrom: 6, ageTo: 16 }],
  programs: [{ key: "kinder", name: "Probe Kinder", ageFrom: 6, ageTo: 10, keys: ["verband_probe", "test_broad_jump"], prescribed: true }],
  targets: [
    { test: "test_broad_jump", ageFrom: 9, ageTo: 9, value: 155, minValue: 111 },
    { test: "test_broad_jump", ageFrom: 10, ageTo: 10, value: 166, minValue: 122 },
    { test: "test_broad_jump", variant: "women", ageFrom: 9, ageTo: 10, value: 144, minValue: 100 },
    { test: "verband_probe", ageFrom: 6, ageTo: 10, value: 5.5, minValue: 7 },
  ],
  ...x,
});
const load = (agent: any, body: object, status = 200) => send(agent, "post", "/tests/packages", body).expect(status);
const catalog = async () => new Map<string, any>((await admin.get("/tests/catalog").expect(200)).body.tests.map((t: any) => [t.key, t]));

beforeAll(async () => {
  const root = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await root.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await root.pool.query(`create database ${DB}`);
  await root.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  areaId = (await db.insert(s.areas).values({ clubId: ids.clubId, name: "Mädchen Probe" }).returning())[0]!.id;
  admin = await login("admin@dummy.test");
  coach = await login("trainer@dummy.test");
});
afterAll(() => app?.close());

describe("Tests und Testsets kennzeichnen", () => {
  it("eigener Test mit Vorgabe und Altersklasse, Alter nur als Paar", async () => {
    const t = { ...own, key: "eigen_vorgabe", name: "Eigene Vorgabe" };
    await send(coach, "post", "/tests/catalog", t).expect(403);
    await send(admin, "post", "/tests/catalog", { ...t, ageTo: null }).expect(400);
    await send(admin, "post", "/tests/catalog", { ...t, ageFrom: 11 }).expect(400);
    await send(admin, "post", "/tests/catalog", t).expect(201);
    expect((await catalog()).get("eigen_vorgabe")).toMatchObject({ prescribed: true, ageFrom: 6, ageTo: 10 });
    await send(admin, "patch", "/tests/catalog/eigen_vorgabe", { ageFrom: 7 }).expect(400);
    await send(admin, "patch", "/tests/catalog/eigen_vorgabe", { prescribed: false, ageFrom: null, ageTo: null }).expect(200);
    expect((await catalog()).get("eigen_vorgabe")).toMatchObject({ prescribed: false, ageFrom: null, ageTo: null });
    // Eine Änderung ohne diese Felder lässt sie stehen.
    await send(admin, "patch", "/tests/catalog/test_plank", { prescribed: true, ageFrom: 13, ageTo: 19 }).expect(200);
    await send(admin, "patch", "/tests/catalog/test_plank", { short: "UA" }).expect(200);
    expect((await catalog()).get("test_plank")).toMatchObject({ short: "UA", prescribed: true, ageFrom: 13, ageTo: 19 });
  });
});

describe("Testpaket", () => {
  it("nur mit metric:manage", async () => {
    await load(coach, { package: pack(), apply: true }, 403);
  });

  it("Vorschau ändert nichts und sagt dasselbe wie das Übernehmen", async () => {
    const before = [...(await catalog()).values()];
    const preview = (await load(admin, { package: pack() })).body;
    expect(preview).toMatchObject({
      applied: false, newTests: ["Probelauf"], markedTests: ["Standweitsprung"], newPrograms: ["Probe Kinder"], targets: 3, womenTargets: 1, womenSkipped: true, replacedTargets: [],
    });
    expect([...(await catalog()).values()]).toEqual(before);
    const applied = (await load(admin, { package: pack(), apply: true })).body;
    expect(applied).toEqual({ ...preview, applied: true });
    const c = await catalog();
    expect(c.get("verband_probe")).toMatchObject({ prescribed: true, ageFrom: 6, ageTo: 10, standard: false, targets: [{ value: 5.5, minValue: 7 }] });
    expect(c.get("test_broad_jump").targets.map((t: any) => [t.ageFrom, t.value, t.areaId])).toEqual([[9, 155, null], [10, 166, null]]);
  });

  it("zweites Einlesen ersetzt, eigene Richtwerte für Torhüter und die Werte des Bereichs bleiben getrennt", async () => {
    const broad = (await catalog()).get("test_broad_jump").targets;
    const goalie = { ageFrom: 9, ageTo: 10, value: 150, minValue: null, position: "goalie", areaId: null, label: null };
    await send(admin, "put", "/tests/catalog/test_broad_jump/targets", { targets: [...broad, goalie] }).expect(200);
    const r = (await load(admin, { package: pack(), womenAreaId: areaId, apply: true })).body;
    expect(r).toMatchObject({ newTests: [], newPrograms: [], replacedPrograms: ["Probe Kinder"], replacedTargets: ["Standweitsprung", "Probelauf"], targets: 4, womenSkipped: false });
    const targets = (await catalog()).get("test_broad_jump").targets;
    expect(targets).toHaveLength(4);
    expect(targets).toContainEqual(goalie);
    expect(targets.find((t: any) => t.areaId === areaId)).toMatchObject({ value: 144, minValue: 100 });
    const programs = (await admin.get("/tests/programs").expect(200)).body.programs.filter((p: any) => p.name === "Probe Kinder");
    expect(programs).toEqual([expect.objectContaining({ prescribed: true, keys: ["verband_probe", "test_broad_jump"] })]);
    // Der Trainer kann das Testset beim neuen Testtag wählen.
    const days = (await coach.get(`/teams/${ids.u11}/test-days`).expect(200)).body;
    expect(days.ageGroup).toBe("U11");
    expect(days.programs.map((p: any) => p.name)).toContain("Probe Kinder");
  });

  it("lehnt Fehler ab, ohne etwas halb zu übernehmen", async () => {
    const before = [...(await catalog()).values()];
    const bad = async (x: object, text: string, body: object = {}) => {
      const r = (await load(admin, { package: pack(x), apply: true, ...body }, 400)).body;
      expect(JSON.stringify(r)).toContain(text);
    };
    await bad({ format: "anders" }, "format");
    await bad({ targets: [{ test: "gibt_es_nicht", ageFrom: 9, ageTo: 9, value: 1 }] }, "Unbekannter Test: gibt_es_nicht");
    await bad({ targets: [{ test: "test_broad_jump", ageFrom: 9, ageTo: 9, value: 1555 }] }, "Tippfehler");
    await bad({ targets: [{ test: "test_broad_jump", ageFrom: 9, ageTo: 9, value: 111, minValue: 155 }] }, "Mindestwert muss unter dem Zielwert liegen");
    await bad({ targets: [{ test: "test_broad_jump", ageFrom: 9, ageTo: 10, value: 150 }, { test: "test_broad_jump", ageFrom: 10, ageTo: 11, value: 160 }] }, "Altersspannen überschneiden sich: test_broad_jump");
    await bad({ tests: [{ ...own, better: "higher" }], targets: [] }, "Test wird im Verein anders gemessen als im Paket: Probelauf");
    await bad({ tests: [own, { ...own }] }, "Test doppelt im Paket");
    // Schlüssel aus der Spielstatistik darf ein Paket nicht zum Test machen.
    await bad({ tests: [{ ...own, key: "goals" }], programs: [], targets: [] }, "Schlüssel schon für einen anderen Wert vergeben: goals");
    // Bereich eines anderen Vereins.
    const foreign = (await db.insert(s.areas).values({ clubId: ids.otherClubId, name: "Fremd" }).returning())[0]!.id;
    await bad({}, "Bereich nicht gefunden", { womenAreaId: foreign });
    expect([...(await catalog()).values()]).toEqual(before);
    expect(await db.select().from(s.metricTargets).where(eq(s.metricTargets.clubId, ids.otherClubId))).toEqual([]);
  });

  it("nimmt auch ein großes Paket an (über 100 KB)", async () => {
    const tests = Array.from({ length: 20 }, (_, i) => ({ ...own, key: `gross_${i}`, name: `Groß ${i}` }));
    const targets = tests.flatMap((t) => Array.from({ length: 80 }, (_, i) => ({ test: t.key, variant: "general", position: "all", ageFrom: i + 10, ageTo: i + 10, value: 5.5, minValue: 7 })));
    const body = { package: pack({ tests, targets, programs: [] }) };
    expect(JSON.stringify(body).length).toBeGreaterThan(100 * 1024);
    expect((await load(admin, body)).body.targets).toBe(1600);
  });

  it("blendet einen ausgeblendeten Test des Pakets wieder ein", async () => {
    await send(admin, "patch", "/tests/catalog/verband_probe", { archived: true }).expect(200);
    expect((await load(admin, { package: pack() })).body.shownTests).toEqual(["Probelauf"]);
    expect((await catalog()).get("verband_probe").archived).toBe(true);
    await load(admin, { package: pack(), apply: true });
    expect((await catalog()).get("verband_probe").archived).toBe(false);
  });
});
