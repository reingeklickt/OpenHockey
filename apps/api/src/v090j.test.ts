import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { readFileSync } from "node:fs";
import { and, eq, isNull, sql } from "drizzle-orm";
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
afterAll(() => app?.close());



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
    // Ohne oder mit veralteter Fassung wird nichts gespeichert, sonst stünde ein ungelesener Text im Nachweis.
    await send(p1, "put", `/me/health-consents/${ben}`).expect(400);
    await send(p1, "put", `/me/health-consents/${ben}`, { textVersion: 99 }).expect(409);
    const given = () => db.select({ v: s.consents.textVersion }).from(s.consents).where(and(eq(s.consents.playerId, ben), eq(s.consents.purpose, "health"), isNull(s.consents.revokedAt)));
    expect(await given()).toEqual([]);
    await send(p1, "put", `/me/health-consents/${ben}`, { textVersion: 1 }).expect(200);
    expect(await given()).toEqual([{ v: 1 }]);
    const physio = await login("physio@dummy.test");
    await send(physio, "put", `/players/${ben}/health/status`, { status: "limited", until: "2027-01-10" }).expect(200);
    // Das Audit-Log nennt die Änderung, nie den Wert (er überlebte dort den Widerruf).
    const logged = () => db.select({ subject: s.auditLog.subject }).from(s.auditLog).where(and(eq(s.auditLog.action, "health:record"), sql`${s.auditLog.subject}->>'op' = 'status'`));
    expect(await logged()).toEqual([{ subject: { playerId: ben, op: "status" } }]);
    // Migration 0048 bereinigt alte Zeilen und lässt andere Aktionen in Ruhe.
    await db.insert(s.auditLog).values([{ clubId: ids.clubId, action: "health:record", subject: { playerId: ben, op: "status", status: "unfit" } }, { clubId: ids.clubId, action: "game:manage", subject: { op: "status", status: "final" } }]);
    await db.execute(sql.raw(readFileSync(new globalThis.URL("../../../packages/db/drizzle/0048_audit_fitness_status.sql", import.meta.url), "utf8")));
    expect(await logged()).toEqual([{ subject: { playerId: ben, op: "status" } }, { subject: { playerId: ben, op: "status" } }]);
    expect((await db.select({ subject: s.auditLog.subject }).from(s.auditLog).where(eq(s.auditLog.action, "game:manage")))[0]!.subject).toEqual({ op: "status", status: "final" });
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
    const p1 = await login("eltern1@dummy.test");
    const r = await p1.get(`/players/${ben}/export`).expect(200);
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

  it("#455 Abschluss vor dem Beginn: abgelehnt bei jeder Änderung, Altbestand bleibt bis zur Klärung und steht in der Teamübersicht", async () => {
    const physio = await login("physio@dummy.test");
    const create = async (title: string) => (await send(physio, "post", `/players/${ben}/health/records`, { kind: "other", title, occurredOn: "2026-12-30" }).expect(201)).body.id as string;
    const row = async (id: string) => (await db.select().from(s.healthRecords).where(eq(s.healthRecords.id, id)))[0];
    const patch = (id: string, body: object) => send(physio, "patch", `/health/records/${id}`, body);
    const id = await create("Fristtest");
    await send(physio, "post", `/health/records/${id}/treatments`, { treatedOn: "2026-12-30", note: "Verlauf" }).expect(201);
    const text = "Der Abschluss darf nicht vor dem Beginn liegen.";
    const audits = async () => (await db.select().from(s.auditLog).where(eq(s.auditLog.action, "health:record"))).length;
    const before = [await row(id), await audits()];
    expect((await patch(id, { closedOn: "2025-12-31", title: "Anders" }).expect(400)).body.details).toEqual([`closedOn: ${text}`]);
    expect([await row(id), await audits()]).toEqual(before); // nichts gespeichert, nichts protokolliert
    await patch(id, { closedOn: "2026-12-30" }).expect(200); // gleicher Tag geht
    expect((await patch(id, { occurredOn: "2026-12-31" }).expect(400)).body.details).toEqual([`occurredOn: ${text}`]);
    expect((await patch(id, { occurredOn: "2026-12-31", closedOn: "2026-12-30" }).expect(400)).body.details).toEqual([`occurredOn: ${text}`, `closedOn: ${text}`]);
    expect(await row(id)).toEqual(expect.objectContaining({ occurredOn: "2026-12-30", closedOn: "2026-12-30" }));
    await patch(id, { closedOn: null }).expect(200);
    // QA 02.01.: Ein Abschluss in der Zukunft (Zahlendreher im Jahr) nähme den Eintrag aus der Übersicht und schöbe das Löschen um Jahre hinaus.
    expect((await patch(id, { closedOn: "2099-12-30" }).expect(400)).body.details).toEqual(["closedOn: Das Datum liegt in der Zukunft"]);
    expect((await row(id))!.closedOn).toBeNull();
    // Gegenläufig und gleichzeitig: jede Änderung für sich ist gültig, zusammen nicht. Genau eine kommt durch.
    for (let i = 0; i < 5; i++) {
      await db.update(s.healthRecords).set({ occurredOn: "2026-12-10", closedOn: "2026-12-20" }).where(eq(s.healthRecords.id, id));
      const both = await Promise.all([patch(id, { occurredOn: "2026-12-18" }), patch(id, { closedOn: "2026-12-12" })]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    }

    // Altbestand: am Server vorbei widersprüchlich gespeichert, dazu zwei richtige Einträge an der Fristgrenze.
    const [due, kept] = [await create("Fällig"), await create("Noch nicht")];
    await db.update(s.healthRecords).set({ occurredOn: "2026-12-30", closedOn: "2025-12-31" }).where(eq(s.healthRecords.id, id));
    await db.update(s.healthRecords).set({ occurredOn: "2025-12-31", closedOn: "2025-12-31" }).where(eq(s.healthRecords.id, due));
    await db.update(s.healthRecords).set({ occurredOn: "2025-12-31", closedOn: "2026-01-01" }).where(eq(s.healthRecords.id, kept));
    await retention(db, new Date("2027-01-01T12:00:00Z"));
    expect(await row(due)).toBeUndefined();
    expect(await row(kept)).toBeDefined();
    expect(await row(id)).toEqual(expect.objectContaining({ occurredOn: "2026-12-30", closedOn: "2025-12-31" }));
    expect(await db.select().from(s.healthTreatments).where(eq(s.healthTreatments.recordId, id))).toHaveLength(1);
    const open = async () => (await physio.get(`/teams/${ids.u11}/health`).expect(200)).body.players.flatMap((p: { open: { id: string }[] }) => p.open).find((r: { id: string }) => r.id === id);
    expect(await open()).toEqual(expect.objectContaining({ datesConflict: true }));
    // Ohne laufendes Team kann niemand mehr klären: dann 12 Monate nach der letzten Änderung, mit Team nie.
    const DAY = 86400_000;
    const [gone] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Fritz", lastName: "Früher", birthDate: "2000-01-01" }).returning();
    await db.insert(s.teamMemberships).values({ playerId: gone!.id, teamId: ids.u11, validFrom: new Date("2026-08-01T00:00:00Z"), validTo: new Date("2026-12-31T00:00:00Z") });
    const changed = new Date("2027-01-01T00:00:00Z");
    const [old] = await db.insert(s.healthRecords).values({ clubId: ids.clubId, playerId: gone!.id, kind: "other", title: "Ohne Team", occurredOn: "2026-12-30", closedOn: "2025-12-31", updatedAt: changed }).returning();
    await db.update(s.healthRecords).set({ updatedAt: changed }).where(eq(s.healthRecords.id, id));
    await retention(db, new Date(changed.getTime() + 364 * DAY));
    expect(await row(old!.id)).toBeDefined();
    await retention(db, new Date(changed.getTime() + 366 * DAY));
    expect(await row(old!.id)).toBeUndefined();
    expect(await row(id)).toBeDefined();
    await db.delete(s.teamMemberships).where(eq(s.teamMemberships.playerId, gone!.id));
    await db.delete(s.players).where(eq(s.players.id, gone!.id));
    await patch(id, { title: "Nur der Titel" }).expect(400); // erst die Daten klären
    await patch(id, { closedOn: "2026-12-31" }).expect(200);
    expect(await open()).toBeUndefined();
    // Geklärt läuft die Frist normal ab, der Verlauf fällt mit.
    await retention(db, new Date("2027-12-31T12:00:00Z"));
    expect(await row(id)).toBeDefined();
    await retention(db, new Date("2028-01-01T12:00:00Z"));
    expect(await row(id)).toBeUndefined();
    expect(await db.select().from(s.healthTreatments).where(eq(s.healthTreatments.recordId, id))).toHaveLength(0);
    await db.delete(s.healthRecords).where(eq(s.healthRecords.id, kept));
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

  it("Ohne gültige Einwilligung werden auch offene Einträge nach 12 Monaten gelöscht; gilt sie wieder, beginnt die Frist neu", async () => {
    const DAY = 86400_000;
    const t0 = new Date();
    const at = (d: number) => new Date(t0.getTime() + d * DAY);
    const rows = () => db.select().from(s.healthRecords).where(eq(s.healthRecords.playerId, adultId));
    await db.insert(s.healthRecords).values({ clubId: ids.clubId, playerId: adultId, kind: "injury", title: "Schulter", occurredOn: "2026-12-01" });
    const [vera] = await db.select().from(s.users).where(eq(s.users.email, "vera@dummy.test"));
    await db.delete(s.consents).where(eq(s.consents.playerId, adultId));
    await retention(db, t0);
    expect((await rows())[0]!.consentLapsedAt).toEqual(t0);
    await retention(db, at(300));
    expect((await rows())[0]!.consentLapsedAt).toEqual(t0); // der Beginn wandert nicht mit
    const [c] = await db.insert(s.consents).values({ playerId: adultId, guardianUserId: vera!.id, purpose: "health", grantedAt: at(301) }).returning();
    await retention(db, at(400));
    expect((await rows())[0]!.consentLapsedAt).toBeNull();
    await db.delete(s.consents).where(eq(s.consents.id, c!.id));
    await retention(db, at(401));
    await retention(db, at(401 + 365));
    expect(await rows()).toHaveLength(1);
    expect((await retention(db, at(401 + 366))).health).toBeGreaterThanOrEqual(1);
    expect(await rows()).toHaveLength(0);
  });

  it("Ab der Altersgrenze: Eltern sehen nichts mehr, können ihre laufende Einwilligung aber für jeden Zweck widerrufen", async () => {
    const [pa] = await db.insert(s.users).values({ name: "Rita Grenze", email: "rita@dummy.test", emailVerified: true }).returning();
    await db.insert(s.accounts).values({ userId: pa!.id, accountId: pa!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
    const y = new Date().getUTCFullYear();
    const [kid] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Kim", lastName: "Grenze", birthDate: `${y - 17}-01-01` }).returning();
    await db.insert(s.teamMemberships).values({ playerId: kid!.id, teamId: ids.u11, validFrom: new Date("2026-08-01T00:00:00Z") });
    // Eine früher beendete Verknüpfung steht als Verlauf davor und darf den Widerruf nicht verhindern.
    await db.insert(s.parentPlayerLinks).values({ playerId: kid!.id, parentUserId: pa!.id, validFrom: new Date("2026-05-01T00:00:00Z"), validTo: new Date("2026-06-01T00:00:00Z") });
    await db.insert(s.parentPlayerLinks).values({ playerId: kid!.id, parentUserId: pa!.id, validFrom: new Date("2026-08-01T00:00:00Z") });
    await db.insert(s.clubModules).values(["wellness", "video"].map((moduleId) => ({ clubId: ids.clubId, moduleId, enabled: true }))).onConflictDoNothing();
    await db.insert(s.consents).values(["health", "wellness", "video"].map((purpose) => ({ playerId: kid!.id, guardianUserId: pa!.id, purpose, grantedAt: new Date() })));
    await db.insert(s.healthRecords).values({ clubId: ids.clubId, playerId: kid!.id, kind: "injury", title: "Knie", occurredOn: "2026-12-01" });
    const rita = await login("rita@dummy.test");
    expect((await rita.get("/me").expect(200)).body).toEqual(expect.objectContaining({ children: [], revokeOnly: [{ id: kid!.id, purposes: expect.arrayContaining(["health", "wellness", "video"]) }] }));
    await rita.get(`/players/${kid!.id}/health`).expect(404);
    const only = expect.objectContaining({ playerId: kid!.id, revokeOnly: true, mine: true, canGrant: false });
    expect((await rita.get("/me/health").expect(200)).body.players).toEqual([only]);
    expect((await rita.get("/me/video-consents").expect(200)).body.players).toEqual([only]);
    expect((await rita.get("/me/wellness-consents").expect(200)).body.players).toEqual([expect.objectContaining({ playerId: kid!.id, revokeOnly: true, wellness: { mine: true, canGrant: false } })]);
    expect(JSON.stringify((await rita.get("/me/health").expect(200)).body)).not.toContain("state");
    // Fremde und Zwecke ohne eigene Zustimmung bleiben 404, neu erteilen geht nicht.
    await send(await login("eltern1@dummy.test"), "delete", `/me/health-consents/${kid!.id}`).expect(404);
    await send(rita, "delete", `/me/wellness-consents/${kid!.id}/load`).expect(404);
    await send(rita, "put", `/me/health-consents/${kid!.id}`).expect(404);
    // Hat auch das andere Elternteil zugestimmt, endet nur die eigene Einwilligung: die Einträge bleiben, bis keine mehr gilt.
    const [other] = await db.insert(s.users).values({ name: "Otto Grenze", email: "otto@dummy.test", emailVerified: true }).returning();
    await db.insert(s.parentPlayerLinks).values({ playerId: kid!.id, parentUserId: other!.id, validFrom: new Date("2026-08-01T00:00:00Z") });
    const [oc] = await db.insert(s.consents).values({ playerId: kid!.id, guardianUserId: other!.id, purpose: "health", grantedAt: new Date() }).returning();
    const records = () => db.select().from(s.healthRecords).where(eq(s.healthRecords.playerId, kid!.id));
    expect((await send(rita, "delete", `/me/health-consents/${kid!.id}`).expect(200)).body).toEqual({ ok: true }); // ohne Anzahl
    expect(await records()).toHaveLength(1);
    expect((await db.select().from(s.consents).where(eq(s.consents.id, oc!.id)))[0]!.revokedAt).toBeNull();
    await db.update(s.consents).set({ revokedAt: new Date() }).where(eq(s.consents.id, oc!.id));
    await db.insert(s.consents).values({ playerId: kid!.id, guardianUserId: pa!.id, purpose: "health", grantedAt: new Date() });
    await send(rita, "delete", `/me/health-consents/${kid!.id}`).expect(200);
    expect(await records()).toHaveLength(0);
    await send(rita, "delete", `/me/wellness-consents/${kid!.id}/wellness`).expect(200);
    await send(rita, "delete", `/me/video-consents/${kid!.id}`).expect(200);
    await send(rita, "delete", `/me/health-consents/${kid!.id}`).expect(404);
    expect((await rita.get("/me").expect(200)).body.revokeOnly).toEqual([]);
    // Allgemeine Einwilligung des Vereins: ebenso nur widerrufbar.
    await send(await login("admin@dummy.test"), "put", "/club/consent-text", { text: "Wir speichern Name und Termine deines Kindes für die Teamorganisation." }).expect(200);
    const { version } = (await rita.get("/me/consents").expect(200)).body;
    await db.insert(s.consents).values({ playerId: kid!.id, guardianUserId: pa!.id, purpose: "teamorga", textVersion: version, grantedAt: new Date() });
    expect((await rita.get("/me/consents").expect(200)).body.players).toEqual([expect.objectContaining({ playerId: kid!.id, consented: true, revokeOnly: true })]);
    await send(rita, "delete", `/me/consents/${kid!.id}`).expect(200);
    expect((await rita.get("/me/consents").expect(200)).body.players).toEqual([]);
    // Ab 18 zählt die Einwilligung der Eltern nicht mehr: kein Widerruf, der Werte des Erwachsenen löschen würde.
    await db.insert(s.consents).values({ playerId: kid!.id, guardianUserId: pa!.id, purpose: "health", grantedAt: new Date() });
    await db.update(s.players).set({ birthDate: `${y - 19}-01-01` }).where(eq(s.players.id, kid!.id));
    await send(rita, "delete", `/me/health-consents/${kid!.id}`).expect(404);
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
