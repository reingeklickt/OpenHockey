import "reflect-metadata";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { deleteTestAndBodyMeasurements } from "./body-metrics";
import { setupApp } from "./setup";
import { removeNameFromStaffTexts } from "./video-text";

/** #321 (docs/Richtwerte-Stand-Plan.md): Die Bewertung eines Testtags bleibt, die heutige steht getrennt daneben. Nur erfundene Daten. */
const DB = "openhockey_richtwerte_stand_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const KEY = "test_pullups";
type Agent = ReturnType<typeof request.agent>;
interface Judged { target: { value: number; minValue: number | null; label: string | null } | null; verdict: string | null; basis: { age: number; ageBasis: string; position: string; areaName: string | null } }
interface Rated {
  dayId: string; playerId: string; key: string; value: number; target: Judged["target"]; verdict: string | null; gapPct: number | null; today: Judged | null;
  rating: { state: string; recordedAt: string | null; basis: Judged["basis"] | null; corrected: { at: string; parts: string[]; first: Judged } | null } | null;
}
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let admin: Agent, coach: Agent, parent: Agent;
let anna: string, ben: string, metric: string;
let n = 0;

const send = (agent: Agent, method: "post" | "put" | "patch" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
const target = (value: number, extra: object = {}) => ({ ageFrom: 5, ageTo: 20, value, minValue: null, position: "all", areaId: null, label: null, ...extra });
const setTargets = (...targets: object[]) => send(admin, "put", `/tests/catalog/${KEY}/targets`, { targets }).expect(200);
const newDay = async (heldOn = "2026-11-20", metricKeys = [KEY]) =>
  (await send(coach, "post", "/test-days", { teamId: ids.u11, heldOn, name: `Testtag ${++n}`, metricKeys }).expect(201)).body.id as string;
const put = (dayId: string, player: string, value: number, baseRevision?: number) => send(coach, "put", `/test-days/${dayId}/results/${player}/${KEY}/1`, { value, baseRevision });
const close = (dayId: string, closed = true) => send(coach, "patch", `/test-days/${dayId}`, { closed });
const teamRow = async (agent: Agent, dayId: string, player = anna) =>
  ((await agent.get(`/teams/${ids.u11}/tests`).expect(200)).body.results as Rated[]).find((r) => r.dayId === dayId && r.playerId === player && r.key === KEY)!;
const profileRow = async (agent: Agent, dayId: string, player = anna) =>
  ((await agent.get(`/players/${player}/tests`).expect(200)).body.tests as { key: string; points: Rated[] }[]).find((t) => t.key === KEY)!.points.find((p) => p.dayId === dayId)!;
const closedDay = async (value = 11, heldOn?: string) => { const id = await newDay(heldOn); await put(id, anna, value).expect(200); await close(id).expect(200); return id; };
const versions = (dayId: string, player = anna) => db.select().from(s.testRatings).where(and(eq(s.testRatings.testDayId, dayId), eq(s.testRatings.playerId, player))).orderBy(asc(s.testRatings.version));
const preview = async (dayId: string, parts: string[]) => (await send(coach, "post", `/test-days/${dayId}/ratings/preview`, { parts }).expect(200)).body as
  { hash: string; players: { id: string; changes: { before: Judged; after: Judged }[] }[] };
const correct = (dayId: string, parts: string[], hash: string, reason = "Angabe war falsch", playerIds = [anna]) =>
  send(coach, "post", `/test-days/${dayId}/ratings/corrections`, { parts, hash, reason, playerIds });

beforeAll(async () => {
  const root = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await root.pool.query(`drop database if exists ${DB}`);
  await root.pool.query(`create database ${DB}`);
  await root.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as unknown as Parameters<typeof loadConfig>[0]));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, coach, parent] = [await login("admin@dummy.test"), await login("trainer@dummy.test"), await login("eltern@dummy.test")];
  [anna, ben] = [await playerId("Anna"), await playerId("Ben")];
  metric = (await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, KEY))))[0]!.id;
}, 60_000);
afterAll(() => app?.close());

beforeEach(async () => {
  await db.delete(s.testDays).where(eq(s.testDays.clubId, ids.clubId));
  await db.update(s.players).set({ position: null }).where(eq(s.players.clubId, ids.clubId));
  await db.update(s.teams).set({ areaId: null }).where(eq(s.teams.id, ids.u11));
  await send(admin, "put", "/tests/settings", { ageBasis: "class", ageClasses: null }).expect(200);
  await setTargets(target(10));
});

describe("Bewertung am Testtag und heute (#321)", () => {
  it("11 gegen Ziel 10 bleibt erreicht, auch wenn das Ziel später 12 ist; die heutige Bewertung steht getrennt", async () => {
    const id = await closedDay();
    await setTargets(target(12));
    for (const row of [await teamRow(coach, id), await profileRow(coach, id), await profileRow(admin, id)]) {
      expect(row).toMatchObject({ value: 11, target: { value: 10 }, verdict: "reached", gapPct: 10, rating: { state: "recorded", corrected: null }, today: { target: { value: 12 }, verdict: "missed" } });
      expect(row.rating!.recordedAt).toBeTruthy();
    }
    // Ein neuer Testtag bekommt den neuen Maßstab.
    expect(await teamRow(coach, await closedDay(11, "2026-11-21"))).toMatchObject({ target: { value: 12 }, verdict: "missed" });
  });

  it("offener Testtag: vorläufig nach heutigem Maßstab", async () => {
    const id = await newDay();
    await put(id, anna, 11).expect(200);
    expect(await teamRow(coach, id)).toMatchObject({ verdict: "reached", rating: { state: "provisional", recordedAt: null } });
    await setTargets(target(12));
    expect(await teamRow(coach, id)).toMatchObject({ verdict: "missed", rating: { state: "provisional" } });
  });

  it("Position, Bereich und Altersregel: jede Änderung für sich lässt die Bewertung stehen", async () => {
    const [area] = await db.insert(s.areas).values({ clubId: ids.clubId, name: "Testbereich" }).returning();
    await setTargets(target(10), target(12, { position: "goalie" }), target(13, { areaId: area!.id }));
    const first = await closedDay();
    await db.update(s.players).set({ position: "goalie" }).where(eq(s.players.id, anna));
    expect(await teamRow(coach, first)).toMatchObject({ target: { value: 10 }, rating: { basis: { position: "skater" } }, today: { target: { value: 12 }, basis: { position: "goalie" } } });
    await db.update(s.players).set({ position: null }).where(eq(s.players.id, anna));
    await db.update(s.teams).set({ areaId: area!.id }).where(eq(s.teams.id, ids.u11));
    expect(await teamRow(coach, first)).toMatchObject({ target: { value: 10 }, rating: { basis: { areaName: null } }, today: { target: { value: 13 }, basis: { areaName: "Testbereich" } } });
    // Umgekehrt: Im Bereich bewertet, der Bereich wird später gelöscht.
    const second = await closedDay(11, "2026-11-21");
    await db.update(s.teams).set({ areaId: null }).where(eq(s.teams.id, ids.u11));
    await db.delete(s.areas).where(eq(s.areas.id, area!.id));
    expect(await teamRow(coach, second)).toMatchObject({ target: { value: 13 }, rating: { basis: { areaName: "Testbereich" } }, today: { target: { value: 10 } } });
    const before = (await teamRow(coach, first)).rating!.basis!;
    expect(before.ageBasis).toBe("class");
    await send(admin, "put", "/tests/settings", { ageBasis: "day", ageClasses: null }).expect(200);
    const row = await teamRow(coach, first);
    expect(row.rating!.basis).toEqual(before);
    expect(row.today!.basis.ageBasis).toBe("day");
  });

  it("ohne Richtwert am Testtag bleibt es dabei, auch wenn später einer dazukommt", async () => {
    await setTargets();
    const id = await closedDay();
    await setTargets(target(10));
    expect(await teamRow(coach, id)).toMatchObject({ target: null, verdict: null, rating: { state: "recorded" }, today: { verdict: "reached" } });
  });

  it("wieder öffnen, Wert berichtigen, nachtragen, abschließen: Maßstab des Testtags bleibt für alle", async () => {
    const id = await closedDay();
    await setTargets(target(12));
    await close(id, false).expect(200);
    expect(await teamRow(coach, id)).toMatchObject({ verdict: "reached", rating: { state: "recorded" } });
    await put(id, anna, 9, 1).expect(200);
    await put(id, ben, 11).expect(200);
    await close(id).expect(200);
    expect(await teamRow(coach, id)).toMatchObject({ value: 9, target: { value: 10 }, verdict: "missed" });
    expect(await teamRow(coach, id, ben)).toMatchObject({ target: { value: 10 }, verdict: "reached", rating: { state: "recorded" } });
    expect(await versions(id)).toHaveLength(1);
  });

  it("wieder geöffnet: Nachträge sind schon vorläufig nach dem Maßstab des Testtags bewertet", async () => {
    const id = await closedDay();
    await setTargets(target(12));
    await close(id, false).expect(200);
    await put(id, ben, 11).expect(200);
    for (const row of [await teamRow(coach, id, ben), await profileRow(coach, id, ben)]) expect(row).toMatchObject({ target: { value: 10 }, verdict: "reached", rating: { state: "provisional" }, today: { verdict: "missed" } });
  });

  it("geleerter Wert: Abschließen und Verschieben entfernen seinen Maßstab, der des Testtags gilt weiter", async () => {
    const id = await closedDay();
    await setTargets(target(12));
    await close(id, false).expect(200);
    await send(coach, "delete", `/test-days/${id}/results/${anna}/${KEY}/1?revision=1`).expect(200);
    await put(id, ben, 11).expect(200);
    await close(id).expect(200);
    expect(await versions(id)).toEqual([]);
    expect(await teamRow(coach, id, ben)).toMatchObject({ target: { value: 10 }, rating: { state: "recorded" } });
    await close(id, false).expect(200);
    await send(coach, "delete", `/test-days/${id}/results/${ben}/${KEY}/1?revision=1`).expect(200);
    await send(coach, "patch", `/test-days/${id}`, { heldOn: "2026-11-25" }).expect(200);
    expect(await versions(id, ben)).toEqual([]);
  });

  it("zwei gleichzeitige Abschlüsse halten einmal fest, und kein Wert bleibt ohne Maßstab", async () => {
    const id = await newDay();
    await put(id, anna, 11).expect(200);
    const [a, b, late] = await Promise.all([close(id), close(id), put(id, ben, 11)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([200, 409]).toContain(late.status);
    const values = await db.select().from(s.measurements).where(eq(s.measurements.testDayId, id));
    expect(await db.select().from(s.testRatings).where(eq(s.testRatings.testDayId, id))).toHaveLength(values.length);
  });

  it("Teamwechsel danach ändert nichts", async () => {
    const id = await closedDay();
    const open = and(eq(s.teamMemberships.playerId, anna), eq(s.teamMemberships.teamId, ids.u11), isNull(s.teamMemberships.validTo));
    await db.update(s.teamMemberships).set({ validTo: new Date() }).where(open);
    await setTargets(target(12));
    try { expect(await profileRow(admin, id)).toMatchObject({ target: { value: 10 }, verdict: "reached" }); }
    finally { await db.update(s.teamMemberships).set({ validTo: null }).where(and(eq(s.teamMemberships.playerId, anna), eq(s.teamMemberships.teamId, ids.u11))); }
  });

  it("CSV nennt dieselben Werte je Bewertungsart", async () => {
    const id = await closedDay();
    await setTargets(target(12));
    const csv = (await coach.get(`/teams/${ids.u11}/tests/target-export`).expect(200)).body.csv as string;
    const [head, line] = csv.replace("\uFEFF", "").split("\r\n").map((l) => l.split(";"));
    const row = Object.fromEntries(head!.map((h, i) => [h, line![i]]));
    expect(line).toHaveLength(head!.length);
    expect(row).toMatchObject({ "Ziel am Testtag": "10", "Stufe am Testtag": "Ziel erreicht", "Bewertung am Testtag": "festgehalten", "Ziel heute": "12", "Stufe heute": "Ziel nicht erreicht", "Altersregel heute": "Jahrgang", "Position heute": "Feldspieler" });
    await db.update(s.testDays).set({ ratingUnknown: true }).where(eq(s.testDays.id, id));
    await db.delete(s.testRatings);
    expect((await coach.get(`/teams/${ids.u11}/tests/target-export`).expect(200)).body.csv).toContain("ursprüngliche Bewertung unbekannt");
  });
});

describe("Altbestand", () => {
  it("bleibt unbekannt, auch nach erneutem Abschließen", async () => {
    const id = await closedDay();
    await db.delete(s.testRatings).where(eq(s.testRatings.testDayId, id));
    await db.update(s.testDays).set({ ratingUnknown: true }).where(eq(s.testDays.id, id));
    const unknown = { target: null, verdict: null, gapPct: null, rating: { state: "unknown", basis: null }, today: { verdict: "reached" } };
    expect(await teamRow(coach, id)).toMatchObject(unknown);
    await close(id, false).expect(200);
    expect(await teamRow(coach, id)).toMatchObject(unknown);
    await close(id).expect(200);
    expect(await teamRow(coach, id)).toMatchObject(unknown);
    expect((await coach.get(`/test-days/${id}/ratings`).expect(200)).body).toMatchObject({ state: "unknown", canCorrect: false });
  });

  it("Migration markiert abgeschlossene und früher schon abgeschlossene Testtage, offene nicht", async () => {
    const [closed, reopened, open] = [await closedDay(), await closedDay(11, "2026-11-21"), await newDay("2026-11-22")];
    await close(reopened, false).expect(200);
    const file = fileURLToPath(new globalThis.URL("../../../packages/db/drizzle/0075_richtwerte_stand.sql", import.meta.url));
    await db.execute(sql.raw(readFileSync(file, "utf8").split("--> statement-breakpoint").at(-1)!));
    const rows = await db.select({ id: s.testDays.id, u: s.testDays.ratingUnknown }).from(s.testDays).where(eq(s.testDays.clubId, ids.clubId));
    expect(Object.fromEntries(rows.map((r) => [r.id, r.u]))).toEqual({ [closed]: true, [reopened]: true, [open]: false });
  });
});

describe("Korrektur", () => {
  it("falsche Position berichtigen führt neuere Richtwerte nicht mit ein; die erste Bewertung bleibt sichtbar", async () => {
    await setTargets(target(10), target(14, { position: "goalie" }));
    const id = await closedDay();
    await setTargets(target(20), target(30, { position: "goalie" }));
    await db.update(s.players).set({ position: "goalie" }).where(eq(s.players.id, anna));
    const p = await preview(id, ["position"]);
    expect(p.players).toMatchObject([{ id: anna, changes: [{ before: { target: { value: 10 }, position: "skater" }, after: { target: { value: 14 }, position: "goalie" } }] }]);
    expect(await versions(id)).toHaveLength(1);
    await correct(id, ["position"], p.hash).expect(201);
    const row = await profileRow(coach, id);
    expect(row).toMatchObject({ target: { value: 14 }, verdict: "missed", rating: { state: "recorded", corrected: { parts: ["position"], first: { target: { value: 10 }, verdict: "reached" } } }, today: { target: { value: 30 } } });
    expect(JSON.stringify(row)).not.toContain("Angabe war falsch");
    expect((await coach.get(`/test-days/${id}/ratings`).expect(200)).body.corrections).toMatchObject([{ parts: ["position"], reason: "Angabe war falsch", values: 1, players: 1 }]);
    expect((await versions(id)).map((v) => [v.version, v.targetValue])).toEqual([[1, "10"], [2, "14"]]);
    const [log] = await db.select().from(s.auditLog).where(sql`${s.auditLog.subject}->>'op' = 'test_rating_correct' and ${s.auditLog.subject}->>'testDayId' = ${id}`);
    expect(JSON.stringify(log!.subject)).not.toContain("Angabe war falsch");
  });

  it("fehlende Richtwerte nachtragen, nur für die gewählten Athleten", async () => {
    await setTargets();
    const id = await newDay();
    await put(id, anna, 11).expect(200); await put(id, ben, 11).expect(200); await close(id).expect(200);
    await setTargets(target(10));
    const p = await preview(id, ["targets"]);
    expect(p.players.map((x) => x.id).sort()).toEqual([anna, ben].sort());
    await correct(id, ["targets"], p.hash).expect(201);
    expect(await teamRow(coach, id)).toMatchObject({ verdict: "reached", rating: { corrected: { first: { target: null, verdict: null } } } });
    expect(await teamRow(coach, id, ben)).toMatchObject({ verdict: null, target: null, rating: { corrected: null } });
  });

  it("Altersregel berichtigen nimmt nur das Alter von heute", async () => {
    const id = await closedDay();
    await send(admin, "put", "/tests/settings", { ageBasis: "day", ageClasses: null }).expect(200);
    await setTargets(target(12));
    const p = await preview(id, ["age"]);
    await correct(id, ["age"], p.hash).expect(201);
    expect(await teamRow(coach, id)).toMatchObject({ target: { value: 10 }, rating: { basis: { ageBasis: "day" } } });
  });

  it("veraltete Vorschau, offener Testtag, nichts zu ändern und fehlender Grund werden abgelehnt", async () => {
    const id = await closedDay();
    await setTargets(target(12));
    const p = await preview(id, ["targets"]);
    await setTargets(target(13));
    expect((await correct(id, ["targets"], p.hash).expect(409)).body.code).toBe("changed");
    const fresh = await preview(id, ["targets"]);
    await correct(id, ["targets"], fresh.hash, "  ").expect(400);
    await correct(id, ["targets"], fresh.hash, "Raster war falsch", [ben]).expect(400);
    await correct(id, ["targets"], fresh.hash).expect(201);
    expect((await correct(id, ["targets"], fresh.hash).expect(409)).body.code).toBe("changed");
    expect((await preview(id, ["targets"])).players).toEqual([]);
    await close(id, false).expect(200);
    await send(coach, "post", `/test-days/${id}/ratings/preview`, { parts: ["targets"] }).expect(409);
  });

  it("nur Trainerstab mit Recht am Team; Eltern sehen die Bewertung ihres Kindes, aber weder Korrektur noch fremde Bewertungen", async () => {
    const id = await newDay();
    await put(id, anna, 11).expect(200); await put(id, ben, 11).expect(200); await close(id).expect(200);
    const other = await playerId("Carla");
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "team" }).expect(200);
    for (const agent of [parent]) {
      await agent.get(`/test-days/${id}/ratings`).expect(404);
      await send(agent, "post", `/test-days/${id}/ratings/preview`, { parts: ["targets"] }).expect(404);
      await send(agent, "post", `/test-days/${id}/ratings/corrections`, { parts: ["targets"], hash: "0".repeat(64), reason: "Versuch", playerIds: [other] }).expect(404);
    }
    const rows = ((await parent.get(`/teams/${ids.u11}/tests`).expect(200)).body as { results: Rated[]; players: { id: string; mine: boolean }[] });
    const mine = new Set(rows.players.filter((p) => p.mine).map((p) => p.id));
    expect(mine.size).toBeGreaterThan(0);
    for (const r of rows.results) expect(r.rating === null && r.today === null && r.target === null).toBe(!mine.has(r.playerId));
    await send(coach, "put", `/teams/${ids.u11}/test-settings`, { playerVisibility: "own" }).expect(200);
  });
});

it("Auskunft enthält die Maßstäbe, beim Anonymisieren und mit dem Testtag verschwinden sie", async () => {
  const id = await closedDay();
  const data = (await admin.get(`/players/${anna}/export`).expect(200)).body;
  expect(data.testRatings).toMatchObject([{ version: 1, target: "10", position: "skater", ageBasis: "class" }]);
  await db.transaction((tx) => deleteTestAndBodyMeasurements(tx, anna));
  expect(await versions(id)).toEqual([]);
  const second = await closedDay(11, "2026-11-21");
  await send(coach, "delete", `/test-days/${second}`).expect(200);
  expect(await versions(second)).toEqual([]);
  expect((await db.select().from(s.testTargetVersions).where(eq(s.testTargetVersions.metricId, metric))).length).toBeGreaterThan(0);
});

it("Anonymisieren nimmt den Namen auch aus Gründen, die bei anderen Athleten stehen", async () => {
  const id = await newDay();
  await put(id, anna, 11).expect(200); await put(id, ben, 11).expect(200); await close(id).expect(200);
  await setTargets(target(12));
  const [a] = await db.select().from(s.players).where(eq(s.players.id, anna));
  await correct(id, ["targets"], (await preview(id, ["targets"])).hash, `Raster falsch, gemeldet von ${a!.firstName} ${a!.lastName}`, [anna, ben]).expect(201);
  await db.transaction(async (tx) => { await deleteTestAndBodyMeasurements(tx, anna); await removeNameFromStaffTexts(tx, a!); });
  const reason = (await versions(id, ben))[1]!.reason!;
  expect(reason).toContain("Raster falsch");
  expect(reason).not.toContain(a!.lastName);
  expect(reason).not.toContain("Anna");
});

it("Abschließen während des Löschens hält nichts über die gelöschte Person fest", async () => {
  const id = await newDay();
  await put(id, anna, 11).expect(200); await put(id, ben, 11).expect(200);
  let closing: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await deleteTestAndBodyMeasurements(tx, anna);
    closing = close(id).expect(200).then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
  });
  await closing;
  expect(await versions(id)).toEqual([]);
  expect(await versions(id, ben)).toHaveLength(1);
});
