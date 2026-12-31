import "reflect-metadata";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, like } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { FITNESS_CSV_EXAMPLE, LOAD_CHRONIC_DAYS, localDate } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { parseFitnessCsv } from "./adapters/fitness";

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
afterAll(() => app?.close());



async function sourceValues(pid: string, source = "adapter:csv") {
  return db.select().from(s.measurements).where(and(eq(s.measurements.playerId, pid), eq(s.measurements.source, source)));
}

/** Vereinstag (Verein des Testbestands: Europe/Berlin), um `offset` Tage verschoben, als JJJJ-MM-TT. */
const day = (offset = 0) => new Date(Date.parse(`${localDate(new Date(), "Europe/Berlin")}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
/** Drei Tage vor kurzem, relativ zum Vereinstag: sonst fallen die Werte irgendwann aus dem Auswertungszeitraum (#231). */
const csv = () => `datum;minuten;anstrengung;ruhepuls\n${day(-5)};60;5;52\n${day(-4)};45;;50\n${day(-3)};;;49\n`;
const CONSENT = encodeURIComponent("fitness:csv");
const MODULES = ["wellness", "load", "fitness"];

/** Bereiche einschalten, auch für Minderjährige. */
async function enable() {
  const admin = await login("admin@dummy.test");
  for (const m of MODULES) await send(admin, "put", `/club/modules/${m}`, { enabled: true }).expect(200);
  await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(200);
  return admin;
}
/** Bereiche an und Einwilligung für Ben erteilt; angemeldet ist sein Elternteil. */
async function ready(ben: string) {
  await enable();
  const p1 = await login("eltern1@dummy.test");
  await send(p1, "put", `/me/wellness-consents/${ben}/${CONSENT}`, { textVersion: 1 }).expect(200);
  return p1;
}

describe("v0.9.0 Teil I: Fitnessdaten (Datei-Import)", () => {
  let ben: string;

  beforeEach(async () => { ben = await playerId("Ben"); });
  // Jeder Fall stellt her, was er braucht, und hinterlässt den Ausgangszustand (#232).
  afterEach(async () => {
    vi.useRealTimers();
    await db.delete(s.measurements).where(eq(s.measurements.playerId, ben));
    await db.delete(s.consents).where(and(eq(s.consents.playerId, ben), like(s.consents.purpose, "fitness:%")));
    await db.delete(s.clubModules).where(and(eq(s.clubModules.clubId, ids.clubId), inArray(s.clubModules.moduleId, MODULES)));
    await db.delete(s.auditLog).where(eq(s.auditLog.action, "fitness:import"));
  });

  it("Modul aus = 404; ohne Einwilligung 403; Spalten eines ausgeschalteten Bereichs abgelehnt", async () => {
    const p1 = await login("eltern1@dummy.test");
    await p1.get(`/players/${ben}/fitness`).expect(404);
    const admin = await enable();
    const st = (await p1.get(`/players/${ben}/fitness`).expect(200)).body;
    expect(st.adapters).toEqual([expect.objectContaining({ id: "csv", state: "needs_parent", values: 0 })]);
    await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: csv() }).expect(403);
    await send(p1, "put", `/me/wellness-consents/${ben}/${CONSENT}`, { textVersion: 1 }).expect(200);
    await send(admin, "put", "/club/modules/load", { enabled: false }).expect(200);
    const r = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: csv() }).expect(200)).body;
    expect(r.errors[0].message).toMatch(/ausgeschalteten Bereich: minuten, anstrengung/);
  });

  it("Vorschau, Übernehmen, doppelte fallen heraus, Belastung wird gerechnet", async () => {
    const p1 = await ready(ben);
    const pv = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: csv() }).expect(200)).body;
    expect(pv.errors).toEqual([]);
    expect(pv.rows).toHaveLength(3);
    expect(pv.rows[0].values).toEqual({ load_minutes: 60, load_rpe: 5, wellness_resting_hr: 52, load_session: 300 });
    expect(pv.rows.every((r: any) => !r.duplicate)).toBe(true);
    const bad = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: "datum;ruhepuls\n31.02.2026;50\n04.12.2026;500\n05.12.2026;=1+1\n" }).expect(200)).body;
    expect(bad.errors.map((e: any) => e.line)).toEqual([2, 3, 4]);
    await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: "datum;ruhepuls\n04.12.2026;500\n" }).expect(400);
    const im = (await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: csv() }).expect(200)).body;
    expect(im).toEqual({ inserted: 7, duplicates: 0 });
    const again = (await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: csv() }).expect(200)).body;
    expect(again).toEqual({ inserted: 0, duplicates: 7 });
    const pv2 = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: csv() }).expect(200)).body;
    expect(pv2.rows.every((r: any) => r.duplicate)).toBe(true);
    expect(await sourceValues(ben)).toHaveLength(7);
    const st = (await p1.get(`/players/${ben}/fitness`).expect(200)).body;
    expect(st.adapters[0]).toEqual(expect.objectContaining({ state: "ok", values: 7 }));
  });

  // 27.01.2027: ab diesem Tag lag der früher feste Beispielwert vom 01.12.2026 außerhalb des Zeitraums.
  it.each(["2027-01-26", "2027-01-27"])("Belastung nimmt die Adapterwerte mit, Vereinstag %s", async (today) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${today}T11:00:00Z`) });
    const p1 = await ready(ben);
    expect(day()).toBe(today);
    await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: csv() }).expect(200);
    // Nur der erste Tag hat eine Belastung (300); am zweiten fehlt die Anstrengung.
    const load = (await p1.get(`/players/${ben}/load`).expect(200)).body;
    expect(load.to).toBe(today);
    expect(load.daily.reduce((x: number, y: number) => x + y, 0)).toBe(300);
  });

  it("Belastung zählt ab dem ersten Tag des Zeitraums, der Tag davor fällt heraus", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-27T11:00:00Z") });
    const p1 = await ready(ben);
    const first = day(-2 * LOAD_CHRONIC_DAYS), before = day(-2 * LOAD_CHRONIC_DAYS - 1);
    await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: `datum;belastung\n${before};700\n${first};200\n` }).expect(200);
    const load = (await p1.get(`/players/${ben}/load`).expect(200)).body;
    expect(load.from).toBe(first);
    expect(load.daily[0]).toBe(200);
    expect(load.daily.reduce((x: number, y: number) => x + y, 0)).toBe(200);
  });

  it("Zeilenfehler der Vorschau in der Sprache der Person (#234)", async () => {
    const p1 = await ready(ben);
    const body = { csv: "datum;minuten\n31.02.2026;20\n01.02.2026;999\n02.02.2026;10\n02.02.2026;20\n" };
    const errors = async (locale: string) => (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, body).set("Accept-Language", locale).expect(200)).body.errors;
    expect(await errors("de")).toEqual([
      { line: 2, message: "Datum als TT.MM.JJJJ angeben" },
      { line: 3, message: "minuten: Wert zwischen 0 und 600 angeben" },
      { line: 5, message: "Doppelt in der Datei (wie Zeile 4)" },
    ]);
    expect(await errors("en")).toEqual([
      { line: 2, message: "Enter date as DD.MM.YYYY" },
      { line: 3, message: "minuten: enter a value between 0 and 600" },
      { line: 5, message: "Duplicate in the file (like row 4)" },
    ]);
  });

  it("doppelte Spalten in der Kopfzeile: Fehler vor der Vorschau, nichts übernommen (#356)", async () => {
    const p1 = await ready(ben);
    const post = (op: string, csv: string, locale = "de") => send(p1, "post", `/players/${ben}/fitness/csv/${op}`, { csv }).set("Accept-Language", locale);
    for (const [head, column] of [["datum;minuten;Minuten", "minuten"], ["datum;minuten;minuten", "minuten"], ["datum;Schlaf Stunden; schlaf-stunden ", "schlaf_stunden"], ["Datum;datum;minuten", "datum"], ["datum;id;ID;minuten", "id"]]) {
      const csv = `${head}\n${head!.split(";").map((h) => (/datum/i.test(h) ? day(-1) : "5")).join(";")}\n`;
      expect((await post("preview", csv).expect(200)).body).toMatchObject({ rows: [], errors: [{ line: 1, message: `Spalte ${column} kommt doppelt vor` }] });
      expect((await post("preview", csv, "en").expect(200)).body.errors).toEqual([{ line: 1, message: `Column ${column} appears twice` }]);
      expect(JSON.stringify((await post("import", csv).expect(400)).body)).toContain(`Zeile 1: Spalte ${column} kommt doppelt vor`);
      expect(JSON.stringify((await post("import", csv, "en").expect(400)).body)).toContain(`Row 1: Column ${column} appears twice`);
    }
    expect(await sourceValues(ben)).toEqual([]);
    // Unbekannte Zusatzspalten bleiben erlaubt, auch doppelt.
    expect((await post("preview", `datum;minuten;notiz;Notiz\n${day(-1)};5;a;b\n`).expect(200)).body).toMatchObject({ errors: [], ignored: ["notiz"], rows: [{ line: 2 }] });
  });

  it("Beispiel aus der Formathilfe: mit id zwei Einheiten am selben Tag, ohne id ein Duplikat (#358)", () => {
    const both = parseFitnessCsv(FITNESS_CSV_EXAMPLE, new Set(["load"]));
    expect(both.errors).toEqual([]);
    expect(both.rows.map((r) => [r.day, r.externalId, r.values.load_minutes])).toEqual([["2026-12-01", "einheit-a", 15], ["2026-12-01", "einheit-b", 30]]);
    const without = parseFitnessCsv(FITNESS_CSV_EXAMPLE.split("\n").map((l) => l.split(";").filter((_, i) => i !== 1).join(";")).join("\n"), new Set(["load"]));
    expect(without.errors).toEqual([{ line: 3, message: "Doppelt in der Datei (wie Zeile 2)" }]);
  });

  it("Dateien bis 1 MB gehen durch, größere werden verständlich abgelehnt (#236)", async () => {
    const p1 = await ready(ben);
    const file = (rows: number, filler: number) => "datum;minuten;notiz\n" + Array.from({ length: rows }, (_, i) => `${day(-i - 1)};15;${"x".repeat(filler)}\n`).join("");
    const big = file(300, 400);
    expect(big.length).toBeGreaterThan(100 * 1024); // Standardgrenze von express.json
    const pv = (await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: big }).expect(200)).body;
    expect(pv).toMatchObject({ errors: [], ignored: ["notiz"] });
    expect(pv.rows).toHaveLength(300);
    expect((await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: big }).expect(200)).body).toEqual({ inserted: 300, duplicates: 0 });
    for (const op of ["preview", "import"]) {
      const r = await send(p1, "post", `/players/${ben}/fitness/csv/${op}`, { csv: file(300, 3600) }).expect(400);
      expect(JSON.stringify(r.body)).toContain("Datei ist größer als 1 MB");
    }
    // Andere Formulare behalten ihre Grenze.
    await send(p1, "put", `/me/wellness-consents/${ben}/${CONSENT}`, { x: big }).expect(413);
  });

  it("Trainerstab mit fitness:import darf, andere nicht; Admin ohne Teambezug sieht den Spieler nicht", async () => {
    await ready(ben);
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
    const p1 = await ready(ben);
    await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: `datum;schlaf_stunden\n${day(-2)};8,5\n` }).expect(200);
    await send(p1, "post", `/players/${ben}/fitness/csv/import`, { csv: csv() }).expect(200);
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "wellness_mood")));
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: m!.id, playerId: ben, measuredAt: new Date(), value: "4", source: "survey" });
    const r = (await send(p1, "delete", `/me/wellness-consents/${ben}/${CONSENT}`).expect(200)).body;
    expect(r.deleted).toBe(8);
    expect(await sourceValues(ben)).toHaveLength(0);
    expect(await sourceValues(ben, "survey")).toHaveLength(1);
    await send(p1, "post", `/players/${ben}/fitness/csv/preview`, { csv: csv() }).expect(403);
  });
});
