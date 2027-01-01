import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { runRetention } from "./retention";
import { setupApp } from "./setup";
import { sweepSurveyRounds } from "./survey-rounds";

const DB = "openhockey_v090g_test";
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


const tz = async () => (await db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, ids.clubId)))[0]!.tz;
async function loadValues(pid: string) {
  const ms = await db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.category, "load")));
  return ms.length ? db.select().from(s.measurements).where(and(eq(s.measurements.playerId, pid), inArray(s.measurements.metricId, ms.map((m) => m.id)))) : [];
}

describe("v0.9.0 Teil G: Belastung", () => {
  let ben: string;
  let roundId: string;

  it("Modul aus = 404; einschalten; Abfrage nach Termin einrichten", async () => {
    ben = await playerId("Ben");
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/load/setup`).expect(404);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/load", { enabled: true }).expect(200);
    await send(admin, "put", "/club/modules/load", { enabled: false }).expect(200);
    await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(404); // weder Wellness noch Belastung an
    await send(admin, "put", "/club/modules/load", { enabled: true }).expect(200);
    await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(200); // Schalter gilt auch für Belastung allein
    await send(coach, "post", `/teams/${ids.u11}/load/setup`, { eventTypes: ["training"] }).expect(201);
    await send(coach, "post", `/teams/${ids.u11}/load/setup`, {}).expect(409);
    const st = (await coach.get(`/teams/${ids.u11}/load/setup`).expect(200)).body;
    expect(st).toMatchObject({ canManage: true, canView: true, consented: 0, settings: { method: "ewma" } });
  });

  it("Training endet: Durchgang, nur mit Einwilligung, Minuten vorbelegt, Einheit = Anstrengung × Minuten", async () => {
    const end = new Date(Date.now() - 30 * 60_000);
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: new Date(end.getTime() - 90 * 60_000), endsAt: end, location: "Halle" }).returning();
    const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, "eltern1@dummy.test"));
    await db.insert(s.rsvps).values({ eventId: ev!.id, playerId: ben, status: "yes", answeredByUserId: u!.id });
    // Vor dem Anlegen beendete Termine zählen nicht: Abfrage gilt seit gestern (auch startsOn, sonst fällt das Training
    // kurz nach Mitternacht heraus, weil es am Vortag begonnen hat).
    const yesterday = new Date(Date.now() - 86400_000);
    await db.update(s.surveys).set({ createdAt: yesterday, startsOn: yesterday.toISOString().slice(0, 10) }).where(eq(s.surveys.kind, "session_load"));
    await sweepSurveyRounds(db, { pushEnabled: false });
    const [r] = await db.select().from(s.surveyRounds).where(eq(s.surveyRounds.eventId, ev!.id));
    roundId = r!.id;
    const p1 = await login("eltern1@dummy.test");
    await send(p1, "post", `/survey-rounds/${roundId}/answers`, { playerId: ben, answers: [] }).expect(403);
    const c = (await p1.get("/me/wellness-consents").expect(200)).body;
    expect(c.purposes).toEqual(["load"]);
    await send(p1, "put", `/me/wellness-consents/${ben}/load`, { textVersion: 2 }).expect(200);
    const round = (await p1.get(`/survey-rounds/${roundId}`).expect(200)).body;
    const minutesQ = round.questions.find((q: any) => q.type === "number");
    expect(round.defaults[minutesQ.id]).toBe(90);
    // Der Durchgang nennt den Termin (auch in der Liste „Offen für dich“).
    expect(round.event).toEqual({ type: "training", startsAt: ev!.startsAt.toISOString() });
    const mine = (await p1.get("/me/surveys").expect(200)).body.items.find((x: any) => x.roundId === roundId);
    expect(mine.event).toEqual({ type: "training", startsAt: ev!.startsAt.toISOString() });
    const rpeQ = round.questions.find((q: any) => q.type === "scale");
    await send(p1, "post", `/survey-rounds/${roundId}/answers`, { playerId: ben, answers: [{ questionId: rpeQ.id, value: 6 }, { questionId: minutesQ.id, value: 90 }] }).expect(200);
    const vals = await loadValues(ben);
    expect(vals.length).toBe(3);
    expect(vals.find((v) => v.source === "derived")!.value).toBe("540");
  });

  it("Kennzahl: zu wenig Daten, dann Verhältnis; nur load:view und eigene Eltern", async () => {
    const coach = await login("trainer@dummy.test");
    let t = (await coach.get(`/teams/${ids.u11}/load`).expect(200)).body;
    expect(t.players.find((p: any) => p.playerId === ben)).toMatchObject({ enough: false, week: 540, ratio: null });
    // 30 Tage gleichmäßig 300 davor: Verhältnis nahe 1 bzw. über 1 durch die 540 von heute.
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "load_session")));
    await db.insert(s.measurements).values(Array.from({ length: 30 }, (_, i) => ({ clubId: ids.clubId, metricId: m!.id, playerId: ben, measuredAt: new Date(Date.now() - (i + 1) * 86400_000), value: "300", source: "manual" })));
    t = (await coach.get(`/teams/${ids.u11}/load`).expect(200)).body;
    const row = t.players.find((p: any) => p.playerId === ben);
    expect(row.enough).toBe(true);
    expect(row.ratio).toBeGreaterThan(0.9);
    expect(["normal", "high", "very_high"]).toContain(row.zone);
    for (const email of ["admin@dummy.test", "manager@dummy.test"]) await (await login(email)).get(`/teams/${ids.u11}/load`).expect(403);
    const p1 = await login("eltern1@dummy.test");
    const own = (await p1.get(`/players/${ben}/load`).expect(200)).body;
    expect(own.daily.length).toBe(57);
    // Kurz nach Mitternacht (Vereinszeit) ist in UTC noch gestern: Der Zeitraum bleibt gleich lang.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${new Date().toISOString().slice(0, 10)}T23:30:00Z`) });
    try {
      expect((await p1.get(`/players/${ben}/load`).expect(200)).body.daily.length).toBe(57);
    } finally {
      vi.useRealTimers();
    }
    await (await login("eltern2@dummy.test")).get(`/players/${ben}/load`).expect(404);
    await (await login("admin@dummy.test")).get(`/players/${ben}/load`).expect(404);
  });

  // #280: Unbekannte Tage und bestätigte Ruhetage unterscheiden.
  it("Ruhetage: bestätigen und zurücknehmen, nur Eltern oder Spieler, nur vergangene Tage", async () => {
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "load_session")));
    const day = (ago: number) => new Date(Date.now() - ago * 86400_000).toLocaleDateString("sv", { timeZone: "Europe/Berlin" });
    // Fünf der letzten sieben Tage und einen älteren ohne Angabe lassen.
    const gone = [2, 3, 4, 5, 6, 12];
    const all = await db.select().from(s.measurements).where(and(eq(s.measurements.playerId, ben), eq(s.measurements.metricId, m!.id), eq(s.measurements.source, "manual")));
    const cut = all.filter((x) => gone.map(day).includes(x.measuredAt.toLocaleDateString("sv", { timeZone: "Europe/Berlin" })));
    expect(cut).toHaveLength(6);
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: new Date(`${day(12)}T15:00:00Z`), endsAt: new Date(`${day(12)}T16:00:00Z`), location: "Halle" }).returning();
    const coach = await login("trainer@dummy.test"), p1 = await login("eltern1@dummy.test");
    const row = async () => (await coach.get(`/teams/${ids.u11}/load`).expect(200)).body.players.find((p: { playerId: string }) => p.playerId === ben);
    const url = `/players/${ben}/load/rest-days`;
    const full = await row();
    await db.delete(s.measurements).where(inArray(s.measurements.id, cut.map((x) => x.id)));
    try {
      expect(await row()).toMatchObject({ enough: false, known: 22, knownAcute: 2, rest: 0, ratio: null, zone: null });
      const own = (await p1.get(`/players/${ben}/load`).expect(200)).body;
      expect(own.restDays).toEqual(expect.arrayContaining([{ day: day(2), rest: false, session: expect.any(Boolean) }, { day: day(12), rest: false, session: true }]));
      expect(own.restDays).toHaveLength(6);
      expect(own.daily.filter((x: number | null) => x === null).length).toBeGreaterThan(6);
      // Auch nach einem Teamwechsel bleibt das Training mit dem alten Team gekennzeichnet.
      const mine = and(eq(s.teamMemberships.playerId, ben), eq(s.teamMemberships.teamId, ids.u11), isNull(s.teamMemberships.validTo));
      const [membership] = await db.update(s.teamMemberships).set({ validTo: new Date() }).where(mine).returning();
      const moved = (await p1.get(`/players/${ben}/load`).expect(200)).body.restDays;
      await db.update(s.teamMemberships).set({ validTo: null }).where(eq(s.teamMemberships.id, membership!.id));
      expect(moved).toContainEqual({ day: day(12), rest: false, session: true });
      // Der Trainerstab sieht die Erfassung, bestätigt aber nicht.
      expect((await coach.get(`/players/${ben}/load`).expect(200)).body.restDays).toBeNull();
      await send(coach, "put", url, { rest: [day(2)] }).expect(404);
      await send(await login("eltern2@dummy.test"), "put", url, { rest: [day(2)] }).expect(404);
      for (const bad of [day(0), day(28), day(-1), "2026-13-40"]) await send(p1, "put", url, { rest: [bad] }).expect(400);
      await send(p1, "put", url, { rest: [day(2)], open: [day(2)] }).expect(400);

      await send(p1, "put", url, { rest: [2, 3, 4, 5, 6].map(day) }).expect(200);
      await send(p1, "put", url, { rest: [day(2), day(2)] }).expect(200); // zweimal bestätigt bleibt ein Ruhetag
      expect(await row()).toMatchObject({ enough: true, known: 27, knownAcute: 7, rest: 5, minDays: 21 });
      expect((await row()).ratio).toBeLessThan(full.ratio);
      await send(p1, "put", url, { open: [4, 5, 6].map(day) }).expect(200);
      expect(await row()).toMatchObject({ enough: false, known: 24, knownAcute: 4, rest: 2 });
      // Zurücknehmen löscht nur Ruhetage, keine Einheiten.
      await send(p1, "put", url, { open: [day(1), day(2), day(3)] }).expect(200);
      expect(await row()).toMatchObject({ known: 22, knownAcute: 2 });
      // Ein Widerruf, der gerade läuft, gewinnt: Der Ruhetag wartet darauf und wird dann abgelehnt.
      const open = and(eq(s.consents.playerId, ben), eq(s.consents.purpose, "load"), isNull(s.consents.revokedAt));
      const consents = await db.select({ id: s.consents.id }).from(s.consents).where(open);
      let late: Promise<{ status: number }> | undefined;
      await db.transaction(async (tx) => {
        await tx.update(s.consents).set({ revokedAt: new Date() }).where(open);
        late = send(p1, "put", url, { rest: [day(2)] }).then((r: { status: number }) => r);
        await new Promise((r) => setTimeout(r, 400));
      });
      expect((await late!).status).toBe(403);
      await db.update(s.consents).set({ revokedAt: null }).where(inArray(s.consents.id, consents.map((c) => c.id)));
      // Ohne gültige Einwilligung wird nichts gespeichert.
      await db.update(s.clubSettings).set({ wellnessMinors: false }).where(eq(s.clubSettings.clubId, ids.clubId));
      await send(p1, "put", url, { rest: [day(2)] }).expect(403);
    } finally {
      await db.update(s.clubSettings).set({ wellnessMinors: true }).where(eq(s.clubSettings.clubId, ids.clubId));
      await db.insert(s.measurements).values(cut);
      await db.delete(s.events).where(eq(s.events.id, ev!.id));
    }
  });

  it("Einstellungen je Team: Rechenart und Bereiche, aufsteigend", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", `/teams/${ids.u11}/load/settings`, { method: "rolling", low: 1.3, high: 0.8, veryHigh: 1.5 }).expect(400);
    const r = await send(coach, "put", `/teams/${ids.u11}/load/settings`, { method: "rolling", low: 0.7, high: 1.2, veryHigh: 1.6 }).expect(200);
    expect(r.body).toMatchObject({ method: "rolling", zones: { low: 0.7, high: 1.2, veryHigh: 1.6 }, minDays: 21 });
    for (const minDays of [13, 29, 20.5]) await send(coach, "put", `/teams/${ids.u11}/load/settings`, { method: "rolling", low: 0.7, high: 1.2, veryHigh: 1.6, minDays }).expect(400);
    expect((await send(coach, "put", `/teams/${ids.u11}/load/settings`, { method: "rolling", low: 0.7, high: 1.2, veryHigh: 1.6, minDays: 28 }).expect(200)).body.minDays).toBe(28);
    await send(await login("eltern1@dummy.test"), "put", `/teams/${ids.u11}/load/settings`, { method: "ewma", low: 0.8, high: 1.3, veryHigh: 1.5 }).expect(403);
  });

  it("Einwilligung gilt nicht mehr (eigenes Konto ohne eigene Zustimmung): Trainerstab sieht keine Belastung, Eltern weiter", async () => {
    const coach = await login("trainer@dummy.test");
    const p1 = await login("eltern1@dummy.test");
    const inTeam = async () => (await coach.get(`/teams/${ids.u11}/load`).expect(200)).body.players.some((p: any) => p.playerId === ben);
    const sum = async (agent: any) => (await agent.get(`/players/${ben}/load`).expect(200)).body.daily.reduce((n: number, v: number) => n + v, 0);
    expect(await inTeam()).toBe(true);
    expect(await sum(coach)).toBeGreaterThan(0);
    const [u] = await db.insert(s.users).values({ name: "Ben Beispiel", email: "ben-v090g@dummy.test", emailVerified: true }).returning();
    await db.update(s.players).set({ userId: u!.id }).where(eq(s.players.id, ben));
    try {
      expect(await inTeam()).toBe(false);
      expect(await sum(coach)).toBe(0);
      expect(await sum(p1)).toBeGreaterThan(0);
    } finally {
      await db.update(s.players).set({ userId: null }).where(eq(s.players.id, ben));
    }
  });

  it("Widerruf löscht Belastungswerte (auch gerechnete); Löschfrist", async () => {
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "load_session")));
    const carla = await playerId("Carla");
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: m!.id, playerId: carla, measuredAt: new Date(Date.now() - 400 * 86400_000), value: "100", source: "manual" });
    expect((await runRetention(db)).load).toBe(1);
    const p1 = await login("eltern1@dummy.test");
    const r = await send(p1, "delete", `/me/wellness-consents/${ben}/load`).expect(200);
    expect(r.body.deleted).toBe(33);
    expect(await loadValues(ben)).toEqual([]);
    expect(await tz()).toBeTruthy();
  });
});
