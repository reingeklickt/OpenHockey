import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy, seedMetricTemplate } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { runRetention } from "./retention";
import { setupApp } from "./setup";
import { sweepSurveyRounds } from "./survey-rounds";

const DB = "openhockey_v090d_test";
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
const today = () => new Date().toISOString().slice(0, 10);
const NO_PUSH = { pushEnabled: false };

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

/** Fragebogen „einmalig“, der vor einer Stunde (Vereinszeit) geöffnet hat und 48 Stunden offen ist. */
async function onceSurvey(agent: any, extra: Record<string, unknown> = {}) {
  const [club] = await db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, ids.clubId));
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: club!.tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(Date.now() - 3600_000)).replace(" ", "T");
  const body = {
    teamId: ids.u11, title: "Saisonfeedback", anonymous: false, results: "staff", schedule: "once", timeLocal: local.slice(11, 16), openHours: 48,
    startsOn: local.slice(0, 10), questions: [
      { type: "scale", label: "Wie zufrieden bist du?", min: 1, max: 5, required: true },
      { type: "text", label: "Was wünschst du dir?" },
    ], ...extra,
  };
  const r = await send(agent, "post", "/surveys", body).expect(201);
  expect(r.body.opened).toBe(1);
  return r.body.id as string;
}
const roundsOf = (surveyId: string) => db.select().from(s.surveyRounds).where(eq(s.surveyRounds.surveyId, surveyId));

describe("v0.9.0 Teil D: Fragebögen", () => {
  it("anlegen nur mit survey:manage; Eltern und fremde Teams nicht", async () => {
    const parent = await login("eltern@dummy.test");
    await send(parent, "post", "/surveys", { teamId: ids.u11, title: "x", anonymous: false, results: "staff", schedule: "once", timeLocal: "10:00", openHours: 1, startsOn: today(), questions: [{ type: "text", label: "x" }] })
      .expect(403);
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", "/surveys", { teamId: ids.u13, title: "x", anonymous: false, results: "staff", schedule: "once", timeLocal: "10:00", openHours: 1, startsOn: today(), questions: [{ type: "text", label: "x" }] })
      .expect(403);
    await parent.get(`/teams/${ids.u11}/surveys`).expect(403);
    const r = await coach.get(`/teams/${ids.u11}/surveys`).expect(200);
    expect(r.body.canManage).toBe(true);
  });

  it("Durchgang genau einmal (beim Anlegen sofort, danach weder Worker noch zwei Läufe doppelt); Benachrichtigung an die Eltern", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await onceSurvey(coach);
    expect(await roundsOf(id)).toHaveLength(1);
    const [a, b] = await Promise.all([sweepSurveyRounds(db, NO_PUSH), sweepSurveyRounds(db, NO_PUSH)]);
    expect(a.rounds + b.rounds).toBe(0);
    await sweepSurveyRounds(db, NO_PUSH);
    const rounds = await roundsOf(id);
    expect(rounds).toHaveLength(1);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.kind, "survey_open"));
    // 10 Spieler in der U11, jeder mit einem Elternteil (Petra hat Anna und Paul, Paul ist in der U13).
    expect(new Set(notes.map((n) => n.userId)).size).toBe(10);
    expect(notes.every((n) => (n.payload as any).surveyRoundId === rounds[0]!.id)).toBe(true);
  });

  it("antworten: Eltern für ihr Kind, einmal; fremdes Kind und falsche Werte nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await onceSurvey(coach, { title: "Antworten" });
    await sweepSurveyRounds(db, NO_PUSH);
    const [round] = await roundsOf(id);
    const parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    const mine = await parent.get("/me/surveys").expect(200);
    const item = mine.body.items.find((x: any) => x.roundId === round!.id);
    expect(item.players.map((p: any) => p.firstName)).toEqual(["Anna"]);
    const detail = await parent.get(`/survey-rounds/${round!.id}`).expect(200);
    const [q1, q2] = detail.body.questions;
    await send(parent, "post", `/survey-rounds/${round!.id}/answers`, { playerId: ben, answers: [{ questionId: q1.id, value: 3 }] }).expect(403);
    const bad = await send(parent, "post", `/survey-rounds/${round!.id}/answers`, { playerId: anna, answers: [{ questionId: q1.id, value: 9 }] }).expect(400);
    expect(JSON.stringify(bad.body)).toContain("Höchstens 5");
    await send(parent, "post", `/survey-rounds/${round!.id}/answers`, { playerId: anna, answers: [{ questionId: q2.id, value: "mehr Eis" }] }).expect(400); // Pflichtfrage fehlt
    await send(parent, "post", `/survey-rounds/${round!.id}/answers`, { playerId: anna, answers: [{ questionId: q1.id, value: 4 }, { questionId: q2.id, value: "mehr Eis" }] }).expect(200);
    await send(parent, "post", `/survey-rounds/${round!.id}/answers`, { playerId: anna, answers: [{ questionId: q1.id, value: 5 }] }).expect(409);
    const res = await coach.get(`/survey-rounds/${round!.id}/results`).expect(200);
    expect(res.body.responses).toBe(1);
    expect(res.body.perPlayer[0].answers[q1.id]).toBe(4);
    expect(res.body.summary[1].texts).toEqual(["mehr Eis"]);
    expect(res.body.missing).toHaveLength(9);
    // Ergebnis nur für den Trainerstab (results = staff).
    await parent.get(`/survey-rounds/${round!.id}/results`).expect(404);
  });

  it("geschlossener Durchgang nimmt keine Antworten mehr an; Erinnerung genau einmal", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await onceSurvey(coach, { title: "Frist" });
    await sweepSurveyRounds(db, NO_PUSH);
    const [round] = await roundsOf(id);
    const half = new Date(round!.opensAt.getTime() + 25 * 3600_000);
    await Promise.all([sweepSurveyRounds(db, NO_PUSH, half), sweepSurveyRounds(db, NO_PUSH, half)]);
    await sweepSurveyRounds(db, NO_PUSH, new Date(half.getTime() + 3600_000));
    const reminders = await db.select().from(s.notifications).where(eq(s.notifications.kind, "survey_reminder"));
    expect(reminders.filter((n) => (n.payload as any).surveyRoundId === round!.id).length).toBe(10);
    await db.update(s.surveyRounds).set({ closesAt: new Date(Date.now() - 1000) }).where(eq(s.surveyRounds.id, round!.id));
    const parent = await login("eltern@dummy.test");
    const qs = (await coach.get(`/surveys/${id}`).expect(200)).body.questions;
    await send(parent, "post", `/survey-rounds/${round!.id}/answers`, { playerId: await playerId("Anna"), answers: [{ questionId: qs[0].id, value: 3 }] }).expect(409);
  });

  it("anonym: keine Spieler-ID an der Antwort, Ergebnis erst ab 3 Antworten, für das Team nur die Zusammenfassung", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await onceSurvey(coach, { title: "Anonym", anonymous: true, results: "staff_and_team" });
    await sweepSurveyRounds(db, NO_PUSH);
    const [round] = await roundsOf(id);
    const qs = (await coach.get(`/surveys/${id}`).expect(200)).body.questions;
    const answer = async (email: string, first: string, v: number) =>
      send(await login(email), "post", `/survey-rounds/${round!.id}/answers`, { playerId: await playerId(first), answers: [{ questionId: qs[0].id, value: v }, { questionId: qs[1].id, value: `Text ${first}` }] }).expect(200);
    await answer("eltern@dummy.test", "Anna", 2);
    await answer("eltern1@dummy.test", "Ben", 4);
    const early = await coach.get(`/survey-rounds/${round!.id}/results`).expect(200);
    expect(early.body.summary).toBeNull();
    expect(early.body.hiddenUntil).toBe(3);
    await answer("eltern2@dummy.test", "Carla", 3);
    const rows = await db.select().from(s.surveyAnswers).where(eq(s.surveyAnswers.roundId, round!.id));
    expect(rows.length).toBe(6);
    expect(rows.every((r) => r.responsePlayerId === null)).toBe(true);
    const res = await coach.get(`/survey-rounds/${round!.id}/results`).expect(200);
    expect(res.body.summary[0].mean).toBe(3);
    expect(res.body.perPlayer).toBeNull();
    expect(res.body.missing).toBeNull();
    const team = await (await login("eltern@dummy.test")).get(`/survey-rounds/${round!.id}/results`).expect(200);
    expect(team.body.summary[0].mean).toBe(3);
    expect(team.body.summary[1].texts).toEqual([]);
    // Ein Elternteil ohne eigene Antwort sieht das Ergebnis erst nach dem Schluss.
    await (await login("eltern3@dummy.test")).get(`/survey-rounds/${round!.id}/results`).expect(403);
    // Anonym mit Messwert lehnt schon das Schema ab.
    const [metric] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.valueType, "number"), eq(s.metricDefinitions.category, "game")));
    await send(coach, "post", "/surveys", { teamId: ids.u11, title: "x", anonymous: true, results: "staff", schedule: "once", timeLocal: "10:00", openHours: 1, startsOn: today(),
      questions: [{ type: "number", label: "x", metricId: metric!.id }] }).expect(400);
  });

  it("Fragebogen darf keine Wellness- oder Belastungswerte schreiben (nur mit Einwilligung über Check-in und Abfrage)", async () => {
    const coach = await login("trainer@dummy.test");
    await seedMetricTemplate(db, ids.clubId);
    const sensitive = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), inArray(s.metricDefinitions.category, ["wellness", "load"]), eq(s.metricDefinitions.valueType, "number")));
    expect(sensitive.length).toBeGreaterThan(0);
    for (const m of sensitive) {
      const res = await send(coach, "post", "/surveys", { teamId: ids.u11, title: "Schlaf", anonymous: false, results: "staff", schedule: "once", timeLocal: "10:00", openHours: 1, startsOn: today(),
        questions: [{ type: "number", label: "Wert", metricId: m.id }] }).expect(400);
      expect(res.body.details.join(" ")).toContain("Wellness");
    }
  });

  it("Frage mit Messwert schreibt eine Zeile in measurements", async () => {
    const coach = await login("trainer@dummy.test");
    const [metric] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.valueType, "number"), eq(s.metricDefinitions.category, "game")));
    const id = await onceSurvey(coach, { title: "Messwert", questions: [{ type: "number", label: "Wert", min: 0, max: 500, metricId: metric!.id, required: true }] });
    await sweepSurveyRounds(db, NO_PUSH);
    const [round] = await roundsOf(id);
    const qs = (await coach.get(`/surveys/${id}`).expect(200)).body.questions;
    const anna = await playerId("Anna");
    await send(await login("eltern@dummy.test"), "post", `/survey-rounds/${round!.id}/answers`, { playerId: anna, answers: [{ questionId: qs[0].id, value: 42.5 }] }).expect(200);
    const m = await db.select().from(s.measurements).where(eq(s.measurements.surveyRoundId, round!.id));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ playerId: anna, source: "survey", metricId: metric!.id });
    expect(Number(m[0]!.value)).toBe(42.5);
    const res = await coach.get(`/survey-rounds/${round!.id}/results`).expect(200);
    expect(res.body.summary[0].mean).toBe(42.5);
    // Auskunft nennt den Fragebogen.
    const exp = await (await login("eltern@dummy.test")).get(`/players/${anna}/export`).expect(200);
    expect(exp.body.surveyAnswers.find((x: any) => x.title === "Messwert").answers).toEqual([{ question: "Wert", value: 42.5 }]);
  });

  it("nach dem Termin: wer zugesagt hat; nicht bei abgesagten Terminen; Teilgruppe grenzt ein", async () => {
    const coach = await login("trainer@dummy.test");
    const id = (await send(coach, "post", "/surveys", {
      teamId: ids.u11, title: "Belastung", anonymous: false, results: "staff", schedule: "after_event", eventTypes: ["training"], openHours: 12, startsOn: today(),
      questions: [{ type: "scale", label: "Wie anstrengend?", min: 0, max: 10 }],
    }).expect(201)).body.id as string;
    // Fragebogen gilt für Termine, die nach dem Anlegen enden.
    const ends = new Date(Date.now() + 60_000);
    const [ok, cancelled] = await db.insert(s.events).values([
      { teamId: ids.u11, type: "training", startsAt: new Date(ends.getTime() - 3600_000), endsAt: ends, location: "Halle" },
      { teamId: ids.u11, type: "training", startsAt: new Date(ends.getTime() - 3600_000), endsAt: ends, location: "Halle 2", status: "cancelled" },
    ]).returning();
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    const [coachUser] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    await db.insert(s.rsvps).values([{ eventId: ok!.id, playerId: anna, status: "yes", answeredByUserId: coachUser!.id }, { eventId: ok!.id, playerId: ben, status: "no", answeredByUserId: coachUser!.id }]);
    expect((await sweepSurveyRounds(db, NO_PUSH)).rounds).toBe(0); // Termin läuft noch
    const later = new Date(ends.getTime() + 5 * 60_000);
    await sweepSurveyRounds(db, NO_PUSH, later);
    const rounds = await roundsOf(id);
    expect(rounds.map((r) => r.eventId)).toEqual([ok!.id]);
    expect(rounds[0]!.opensAt.getTime()).toBe(ends.getTime());
    void cancelled;
    const notes = await db.select().from(s.notifications).where(and(eq(s.notifications.kind, "survey_open")));
    const forRound = notes.filter((n) => (n.payload as any).surveyRoundId === rounds[0]!.id);
    expect(forRound.map((n) => (n.payload as any).children)).toEqual([["Anna"]]);
  });

  it("Modul aus: 404; Löschfrist entfernt alte Durchgänge mit Antworten und Messwerten", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/surveys", { enabled: false }).expect(200);
    await admin.get(`/teams/${ids.u11}/surveys`).expect(404);
    await admin.get("/me/surveys").expect(404);
    const before = (await db.select().from(s.surveyRounds)).length;
    expect((await sweepSurveyRounds(db, NO_PUSH, new Date(Date.now() + 26 * 3600_000))).reminders).toBe(0);
    await send(admin, "put", "/club/modules/surveys", { enabled: true }).expect(200);
    const all = await db.select().from(s.surveyRounds);
    expect(all.length).toBe(before);
    const old = all[0]!;
    await db.update(s.surveyRounds).set({ opensAt: new Date("2024-01-01T00:00:00Z"), closesAt: new Date("2024-01-02T00:00:00Z") }).where(eq(s.surveyRounds.id, old.id));
    const r = await runRetention(db);
    expect(r.surveyRounds).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(s.surveyRounds).where(eq(s.surveyRounds.id, old.id))).toHaveLength(0);
    const leftover = await db.select().from(s.measurements).where(and(isNotNull(s.measurements.surveyRoundId), inArray(s.measurements.surveyRoundId, [old.id])));
    expect(leftover).toHaveLength(0);
  });

  it("Anonymisieren löscht Antworten mit Namen und Messwerte aus Fragebögen", async () => {
    const coach = await login("trainer@dummy.test");
    const [metric] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.valueType, "number"), eq(s.metricDefinitions.category, "game")));
    const id = await onceSurvey(coach, { title: "Löschen", questions: [{ type: "text", label: "Text" }, { type: "number", label: "Zahl", metricId: metric!.id }] });
    await sweepSurveyRounds(db, NO_PUSH);
    const [round] = await roundsOf(id);
    const qs = (await coach.get(`/surveys/${id}`).expect(200)).body.questions;
    const david = await playerId("David");
    await send(await login("eltern3@dummy.test"), "post", `/survey-rounds/${round!.id}/answers`, { playerId: david, answers: [{ questionId: qs[0].id, value: "hallo" }, { questionId: qs[1].id, value: 7 }] }).expect(200);
    await send(await login("admin@dummy.test"), "post", `/players/${david}/anonymize`).expect(201);
    expect(await db.select().from(s.surveyResponses).where(eq(s.surveyResponses.playerId, david))).toHaveLength(0);
    expect(await db.select().from(s.surveyAnswers).where(eq(s.surveyAnswers.responsePlayerId, david))).toHaveLength(0);
    expect(await db.select().from(s.measurements).where(and(eq(s.measurements.playerId, david), isNotNull(s.measurements.surveyRoundId)))).toHaveLength(0);
  });
});
