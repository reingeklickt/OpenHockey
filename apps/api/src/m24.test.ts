import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedTestverein } from "@openhockey/db";
import { CAREER_MAX_BYTES, careerFileSchema, type CareerFile, type CareerImportResult, type CareerSection } from "@openhockey/shared";
import { appModule } from "./app.module";
import { careerOf, importCareer } from "./career";
import { loadConfig } from "./config";
import { NotificationWorker } from "./notifications";
import { anonymizePlayer } from "./privacy.controller";
import { setupApp } from "./setup";

/** M24: Stationen und Erfolge, Karrieredatei ausgeben und einlesen, Erinnerung vor dem Anonymisieren (docs/Karrieredatei.md). */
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
  const mod = await Test.createTestingModule({ imports: [module] }).overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true }).compile();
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
    expect(r.body.details).toEqual(["sections.0.honours.0.title: Höchstens 120 Zeichen"]);
  });

  it("ein Testtag mit falschem Jahr: die Meldung nennt das Datum", async () => {
    const [m] = await db.select().from(s.measurements).innerJoin(s.testDays, eq(s.testDays.id, s.measurements.testDayId)).innerJoin(s.players, eq(s.players.id, s.measurements.playerId))
      .innerJoin(s.metricDefinitions, and(eq(s.metricDefinitions.id, s.measurements.metricId), eq(s.metricDefinitions.category, "test"))).where(isNull(s.players.anonymizedAt)).limit(1);
    const day = eq(s.testDays.id, m!.test_days.id);
    await db.update(s.testDays).set({ heldOn: "2099-05-01" }).where(day);
    const r = await admin.get(`/players/${m!.players.id}/career/file`).expect(409);
    expect(r.body.message).toMatch(/weil ein Datum in diesem Verein nicht stimmen kann/);
    expect(r.body.details[0]).toMatch(/Datum 2099-05-01 liegt/);
    await db.update(s.testDays).set({ heldOn: m!.test_days.heldOn }).where(day);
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

describe("Karrieredatei einlesen", () => {
  const section = (over: Partial<CareerSection> = {}): CareerSection => ({
    id: crypto.randomUUID(), club: "SC Muster", updatedAt: "2026-06-30T10:00:00.000Z",
    stations: [{ team: "U11", season: "2025/26", from: "2025-08-01", to: "2026-06-30", kind: "primary" }],
    metrics: {
      goals: { name: "Tore", unit: null, valueType: "count", better: "higher", standard: true },
      test_sprint_30: { name: "Sprint 30 m", unit: "s", valueType: "time", better: "lower", pick: "best", decimals: 2, standard: true },
    },
    seasonStats: [{ team: "U11", season: "2025/26", values: { goals: 7 } }],
    tests: [{ metric: "test_sprint_30", heldOn: "2025-09-10", attempts: [5.4, 5.2] }, { metric: "test_sprint_30", heldOn: "2026-02-10", attempts: [5.1] }],
    honours: [{ title: "Pokalsieger", season: "2025/26", enteredBy: "club" }],
    ...over,
  });
  const career = (sections: CareerSection[], player: Partial<CareerFile["player"]> = {}): CareerFile => ({
    format: "openhockey-karriere", version: 1, exportedAt: "2026-06-30T10:00:00.000Z",
    player: { firstName: "Mia", lastName: "Beispiel", birthDate: "2014-01-01", ...player }, sections,
  });
  /** Kind des Testkontos, `team`: im Kader dieses Teams. */
  async function child(team?: string) {
    // Zwei Spieler mit gleichem Namen und Geburtsdatum gibt es je Verein nicht: das Kind des vorigen Tests macht Platz.
    await db.update(s.players).set({ lastName: sql`${s.players.id}::text` }).where(and(eq(s.players.clubId, clubId), eq(s.players.firstName, "Mia"), eq(s.players.birthDate, "2014-01-01")));
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Mia", lastName: "Beispiel", birthDate: "2014-01-01" }).returning();
    await db.insert(s.parentPlayerLinks).values({ parentUserId: parentId, playerId: p!.id });
    if (team) await db.insert(s.teamMemberships).values({ playerId: p!.id, teamId: team, validFrom: new Date(Date.now() - 86_400_000) });
    return p!;
  }
  const send = (who: Agent, id: string, f: unknown, apply: boolean, confirmed: string[] = []) => who.post(`/players/${id}/career/import`).send({ file: f, apply, confirmed });
  const states = (r: { body: CareerImportResult }) => r.body.sections.map((x) => x.status);
  const rows = (id: string) => db.select().from(s.careerSections).where(eq(s.careerSections.playerId, id));
  const coachTeam = async () => (await db.select({ id: s.staffAssignments.teamId }).from(s.staffAssignments).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId))
    .where(and(eq(s.users.email, "trainer@testverein.test"), isNull(s.staffAssignments.validTo))))[0]!.id;

  it("Vorschau schreibt nichts, Übernehmen schreibt; neuer, gleich, älter und eigener Abschnitt", async () => {
    const p = await child();
    const one = section();
    const preview = await send(parent, p.id, career([one]), false).expect(201);
    expect(preview.body).toMatchObject({ needs: [], lastNameDiffers: false, sections: [{ club: "SC Muster", status: "new", counts: { stations: 1, seasons: 1, tests: 2, honours: 1 }, before: null, lost: 0 }] });
    expect(await rows(p.id)).toEqual([]);
    expect((await send(parent, p.id, career([one]), true).expect(201)).body).toEqual(preview.body);
    const [first] = await rows(p.id);
    expect(first).toMatchObject({ clubId, sectionId: one.id, clubName: "SC Muster", content: one, importedBy: parentId });
    expect(states(await send(parent, p.id, career([one]), true).expect(201))).toEqual(["same"]);

    const older = { ...one, updatedAt: "2026-01-01T10:00:00.000Z", honours: [] };
    const own = section({ id: p.id });
    expect(states(await send(parent, p.id, career([older, own]), true).expect(201))).toEqual(["older", "own"]);
    expect((await rows(p.id)).map((r) => r.content)).toEqual([one]);

    const newer = { ...one, updatedAt: "2026-12-01T10:00:00.000Z", tests: one.tests.slice(1), honours: [...one.honours, { title: "Meister", enteredBy: "club" as const }] };
    expect((await send(parent, p.id, career([newer]), false).expect(201)).body.sections[0]).toMatchObject({ status: "newer", before: { tests: 2, honours: 1 }, counts: { tests: 1, honours: 2 }, lost: 1 });
    await send(parent, p.id, career([newer]), true).expect(201);
    expect((await rows(p.id)).map((r) => [r.id, r.content])).toEqual([[first!.id, newer]]);
  });

  it("gleiche Einträge zählen einzeln, zwei Teams einer Saison sind eine Saison (#411, #413)", async () => {
    const p = await child();
    const cup = { title: "Pokal A", enteredBy: "club" as const };
    const stats = (team: string, season: string) => ({ team, season, values: { goals: 1 } });
    const two = section({ honours: [cup, cup], seasonStats: [stats("A", "2025/26"), stats("B", "2025/26")] });
    expect((await send(parent, p.id, career([two]), true).expect(201)).body.sections[0]).toMatchObject({ counts: { seasons: 1, honours: 2 } });
    const next = async (over: Partial<CareerSection>) => (await send(parent, p.id, career([{ ...two, updatedAt: "2026-12-01T10:00:00.000Z", ...over }]), false).expect(201)).body.sections[0];
    expect(await next({ honours: [cup] })).toMatchObject({ lost: 1 });
    expect(await next({ honours: [] })).toMatchObject({ lost: 2 });
    expect(await next({ honours: [cup, { ...cup, title: "Pokal B" }] })).toMatchObject({ lost: 1 }); // Neues gleicht einen Wegfall nicht aus.
    expect(await next({ honours: [cup, cup, cup], seasonStats: [stats("B", "2025/26"), stats("A", "2025/26"), stats("A", "2026/27")] })).toMatchObject({ lost: 0, counts: { seasons: 2 } });
    expect((await rows(p.id))[0]!.content).toEqual(two);
  });

  it("der dritte Verein bekommt alle Abschnitte unverändert", async () => {
    const p = await child();
    const one = section();
    await send(parent, p.id, career([one]), true).expect(201);
    const f = await file(parent, p.id);
    expect(f.sections.map((x: CareerSection) => x.id)).toEqual([p.id, one.id]);
    expect(f.sections[1]).toEqual(one);
    const [club] = await db.insert(s.clubs).values({ name: "Dritter Verein" }).returning();
    const [there] = await db.insert(s.players).values({ clubId: club!.id, firstName: "Mia", lastName: "Beispiel", birthDate: "2014-01-01" }).returning();
    const by = { userId: parentId, manages: false, family: true, confirmed: [], apply: true };
    await db.transaction((tx) => importCareer(tx, there!, f, by, new Date()));
    const next = await db.transaction((tx) => careerOf(tx, there!, new Date()));
    expect(next.sections.map((x) => x.id).sort()).toEqual([there!.id, p.id, one.id].sort());
  });

  it("anderes Geburtsdatum: Familie abgelehnt, Verein nur mit Bestätigung; anderer Vorname braucht eine, anderer Nachname nicht", async () => {
    const p = await child();
    const wrong = career([section()], { birthDate: "2014-01-02" });
    const r = await send(parent, p.id, wrong, false).expect(400);
    expect(r.body.message).toBe("Diese Datei gehört zu Mia Beispiel. Das Geburtsdatum passt nicht zu Mia.");
    await send(parent, p.id, wrong, true, ["birthDate"]).expect(400);
    expect((await send(admin, p.id, wrong, false).expect(201)).body.needs).toEqual(["birthDate", "family"]);
    await send(admin, p.id, wrong, true, ["family"]).expect(409);
    await send(admin, p.id, wrong, true, ["birthDate"]).expect(409);
    expect(await rows(p.id)).toEqual([]);
    await send(admin, p.id, wrong, true, ["birthDate", "family"]).expect(201);
    const [log] = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "career:edit"), sql`${s.auditLog.subject}->>'op' = 'import'`, sql`${s.auditLog.subject}->>'playerId' = ${p.id}`));
    expect(log!.subject).toEqual({ op: "import", playerId: p.id, confirmed: ["birthDate", "family"] });

    const twin = career([section()], { firstName: "Lea", lastName: "Anders" });
    expect((await send(parent, p.id, twin, false).expect(201)).body).toMatchObject({ needs: ["firstName"], lastNameDiffers: true });
    await send(parent, p.id, twin, true).expect(409);
    await send(parent, p.id, twin, true, ["firstName"]).expect(201);
    expect((await send(parent, p.id, career([section()], { firstName: " mia ", lastName: "Anders" }), false).expect(201)).body).toMatchObject({ needs: [], lastNameDiffers: true });
  });

  it("falsche Dateien nennen den Grund", async () => {
    const p = await child();
    const message = async (f: unknown) => (await send(parent, p.id, f, false).expect(400)).body.message;
    expect(await message((await parent.get(`/players/${p.id}/export`).buffer().expect(200)).body)).toBe("Das ist die Datenauskunft. Bitte die Karrieredatei wählen.");
    expect(await message((await parent.get("/me/export").buffer().expect(200)).body)).toBe("Das ist die Datenauskunft. Bitte die Karrieredatei wählen.");
    expect(await message({ ...career([section()]), version: 2 })).toBe("Diese Datei braucht eine neuere Version von OpenHockey.");
    expect(await message(null)).toBe("Das ist keine Karrieredatei.");
    expect(await message(career([section({ club: "a\u0000b" })]))).toBe("Die Karrieredatei ist beschädigt oder wurde verändert.");
  });

  it("Rechte: Trainerstab liest mit, liest aber nicht ein; fremde Familie und fremder Verein 404", async () => {
    const p = await child(await coachTeam());
    await send(coach, p.id, career([section()]), false).expect(403);
    await send(parent, stranger, career([section()]), false).expect(404);
    const [club] = await db.insert(s.clubs).values({ name: "Fremder Verein" }).returning();
    const [foreign] = await db.insert(s.players).values({ clubId: club!.id, firstName: "Mia", lastName: "Beispiel", birthDate: "2014-01-01" }).returning();
    await send(admin, foreign!.id, career([section()]), true, ["family"]).expect(404);
    expect(await rows(foreign!.id)).toEqual([]);
    await send(parent, p.id, career([section()]), true).expect(201);
    const [row] = await rows(p.id);
    await coach.delete(`/players/${p.id}/career/sections/${row!.id}`).expect(403);
    await admin.delete(`/players/${stranger}/career/sections/${row!.id}`).expect(404);
  });

  it("Werte früherer Vereine: Familie und aktueller Trainerstab ja, nur Profil nein, ausgeschalteter Bereich nein", async () => {
    const p = await child(await coachTeam());
    await send(parent, p.id, career([section()]), true).expect(201);
    const view = async (who: Agent) => (await who.get(`/players/${p.id}/career`).expect(200)).body.sections[0];
    for (const who of [parent, coach]) {
      expect(await view(who)).toMatchObject({
        club: "SC Muster", stations: [{ team: "U11" }], honours: [{ title: "Pokalsieger" }], seasonStats: [{ team: "U11", season: "2025/26", values: [{ key: "goals", name: "Tore", value: 7 }] }],
        tests: [{ key: "test_sprint_30", decimals: 2, points: [{ heldOn: "2026-02-10", value: 5.1 }, { heldOn: "2025-09-10", value: 5.2 }] }],
      });
    }
    // Gruppe, die nur Profile sieht: Stationen und Erfolge ja, Werte und ihre Namen nein.
    const [g] = await db.insert(s.groups).values({ clubId, teamId: await coachTeam(), name: "Nur Profile" }).returning();
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, "finanzen@testverein.test")))[0]!.id });
    await db.insert(s.groupGrants).values({ groupId: g!.id, action: "player:view" });
    const seen = await view(await login("finanzen@testverein.test"));
    expect(seen).toMatchObject({ stations: [{ team: "U11" }], honours: [{ title: "Pokalsieger" }], seasonStats: [], tests: [] });
    expect(JSON.stringify(seen)).not.toMatch(/Tore|Sprint/);

    for (const moduleId of ["games", "tests"] as const) await admin.put(`/club/modules/${moduleId}`).send({ enabled: false }).expect(200);
    expect(await view(parent)).toMatchObject({ seasonStats: [], tests: [], stations: [{ team: "U11" }] });
    expect((await file(parent, p.id)).sections[1].tests).toHaveLength(2);
    for (const moduleId of ["games", "tests"] as const) await admin.put(`/club/modules/${moduleId}`).send({ enabled: true }).expect(200);
  });

  it("zwei Dateien gleichzeitig: ein Abschnitt, der neuere Stand gewinnt", async () => {
    const p = await child();
    const one = section();
    const newer = { ...one, updatedAt: "2026-07-30T10:00:00.000Z", honours: [] };
    const all = await Promise.all([one, newer, one, newer].map((x) => send(parent, p.id, career([x]), true)));
    expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect((await rows(p.id)).map((r) => r.content)).toEqual([newer]);
  });

  it("was hineinpasst, geht auch wieder hinaus: Grenzen der ganzen Karriere, große Dateien", async () => {
    const p = await child();
    const many = (n: number) => Array.from({ length: n }, () => section());
    await send(parent, p.id, career(many(20)), true).expect(409);
    expect(await rows(p.id)).toEqual([]);
    const full = career(many(19));
    await send(parent, p.id, full, true).expect(201);
    expect(careerFileSchema.parse(await file(parent, p.id)).sections).toHaveLength(20);

    const q = await child();
    const tests = Array.from({ length: 2000 }, (_, i) => ({ metric: "test_sprint_30", heldOn: `2025-${String(1 + (i % 12)).padStart(2, "0")}-10`, attempts: [5.1, 5.2, 5.3] }));
    const big = career([section({ tests })]);
    expect(JSON.stringify(big).length).toBeGreaterThan(100 * 1024);
    await send(parent, q.id, big, true).expect(201);
    await send(parent, q.id, career([section({ tests }), section({ tests }), section({ tests }), section({ tests }), section({ tests })]), true).expect(409);
    expect(await rows(q.id)).toHaveLength(1);
    expect(JSON.stringify(await file(parent, q.id), null, 2).length).toBeLessThan(CAREER_MAX_BYTES);
  });

  it("entfernen über die Zeile, neu einlesen; Auskunft enthält, Anonymisieren löscht, die Rückkehr liest wieder ein", async () => {
    const p = await child();
    await db.insert(s.careerEntries).values({ playerId: p.id, kind: "honour", title: "Turnier", enteredBy: "family" });
    const f = career([section()]);
    await send(parent, p.id, f, true).expect(201);
    const [row] = await rows(p.id);
    await parent.delete(`/players/${p.id}/career/sections/${row!.id}`).expect(200);
    await parent.delete(`/players/${p.id}/career/sections/${row!.id}`).expect(404);
    await send(parent, p.id, f, true).expect(201);
    expect((await rows(p.id)).map((r) => r.id)).not.toEqual([row!.id]);
    for (const who of [parent, admin]) {
      expect((await who.get(`/players/${p.id}/export`).buffer().expect(200)).body.careerSections).toMatchObject([{ club: "SC Muster", tests: f.sections[0]!.tests }]);
    }
    const mine = await file(parent, p.id);
    await db.transaction((tx) => anonymizePlayer(tx, p.id, null));
    expect(await rows(p.id)).toEqual([]);
    const back = await child();
    await send(parent, back.id, mine, true).expect(201);
    expect((await rows(back.id)).map((r) => r.sectionId).sort()).toEqual(mine.sections.map((x: CareerSection) => x.id).sort());
  });
});

describe("Erinnerung vor dem Anonymisieren", () => {
  const DAY = 24 * 3600_000;
  const sent: { to: string; subject: string; text: string }[] = [];
  let worker: NotificationWorker;
  let teamId: string;
  /** Mittags in `n` Tagen, sicher im Sendefenster. */
  const noon = (n: number) => { const d = new Date(Date.now() + n * DAY); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 11)); };
  /** Ehemaliger, der in etwa `dueIn` Tagen nach 12 Monaten Frist fällig wird. */
  const former = async (dueIn: number, v: { firstName?: string; linked?: boolean; birthDate?: string } = {}) => {
    const left = noon(dueIn); left.setUTCFullYear(left.getUTCFullYear() - 1);
    const [p] = await db.insert(s.players).values({ clubId, firstName: v.firstName ?? "Emil", lastName: `Weg ${crypto.randomUUID()}`, birthDate: v.birthDate ?? "2016-05-01" }).returning();
    await db.insert(s.teamMemberships).values({ playerId: p!.id, teamId, validFrom: new Date(left.getTime() - 300 * DAY), validTo: left });
    if (v.linked !== false) await db.insert(s.parentPlayerLinks).values({ parentUserId: parentId, playerId: p!.id, validFrom: new Date(Date.now() - 900 * DAY) });
    return p!.id;
  };
  const mails = async (id: string) => (await db.select().from(s.notifications).where(and(eq(s.notifications.kind, "career_reminder"), sql`${s.notifications.payload}->>'playerId' = ${id}`)));
  const career = async (id: string, who = admin) => (await who.get("/players").expect(200)).body.players.find((p: { id: string }) => p.id === id).career;
  const remind = (id: string, who = admin) => who.post(`/players/${id}/career/remind`);
  const period = (months: number | null) => admin.put("/club/former-review").send({ months }).expect(200);

  beforeAll(async () => {
    teamId = (await db.select({ id: s.teams.id }).from(s.teams).where(eq(s.teams.clubId, clubId)))[0]!.id;
    worker = new NotificationWorker(db, loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", WEB_URL: ORIGIN } as NodeJS.ProcessEnv), async (m) => { sent.push(m); }, async () => ({ status: 201 }));
    await period(null);
    await period(12);
  });

  it("von Hand: nur wer anonymisieren darf, nur Ehemalige, höchstens eine Mail am Tag; die Familie kann die Datei laden", async () => {
    const id = await former(200);
    expect(await career(id)).toEqual({ remindedAt: null, reachable: true });
    await remind(id, coach).expect(403);
    await remind(id, parent).expect(403);
    const [playing] = await db.select({ id: s.teamMemberships.playerId }).from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt), isNull(s.teamMemberships.validTo))).limit(1);
    await remind(playing!.id).expect(409);
    expect((await Promise.all([remind(id), remind(id)])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await mails(id)).toHaveLength(1);
    expect((await career(id)).remindedAt).toEqual(expect.any(String));
    await worker.runOnce();
    const mail = sent.find((m) => m.text.includes(id))!;
    expect(mail).toMatchObject({ to: "eltern@testverein.test", subject: "OpenHockey: Karrieredatei von Emil sichern" });
    expect(mail.text).toMatch(/Ab dem \d\d\.\d\d\.\d{4} kann der Verein die Daten löschen/);
    // Nach einem Vereinswechsel ist oft schon der neue Verein ausgewählt: Der Link nennt den alten.
    expect(mail.text).toContain(`${ORIGIN}/spieler/${id}?club=${clubId}`);
    expect((await file(parent, id)).sections).toHaveLength(1);
    const kader = await login("kader@testverein.test");
    expect(await career(id, kader)).toBeNull();
    // Der Eintrag im Protokoll ist keine Löschung: Die Löschliste (scripts/erasures-export.sql) übergeht ihn.
    expect(await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "career:edit"), sql`${s.auditLog.subject}->>'op' = 'remind'`))).toHaveLength(1);
  });

  it("von selbst: genau einmal ab 30 Tage vorher, nur im Sendefenster; wer beim Einschalten schon so weit war, bekommt nichts", async () => {
    const id = await former(50);
    const [overdue, soon] = [await former(-100), await former(20)];
    expect(await worker.reminders.careerReminders(noon(15))).toBe(0);
    const night = noon(25); night.setUTCHours(1);
    expect(await worker.reminders.careerReminders(night)).toBe(0);
    await Promise.all([worker.reminders.careerReminders(noon(25)), worker.reminders.careerReminders(noon(25))]);
    await worker.reminders.careerReminders(noon(26));
    await worker.reminders.careerReminders(noon(45));
    expect(await mails(id)).toHaveLength(1);
    expect([...await mails(overdue), ...await mails(soon)]).toEqual([]);
    // Von Hand geht es für beide.
    await remind(overdue).expect(201);
    expect((await mails(overdue))[0]!.payload).toEqual({ playerId: overdue });
  });

  it("kurz vorher von Hand erinnert: keine zweite Mail; lange vorher: doch. Dieselbe Frist neu gespeichert ändert nichts, eine andere schon", async () => {
    const [fresh, old, other] = [await former(50), await former(50), await former(50)];
    await db.update(s.players).set({ careerRemindedAt: noon(10) }).where(eq(s.players.id, fresh));
    await db.update(s.players).set({ careerRemindedAt: noon(-200) }).where(eq(s.players.id, old));
    await db.update(s.clubSettings).set({ formerReviewSetAt: noon(-30) }).where(eq(s.clubSettings.clubId, clubId));
    await period(12);
    const [cs] = await db.select({ at: s.clubSettings.formerReviewSetAt }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
    expect(cs!.at).toEqual(noon(-30));
    await worker.reminders.careerReminders(noon(25));
    expect([(await mails(fresh)).length, (await mails(old)).length]).toEqual([0, 1]);
    // Nach dem Stichtag kommt nichts mehr.
    await db.delete(s.notifications).where(eq(s.notifications.kind, "career_reminder"));
    await db.update(s.players).set({ careerRemindedAt: null }).where(eq(s.players.id, other));
    await worker.reminders.careerReminders(noon(60));
    expect(await mails(other)).toEqual([]);
    await period(24);
    await period(12);
    const [now] = await db.select({ at: s.clubSettings.formerReviewSetAt }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
    expect(Date.now() - now!.at.getTime()).toBeLessThan(60_000);
  });

  it("eine Rückkehr ins Team macht die alte Erinnerung ungültig", async () => {
    const id = await former(200);
    await remind(id).expect(201);
    await db.update(s.players).set({ careerRemindedAt: noon(-20) }).where(eq(s.players.id, id));
    expect((await career(id)).remindedAt).not.toBeNull();
    await db.insert(s.teamMemberships).values({ playerId: id, teamId, validFrom: noon(-10) });
    expect((await career(id)).remindedAt).toBeNull();
    await remind(id).expect(409);
    await db.update(s.teamMemberships).set({ validTo: new Date(Date.now() - 1000) }).where(and(eq(s.teamMemberships.playerId, id), isNull(s.teamMemberships.validTo)));
    expect((await career(id)).remindedAt).toBeNull();
    await remind(id).expect(201);
  });

  it("niemand kann die Datei laden: ohne Eltern, ohne Passwort, über der Altersgrenze ohne Zustimmung; der Admin lädt sie", async () => {
    const [alone, big] = [await former(50, { linked: false }), await former(50, { birthDate: "2008-01-01" })];
    for (const id of [alone, big]) {
      expect(await career(id)).toEqual({ remindedAt: null, reachable: false });
      expect((await remind(id).expect(409)).body.message).toContain("Niemand kann die Karrieredatei selbst laden");
      expect((await file(admin, id)).format).toBeTruthy();
    }
    await parent.get(`/players/${big}/career/file`).expect(404);
    await worker.reminders.careerReminders(noon(25));
    expect(await mails(big)).toEqual([]);
    // Eine offene Einladung ohne Passwort zählt nicht als Konto.
    const [u] = await db.insert(s.users).values({ id: crypto.randomUUID(), name: "Neu", email: "neu-m24@testverein.test" }).returning();
    await db.insert(s.parentPlayerLinks).values({ parentUserId: u!.id, playerId: alone });
    expect((await career(alone)).reachable).toBe(false);
    // Stimmt der Jugendliche zu, handeln die Eltern wieder und die Mail geht noch vor dem Stichtag raus.
    await db.update(s.parentPlayerLinks).set({ playerOptIn: true }).where(eq(s.parentPlayerLinks.playerId, big));
    await file(parent, big);
    await worker.reminders.careerReminders(noon(27));
    expect(await mails(big)).toHaveLength(1);
  });

  it("vor dem Versand Zugang verloren oder wieder im Team: keine Mail", async () => {
    const [cut, back] = [await former(200, { firstName: "Greta" }), await former(200, { firstName: "Hanno" })];
    await remind(cut).expect(201);
    await remind(back).expect(201);
    await db.update(s.parentPlayerLinks).set({ validTo: new Date() }).where(eq(s.parentPlayerLinks.playerId, cut));
    await db.insert(s.teamMemberships).values({ playerId: back, teamId, validFrom: new Date() });
    sent.length = 0;
    await worker.runOnce();
    expect(sent.filter((m) => /Greta|Hanno/.test(m.text))).toEqual([]);
  });

  it("vor dem Versand anonymisiert: keine Mail; eigenes Konto wird mit du angesprochen", async () => {
    const id = await former(200, { firstName: "Frida" });
    await remind(id).expect(201);
    await admin.post(`/players/${id}/anonymize`).send({}).expect(201);
    const own = await former(200, { firstName: "Kaya" });
    await db.update(s.players).set({ userId: parentId }).where(eq(s.players.id, own));
    await db.update(s.users).set({ locale: "en" }).where(eq(s.users.id, parentId));
    await remind(own).expect(201);
    sent.length = 0;
    await worker.runOnce();
    await db.update(s.users).set({ locale: "de" }).where(eq(s.users.id, parentId));
    expect(sent.some((m) => m.text.includes(id) || m.text.includes("Frida"))).toBe(false);
    expect(sent.find((m) => m.text.includes(own))!.subject).toBe("OpenHockey: Save your career file");
    expect((await db.select().from(s.players).where(eq(s.players.id, id)))[0]!.careerRemindedAt).toBeNull();
  });
});
