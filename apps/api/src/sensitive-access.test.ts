import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { anonymizePlayer } from "./privacy.controller";
import { main as exportCli } from "./player-export";
import { runRetention as retention, SENSITIVE_LOG_RETENTION_DAYS } from "./retention";

const DB = "openhockey_zugriffe_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

type Agent = ReturnType<typeof request.agent>;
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

const l = s.sensitiveAccessLog;
const logs = (playerId: string) => db.select().from(l).where(eq(l.playerId, playerId));
const mails = async () => (await db.select().from(s.notifications).where(eq(s.notifications.kind, "sensitive_grant")));
const metric = async (key: string) => (await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, key))))[0]!.id;
let ben: string, anna: string;

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const [u] = await db.insert(s.users).values({ name: "Paula Physio", email: "physio@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  ben = await playerId("Ben"); anna = await playerId("Anna");
  const a = await login("admin@dummy.test");
  for (const m of ["wellness", "load", "fitness", "health"]) await send(a, "put", `/club/modules/${m}`, { enabled: true }).expect(200);
  await send(a, "put", "/club/wellness-settings", { minors: true }).expect(200);
  const coach = await login("trainer@dummy.test");
  await send(coach, "post", `/teams/${ids.u11}/wellness`, {}).expect(201); // legt auch die Messwerte an
  const p1 = await login("eltern1@dummy.test");
  for (const [purpose, textVersion] of [["wellness", 1], ["load", 2]] as const) await send(p1, "put", `/me/wellness-consents/${ben}/${purpose}`, { textVersion }).expect(200);
});
afterAll(() => app?.close());

describe("#325: Protokoll der Lesezugriffe", () => {
  it("ohne Werte in der Antwort keine Zeile", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/wellness/day`).expect(200);
    await coach.get(`/players/${ben}/wellness`).expect(200);
    await coach.get(`/teams/${ids.u11}/load`).expect(200);
    expect(await db.select().from(l)).toEqual([]);
  });

  it("Trainerstab: eine Zeile je Ansicht und Tag mit Anzahl; nur Spieler mit Werten; Eltern und Abgewiesene nicht", async () => {
    await db.insert(s.measurements).values([
      { clubId: ids.clubId, metricId: await metric("wellness_mood"), playerId: ben, measuredAt: new Date(), value: "4", source: "manual" },
      { clubId: ids.clubId, metricId: (await db.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.templateKey, "load_session")))[0]!.id, playerId: ben, measuredAt: new Date(), value: "300", source: "manual" },
    ]);
    const coach = await login("trainer@dummy.test");
    for (let i = 0; i < 2; i++) await coach.get(`/teams/${ids.u11}/wellness/day`).expect(200);
    await coach.get(`/players/${ben}/wellness`).expect(200);
    await coach.get(`/teams/${ids.u11}/load`).expect(200);
    await coach.get(`/players/${ben}/load`).expect(200);
    const p1 = await login("eltern1@dummy.test");
    await p1.get(`/players/${ben}/wellness`).expect(200);
    await p1.get(`/players/${ben}/load`).expect(200);
    await (await login("admin@dummy.test")).get(`/teams/${ids.u11}/wellness/day`).expect(403);
    const rows = await db.select().from(l);
    expect(rows.every((r) => r.playerId === ben && r.actorUserId !== null)).toBe(true);
    expect(rows.map((r) => `${r.purpose} ${r.view} ${r.count}`).sort()).toEqual(["load player 1", "load team 1", "wellness player 1", "wellness team 2"]);
  });

  it("gleichzeitige Abrufe zählen richtig", async () => {
    const coach = await login("trainer@dummy.test");
    await Promise.all(Array.from({ length: 5 }, () => coach.get(`/teams/${ids.u11}/load`).expect(200)));
    expect((await logs(ben)).find((r) => r.purpose === "load" && r.view === "team")!.count).toBe(6);
  });

  it("Protokoll nicht schreibbar: keine Werte in der Antwort", async () => {
    const coach = await login("trainer@dummy.test");
    await db.execute(sql`alter table sensitive_access_log rename to sensitive_access_log_weg`);
    try {
      for (const path of [`/teams/${ids.u11}/wellness/day`, `/players/${ben}/wellness`, `/teams/${ids.u11}/load`, `/players/${ben}/load`]) {
        const r = await coach.get(path).expect(500);
        expect(JSON.stringify(r.body)).not.toContain("wellness_mood");
        expect(r.body.players).toBeUndefined();
      }
    } finally { await db.execute(sql`alter table sensitive_access_log_weg rename to sensitive_access_log`); }
  });

  it("Ergebnis des Check-ins wird je Spieler mit Antwort festgehalten", async () => {
    const [sv] = await db.select().from(s.surveys).where(eq(s.surveys.kind, "wellness"));
    const now = Date.now();
    await db.delete(s.surveyRounds).where(eq(s.surveyRounds.surveyId, sv!.id));
    const [round] = await db.insert(s.surveyRounds).values({ surveyId: sv!.id, clubId: ids.clubId, opensAt: new Date(now - 3600_000), closesAt: new Date(now + 3600_000) }).returning();
    const p1 = await login("eltern1@dummy.test");
    const q = (await p1.get(`/survey-rounds/${round!.id}`).expect(200)).body.questions as { id: string; type: string }[];
    await send(p1, "post", `/survey-rounds/${round!.id}/answers`, { playerId: ben, answers: q.map((x) => ({ questionId: x.id, value: x.type === "number" ? 8 : 4 })) }).expect((r) => expect(r.status).toBeLessThan(300));
    const coach = await login("trainer@dummy.test");
    const res = (await coach.get(`/survey-rounds/${round!.id}/results`).expect(200)).body;
    expect(res.perPlayer).toHaveLength(1);
    expect((await logs(ben)).filter((r) => r.view === "survey")).toEqual([expect.objectContaining({ purpose: "wellness", count: 1 })]);
    expect(await logs(anna)).toEqual([]);
  });

  it("die Familie sieht das Protokoll mit Namen, andere nicht; ein Admin bekommt keine fremden Spieler", async () => {
    type Out = { players: { playerId: string; entries: { area: string; action: string; count: number; by: string }[] }[] };
    const mine = (await (await login("eltern1@dummy.test")).get("/me/access-log").expect(200)).body as Out;
    expect(mine.players.map((p) => p.playerId)).toContain(ben);
    const entries = mine.players.find((p) => p.playerId === ben)!.entries;
    expect(entries).toContainEqual(expect.objectContaining({ area: "wellness", action: "team", count: 2 }));
    expect(entries.every((e) => !!e.by)).toBe(true);
    expect(((await (await login("eltern@dummy.test")).get("/me/access-log").expect(200)).body as Out).players.map((p) => p.playerId)).not.toContain(ben);
    expect(((await (await login("admin@dummy.test")).get("/me/access-log").expect(200)).body as Out).players).toEqual([]);
  });

  it("QA 27.12.: Sind alle sensiblen Bereiche wieder aus, sagt /me der Familie weiter, dass es Einträge gibt", async () => {
    await db.update(s.clubModules).set({ enabled: false }).where(and(eq(s.clubModules.clubId, ids.clubId), inArray(s.clubModules.moduleId, ["wellness", "load", "fitness", "health"])));
    try {
      expect((await (await login("eltern1@dummy.test")).get("/me").expect(200)).body.hasAccessLog).toBe(true);
      expect((await (await login("eltern@dummy.test")).get("/me").expect(200)).body.hasAccessLog).toBe(false);
      expect((await (await login("admin@dummy.test")).get("/me").expect(200)).body.hasAccessLog).toBe(false);
    } finally {
      await db.update(s.clubModules).set({ enabled: true }).where(and(eq(s.clubModules.clubId, ids.clubId), inArray(s.clubModules.moduleId, ["wellness", "load", "fitness", "health"])));
    }
  });
});

describe("#325: Auskunft", () => {
  it("Admin: ohne sensible Teile, mit Hinweis; Familie: vollständig samt Protokoll", async () => {
    await db.insert(s.playerFitnessStatus).values({ playerId: ben, clubId: ids.clubId, status: "limited" });
    const before = (await logs(ben)).length;
    const adm = JSON.parse((await (await login("admin@dummy.test")).get(`/players/${ben}/export`).expect(200)).text);
    for (const k of ["health", "fitnessStatus", "healthAccess", "vitalAccess", "sensitiveAccess", "fitnessConnections"]) expect(adm, k).not.toHaveProperty(k);
    expect(adm.measurements.filter((m: { category: string }) => ["wellness", "load", "vital"].includes(m.category))).toEqual([]);
    expect(adm.surveyAnswers).toEqual([]);
    expect(adm.omitted.parts).toContain("Wellness");
    expect(adm.player.firstName).toBe("Ben");
    const own = JSON.parse((await (await login("eltern1@dummy.test")).get(`/players/${ben}/export`).expect(200)).text);
    expect(own).not.toHaveProperty("omitted");
    expect(own.fitnessStatus.status).toBe("limited");
    expect(own.measurements.some((m: { category: string }) => m.category === "wellness")).toBe(true);
    expect(own.surveyAnswers).toHaveLength(1);
    expect(own.sensitiveAccess.length).toBe(before);
    expect((await logs(ben)).length).toBe(before);
    // Jeder Teil der vollständigen Auskunft ist entweder für Admins freigegeben oder bewusst ausgelassen.
    const extra = Object.keys(own).filter((k) => !(k in adm)).sort();
    expect(extra).toEqual(["fitnessConnections", "fitnessStatus", "health", "healthAccess", "sensitiveAccess", "vitalAccess"]);
  });

  it("über den Server: vollständig, im Audit-Log und im Protokoll; falsche Eingaben ohne Ausgabe", async () => {
    const out: string[] = [], err: string[] = [];
    const run = (...argv: string[]) => exportCli(argv, { DATABASE_URL: URL } as NodeJS.ProcessEnv, (x) => out.push(x), (x) => err.push(x));
    expect(await run()).toBe(2);
    expect(await run("ben")).toBe(2);
    expect(await run("00000000-0000-4000-8000-000000000000")).toBe(1);
    expect(out).toEqual([]);
    expect(await run(ben)).toBe(0);
    expect(await run(ben)).toBe(0);
    expect(JSON.parse(out[0]!).measurements.some((m: { category: string }) => m.category === "wellness")).toBe(true);
    const rows = (await logs(ben)).filter((r) => r.view === "export");
    expect(rows.map((r) => `${r.purpose} ${r.actorUserId}`).sort()).toEqual(["load null", "load null", "wellness null", "wellness null"]);
    const audit = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "privacy:export"), sql`${s.auditLog.subject}->>'op' = 'server'`));
    expect(audit).toHaveLength(2);
    expect(audit[0]!.actorId).toBeNull();
  });
});

describe("#325: Mail bei neuem Zugriff", () => {
  it("Aufnahme und Rechteänderung melden genau das Neue an alle Admins, ohne Namen im Postausgang", async () => {
    const admin = await login("admin@dummy.test");
    const [physio] = await db.select().from(s.users).where(eq(s.users.email, "physio@dummy.test"));
    const [coach] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const g = (await send(admin, "post", "/groups", { name: "Betreuung Sport", teamId: ids.u11 }).expect(201)).body.id as string;
    await db.insert(s.clubRoles).values({ userId: physio!.id, clubId: ids.clubId, role: "squad_manager" }).onConflictDoNothing();
    await send(admin, "put", `/groups/${g}/grants`, { grants: [{ functionId: null, actions: ["team:view"] }] }).expect(200);
    await send(admin, "post", `/groups/${g}/members`, { userId: physio!.id }).expect(201);
    expect(await mails()).toEqual([]);
    // Recht kommt dazu: gemeldet.
    const set = (actions: string[]) => send(admin, "put", `/groups/${g}/grants`, { grants: [{ functionId: null, actions }] }).expect(200);
    await set(["team:view", "health:record"]);
    const admins = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, ids.clubId), eq(s.clubRoles.role, "admin")));
    let m = await mails();
    expect(m.map((x) => x.userId).sort()).toEqual(admins.map((x) => x.userId).sort());
    expect(m[0]!.payload).toEqual({ personId: physio!.id, groups: ["Betreuung Sport"], actions: ["health:record"] });
    // Gleiches Bündel erneut gespeichert: nichts Neues.
    await set(["team:view", "health:record"]);
    expect((await mails()).length).toBe(m.length);
    // Neue Person in der Gruppe: gemeldet.
    await send(admin, "post", `/groups/${g}/members`, { userId: coach!.id }).expect(201);
    m = await mails();
    expect(m.length).toBe(admins.length * 2);
    expect(m.some((x) => (x.payload as { personId: string }).personId === coach!.id)).toBe(true);
  });
});

describe("#325: Löschen", () => {
  it("nach der Frist und beim Anonymisieren; der Nachweis der anderen bleibt", async () => {
    const [row] = await logs(ben);
    await db.update(l).set({ at: new Date(Date.now() - (SENSITIVE_LOG_RETENTION_DAYS + 1) * 86400_000) }).where(eq(l.id, row!.id));
    const n = (await logs(ben)).length;
    expect((await retention(db, new Date())).sensitiveLog).toBe(1);
    expect((await logs(ben)).length).toBe(n - 1);
    await db.insert(l).values({ clubId: ids.clubId, playerId: anna, actorUserId: null, purpose: "load", view: "team", day: "2026-12-01" });
    await db.transaction((tx) => anonymizePlayer(tx, ben, null));
    expect(await logs(ben)).toEqual([]);
    expect(await logs(anna)).toHaveLength(1);
  });
});
