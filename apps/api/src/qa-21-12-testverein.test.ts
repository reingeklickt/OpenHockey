import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, gt, isNull } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedTestverein } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

/** QA 21.12. mit dem großen Testverein im Docker-Betrieb: Reihenfolge von Teams und Namen, Teamwechsel nach Saisonende. */
const DB = "openhockey_qa_21_12_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let clubId: string;
const c = new Intl.Collator("de", { numeric: true });

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const youth = (names: string[]) => names.filter((n) => /^U\d+$/.test(n));
const sortedPeople = (list: { firstName: string; lastName: string }[]) =>
  [...list].sort((x, y) => c.compare(x.lastName, y.lastName) || c.compare(x.firstName, y.firstName)).map((p) => `${p.firstName} ${p.lastName}`);

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  clubId = (await seedTestverein(db)).clubId;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
}, 120_000);
afterAll(() => app?.close());

describe("QA 21.12. Testverein", () => {
  it("ISSUE-003: Teamauswahlen in natürlicher Reihenfolge (U9 vor U11 vor U20)", async () => {
    const agent = await login("vorsitz@testverein.test");
    const me = (await agent.get("/me").expect(200)).body;
    expect(youth(me.teams.filter((t: any) => !t.archived).map((t: any) => t.name))).toEqual(["U9", "U11", "U13", "U15", "U17", "U20"]);
    const targets = (await agent.get("/announcements/targets").expect(200)).body;
    expect(youth(targets.teams.map((t: any) => t.name))).toEqual(["U9", "U11", "U13", "U15", "U17", "U20"]);
  });

  it("ISSUE-004: Teamwechsel bietet keine archivierten Teams an, Spieler nach Nachname", async () => {
    const [cur] = await db.select().from(s.teams).where(and(eq(s.teams.clubId, clubId), eq(s.teams.name, "U15"), isNull(s.teams.archivedAt)));
    const [old] = await db.insert(s.teams).values({ clubId, seasonId: cur!.seasonId, areaId: cur!.areaId, ageGroup: cur!.ageGroup, name: "U15 (Vorsaison)", archivedAt: new Date(Date.now() - 864e5) }).returning();
    const opts = (await (await login("kader@testverein.test")).get("/transfer-requests/options").expect(200)).body;
    expect(opts.teams.map((t: any) => t.id)).not.toContain(old!.id);
    expect(opts.fromTeams.map((t: any) => t.id)).not.toContain(old!.id);
    expect(youth(opts.teams.map((t: any) => t.name))).toEqual(["U9", "U11", "U13", "U15", "U17", "U20"]);
    const u15 = opts.fromTeams.find((t: any) => t.name === "U15");
    const inU15 = opts.players.filter((p: any) => p.teamId === u15.id);
    expect(inU15.length).toBeGreaterThan(20);
    expect(inU15.map((p: any) => `${p.firstName} ${p.lastName}`)).toEqual(sortedPeople(inU15));
    const res = await (await login("kader@testverein.test")).post("/transfer-requests").set("Origin", ORIGIN)
      .send({ fromTeamId: u15.id, toTeamId: old!.id, playerId: inU15[0].id });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("ISSUE-005: Zusagenliste am Termin nach Nachname", async () => {
    const [u15] = await db.select().from(s.teams).where(and(eq(s.teams.clubId, clubId), eq(s.teams.name, "U15"), isNull(s.teams.archivedAt)));
    const [ev] = await db.select().from(s.events).where(and(eq(s.events.teamId, u15!.id), gt(s.events.startsAt, new Date()))).limit(1);
    const r = (await (await login("trainer@testverein.test")).get(`/events/${ev!.id}/rsvps`).expect(200)).body;
    expect(r.players.length).toBeGreaterThan(20);
    expect(r.players.map((p: any) => `${p.firstName} ${p.lastName}`)).toEqual(sortedPeople(r.players));
  });

  it("ISSUE-006: eltern@ heißt anders als die eigenen Kinder", async () => {
    const me = (await (await login("eltern@testverein.test")).get("/me").expect(200)).body;
    const kids = me.kids.map((k: any) => k.firstName);
    expect(kids).toHaveLength(2);
    expect(kids).not.toContain(me.user.name.split(" ")[0]);
  });
});
