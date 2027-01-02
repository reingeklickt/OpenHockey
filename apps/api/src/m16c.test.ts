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

const DB = "openhockey_m16c_test";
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
afterAll(() => app?.close());

const day = async (agent: any, heldOn: string, name: string, keys = ["test_sprint_30", "test_broad_jump"]) =>
  (await send(agent, "post", "/test-days", { teamId: ids.u11, heldOn, name, metricKeys: keys }).expect(201)).body.id as string;
const put = (agent: any, dayId: string, player: string, key: string, attempt: number, value: number) =>
  send(agent, "put", `/test-days/${dayId}/results/${player}/${key}/${attempt}`, { value }).expect(200);

describe("M16 Teil C: Verlauf, Vergleich, Sichtbarkeit, Richtwerte", () => {
  let d1: string, d2: string, anna: string, ben: string;

  beforeAll(async () => {
    const coach = await login("trainer@dummy.test");
    anna = await playerId("Anna");
    ben = await playerId("Ben");
    d1 = await day(coach, "2026-09-10", "Herbst");
    d2 = await day(coach, "2026-11-20", "Winter");
    await put(coach, d1, anna, "test_sprint_30", 1, 5.2);
    await put(coach, d1, anna, "test_sprint_30", 2, 5.0);
    await put(coach, d2, anna, "test_sprint_30", 1, 4.9);
    await put(coach, d1, ben, "test_sprint_30", 1, 5.5);
    await put(coach, d2, ben, "test_broad_jump", 1, 170);
    // Körpermaß, darf nie in diesen Endpunkten auftauchen
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: await metricId("body_height"), playerId: ben, measuredAt: new Date("2026-11-20T12:00:00Z"), value: "140", source: "manual" });
  });

  it("Profil: Verlauf mit gezähltem Wert (bester Versuch), nur Tests; eigene Eltern ja, fremde Eltern 404 bzw. nichts", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await coach.get(`/players/${anna}/tests`).expect(200)).body;
    expect(r.tests.map((t: any) => t.key)).toEqual(["test_sprint_30"]);
    expect(r.tests[0].points.map((p: any) => [p.heldOn, p.value, p.attempts])).toEqual([["2026-09-10", 5, [5.2, 5]], ["2026-11-20", 4.9, [4.9]]]);
    const parent = await login("eltern@dummy.test");
    expect((await parent.get(`/players/${anna}/tests`).expect(200)).body.tests[0].points).toHaveLength(2);
    const other = await login("eltern1@dummy.test");
    const seen = await other.get(`/players/${anna}/tests`);
    if (seen.status === 200) expect(seen.body.tests).toEqual([]);
    else expect(seen.status).toBe(404);
    const benR = (await coach.get(`/players/${ben}/tests`).expect(200)).body;
    expect(benR.tests.map((t: any) => t.key).sort()).toEqual(["test_broad_jump", "test_sprint_30"]);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/players/${anna}/tests`).expect(404);
  });

  it("Teamvergleich: Trainerstab alles, Eltern bei „nur eigene“ nur ihr Kind, bei „ganzes Team“ alle ohne Urteil", async () => {
    const coach = await login("trainer@dummy.test");
    const parent = await login("eltern@dummy.test");
    const squad = await login("kader@dummy.test");
    const all = (await coach.get(`/teams/${ids.u11}/tests`).expect(200)).body;
    expect(all.complete).toBe(true);
    expect(all.days.map((d: any) => d.name)).toEqual(["Herbst", "Winter"]);
    expect(new Set(all.results.map((r: any) => r.playerId))).toEqual(new Set([anna, ben]));
    expect(all.results.some((r: any) => r.key.startsWith("body_"))).toBe(false);
    const own = (await parent.get(`/teams/${ids.u11}/tests`).expect(200)).body;
    expect(own.complete).toBe(false);
    expect(new Set(own.results.map((r: any) => r.playerId))).toEqual(new Set([anna]));
    expect(own.players.map((p: any) => p.id)).toEqual([anna]);
    // Schalter nur mit test:manage
    await send(parent, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "team" }).expect(403);
    await send(squad, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "team" }).expect(403);
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "all" }).expect(400);
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "team" }).expect(200);
    const team = (await parent.get(`/teams/${ids.u11}/tests`).expect(200)).body;
    expect(team.complete).toBe(true);
    expect(new Set(team.results.map((r: any) => r.playerId))).toEqual(new Set([anna, ben]));
    // Fremdes Team und fremder Verein
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/teams/${ids.u11}/tests`).expect(404);
    await coach.get(`/teams/${ids.u13}/tests`).expect(404);
    // Zeitraum und Test filtern
    const f = (await coach.get(`/teams/${ids.u11}/tests?from=2026-10-01&metric=test_broad_jump`).expect(200)).body;
    expect(f.results.map((r: any) => [r.playerId, r.key, r.value])).toEqual([[ben, "test_broad_jump", 170]]);
    await coach.get(`/teams/${ids.u11}/tests?metric=body_height`).expect(404);
    await coach.get(`/teams/${ids.u11}/tests?from=gestern`).expect(400);
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "own" }).expect(200);
  });

  it("Richtwerte: nur metric:manage, keine Überschneidung, Urteil nach Alter am Testtag; anderen nie", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const parent = await login("eltern@dummy.test");
    const path = "/tests/catalog/test_sprint_30/targets";
    await send(coach, "put", path, { targets: [] }).expect(403);
    await send(admin, "put", path, { targets: [{ ageFrom: 9, ageTo: 11, value: 5 }, { ageFrom: 11, ageTo: 13, value: 4.6 }] }).expect(400);
    await send(admin, "put", path, { targets: [{ ageFrom: 12, ageTo: 9, value: 5 }] }).expect(400);
    await send(admin, "put", path, { targets: [{ ageFrom: 9, ageTo: 10, value: 48 }] }).expect(400); // über max des Tests
    await send(admin, "put", path, { targets: [{ ageFrom: 9, ageTo: 10, value: 4.95, label: "U11" }, { ageFrom: 11, ageTo: 13, value: 4.6 }] }).expect(200);
    const cat = (await coach.get("/tests/catalog").expect(200)).body;
    expect(cat.tests.find((t: any) => t.key === "test_sprint_30").targets).toEqual([
      { ageFrom: 9, ageTo: 10, value: 4.95, minValue: null, position: "all", areaId: null, label: "U11" },
      { ageFrom: 11, ageTo: 13, value: 4.6, minValue: null, position: "all", areaId: null, label: null },
    ]);
    // Anna (10 J.): 5,0 verfehlt, 4,9 erreicht
    const r = (await parent.get(`/players/${anna}/tests`).expect(200)).body;
    expect(r.tests[0].points.map((p: any) => [p.verdict, p.target?.label])).toEqual([["missed", "U11"], ["reached", "U11"]]);
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "team" }).expect(200);
    const team = (await parent.get(`/teams/${ids.u11}/tests`).expect(200)).body;
    expect(team.results.filter((x: any) => x.playerId === anna && x.key === "test_sprint_30").map((x: any) => x.verdict)).toEqual(["missed", "reached"]);
    expect(team.results.filter((x: any) => x.playerId === ben).every((x: any) => x.verdict === null)).toBe(true);
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "own" }).expect(200);
    // Ohne „besser ist“ kein Richtwert; leeren geht
    await send(admin, "put", path, { targets: [] }).expect(200);
    expect(await db.select().from(s.metricTargets)).toHaveLength(0);
  });

  it("Modul aus: Endpunkte 404", async () => {
    const coach = await login("trainer@dummy.test");
    await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "tests", enabled: false })
      .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled: false } });
    await coach.get(`/players/${anna}/tests`).expect(404);
    await coach.get(`/teams/${ids.u11}/tests`).expect(404);
    await db.update(s.clubModules).set({ enabled: true }).where(and(eq(s.clubModules.clubId, ids.clubId), eq(s.clubModules.moduleId, "tests")));
  });

  it("#492: Nach einem Teamwechsel sieht der neue Trainerstab den ganzen Verlauf, vorher nichts; der alte sieht nichts Neues", async () => {
    const [old, next] = [await login("trainer@dummy.test"), await login("eltern9@dummy.test")];
    const [user] = await db.select().from(s.users).where(eq(s.users.email, "eltern9@dummy.test"));
    await db.insert(s.staffAssignments).values({ userId: user!.id, teamId: ids.u13, role: "head_coach", validFrom: new Date("2026-08-01T00:00:00Z") });
    const values = async (who: typeof old) => ((await who.get(`/players/${anna}/tests`).expect(200)).body.tests as { points: { value: number }[] }[]).map((t) => t.points.map((p) => p.value));
    await next.get(`/players/${anna}/tests`).expect(404);

    // Erst in beiden Teams, dann nur noch im neuen. Seit vorgestern: Am Testtag von heute zählt der Kader von 12 Uhr UTC, sonst hinge der Test an der Uhrzeit.
    await db.insert(s.teamMemberships).values({ playerId: anna, teamId: ids.u13, kind: "secondary", validFrom: new Date(Date.now() - 2 * 86_400_000) });
    expect(await values(next)).toEqual([[5, 4.9]]);
    expect(await values(old)).toEqual([[5, 4.9]]);

    await db.update(s.teamMemberships).set({ validTo: new Date(Date.now() - 1000) }).where(and(eq(s.teamMemberships.playerId, anna), eq(s.teamMemberships.teamId, ids.u11)));
    expect(await values(next)).toEqual([[5, 4.9]]);
    await old.get(`/players/${anna}/tests`).expect(404);
    await old.get(`/teams/${ids.u13}/tests`).expect(404);
    // Der Teamvergleich bleibt bei den Testtagen des Teams.
    expect((await next.get(`/teams/${ids.u13}/tests`).expect(200)).body.results).toEqual([]);

    // Nur das Profil sehen zu dürfen reicht nicht: ohne Recht an Tests nichts, mit dem früheren Team nur dessen Testtage.
    const only = await login("eltern8@dummy.test");
    const [group] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u13, name: "Nur Profil" }).returning();
    await db.insert(s.groupGrants).values({ groupId: group!.id, action: "player:view" });
    for (const email of ["eltern8@dummy.test", "trainer@dummy.test"]) {
      const [u] = await db.select().from(s.users).where(eq(s.users.email, email));
      await db.insert(s.groupMembers).values({ groupId: group!.id, userId: u!.id });
    }
    const late = (await send(next, "post", "/test-days", { teamId: ids.u13, heldOn: new Date().toISOString().slice(0, 10), name: "Neues Team", metricKeys: ["test_sprint_30"] }).expect(201)).body.id as string;
    await put(next, late, anna, "test_sprint_30", 1, 4.7);
    expect(await values(next)).toEqual([[5, 4.9, 4.7]]);
    expect(await values(only)).toEqual([]);
    expect(await values(old)).toEqual([[5, 4.9]]);
  });
});
