import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, ne } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { ACCOUNT_ARCHIVE_DAYS, AUDIT_RETENTION_DAYS, proofCutoff, runRetention } from "./retention";

// Löschfristen (Nico 15.12.: kürzeste Fristen; Konto nach Austritt archivieren, dann deaktivieren).
const DB = "openhockey_retention_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 24 * 3600_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password }).expect(200);
  return agent;
}
const userBy = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!;
const daysAgo = (d: number) => new Date(Date.now() - d * DAY);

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

describe("Löschfristen", () => {
  it("seed: kein Konto wird archiviert, solange alle zu einem Verein gehören", async () => {
    const r = await runRetention(db);
    expect(r.archived).toBe(0);
    expect(r.deactivated).toBe(0);
  });

  it("Reste anonymisierter Spieler (in einer älteren Version anonymisiert) gehen, andere Spieler behalten alles (QA 01.01.)", async () => {
    const { clubId } = ids;
    const mk = async (firstName: string, anonymizedAt: Date | null) => {
      const [p] = await db.insert(s.players).values({ clubId, firstName, lastName: "", birthDate: "2010-01-01", anonymizedAt }).returning();
      await db.insert(s.playerPasses).values({ clubId, playerId: p!.id, association: "Reste", number: firstName });
      await db.insert(s.careerEntries).values({ playerId: p!.id, kind: "honour", title: "Pokal", enteredBy: "club" });
      await db.insert(s.careerSections).values({ clubId, playerId: p!.id, sectionId: "a", clubName: "EC Früher", content: {} as never, updatedOnSource: new Date() });
      return p!.id;
    };
    const gone = await mk("Gelöscht", new Date()), stays = await mk("Bleibt", null);
    const left = async (id: string) => (await Promise.all([s.playerPasses, s.careerEntries, s.careerSections].map((t) => db.select({ id: t.id }).from(t).where(eq(t.playerId, id))))).map((r) => r.length);
    expect((await runRetention(db)).leftovers).toBe(3);
    expect(await left(gone)).toEqual([0, 0, 0]);
    expect(await left(stays)).toEqual([1, 1, 1]);
    await db.delete(s.players).where(inArray(s.players.id, [gone, stays]));
  });

  it("#446: Notizen zu Teamwechseln früher anonymisierter Athleten gehen, in jedem Verein und auch bei ausgeschaltetem Modul; sonst ändert sich nichts", async () => {
    const coach = (await userBy("trainer@dummy.test")).id;
    const [foreign] = await db.select().from(s.clubs).where(ne(s.clubs.id, ids.clubId));
    const [season] = await db.insert(s.seasons).values({ clubId: foreign!.id, name: "Reste", startDate: "2026-08-01", endDate: "2027-04-30" }).returning();
    const foreignTeams = await db.insert(s.teams).values(["Alt 1", "Alt 2"].map((name) => ({ clubId: foreign!.id, seasonId: season!.id, name, ageGroup: "U11" }))).returning();
    await db.insert(s.clubModules).values({ clubId: foreign!.id, moduleId: "transfers", enabled: false });
    const day = daysAgo(40), players: string[] = [];
    const mk = async (clubId: string, teams: [string, string], anonymizedAt: Date | null) => {
      const [p] = await db.insert(s.players).values({ clubId, firstName: anonymizedAt ? "Gelöscht" : "Aktiv", lastName: "", birthDate: "2014-01-01", anonymizedAt }).returning();
      players.push(p!.id);
      await db.insert(s.teamMemberships).values({ playerId: p!.id, teamId: teams[1], validFrom: day, validTo: daysAgo(5) });
      const row = { playerId: p!.id, fromTeamId: teams[0], toTeamId: teams[1], requestedBy: coach, decidedBy: coach, decidedAt: day, effectiveAt: day, createdAt: day };
      await db.insert(s.transferRequests).values([
        { ...row, status: "approved", note: "Kim Muster passt gut ins Team" },
        { ...row, status: "rejected", note: "Kim Muster soll warten · Durch Saisonwechsel erledigt" },
        { ...row, status: "rejected", note: "Durch Löschung erledigt" },
        { ...row, status: "approved", note: null },
      ]);
      return p!.id;
    };
    const own: [string, string] = [ids.u11, ids.u13], other: [string, string] = [foreignTeams[0]!.id, foreignTeams[1]!.id];
    const gone = [await mk(ids.clubId, own, daysAgo(10)), await mk(foreign!.id, other, daysAgo(10))];
    await mk(ids.clubId, own, null); await mk(foreign!.id, other, null);
    const state = async () => ({
      requests: await db.select().from(s.transferRequests).where(inArray(s.transferRequests.playerId, players)).orderBy(s.transferRequests.id),
      memberships: await db.select().from(s.teamMemberships).where(inArray(s.teamMemberships.playerId, players)).orderBy(s.teamMemberships.id),
      people: await db.select().from(s.players).where(inArray(s.players.id, players)).orderBy(s.players.id),
      log: (await db.select({ id: s.auditLog.id }).from(s.auditLog)).length,
    });
    const before = await state();
    const first = await runRetention(db);
    const after = await state();
    expect(after).toEqual({ ...before, requests: before.requests.map((r) => (gone.includes(r.playerId) && r.note !== "Durch Löschung erledigt" ? { ...r, note: null } : r)) });
    expect(first.transferNotes).toBe(4);
    expect((await runRetention(db)).transferNotes).toBe(0); // zweiter Lauf, auch ein Bestand ohne betroffene Zeilen
    expect(await state()).toEqual(after);
    await db.delete(s.transferRequests).where(inArray(s.transferRequests.playerId, players));
    await db.delete(s.teamMemberships).where(inArray(s.teamMemberships.playerId, players));
    await db.delete(s.players).where(inArray(s.players.id, players));
    await db.delete(s.teams).where(inArray(s.teams.id, other));
    await db.delete(s.seasons).where(eq(s.seasons.id, season!.id));
  });

  it("Audit-Log: normale Einträge nach 365 Tagen weg, Nachweise bis Ende des 3. Folgejahres", async () => {
    const { clubId } = ids;
    const now = new Date();
    const old = daysAgo(AUDIT_RETENTION_DAYS + 5);
    const inside = new Date(Math.max(proofCutoff(now).getTime() + DAY, old.getTime() - DAY)); // vor 365 Tagen, aber im Nachweiszeitraum
    const before = new Date(proofCutoff(now).getTime() - DAY);
    const rows = await db.insert(s.auditLog).values([
      { clubId, action: "event:update", subject: { t: "alt" }, at: old },
      { clubId, action: "event:update", subject: { t: "neu" }, at: daysAgo(10) },
      { clubId, action: "privacy:erase", subject: { t: "nachweis" }, at: inside },
      { clubId, action: "account:delete", subject: { t: "zu-alt" }, at: before },
    ]).returning({ id: s.auditLog.id, subject: s.auditLog.subject });
    await runRetention(db, now);
    const left = (await db.select({ subject: s.auditLog.subject }).from(s.auditLog)).map((r) => (r.subject as { t?: string }).t);
    expect(left).not.toContain("alt");
    expect(left).toContain("neu");
    expect(left).toContain("nachweis");
    expect(left).not.toContain("zu-alt");
    expect(rows).toHaveLength(4);
  });

  it("widerrufene Einwilligungen bleiben bis Ende des 3. Folgejahres, erteilte immer", async () => {
    const [p] = await db.select().from(s.players).limit(1);
    const before = new Date(proofCutoff(new Date()).getTime() - DAY);
    const [gone] = await db.insert(s.consents).values({ playerId: p!.id, purpose: "alt", grantedAt: before, revokedAt: before }).returning();
    const [kept] = await db.insert(s.consents).values({ playerId: p!.id, purpose: "neu", grantedAt: daysAgo(900), revokedAt: daysAgo(30) }).returning();
    const [active] = await db.insert(s.consents).values({ playerId: p!.id, purpose: "aktiv", grantedAt: before }).returning();
    await runRetention(db);
    const left = (await db.select({ id: s.consents.id }).from(s.consents)).map((r) => r.id);
    expect(left).not.toContain(gone!.id);
    expect(left).toContain(kept!.id);
    expect(left).toContain(active!.id);
  });

  it("Ausfallmeldungen: 30 Tage nach dem Ende gelöscht, laufende bleiben", async () => {
    const [p, q, r] = await db.select().from(s.players).limit(3);
    const admin = await userBy("admin@dummy.test");
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const [ended] = await db.insert(s.availabilityNotices).values({ playerId: p!.id, untilDate: iso(daysAgo(45)), createdBy: admin.id }).returning();
    const [cleared] = await db.insert(s.availabilityNotices).values({ playerId: r!.id, untilDate: iso(daysAgo(-10)), createdBy: admin.id, clearedAt: daysAgo(40) }).returning();
    const [recent] = await db.insert(s.availabilityNotices).values({ playerId: q!.id, untilDate: iso(daysAgo(5)), createdBy: admin.id }).returning();
    await runRetention(db);
    const left = (await db.select({ id: s.availabilityNotices.id }).from(s.availabilityNotices)).map((r) => r.id);
    expect(left).not.toContain(ended!.id);
    expect(left).not.toContain(cleared!.id);
    expect(left).toContain(recent!.id);
  });

  it("Austritt: Konto wird archiviert, /me nennt das Datum, nach 365 Tagen deaktiviert (anonymisiert, Nachweis im Verein)", async () => {
    const maria = await userBy("manager@dummy.test");
    const adminAgent = await login("admin@dummy.test");
    await adminAgent.post(`/admin/users/${maria.id}/remove`).set("Origin", ORIGIN).expect(201);
    const r1 = await runRetention(db);
    expect(r1.archived).toBe(1);
    const archivedAt = (await userBy("manager@dummy.test")).archivedAt!;
    expect(archivedAt).toBeInstanceOf(Date);

    const me = await (await login("manager@dummy.test")).get("/me").expect(200);
    expect(me.body.clubs).toEqual([]);
    expect(new Date(me.body.user.deactivateAt).getTime()).toBe(archivedAt.getTime() + ACCOUNT_ARCHIVE_DAYS * DAY);

    // Noch nicht fällig: nichts passiert.
    expect((await runRetention(db)).deactivated).toBe(0);
    await db.update(s.users).set({ archivedAt: daysAgo(ACCOUNT_ARCHIVE_DAYS + 1) }).where(eq(s.users.id, maria.id));
    const r2 = await runRetention(db);
    expect(r2.deactivated).toBe(1);
    const [after] = await db.select().from(s.users).where(eq(s.users.id, maria.id));
    expect(after!.name).toBe("Gelöschtes Konto");
    expect(after!.email).toBe(`deleted+${maria.id}@invalid`);
    expect(after!.archivedAt).toBeNull();
    expect(await db.select().from(s.accounts).where(eq(s.accounts.userId, maria.id))).toHaveLength(0);
    const proof = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "account:deactivate"), eq(s.auditLog.clubId, ids.clubId)));
    expect(proof.map((p) => (p.subject as { userId: string }).userId)).toContain(maria.id);
    await request(app.getHttpServer()).post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email: "manager@dummy.test", password: "dummy-passwort" }).expect(401);
    // Anonymisierte Konten werden nicht erneut archiviert.
    expect((await runRetention(db)).archived).toBe(0);
  });

  it("Rückkehr: neue Einladung beendet das Archiv", async () => {
    const tom = await userBy("trainer@dummy.test");
    const adminAgent = await login("admin@dummy.test");
    await adminAgent.post(`/admin/users/${tom.id}/remove`).set("Origin", ORIGIN).expect(201);
    expect((await runRetention(db)).archived).toBe(1);
    await db.insert(s.clubRoles).values({ userId: tom.id, clubId: ids.clubId, role: "squad_manager" }).onConflictDoNothing();
    const r = await runRetention(db);
    expect(r.unarchived).toBe(1);
    expect((await userBy("trainer@dummy.test")).archivedAt).toBeNull();
  });

  // Regression: ISSUE-002 — eine abgelaufene, nie angenommene Einladung hielt das Konto für immer aus dem Archiv
  // Found by /qa on 2026-12-16
  // Report: openhockey/qa-16-12-pilotstart/QA-Pilotstart.md (Projektdateien)
  it("abgelaufene Einladung hält das Archiv nicht auf, eine laufende schon", async () => {
    const petra = await userBy("eltern@dummy.test");
    const adminAgent = await login("admin@dummy.test");
    await adminAgent.post(`/admin/users/${petra.id}/remove`).set("Origin", ORIGIN).expect(201);
    expect((await runRetention(db)).archived).toBe(1);
    const [inv] = await db.insert(s.clubInvitations).values({ clubId: ids.clubId, userId: petra.id, email: petra.email, name: petra.name,
      grants: {}, tokenHash: `qa-${petra.id}`, expiresAt: new Date(Date.now() + 7 * DAY) }).returning();
    expect((await runRetention(db)).unarchived).toBe(1);
    await db.update(s.clubInvitations).set({ expiresAt: daysAgo(1) }).where(eq(s.clubInvitations.id, inv!.id));
    expect((await runRetention(db)).archived).toBe(1);
    await db.update(s.users).set({ archivedAt: daysAgo(ACCOUNT_ARCHIVE_DAYS + 1) }).where(eq(s.users.id, petra.id));
    expect((await runRetention(db)).deactivated).toBe(1);
    expect((await userBy(`deleted+${petra.id}@invalid`)).name).toBe("Gelöschtes Konto");
  });
});
