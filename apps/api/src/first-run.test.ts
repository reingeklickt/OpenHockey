import "reflect-metadata";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { announceFirstRun, setupCode } from "./first-run.controller";
import { setupApp } from "./setup";

/** Ersteinrichtung einer leeren Installation. Liest dabei die mitgelieferte Datei `testdaten/testverein.json` wirklich ein. */
const url = (name: string) => (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${name}`);
const NAME = "openhockey_first_run_test";
const ORIGIN = "http://localhost:3000";
const SECRET = "test-secret-1234567890";
const PASSWORD = "ein-eigenes-passwort";
const code = setupCode(SECRET);
const own = { code, clubName: "EC Musterstadt", name: "Greta Beispiel", email: "Greta@Verein.example", password: PASSWORD };
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
const post = (path: string, body: object) => request(app.getHttpServer()).post(path).set("Origin", ORIGIN).send(body);
const signIn = (email: string) => post("/api/auth/sign-in/email", { email, password: PASSWORD });

async function start() {
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: url(NAME), APP_SECRET: SECRET, NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
}
beforeAll(async () => {
  const admin = createDb(url("postgres"));
  await admin.pool.query(`drop database if exists ${NAME}`);
  await admin.pool.query(`create database ${NAME}`);
  await admin.pool.end();
  await runMigrations(url(NAME));
  db = createDb(url(NAME)).db;
}, 60_000);
// Je Test eine leere Installation und ein frischer Zähler für die Versuche.
beforeEach(async () => {
  await app?.close();
  await db.execute(sql`truncate clubs, users cascade`);
  await start();
});
afterAll(() => app?.close());

describe("Ersteinrichtung", () => {
  it("eine frische Installation enthält keinen Verein und kein Konto", async () => {
    expect((await request(app.getHttpServer()).get("/first-run").expect(200)).body).toEqual({ needed: true });
  });

  it("ohne den Code aus dem Protokoll geht nichts", async () => {
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(setupCode("ein-anderes-geheimnis")).not.toBe(code);
    for (const wrong of ["", "0000-0000-0000", `${code}X`, "ß".repeat(40)]) {
      await post("/first-run/code", { code: wrong }).expect(403);
      await post("/first-run/club", { ...own, code: wrong }).expect(403);
    }
    await post("/first-run/code", { code: ` ${code.toLowerCase().replaceAll("-", " ")} ` }).expect(200);
    expect(await db.select().from(s.clubs)).toEqual([]);
  });

  it("schreibt den Code ins Protokoll, auch wenn die Datenbank beim Start noch nicht bereit ist, und nur solange nichts da ist", async () => {
    const cfg = { WEB_URL: ORIGIN, APP_SECRET: SECRET };
    const lines: string[] = [];
    let calls = 0;
    const slow = { execute: (q: any) => (++calls === 1 ? Promise.reject(new Error("noch nicht bereit")) : db.execute(q)) } as any;
    await new Promise<void>((resolve) => { void announceFirstRun(slow, cfg, (l) => { lines.push(l); resolve(); }, 5); });
    expect(lines).toEqual([expect.stringContaining(`${ORIGIN}/einrichtung, Einrichtungscode: ${code}`)]);
    await post("/first-run/club", own).expect(200);
    await announceFirstRun(db, cfg, (l) => lines.push(l));
    expect(lines).toHaveLength(1);
  });

  it("begrenzt das Raten", async () => {
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await post("/first-run/code", { code: "0000" })).status;
    expect(last).toBe(429);
  });

  it("eigener Verein: Admin meldet sich sofort an, danach ist die Einrichtung zu", async () => {
    await post("/first-run/club", { ...own, password: "kurz" }).expect(400);
    const { clubId } = (await post("/first-run/club", own).expect(200)).body;
    const agent = request.agent(app.getHttpServer());
    await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email: "greta@verein.example", password: PASSWORD }).expect(200);
    const me = (await agent.get("/me").expect(200)).body;
    expect(me.club).toMatchObject({ id: clubId, name: "EC Musterstadt" });
    expect(await db.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.clubId, clubId))).not.toHaveLength(0);
    expect((await request(app.getHttpServer()).get("/first-run")).body).toEqual({ needed: false });
    await post("/first-run/code", { code }).expect(409);
    await post("/first-run/club", { ...own, clubName: "Zweiter" }).expect(409);
    await post("/first-run/test-club", { code, file: JSON.parse(testFile()), apply: true, password: PASSWORD }).expect(409);
    expect(await db.select().from(s.clubs)).toHaveLength(1);
  });

  // 24 Teams: zwölf je Saison, die Teams der Vorsaison sind archiviert.
  it("Testverein: Vorschau legt nichts an, Einlesen bringt Verein und Benutzer", async () => {
    const file = JSON.parse(testFile());
    expect((await post("/first-run/test-club", { code, file, apply: false }).expect(200)).body).toMatchObject({ name: "EC Talsee Falken", counts: { teams: 24, users: 297 } });
    expect(await db.select().from(s.users)).toEqual([]);
    await post("/first-run/test-club", { code: "falsch", file, apply: true, password: PASSWORD }).expect(403);
    await post("/first-run/test-club", { code, file, apply: true }).expect(400);
    const r = (await post("/first-run/test-club", { code, file, apply: true, password: PASSWORD }).expect(200)).body;
    for (const a of [...r.admins.map((x: any) => x.email), "trainer@testverein.test", "eltern@testverein.test"]) await signIn(a).expect(200);
    expect((await request(app.getHttpServer()).get("/first-run")).body).toEqual({ needed: false });
  }, 20_000);

  it("zwei gleichzeitige Einrichtungen: genau eine gewinnt", async () => {
    const r = await Promise.all([post("/first-run/club", own), post("/first-run/club", { ...own, clubName: "Anderer", email: "andere@verein.example" })]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await db.select().from(s.clubs)).toHaveLength(1);
    expect(await db.select().from(s.users)).toHaveLength(1);
  });
});
function testFile() { return readFileSync(join(__dirname, "../../../testdaten/testverein.json"), "utf8"); }
