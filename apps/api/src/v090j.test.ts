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
import { anonymizePlayer } from "./privacy.controller";
import { runRetention as retention } from "./retention";

const DB = "openhockey_v090j_test";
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
  // Physio: eigene Gruppe im U11-Team mit health:record (keine Standardrolle hat das Recht).
  const [pu] = await db.insert(s.users).values({ name: "Paula Physio", email: "physio@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: pu!.id, accountId: pu!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u11, name: "Physio" }).returning();
  await db.insert(s.groupMembers).values({ groupId: g!.id, userId: pu!.id });
  await db.insert(s.groupGrants).values([{ groupId: g!.id, action: "team:view" }, { groupId: g!.id, action: "health:record" }]);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app.close());



describe("v0.9.0 Teil J: Gesundheit", () => {
  let ben: string;
  let recordId: string;

  it("Modul aus = 404; Trainer sieht nur Spielfähigkeit, Physio Details; Admin ohne Recht nichts", async () => {
    ben = await playerId("Ben");
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/health`).expect(404);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/health", { enabled: true }).expect(200);
    const physio = await login("physio@dummy.test");
    const me = (await physio.get("/me").expect(200)).body;
    expect(me.teams.find((t: any) => t.id === ids.u11)).toEqual(expect.objectContaining({ canRecordHealth: true, canViewHealthStatus: true }));
    // Rechtsprüfung 21.12.: Ohne Einwilligung weder Einträge noch Spielfähigkeit (auch „eingeschränkt“ ist ein Gesundheitsdatum).
    const refused = (await send(physio, "put", `/players/${ben}/health/status`, { status: "limited", until: "2027-01-10" }).expect(403)).body;
    expect(refused.message).toContain("Spielfähigkeit");
    await send(physio, "put", `/players/${ben}/health/status`, { status: "unfit" }).expect(403);
    expect(await db.select().from(s.playerFitnessStatus).where(eq(s.playerFitnessStatus.playerId, ben))).toHaveLength(0);
    await send(physio, "post", `/players/${ben}/health/records`, { kind: "injury", title: "Knöchel", occurredOn: "2026-12-18" }).expect(403);
    await send(coach, "put", `/players/${ben}/health/status`, { status: "fit" }).expect(404);
    // Ein alter Stand ohne Einwilligung (vor dieser Regel gespeichert) bleibt für Trainerstab und Physio unsichtbar.
    await db.insert(s.playerFitnessStatus).values({ playerId: ben, clubId: ids.clubId, status: "limited", untilDate: "2027-01-10", updatedAt: new Date() });
    const ct = (await coach.get(`/teams/${ids.u11}/health`).expect(200)).body;
    expect(ct.canRecord).toBe(false);
    expect(ct.players.find((p: any) => p.playerId === ben)).toEqual({ playerId: ben, name: "Ben Beispiel", status: null, until: null });
    const cp = (await coach.get(`/players/${ben}/health`).expect(200)).body;
    expect(cp.records).toBeUndefined();
    expect(cp.status).toBeNull();
    // Der Löschlauf entfernt ihn.
    expect((await retention(db)).fitnessStatus).toBe(1);
    // Eine Einwilligungszeile, die nicht (mehr) gilt (hier: von jemandem ohne Eltern-Verknüpfung), hält den Stand nicht.
    const [stranger] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const [stale] = await db.insert(s.consents).values({ playerId: ben, guardianUserId: stranger!.id, purpose: "health", grantedAt: new Date() }).returning();
    await db.insert(s.playerFitnessStatus).values({ playerId: ben, clubId: ids.clubId, status: "unfit", updatedAt: new Date() });
    expect((await coach.get(`/players/${ben}/health`).expect(200)).body.status).toBeNull();
    expect((await retention(db)).fitnessStatus).toBe(1);
    await db.delete(s.consents).where(eq(s.consents.id, stale!.id));
    await admin.get(`/teams/${ids.u11}/health`).expect(403);
    await admin.get(`/players/${ben}/health`).expect(404);
    await (await login("manager@dummy.test")).get(`/teams/${ids.u11}/health`).expect(200);
    await (await login("eltern2@dummy.test")).get(`/players/${ben}/health`).expect(404);
  });

  it("mit Einwilligung: Eintrag, Behandlung, Abschluss; jeder Lesezugriff im Protokoll, Eltern sehen es", async () => {
    const p1 = await login("eltern1@dummy.test");
    const mine = (await p1.get("/me/health").expect(200)).body;
    expect(mine.players.find((p: any) => p.playerId === ben)).toEqual(expect.objectContaining({ state: "needs_parent", canGrant: true }));
    await send(p1, "put", `/me/health-consents/${ben}`).expect(200);
    const physio = await login("physio@dummy.test");
    await send(physio, "put", `/players/${ben}/health/status`, { status: "limited", until: "2027-01-10" }).expect(200);
    const coachView = (await (await login("trainer@dummy.test")).get(`/teams/${ids.u11}/health`).expect(200)).body;
    expect(coachView.players.find((p: any) => p.playerId === ben)).toEqual({ playerId: ben, name: "Ben Beispiel", status: "limited", until: "2027-01-10" });
    recordId = (await send(physio, "post", `/players/${ben}/health/records`, { kind: "injury", title: "Knöchel umgeknickt", bodyRegion: "Sprunggelenk links", occurredOn: "2026-12-18", note: "Schwellung" }).expect(201)).body.id;
    await send(physio, "post", `/health/records/${recordId}/treatments`, { treatedOn: "2026-12-19", note: "Tape, Kühlen" }).expect(201);
    await send(physio, "patch", `/health/records/${recordId}`, { occurredOn: "31.12.2026" }).expect(400);
    const before = (await db.select().from(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, ben))).length;
    const t = (await physio.get(`/teams/${ids.u11}/health`).expect(200)).body;
    expect(t.players.find((p: any) => p.playerId === ben).open).toEqual([expect.objectContaining({ id: recordId, title: "Knöchel umgeknickt" })]);
    const d = (await physio.get(`/players/${ben}/health`).expect(200)).body;
    expect(d.records[0].treatments).toEqual([expect.objectContaining({ note: "Tape, Kühlen" })]);
    expect(d.log).toBeUndefined();
    const after = await db.select().from(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, ben));
    expect(after.length - before).toBe(2);
    expect(after.map((l) => l.action).sort()).toEqual(["view_list", "view_record"]);
    // Eltern lesen, ohne dass es protokolliert wird, und sehen das Protokoll mit Namen.
    const own = (await p1.get(`/players/${ben}/health`).expect(200)).body;
    expect(own.records).toHaveLength(1);
    expect(own.log.map((l: any) => l.by)).toEqual(["Paula Physio", "Paula Physio"]);
    expect((await db.select().from(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, ben))).length).toBe(after.length);
    // Abschließen: nicht mehr in der Teamübersicht.
    await send(physio, "patch", `/health/records/${recordId}`, { closedOn: "2026-12-20" }).expect(200);
    const t2 = (await physio.get(`/teams/${ids.u11}/health`).expect(200)).body;
    expect(t2.players.find((p: any) => p.playerId === ben).open).toEqual([]);
  });

  it("Auskunft enthält Gesundheit und wird protokolliert; Löschfrist für abgeschlossene Einträge", async () => {
    const admin = await login("admin@dummy.test");
    const r = await admin.get(`/players/${ben}/export`).expect(200);
    const data = JSON.parse(r.text);
    expect(data.health[0]).toEqual(expect.objectContaining({ title: "Knöchel umgeknickt" }));
    expect(data.fitnessStatus).toEqual(expect.objectContaining({ status: "limited" }));
    expect((await db.select().from(s.healthAccessLog).where(and(eq(s.healthAccessLog.playerId, ben), eq(s.healthAccessLog.action, "export")))).length).toBe(1);
    // Offener zweiter Eintrag bleibt, der abgeschlossene fällt nach 12 Monaten.
    const physio = await login("physio@dummy.test");
    await send(physio, "post", `/players/${ben}/health/records`, { kind: "illness", title: "Erkältung", occurredOn: "2026-12-01" }).expect(201);
    const later = new Date(Date.parse("2026-12-20T12:00:00Z") + 366 * 86400_000);
    const res = await retention(db, later);
    expect(res.health).toBe(1);
    const left = await db.select().from(s.healthRecords).where(eq(s.healthRecords.playerId, ben));
    expect(left.map((x) => x.title)).toEqual(["Erkältung"]);
  });

  it("Einwilligung gilt nicht mehr (eigenes Konto ohne eigene Zustimmung): Physio sieht keine Einträge, gelöscht wird nichts", async () => {
    const physio = await login("physio@dummy.test");
    const p1 = await login("eltern1@dummy.test");
    const openInTeam = async () => (await physio.get(`/teams/${ids.u11}/health`).expect(200)).body.players.find((p: any) => p.playerId === ben).open.map((r: any) => r.title);
    const logs = async () => (await db.select().from(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, ben))).length;
    expect(await openInTeam()).toEqual(["Erkältung"]);
    const [u] = await db.insert(s.users).values({ name: "Ben Beispiel", email: "ben-v090j@dummy.test", emailVerified: true }).returning();
    await db.update(s.players).set({ userId: u!.id }).where(eq(s.players.id, ben));
    try {
      const before = await logs();
      expect(await openInTeam()).toEqual([]);
      const d = (await physio.get(`/players/${ben}/health`).expect(200)).body;
      expect(d).toEqual(expect.objectContaining({ canRecord: true, consent: false }));
      expect(d.records).toBeUndefined();
      expect(await logs()).toBe(before); // nichts gezeigt, also kein Lesezugriff im Protokoll
      expect((await p1.get(`/players/${ben}/health`).expect(200)).body.records).toHaveLength(1);
      await retention(db);
      expect(await db.select().from(s.healthRecords).where(eq(s.healthRecords.playerId, ben))).toHaveLength(1);
    } finally {
      await db.update(s.players).set({ userId: null }).where(eq(s.players.id, ben));
    }
    expect(await openInTeam()).toEqual(["Erkältung"]);
  });

  it("Widerruf löscht Einträge und Spielfähigkeit, das Protokoll bleibt; Anonymisieren löscht alles", async () => {
    await (await login("physio@dummy.test")).get(`/players/${ben}/health`).expect(200); // neuer Protokolleintrag (der Löschlauf oben lief „ein Jahr später“)
    const p1 = await login("eltern1@dummy.test");
    const r = (await send(p1, "delete", `/me/health-consents/${ben}`).expect(200)).body;
    expect(r.deleted).toBe(1);
    expect(await db.select().from(s.healthRecords).where(eq(s.healthRecords.playerId, ben))).toHaveLength(0);
    expect(await db.select().from(s.playerFitnessStatus).where(eq(s.playerFitnessStatus.playerId, ben))).toHaveLength(0);
    expect((await db.select().from(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, ben))).length).toBeGreaterThan(0);
    const [adm] = await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"));
    await db.transaction((tx) => anonymizePlayer(tx, ben, adm!.id, new Date()));
    expect(await db.select().from(s.playerFitnessStatus).where(eq(s.playerFitnessStatus.playerId, ben))).toHaveLength(0);
    expect(await db.select().from(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, ben))).toHaveLength(0);
  });
});
