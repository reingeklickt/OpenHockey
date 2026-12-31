import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy, seedMetricTemplate } from "@openhockey/db";
import { appModule } from "./app.module";
import { dayBefore } from "@openhockey/shared";
import { loadConfig } from "./config";
import { runRetention } from "./retention";
import { setupApp } from "./setup";
import { sweepSurveyRounds } from "./survey-rounds";
import { anonymizePlayer } from "./privacy.controller";

const DB = "openhockey_v090e_test";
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
afterAll(() => app?.close());

async function openRound(surveyId: string) {
  const [r] = await db.select().from(s.surveyRounds).where(eq(s.surveyRounds.surveyId, surveyId));
  return r!;
}
const answersFor = async (agent: any, roundId: string, pid: string) => {
  const round = (await agent.get(`/survey-rounds/${roundId}`).expect(200)).body;
  return { playerId: pid, answers: round.questions.map((q: any) => ({ questionId: q.id, value: q.type === "number" ? 8 : 4 })) };
};

describe("v0.9.0 Teil E: Wellness", () => {
  let surveyId: string;
  let roundId: string;

  it("Modul Standard aus: Endpunkte 404; Einschalten nur mit Fragebögen", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/wellness`).expect(404);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/wellness", { enabled: true }).expect(200);
    await coach.get(`/teams/${ids.u11}/wellness`).expect(200);
  });

  it("Check-in einrichten: Trainer ja, einmal je Team; Eltern nein; Zeitplan täglich um 08:00", async () => {
    const parent = await login("eltern@dummy.test");
    await send(parent, "post", `/teams/${ids.u11}/wellness`, {}).expect(403);
    const coach = await login("trainer@dummy.test");
    // Uhrzeit eine Stunde zurück, damit der heutige Durchgang gleich offen ist. Kurz nach Mitternacht (Vereinszeit) höchstens
    // bis 00:00, sonst läge der Durchgang am Vortag und damit vor dem Beginn des Check-ins.
    const [club] = await db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, ids.clubId));
    const clock = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: club!.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
    const now = new Date();
    const hm = clock(now).startsWith("00:") ? "00:00" : clock(new Date(now.getTime() - 3600_000));
    const r = await send(coach, "post", `/teams/${ids.u11}/wellness`, { timeLocal: hm, openHours: 12 }).expect(201);
    surveyId = r.body.id;
    expect(r.body.opened).toBe(1);
    await send(coach, "post", `/teams/${ids.u11}/wellness`, {}).expect(409);
    const [sv] = await db.select().from(s.surveys).where(eq(s.surveys.id, surveyId));
    expect(sv).toMatchObject({ kind: "wellness", schedule: "daily", anonymous: false, results: "staff" });
    const qs = await db.select().from(s.surveyQuestions).where(eq(s.surveyQuestions.surveyId, surveyId));
    expect(qs.length).toBe(6);
    expect(qs.every((q) => q.metricId)).toBe(true);
    roundId = (await openRound(surveyId)).id;
    // Niemand hat eingewilligt: niemand gefragt, keine Benachrichtigung.
    const n = await db.select().from(s.notifications).where(eq(s.notifications.kind, "survey_open"));
    expect(n.filter((x) => (x.payload as any).surveyRoundId === roundId).length).toBe(0);
  });

  it("ohne Einwilligung kein Speichern (403), auch wenn der Spieler im Team ist", async () => {
    const parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna");
    const mine = (await parent.get("/me/surveys").expect(200)).body.items;
    expect(mine.some((x: any) => x.roundId === roundId)).toBe(false);
    await send(parent, "post", `/survey-rounds/${roundId}/answers`, { playerId: anna, answers: [] }).expect(403);
  });

  it("Minderjährige: Eltern dürfen erst mit Vereinsschalter einwilligen; Ausschalten löscht ihre Werte", async () => {
    const parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna");
    const st = (await parent.get("/me/wellness-consents").expect(200)).body;
    expect(st.purposes).toEqual(["wellness"]);
    expect(st.players.find((p: any) => p.playerId === anna).wellness).toMatchObject({ state: "minors_off", canGrant: false });
    await send(parent, "put", `/me/wellness-consents/${anna}/wellness`).expect(403);

    const coach = await login("trainer@dummy.test");
    await send(coach, "put", "/club/wellness-settings", { minors: true }).expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(200);
    expect((await send(parent, "put", `/me/wellness-consents/${anna}/wellness`, { textVersion: 1 }).expect(200)).body.state).toBe("ok");

    const body = await answersFor(parent, roundId, anna);
    await send(parent, "post", `/survey-rounds/${roundId}/answers`, body).expect(200);
    expect((await wellnessValues(anna)).length).toBe(6);
    expect((await wellnessValues(anna)).every((m) => m.source === "survey")).toBe(true);

    const r = await send(admin, "put", "/club/wellness-settings", { minors: false }).expect(200);
    expect(r.body.cleared).toBe(6);
    expect(await wellnessValues(anna)).toEqual([]);
    const c = await db.select().from(s.consents).where(and(eq(s.consents.playerId, anna), eq(s.consents.purpose, "wellness")));
    expect(c.every((x) => x.revokedAt !== null)).toBe(true);
    await send(admin, "put", "/club/wellness-settings", { minors: true }).expect(200);
  });

  it("Volljährige stimmen selbst zu; Eltern zählen dort nicht; Widerruf löscht sofort", async () => {
    const vera = await login("vera@dummy.test");
    const st = (await vera.get("/me/wellness-consents").expect(200)).body;
    expect(st.players.find((p: any) => p.playerId === adultId).wellness).toMatchObject({ state: "needs_own", canGrant: true });
    await send(vera, "put", `/me/wellness-consents/${adultId}/wellness`, { textVersion: 1 }).expect(200);
    const mine = (await vera.get("/me/surveys").expect(200)).body.items;
    expect(mine.find((x: any) => x.roundId === roundId)?.players.map((p: any) => p.id)).toEqual([adultId]);
    await send(vera, "post", `/survey-rounds/${roundId}/answers`, await answersFor(vera, roundId, adultId)).expect(200);
    expect((await wellnessValues(adultId)).length).toBe(6);

    const r = await send(vera, "delete", `/me/wellness-consents/${adultId}/wellness`).expect(200);
    expect(r.body.deleted).toBe(6);
    expect(await wellnessValues(adultId)).toEqual([]);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "consent:answer"));
    expect(JSON.stringify(audit.map((x) => x.subject))).not.toContain("\"value\"");
  });

  it("Werte sehen: Cheftrainer ja; Teammanager, Admin ohne Teambezug und fremdes Team nicht", async () => {
    const parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna");
    await send(parent, "put", `/me/wellness-consents/${anna}/wellness`, { textVersion: 1 }).expect(200);
    // Neuer Durchgang morgen wäre nötig, um noch einmal zu antworten; die Antwort von vorhin ist mit dem Schalter gelöscht.
    await db.delete(s.surveyResponses).where(and(eq(s.surveyResponses.roundId, roundId), eq(s.surveyResponses.playerId, anna)));
    await send(parent, "post", `/survey-rounds/${roundId}/answers`, await answersFor(parent, roundId, anna)).expect(200);

    const coach = await login("trainer@dummy.test");
    const res = (await coach.get(`/survey-rounds/${roundId}/results`).expect(200)).body;
    expect(res.perPlayer.some((p: any) => p.playerId === anna)).toBe(true);
    for (const email of ["manager@dummy.test", "admin@dummy.test"]) {
      const other = await login(email);
      await other.get(`/survey-rounds/${roundId}/results`).expect(404);
    }
    const me = (await (await login("admin@dummy.test")).get("/me").expect(200)).body;
    expect(me.teams.every((t: any) => t.canViewWellness === false)).toBe(true);
    const meCoach = (await coach.get("/me").expect(200)).body;
    expect(meCoach.teams.find((t: any) => t.id === ids.u11).canViewWellness).toBe(true);
  });

  it("Sweep fragt nur Spieler mit Einwilligung; Modul aus = niemand gefragt", async () => {
    const [sv] = await db.select().from(s.surveys).where(eq(s.surveys.id, surveyId));
    const { askedPlayers } = await import("./survey-rounds");
    const round = await openRound(surveyId);
    expect((await askedPlayers(db, sv!, round)).map((p) => p.firstName)).toEqual(["Anna"]);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/wellness", { enabled: false }).expect(200);
    expect(await askedPlayers(db, sv!, round)).toEqual([]);
    const parent = await login("eltern@dummy.test");
    await send(parent, "put", `/me/wellness-consents/${await playerId("Anna")}/wellness`).expect(404);
    await send(admin, "put", "/club/modules/wellness", { enabled: true }).expect(200);
    await sweepSurveyRounds(db, { pushEnabled: false });
  });

  it("Auskunft enthält Werte und Einwilligung; Anonymisieren löscht Wellness-Werte; Löschfrist 12 Monate", async () => {
    const anna = await playerId("Anna");
    const admin = await login("admin@dummy.test");
    const exp = (await admin.get(`/players/${anna}/export`).expect(200)).body;
    expect(JSON.stringify(exp)).toContain("wellness");
    // Alter Wert vor 13 Monaten fällt der Löschfrist zum Opfer.
    const [m] = await db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "wellness_mood")));
    const ben = await playerId("Ben");
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: m!.id, playerId: ben, measuredAt: new Date(Date.now() - 400 * 86400_000), value: "3", source: "manual" });
    const r = await runRetention(db);
    expect(r.wellness).toBe(1);
    expect((await wellnessValues(anna)).length).toBe(6);
    await db.transaction((tx) => anonymizePlayer(tx, anna, ids.clubId));
    expect(await wellnessValues(anna)).toEqual([]);
  });

  it("eigene Werte mit Präfix wellness_ sind gesperrt", async () => {
    const admin = await login("admin@dummy.test");
    const r = await send(admin, "post", "/metrics", { key: "wellness_x", name: "X", short: "X", valueType: "count", definition: { kind: "recorded", agg: "sum" } });
    expect(r.status).toBe(400);
  });
});

describe("v0.9.0 Teil F: Auswertung", () => {
  it("eigener Verlauf für Eltern, Tagesübersicht nur mit wellness:view, Abweichung vom eigenen Mittel", async () => {
    const parent = await login("eltern@dummy.test");
    const admin = await login("admin@dummy.test");
    // Anna ist oben anonymisiert, deshalb Ben (Elternteil 1).
    const ben = await playerId("Ben");
    const p1 = await login("eltern1@dummy.test");
    await send(p1, "put", `/me/wellness-consents/${ben}/wellness`, { textVersion: 1 }).expect(200);
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "wellness_mood")));
    // 10 Tage Stimmung 4, heute 2 (schlechter als sonst).
    const day = (d: number) => new Date(Date.now() - d * 86400_000);
    await db.insert(s.measurements).values([...Array.from({ length: 10 }, (_, i) => ({ clubId: ids.clubId, metricId: m!.id, playerId: ben, measuredAt: day(i + 1), value: "4", source: "manual" })),
      { clubId: ids.clubId, metricId: m!.id, playerId: ben, measuredAt: new Date(), value: "2", source: "manual" }]);

    const h = (await p1.get(`/players/${ben}/wellness?weeks=4`).expect(200)).body;
    expect(h.metrics.find((x: any) => x.key === "wellness_mood").points.length).toBeGreaterThanOrEqual(10);
    // Eltern eines anderen Kindes sehen Bens Verlauf nicht.
    await parent.get(`/players/${ben}/wellness`).expect(404);
    await admin.get(`/players/${ben}/wellness`).expect(404);

    const coach = await login("trainer@dummy.test");
    const d = (await coach.get(`/teams/${ids.u11}/wellness/day`).expect(200)).body;
    const row = d.players.find((p: any) => p.playerId === ben);
    expect(row.answered).toBe(true);
    expect(row.values.wellness_mood).toMatchObject({ value: 2, baseline: true, deviation: "worse" });
    await admin.get(`/teams/${ids.u11}/wellness/day`).expect(403);
    await (await login("manager@dummy.test")).get(`/teams/${ids.u11}/wellness/day`).expect(403);
    await coach.get(`/teams/${ids.u11}/wellness/day?date=2026-13-40`).expect(400);

    // Wechselt Ben heute nach der Antwort ins andere Team, bleibt er in der Tagesübersicht der U11 (vorher hing das an der Uhrzeit).
    const [ms] = await db.select().from(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, ben), eq(s.teamMemberships.teamId, ids.u11)));
    await db.update(s.teamMemberships).set({ validTo: new Date() }).where(eq(s.teamMemberships.id, ms!.id));
    try {
      const after = (await coach.get(`/teams/${ids.u11}/wellness/day`).expect(200)).body;
      expect(after.players.find((p: any) => p.playerId === ben)?.answered).toBe(true);
    } finally {
      await db.update(s.teamMemberships).set({ validTo: ms!.validTo }).where(eq(s.teamMemberships.id, ms!.id));
    }
  });

  it("4 und 12 Wochen sind genau 28 und 84 Vereinstage, auch bei Zeitumstellung (#348)", async () => {
    await seedMetricTemplate(db, ids.clubId);
    const [m] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "wellness_mood")));
    // Stichtag in Vereinszeit (Europe/Berlin), erster Tag bei 4 und 12 Wochen.
    const cases = [
      ["2026-03-29T22:30:00Z", "2026-03-30", "2026-03-03", "2026-01-06"], // 30.03. 00:30, nach Beginn der Sommerzeit
      ["2026-10-25T22:30:00Z", "2026-10-25", "2026-09-28", "2026-08-03"], // 25.10. 23:30, Ende der Sommerzeit
      ["2026-02-10T11:00:00Z", "2026-02-10", "2026-01-14", "2025-11-19"], // Kontrolltag ohne Umstellung
    ] as const;
    try {
      for (const [now, to, four, twelve] of cases) {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
        const vera = await login("vera@dummy.test");
        for (const [weeks, from, n] of [[4, four, 28], [12, twelve, 84]] as const) {
          await db.delete(s.measurements).where(eq(s.measurements.playerId, adultId));
          await db.insert(s.measurements).values([from, dayBefore(from, 1)].map((d) => ({ clubId: ids.clubId, metricId: m!.id, playerId: adultId, measuredAt: new Date(`${d}T12:00:00Z`), value: "4", source: "manual" })));
          const h = (await vera.get(`/players/${adultId}/wellness?weeks=${weeks}`).expect(200)).body;
          expect([h.from, h.to]).toEqual([from, to]);
          expect((Date.parse(h.to) - Date.parse(h.from)) / 86400_000 + 1).toBe(n);
          expect(h.metrics.find((x: { key: string }) => x.key === "wellness_mood").points.map((p: { day: string }) => p.day)).toEqual([from]);
        }
        vi.useRealTimers();
      }
    } finally {
      vi.useRealTimers();
      await db.delete(s.measurements).where(eq(s.measurements.playerId, adultId));
    }
  });

  it("Einwilligung gilt nicht mehr (eigenes Konto ohne eigene Zustimmung): Trainerstab sieht nichts, Eltern weiter alles", async () => {
    const ben = await playerId("Ben");
    const p1 = await login("eltern1@dummy.test");
    const coach = await login("trainer@dummy.test");
    const [round] = await db.select().from(s.surveyRounds).innerJoin(s.surveys, eq(s.surveys.id, s.surveyRounds.surveyId)).where(eq(s.surveys.kind, "wellness"));
    const rid = round!.survey_rounds.id;
    await send(p1, "post", `/survey-rounds/${rid}/answers`, await answersFor(p1, rid, ben)).expect(200);
    // Ein Wert aus einer Fitnessdatei hängt am eigenen Zweck `fitness:csv` und nicht an `wellness`.
    const [hr] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "wellness_resting_hr")));
    await db.insert(s.measurements).values({ clubId: ids.clubId, metricId: hr!.id, playerId: ben, measuredAt: new Date(), value: "52", source: "adapter:csv" });
    const points = async (agent: any) => (await agent.get(`/players/${ben}/wellness`).expect(200)).body.metrics.flatMap((m: any) => m.points.map(() => m.key));
    const dayRow = async () => (await coach.get(`/teams/${ids.u11}/wellness/day`).expect(200)).body.players.find((p: any) => p.playerId === ben);
    const result = async () => (await coach.get(`/survey-rounds/${rid}/results`).expect(200)).body;
    expect(await points(coach)).toContain("wellness_mood");
    expect(await points(coach)).not.toContain("wellness_resting_hr");
    expect(await dayRow()).toBeTruthy();
    expect((await result()).perPlayer.some((p: any) => p.playerId === ben)).toBe(true);
    const before = await result();

    const [u] = await db.insert(s.users).values({ name: "Ben Beispiel", email: "ben-v090e@dummy.test", emailVerified: true }).returning();
    await db.update(s.players).set({ userId: u!.id }).where(eq(s.players.id, ben));
    try {
      expect(await points(coach)).toEqual([]);
      expect(await dayRow()).toBeUndefined();
      const after = await result();
      expect(after.perPlayer.some((p: any) => p.playerId === ben)).toBe(false);
      expect(after.responses).toBe(before.responses - 1);
      expect(await points(p1)).toEqual(expect.arrayContaining(["wellness_mood", "wellness_resting_hr"]));
      // Eigene Zustimmung zu `fitness:csv` (Eltern und Ben): nur der Wert aus der Datei wird sichtbar.
      const [parent] = await db.select().from(s.users).where(eq(s.users.email, "eltern1@dummy.test"));
      const [old] = await db.select().from(s.consents).where(and(eq(s.consents.playerId, ben), eq(s.consents.purpose, "wellness")));
      const { id: _id, ...row } = old!;
      await db.insert(s.consents).values([parent!.id, u!.id].map((guardianUserId) => ({ ...row, guardianUserId, purpose: "fitness:csv", revokedAt: null })));
      expect(await points(coach)).toEqual(["wellness_resting_hr"]);
    } finally {
      await db.update(s.players).set({ userId: null }).where(eq(s.players.id, ben));
    }
  });
});
