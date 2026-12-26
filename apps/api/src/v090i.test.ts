import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_v090i_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let adultId: string;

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

/** Werte eines Spielers in der Kategorie Wellness. */
async function wellnessValues(pid: string) {
  const ms = await db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.category, "wellness")));
  if (!ms.length) return [];
  return db.select().from(s.measurements).where(and(eq(s.measurements.playerId, pid), inArray(s.measurements.metricId, ms.map((m) => m.id))));
}

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  // Volljähriger Spieler mit eigenem Konto im U11-Team (z. B. Spielertrainer), für „stimmt selbst zu“.
  const [u] = await db.insert(s.users).values({ name: "Vera Volljährig", email: "vera@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  const [p] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Vera", lastName: "Volljährig", birthDate: "2000-03-01", userId: u!.id }).returning();
  adultId = p!.id;
  await db.insert(s.teamMemberships).values({ playerId: adultId, teamId: ids.u11, validFrom: new Date("2026-08-01T00:00:00Z") });
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app.close());



async function sourceValues(pid: string, source = "adapter:csv") {
  return db.select().from(s.measurements).where(and(eq(s.measurements.playerId, pid), eq(s.measurements.source, source)));
}
const CSV = "datum;minuten;anstrengung;ruhepuls\n01.12.2026;60;5;52\n02.12.2026;45;;50\n03.12.2026;;;49\n";

describe("v0.9.0 Teil I: Fitnessdaten (Datei-Import)", () => {
  let ben: string;

  it("Modul aus = 404; ohne Einwilligung 403; Spalten eines ausgeschalteten Bereichs abgelehnt", async () => {
    ben = await playerId("Ben");
    const p1 = await login("eltern1@dummy.test");
    await p1.get(`/players/${ben}/fitness`).expect(404);
    const admin = await login("admin@dummy.test");
    for (const m of ["wellness", "load", "fitness"]) await send(admin, "put", `/club/modules/${m}`, { enabled: true }).expect(200);
    await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(200);
    const st = (await p1.get(`/players/${ben}/fitness`).expect(200)).body;
    expect(st.adapters).toEqual([expect.objectContaining({ id: "csv", state: "needs_parent", values: 0 })]);
    await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: CSV }).expect(403);
    await send(p1, "put", `/me/wellness-consents/${ben}/${encodeURIComponent("fitness:csv")}`, { textVersion: 1 }).expect(200);
    await send(admin, "put", "/club/modules/load", { enabled: false }).expect(200);
    const r = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: CSV }).expect(200)).body;
    expect(r.errors[0].message).toMatch(/ausgeschalteten Bereich: minuten, anstrengung/);
    await send(admin, "put", "/club/modules/load", { enabled: true }).expect(200);
  });

  it("Vorschau, Übernehmen, doppelte fallen heraus, Belastung wird gerechnet", async () => {
    const p1 = await login("eltern1@dummy.test");
    const pv = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: CSV }).expect(200)).body;
    expect(pv.errors).toEqual([]);
    expect(pv.rows).toHaveLength(3);
    expect(pv.rows[0].values).toEqual({ load_minutes: 60, load_rpe: 5, wellness_resting_hr: 52, load_session: 300 });
    expect(pv.rows.every((r: any) => !r.duplicate)).toBe(true);
    const bad = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: "datum;ruhepuls\n31.02.2026;50\n04.12.2026;500\n05.12.2026;=1+1\n" }).expect(200)).body;
    expect(bad.errors.map((e: any) => e.line)).toEqual([2, 3, 4]);
    await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: "datum;ruhepuls\n04.12.2026;500\n" }).expect(400);
    const im = (await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: CSV }).expect(200)).body;
    expect(im).toEqual({ inserted: 7, duplicates: 0 });
    const again = (await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: CSV }).expect(200)).body;
    expect(again).toEqual({ inserted: 0, duplicates: 7 });
    const pv2 = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: CSV }).expect(200)).body;
    expect(pv2.rows.every((r: any) => r.duplicate)).toBe(true);
    expect(await sourceValues(ben)).toHaveLength(7);
    const st = (await p1.get(`/players/${ben}/fitness`).expect(200)).body;
    expect(st.adapters[0]).toEqual(expect.objectContaining({ state: "ok", values: 7 }));
    // Belastung aus Teil G nimmt die Adapterwerte mit (1.12.: 300, 2.12.: keine Anstrengung → keine Belastung).
    const load = (await p1.get(`/players/${ben}/load`).expect(200)).body;
    expect(load.daily.reduce((x: number, y: number) => x + y, 0)).toBe(300);
  });

  it("Trainerstab mit fitness:import darf, andere nicht; Admin ohne Teambezug sieht den Spieler nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await send(coach, "post", `/players/${ben}/fitness/csv/import`, { csv: "datum;schlaf_stunden\n06.12.2026;8,5\n" }).expect(200)).body;
    expect(r.inserted).toBe(1);
    for (const email of ["admin@dummy.test", "manager@dummy.test", "eltern2@dummy.test"]) {
      await (await login(email)).get(`/players/${ben}/fitness`).expect(404);
    }
    const [audit] = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "fitness:import")).limit(1);
    expect(audit?.subject).toEqual(expect.objectContaining({ playerId: ben, adapter: "csv" }));
  });

  it("Widerruf löscht nur Werte dieser Quelle", async () => {
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "wellness_mood")));
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: m!.id, playerId: ben, measuredAt: new Date(), value: "4", source: "survey" });
    const p1 = await login("eltern1@dummy.test");
    const r = (await send(p1, "delete", `/me/wellness-consents/${ben}/${encodeURIComponent("fitness:csv")}`).expect(200)).body;
    expect(r.deleted).toBe(8);
    expect(await sourceValues(ben)).toHaveLength(0);
    expect(await sourceValues(ben, "survey")).toHaveLength(1);
    await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: CSV }).expect(403);
  });
});
