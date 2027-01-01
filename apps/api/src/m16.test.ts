import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { BODY_TEMPLATE } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { anonymizePlayer } from "./privacy.controller";

const DB = "openhockey_m16_test";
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
const bodySettings = (admin: any, on: boolean, self: string[] = []) =>
  send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: on, selfEditFields: self }).expect(200);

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

describe("M16 Teil A: Testkatalog", () => {
  it("Vorlage für alle lesbar, Pflege nur mit metric:manage", async () => {
    const coach = await login("trainer@dummy.test");
    const r = (await coach.get("/tests/catalog").expect(200)).body;
    expect(r.canManage).toBe(false);
    expect(r.tests.map((t: any) => t.key)).toContain("test_sprint_ice_fwd");
    expect(r.tests.every((t: any) => t.standard)).toBe(true);
    expect(r.tests.find((t: any) => t.key === "test_broad_jump")).toMatchObject({ unit: "cm", better: "higher", attempts: 3, pick: "best", group: "athletic" });
    expect(r.tests.some((t: any) => t.key.startsWith("body_"))).toBe(false);
    await send(coach, "post", "/tests/catalog", { key: "sprint_20", name: "Sprint 20 m", short: "S20", unit: "s", valueType: "time", better: "lower", group: "athletic" }).expect(403);
    const parent = await login("eltern@dummy.test");
    await parent.get("/tests/catalog").expect(200);
  });

  it("eigener Test: anlegen, Präfix 400, doppelt 409, Regel fest, Versuche nur nach oben, fremder Verein 404", async () => {
    const admin = await login("admin@dummy.test");
    const t = (await send(admin, "post", "/tests/catalog", {
      key: "sprint_20", name: "Sprint 20 m", short: "S20", unit: "s", valueType: "time", better: "lower", attempts: 2, decimals: 2, min: 2, max: 10, group: "athletic",
    }).expect(201)).body;
    expect(t).toMatchObject({ key: "sprint_20", standard: false, attempts: 2, pick: "best", min: 2, max: 10 });
    const [row] = await db.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.id, await metricId("sprint_20")));
    expect(row).toMatchObject({ category: "test", origin: "recorded", valueType: "time" });
    await send(admin, "post", "/tests/catalog", { key: "test_eigen", name: "X", short: "X", unit: "s", valueType: "time", better: "lower", group: "ice" }).expect(400);
    await send(admin, "post", "/tests/catalog", { key: "sprint_20", name: "X", short: "X", unit: "s", valueType: "time", better: "lower", group: "ice" }).expect(409);
    // Schlüssel eines Spielwerts ist vereinsweit belegt
    await send(admin, "post", "/tests/catalog", { key: "goals", name: "X", short: "X", unit: "s", valueType: "time", better: "lower", group: "ice" }).expect(409);
    await send(admin, "patch", "/tests/catalog/sprint_20", { pick: "avg" }).expect(400);
    await send(admin, "patch", "/tests/catalog/sprint_20", { min: 12 }).expect(400);
    expect((await send(admin, "patch", "/tests/catalog/sprint_20", { attempts: 3, name: "Sprint 20 Meter" }).expect(200)).body).toMatchObject({ attempts: 3, name: "Sprint 20 Meter" });

    // Versuch 3 erfasst → weniger Versuche geht nicht mehr
    const [day] = await db.insert(s.testDays).values({ clubId: ids.clubId, teamId: ids.u11, heldOn: "2026-12-01", name: "Athletik Dezember" }).returning();
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: await metricId("sprint_20"), playerId: await playerId("Ben"), measuredAt: new Date("2026-12-01T12:00:00Z"), value: "4.1", testDayId: day!.id, attempt: 3 });
    await send(admin, "patch", "/tests/catalog/sprint_20", { attempts: 2 }).expect(400);
    expect((await send(admin, "patch", "/tests/catalog/sprint_20", { archived: true }).expect(200)).body.archived).toBe(true);

    // Standardtest: umbenennen und Versuche ja, Spielwert über diesen Weg nein
    await send(admin, "patch", "/tests/catalog/test_pushups", { name: "Liegestütze (1 Minute)", attempts: 2 }).expect(200);
    await send(admin, "patch", "/tests/catalog/goals", { name: "Gekapert" }).expect(404);
    const other = await login("admin@fremd.test");
    await send(other, "patch", "/tests/catalog/sprint_20", { name: "Gekapert" }).expect(404);
  });

  it("Modul aus: 404; wieder an: Vorlage da", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/tests", { enabled: false }).expect(200);
    await admin.get("/tests/catalog").expect(404);
    await send(admin, "put", "/club/modules/tests", { enabled: true }).expect(200);
    await admin.get("/tests/catalog").expect(200);
  });
});

describe("M16 Befund 3: Spielstatistik kennt keine Tests", () => {
  it("Spielkatalog ohne Tests und Körpermaße; Teamspalte mit Testwert 400; Spielwert nicht über den Testweg änderbar", async () => {
    const coach = await login("trainer@dummy.test");
    const keys = (await coach.get("/metrics").expect(200)).body.metrics.map((m: any) => m.key);
    expect(keys).toContain("goals");
    expect(keys.some((k: string) => k.startsWith("test_") || k.startsWith("body_") || k === "sprint_20")).toBe(false);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: [], shownMetrics: ["goals", "test_pushups"] }).expect(400);
    await send(coach, "put", `/teams/${ids.u11}/stat-settings`, { playerVisibility: "own", captured: [], shownMetrics: ["goals"] }).expect(200);
    const admin = await login("admin@dummy.test");
    await send(admin, "patch", "/metrics/test_pushups", { name: "Gekapert" }).expect(404);
    await send(admin, "post", "/metrics", { key: "body_checks", name: "Checks", short: "Ch", valueType: "count", definition: { kind: "event_count", type: "tally", tallyKey: "body_checks" } }).expect(400);
  });
});

describe("M16 Teil A: Größe und Gewicht als Verlauf", () => {
  it("Vereinsschalter aus: nichts zu sehen, nichts zu schreiben", async () => {
    const coach = await login("trainer@dummy.test");
    const anna = await playerId("Anna");
    expect((await coach.get(`/players/${anna}/body`).expect(200)).body).toEqual({ enabled: false, canEdit: false, height: [], weight: [], sittingHeight: [], bmi: null });
    await send(coach, "post", `/players/${anna}/body`, { kind: "height", value: 140 }).expect(400);
  });

  it("Trainer trägt mit Datum ein, gleicher Tag ersetzt, Profil zeigt den letzten Wert, alte Spalte zieht mit", async () => {
    const admin = await login("admin@dummy.test");
    await bodySettings(admin, true);
    const coach = await login("trainer@dummy.test");
    const anna = await playerId("Anna");
    await send(coach, "post", `/players/${anna}/body`, { kind: "height", value: 138, measuredOn: "2026-09-01" }).expect(201);
    await send(coach, "post", `/players/${anna}/body`, { kind: "weight", value: 33.5, measuredOn: "2026-09-01" }).expect(201);
    await send(coach, "post", `/players/${anna}/body`, { kind: "height", value: 139, measuredOn: "2026-09-01" }).expect(201);
    await send(coach, "post", `/players/${anna}/body`, { kind: "height", value: 141, measuredOn: "2026-11-15" }).expect(201);
    await send(coach, "post", `/players/${anna}/body`, { kind: "height", value: 300 }).expect(400);
    await send(coach, "post", `/players/${anna}/body`, { kind: "height", value: 150, measuredOn: "2099-01-01" }).expect(400);
    const h = (await coach.get(`/players/${anna}/body`).expect(200)).body;
    expect(h.canEdit).toBe(true);
    expect(h.height.map((e: any) => [e.measuredOn, e.value])).toEqual([["2026-11-15", 141], ["2026-09-01", 139]]);
    expect(h.weight.map((e: any) => e.value)).toEqual([33.5]);
    const profile = (await coach.get(`/players/${anna}/profile`).expect(200)).body;
    expect(profile.sport).toMatchObject({ heightCm: 141, weightKg: 33.5, heightOn: "2026-11-15" });
    const [p] = await db.select().from(s.players).where(eq(s.players.id, anna));
    expect([p!.heightCm, p!.weightKg]).toEqual([141, 34]);

    // Alter Weg (PATCH sport) legt einen Wert für heute an; null ändert den Verlauf nicht.
    expect((await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 142 }).expect(200)).body.heightCm).toBe(142);
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: null, position: "forward" }).expect(200);
    const h2 = (await coach.get(`/players/${anna}/body`).expect(200)).body;
    expect(h2.height.map((e: any) => e.value)).toEqual([142, 141, 139]);

    // Löschen eines Werts; fremde ID 404
    await send(coach, "delete", `/players/${anna}/body/${h2.height[0].id}`).expect(200);
    await send(coach, "delete", `/players/${anna}/body/${h2.height[0].id}`).expect(404);
    const ben = await playerId("Ben");
    await send(coach, "delete", `/players/${ben}/body/${h2.height[1].id}`).expect(404);
    const [p2] = await db.select().from(s.players).where(eq(s.players.id, anna));
    expect(p2!.heightCm).toBe(141);
  });

  it("Eltern sehen, pflegen nur mit Freigabe; fremdes Kind und fremder Verein 404", async () => {
    const admin = await login("admin@dummy.test");
    const parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna");
    const ben = await playerId("Ben");
    const seen = (await parent.get(`/players/${anna}/body`).expect(200)).body;
    expect(seen).toMatchObject({ enabled: true, canEdit: false });
    expect(seen.height.length).toBeGreaterThan(0);
    await send(parent, "post", `/players/${anna}/body`, { kind: "weight", value: 34 }).expect(403);
    await parent.get(`/players/${ben}/body`).expect(404);
    await bodySettings(admin, true, ["body"]);
    expect((await parent.get(`/players/${anna}/body`).expect(200)).body.canEdit).toBe(true);
    await send(parent, "post", `/players/${anna}/body`, { kind: "weight", value: 34 }).expect(201);
    const other = await login("admin@fremd.test");
    await other.get(`/players/${anna}/body`).expect(404);
  });

  it("Schalter aus löscht den ganzen Verlauf und die alten Spalten", async () => {
    const admin = await login("admin@dummy.test");
    const anna = await playerId("Anna");
    const res = (await bodySettings(admin, false)).body;
    expect(res.cleared).toBeGreaterThan(0);
    const bodyIds = (await db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.category, "body")))).map((r) => r.id);
    expect(await db.select().from(s.measurements).where(inArray(s.measurements.metricId, bodyIds))).toEqual([]);
    const [p] = await db.select().from(s.players).where(eq(s.players.id, anna));
    expect([p!.heightCm, p!.weightKg]).toEqual([null, null]);
  });
});

describe("M16 Datenschutz", () => {
  it("Auskunft nennt Körpermaße und Testwerte; Anonymisieren löscht sie, Spielwerte bleiben", async () => {
    const admin = await login("admin@dummy.test");
    await bodySettings(admin, true);
    const carla = await playerId("Carla");
    await send(admin, "post", `/players/${carla}/body`, { kind: "height", value: 135, measuredOn: "2026-10-01" }).expect(201);
    const [day] = await db.insert(s.testDays).values({ clubId: ids.clubId, teamId: ids.u11, heldOn: "2026-10-02", name: "Eistest" }).returning();
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: await metricId("test_sprint_ice_fwd"), playerId: carla, measuredAt: new Date("2026-10-02T12:00:00Z"), value: "5.4", testDayId: day!.id, attempt: 1 });
    // Ein Spielwert (z. B. Eiszeit) bleibt beim Anonymisieren am Spieler (M15 D3).
    const [own] = await db.insert(s.metricDefinitions).values({ clubId: ids.clubId, key: "eiszeit_x", name: "Eiszeit", short: "EZ", valueType: "time", category: "game", origin: "recorded", definition: { kind: "recorded", agg: "sum" } }).returning();
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: own!.id, playerId: carla, measuredAt: new Date(), value: "12" });

    const exp = (await admin.get(`/players/${carla}/export`).expect(200)).body;
    const metrics = (exp.measurements ?? exp.data?.measurements ?? []).map((m: any) => m.metric);
    expect(metrics).toEqual(expect.arrayContaining(["Größe", "Sprint vorwärts auf dem Eis (30 m)"]));
    expect((exp.measurements ?? exp.data.measurements).find((m: any) => m.testDay === "Eistest")).toMatchObject({ category: "test", attempt: 1, unit: "s" });

    await db.transaction((tx) => anonymizePlayer(tx as any, carla, "00000000-0000-0000-0000-000000000000"));
    const left = await db.select({ metricId: s.measurements.metricId }).from(s.measurements).where(eq(s.measurements.playerId, carla));
    expect(left.map((r) => r.metricId)).toEqual([own!.id]);
  });
});

describe("M16 Migration 0031", () => {
  const MDB = "openhockey_m16_migration_test";
  const MURL = URL.replace(/\/[^/]+$/, `/${MDB}`);
  const folder = fileURLToPath(new globalThis.URL("../../../packages/db/drizzle", import.meta.url));

  /** Kopie des Migrationsordners nur bis einschließlich `lastTag` (Journal gekürzt). */
  function folderUpTo(lastTag: string) {
    const dir = mkdtempSync(join(tmpdir(), "oh-mig-"));
    cpSync(folder, dir, { recursive: true });
    const journalPath = join(dir, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    const idx = journal.entries.findIndex((e: any) => e.tag === lastTag);
    journal.entries = journal.entries.slice(0, idx + 1);
    writeFileSync(journalPath, JSON.stringify(journal));
    expect(readdirSync(dir).some((f) => f.startsWith("0031"))).toBe(true);
    return dir;
  }

  it("bricht bei eigenem Wert mit reserviertem Präfix ab; danach übernimmt sie Größe und Gewicht als Messungen", async () => {
    const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
    await admin.pool.query(`drop database if exists ${MDB}`).catch(() => {});
    await admin.pool.query(`create database ${MDB}`);
    await admin.pool.end();
    const { db: mdb, pool } = createDb(MURL);
    await migrate(mdb, { migrationsFolder: folderUpTo("0030_audit_log_index") });

    const c = (await pool.query(`insert into clubs (name) values ('Altverein') returning id`)).rows[0].id;
    const c2 = (await pool.query(`insert into clubs (name) values ('Ohne Athleten') returning id`)).rows[0].id;
    await pool.query(`insert into players (club_id, first_name, last_name, birth_date, height_cm, weight_kg) values ($1,'Ole','Alt','2012-05-01',150,41), ($1,'Pia','Alt','2013-05-01',null,null)`, [c]);
    await pool.query(`insert into metric_definitions (club_id, key, name, short, value_type, origin, definition) values ($1,'body_check','Checks','Ch','count','event','{"kind":"event_count","type":"tally","tallyKey":"body_check"}')`, [c]);

    await expect(migrate(mdb, { migrationsFolder: folder })).rejects.toThrow();
    await pool.query(`delete from metric_definitions where key = 'body_check'`);
    await migrate(mdb, { migrationsFolder: folder });

    for (const club of [c, c2]) {
      const defs = (await pool.query(`select key, name, short, unit, value_type, better, category, origin, definition from metric_definitions where club_id = $1 and category = 'body' order by key`, [club])).rows;
      expect(defs.map((d: any) => ({ key: d.key, name: d.name, short: d.short, unit: d.unit, valueType: d.value_type, better: d.better, category: d.category, origin: d.origin, definition: d.definition })))
        // Die Sitzhöhe (M21) kommt erst beim ersten Zugriff per seedMetricTemplate dazu, nicht durch die Migration.
        .toEqual(BODY_TEMPLATE.filter((e) => e.key !== "body_sitting_height").map((e) => ({ key: e.key, name: e.name, short: e.short, unit: e.unit, valueType: e.valueType, better: e.better, category: e.category, origin: e.origin, definition: e.definition })));
    }
    const ms = (await pool.query(`select md.key, m.value::float as value from measurements m join metric_definitions md on md.id = m.metric_id order by md.key`)).rows;
    expect(ms).toEqual([{ key: "body_height", value: 150 }, { key: "body_weight", value: 41 }]);
    // Wie jeder Körpermaß-Wert auf Mittag UTC datiert, damit ein Eintrag am selben Tag ihn ersetzt statt einen zweiten anzulegen.
    const at = (await pool.query(`select distinct to_char(measured_at at time zone 'UTC', 'HH24:MI:SS') as t from measurements`)).rows;
    expect(at).toEqual([{ t: "12:00:00" }]);
    await pool.end();
  });
});

describe("v0.9.0 Teil N: Grundtests Nachwuchs im Katalog", () => {
  it("neue Vorlagen kommen auch in bestehende Vereine, zweimal einspielen ändert nichts", async () => {
    const coach = await login("trainer@dummy.test");
    const a = (await coach.get("/tests/catalog").expect(200)).body;
    const b = (await coach.get("/tests/catalog").expect(200)).body;
    const list = (x: any) => (Array.isArray(x) ? x : x.tests) as any[];
    expect(list(b).length).toBe(list(a).length);
    const byKey = new Map(list(b).map((t: any) => [t.key, t]));
    expect(byKey.get("test_shuttle_300_ice")).toMatchObject({ attempts: 2, pick: "avg", distance: 300, group: "endurance", standard: true });
    expect(byKey.get("test_tech_goalie")).toMatchObject({ attempts: 2, min: 1, max: 5, group: "technique", distance: null });
    expect(byKey.get("test_plank")).toMatchObject({ unit: "s", better: "higher" });
  });
});
