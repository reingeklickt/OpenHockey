import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedTestverein } from "@openhockey/db";
import { careerFileSchema } from "@openhockey/shared";
import { appModule } from "./app.module";
import { careerOf } from "./career";
import { loadConfig } from "./config";
import { anonymizePlayer } from "./privacy.controller";
import { setupApp } from "./setup";

/** M24 Teil A: Stationen und Erfolge, Karrieredatei (docs/Karrieredatei.md). */
const DB = "openhockey_m24_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let clubId: string;
type Agent = Awaited<ReturnType<typeof login>>;
let parent: Agent, admin: Agent, coach: Agent;
let kid: string, stranger: string, parentId: string;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const file = async (who: Agent, id: string) => (await who.get(`/players/${id}/career/file`).buffer().expect(200)).body;

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`);
  await pg.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  clubId = (await seedTestverein(db)).clubId;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [parent, admin, coach] = [await login("eltern@testverein.test"), await login("admin@testverein.test"), await login("trainer@testverein.test")];
  const me = (await parent.get("/me").expect(200)).body;
  const kids: string[] = me.kids.map((k: { id: string }) => k.id);
  kid = kids[0]!;
  parentId = (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, "eltern@testverein.test")))[0]!.id;
  stranger = (await db.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt),
    sql`not exists (select 1 from parent_player_links l where l.player_id = ${s.players.id} and l.parent_user_id = ${parentId})`)))[0]!.id;
}, 120_000);
afterAll(() => app?.close());

describe("Stationen und Erfolge", () => {
  it("die Familie trägt ein, der Verein auch; es steht dabei, von wem", async () => {
    await parent.post(`/players/${kid}/career/entries`).send({ kind: "station", clubName: "SC Muster", team: "U9", season: "2020/21" }).expect(201);
    await parent.post(`/players/${kid}/career/entries`).send({ kind: "honour", title: "Turniersieg", clubName: "SC Muster" }).expect(201);
    await admin.post(`/players/${kid}/career/entries`).send({ kind: "honour", title: "Meister Landesliga", season: "2025/26" }).expect(201);
    const c = (await parent.get(`/players/${kid}/career`).expect(200)).body;
    expect(c).toMatchObject({ canEdit: true, canExport: true });
    expect(c.entries.map((e: { kind: string; title?: string; clubName?: string; enteredBy: string }) => [e.kind, e.title ?? e.clubName, e.enteredBy])).toEqual([["station", "SC Muster", "family"], ["honour", "Turniersieg", "family"], ["honour", "Meister Landesliga", "club"]]);
    expect(c.stations.length).toBeGreaterThan(0);
  });

  it("andere Familien bekommen 404, wer nur das Profil sieht, liest mit", async () => {
    for (const path of ["", "/file"]) await parent.get(`/players/${stranger}/career${path}`).expect(404);
    await parent.post(`/players/${stranger}/career/entries`).send({ kind: "honour", title: "x" }).expect(404);
    const coached = (await db.select({ id: s.teamMemberships.playerId }).from(s.teamMemberships).innerJoin(s.staffAssignments, eq(s.staffAssignments.teamId, s.teamMemberships.teamId))
      .innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId)).where(and(eq(s.users.email, "trainer@testverein.test"), isNull(s.teamMemberships.validTo), isNull(s.staffAssignments.validTo))))[0]!.id;
    expect((await coach.get(`/players/${coached}/career`).expect(200)).body).toMatchObject({ canEdit: false, canExport: false });
    await coach.get(`/players/${coached}/career/file`).expect(403);
    await coach.post(`/players/${coached}/career/entries`).send({ kind: "honour", title: "x" }).expect(403);
  });

  it("Eltern ohne Recht auf den Spielplan kommen trotzdem an die Karriere ihres Kindes", async () => {
    const link = and(eq(s.parentPlayerLinks.playerId, kid), eq(s.parentPlayerLinks.parentUserId, parentId));
    await db.update(s.parentPlayerLinks).set({ canViewSchedule: false }).where(link);
    await parent.get(`/players/${kid}/career`).expect(200);
    await db.update(s.parentPlayerLinks).set({ canViewSchedule: true }).where(link);
  });

  it("Verknüpfung beendet und erneuert: Eltern laden wieder Auskunft und Karrieredatei", async () => {
    const link = and(eq(s.parentPlayerLinks.playerId, kid), eq(s.parentPlayerLinks.parentUserId, parentId));
    await db.update(s.parentPlayerLinks).set({ validTo: new Date(Date.now() - 1000) }).where(link);
    await parent.get(`/players/${kid}/career/file`).expect(404);
    await db.insert(s.parentPlayerLinks).values({ parentUserId: parentId, playerId: kid, validFrom: new Date(Date.now() - 500) });
    await parent.get(`/players/${kid}/career/file`).expect(200);
    await parent.get(`/players/${kid}/export`).expect(200);
    await parent.get(`/players/${kid}/profile`).expect(200);
  });

  it("Obergrenze je Art gilt auch bei gleichzeitigen Einträgen; falsche Eingaben 400", async () => {
    const other = (await parent.get("/me")).body.kids.find((k: { id: string }) => k.id !== kid).id;
    await db.insert(s.careerEntries).values(Array.from({ length: 98 }, (_, i) => ({ playerId: other, kind: "honour" as const, title: `Erfolg ${i}`, enteredBy: "club" as const })));
    const codes = (await Promise.all([1, 2, 3, 4].map((i) => parent.post(`/players/${other}/career/entries`).send({ kind: "honour", title: `Neu ${i}` })))).map((r) => r.status).sort();
    expect(codes).toEqual([201, 201, 409, 409]);
    expect((await file(parent, other)).sections[0].honours).toHaveLength(100);
    await parent.post(`/players/${kid}/career/entries`).send({ kind: "station" }).expect(400);
  });

  it("entfernen: nur beim eigenen Spieler, mit Kennung im Protokoll für die Löschliste", async () => {
    const add = async () => (await parent.post(`/players/${kid}/career/entries`).send({ kind: "honour", title: "Falsch" }).expect(201)).body.id as string;
    const id = await add();
    await parent.delete(`/players/${stranger}/career/entries/${id}`).expect(404);
    await admin.delete(`/players/${stranger}/career/entries/${id}`).expect(404);
    await parent.delete(`/players/${kid}/career/entries/${id}`).expect(200);
    await parent.delete(`/players/${kid}/career/entries/${id}`).expect(404);
    const log = await db.select({ subject: s.auditLog.subject }).from(s.auditLog).where(and(eq(s.auditLog.action, "career:edit"), sql`${s.auditLog.subject}->>'op' = 'entry:remove'`));
    expect(log.map((l) => l.subject)).toEqual([{ op: "entry:remove", playerId: kid, entryId: id }]);
  });
});

describe("Karrieredatei", () => {
  it("Statistik wie im Profil, ohne leere Werte und Teamwerte; Tests mit Zählregel", async () => {
    const [scorer] = await db.select({ id: s.gameEventPlayers.playerId }).from(s.gameEventPlayers).innerJoin(s.gameEvents, eq(s.gameEvents.id, s.gameEventPlayers.eventId))
      .innerJoin(s.players, eq(s.players.id, s.gameEventPlayers.playerId))
      .innerJoin(s.measurements, and(eq(s.measurements.playerId, s.players.id), isNotNull(s.measurements.testDayId)))
      .innerJoin(s.metricDefinitions, and(eq(s.metricDefinitions.id, s.measurements.metricId), eq(s.metricDefinitions.category, "test")))
      .where(and(eq(s.gameEvents.type, "goal"), isNull(s.players.anonymizedAt), sql`${s.players.position} <> 'goalie'`)).limit(1);
    const f = await file(admin, scorer!.id);
    expect(careerFileSchema.parse(f)).toEqual(f);
    const sec = f.sections[0];
    expect(sec.id).toBe(scorer!.id);
    const profile = (await admin.get(`/players/${scorer!.id}/stats`).expect(200)).body;
    expect(sec.seasonStats.length).toBe(profile.teams.length);
    for (const t of profile.teams) {
      const mine = sec.seasonStats.find((x: { team: string; season: string }) => x.team === t.teamName && x.season === t.season);
      expect(mine.values.goals).toBe(t.values.goals);
      expect(mine.values.gp).toBe(t.values.gp);
      for (const [k, v] of Object.entries(mine.values)) expect(v).toBe(t.values[k]);
    }
    expect(Object.keys(sec.metrics).filter((k) => /^(t_|g_|body_|wellness_|load_|vital_)/.test(k))).toEqual([]);
    const tests = (await admin.get(`/players/${scorer!.id}/tests`).expect(200)).body.tests;
    expect(sec.tests.length).toBe(tests.reduce((n: number, t: { points: unknown[] }) => n + t.points.length, 0));
    expect(sec.tests.length).toBeGreaterThan(0);
    for (const t of tests) expect(sec.metrics[t.key]).toMatchObject({ pick: t.pick, decimals: t.decimals, unit: t.unit });
  });

  it("jeder Spieler des Testvereins bekommt eine gültige Datei ohne Namen von Mitspielern, auch ohne Team, Spiele und Tests", async () => {
    const players = await db.select().from(s.players).where(and(eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt)));
    const [fresh] = await db.insert(s.players).values({ clubId, firstName: "Neu", lastName: "", birthDate: "2014-01-01" }).returning();
    const now = new Date();
    for (const p of [...players.slice(0, 40), fresh!]) {
      const f = await db.transaction((tx) => careerOf(tx, p, now));
      expect(Object.keys(f.player)).toEqual(["firstName", "lastName", "birthDate"]);
      expect(Object.keys(f.sections[0]!)).toEqual(["id", "club", "updatedAt", "stations", "metrics", "seasonStats", "tests", "honours"]);
    }
  }, 60_000);

  it("ein geplantes Ende in der Zukunft macht die Station nicht ungültig, ein geplanter Beginn fehlt", async () => {
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Plan", lastName: "Test", birthDate: "2014-01-01" }).returning();
    const [team, team2] = await db.select().from(s.teams).where(and(eq(s.teams.clubId, clubId), isNull(s.teams.archivedAt)));
    const day = 24 * 3600_000, now = new Date();
    await db.insert(s.teamMemberships).values([
      { playerId: p!.id, teamId: team!.id, validFrom: new Date(now.getTime() - 10 * day), validTo: new Date(now.getTime() + 10 * day) },
      { playerId: p!.id, teamId: team2!.id, kind: "secondary", validFrom: new Date(now.getTime() + 5 * day) },
    ]);
    const st = (await file(admin, p!.id)).sections[0].stations;
    expect(st).toHaveLength(1);
    expect(st[0]).not.toHaveProperty("to");
  });

  it("`to` ist der letzte Tag im Team, nicht der Tag danach", async () => {
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Ende", lastName: "Test", birthDate: "2014-01-01" }).returning();
    const [team] = await db.select().from(s.teams).where(and(eq(s.teams.clubId, clubId), isNull(s.teams.archivedAt)));
    // Der Zeitraum endet um Mitternacht (Berlin) vor dem 1. August.
    await db.insert(s.teamMemberships).values({ playerId: p!.id, teamId: team!.id, validFrom: new Date("2025-07-31T22:00:00Z"), validTo: new Date("2026-07-31T22:00:00Z") });
    const st = (await file(admin, p!.id)).sections[0].stations;
    expect(st.map((x: { from: string; to: string }) => [x.from, x.to])).toEqual([["2025-08-01", "2026-07-31"]]);
  });

  it("überschreitet sie eine Grenze, gibt es eine Meldung statt einer Datei, die der nächste Verein ablehnt", async () => {
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Grenze", lastName: "Test", birthDate: "2014-01-01" }).returning();
    await db.insert(s.careerEntries).values({ playerId: p!.id, kind: "honour", title: "x".repeat(121), enteredBy: "club" });
    const r = await admin.get(`/players/${p!.id}/career/file`).expect(409);
    expect(r.body.details).toEqual(["sections.0.honours.0.title"]);
  });

  it("jeder Abruf steht im Audit-Log; die Auskunft enthält die Einträge; Anonymisieren löscht sie", async () => {
    await file(parent, kid);
    const log = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "privacy:export"), sql`${s.auditLog.subject}->>'op' = 'career'`, sql`${s.auditLog.subject}->>'playerId' = ${kid}`));
    expect(log.length).toBeGreaterThan(0);
    for (const who of [parent, admin]) {
      const entries = (await who.get(`/players/${kid}/export`).buffer().expect(200)).body.careerEntries;
      expect(entries.map((e: { kind: string; title?: string; clubName?: string; enteredBy: string }) => e.title ?? e.clubName)).toEqual(["SC Muster", "Turniersieg", "Meister Landesliga"]);
    }
    await db.transaction((tx) => anonymizePlayer(tx, kid, null));
    expect(await db.select().from(s.careerEntries).where(eq(s.careerEntries.playerId, kid))).toEqual([]);
    await admin.get(`/players/${kid}/career/file`).expect(404);
  });

  it("ein Eintrag, der während des Anonymisierens ankommt, wird nicht mehr gespeichert", async () => {
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Rennen", lastName: "Test", birthDate: "2014-01-01" }).returning();
    const pending = await db.transaction(async (tx) => {
      await anonymizePlayer(tx, p!.id, null);
      const r = admin.post(`/players/${p!.id}/career/entries`).send({ kind: "honour", title: "Zu spät" }).then((x) => x.status);
      // Der Aufruf hat den Spieler noch gesehen und wartet jetzt auf die Sperre.
      await expect.poll(async () => Number((await db.execute(sql`select count(*) as n from pg_stat_activity where datname = ${DB} and wait_event_type = 'Lock'`)).rows[0]!.n), { timeout: 10_000 }).toBeGreaterThan(0);
      return { r };
    });
    expect(await pending.r).toBe(404);
    expect(await db.select().from(s.careerEntries).where(eq(s.careerEntries.playerId, p!.id))).toEqual([]);
  });
});
