import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import type { AdminAuditEntry } from "@openhockey/shared";
import { appModule } from "./app.module";
import { resendAdminInvite } from "./club-create";
import { loadConfig } from "./config";
import { anonymizePlayer } from "./privacy.controller";
import { hashToken } from "./secret-token";
import { setupApp } from "./setup";

/** Verwaltung des Vereins (docs/Verwaltung-Plan.md): Übersicht, Protokoll, Person, Untermodule. */
const DB = "openhockey_admin_center_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let clubId: string;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
/** Jeder Eintrag mindestens eine Millisekunde nach dem vorigen; bei gleicher Zeit entschiede sonst die zufällige ID über die Reihenfolge. */
let lastAt = 0;
const tick = () => new Date((lastAt = Math.max(lastAt + 1, Date.now())));
const log = (action: string, subject: object, at = tick(), actorId: string | null = null) => db.insert(s.auditLog).values({ clubId, actorId, action, subject, at });

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  await seedDummy(db);
  clubId = (await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, await userId("admin@dummy.test"))))[0]!.clubId;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("Verwaltung", () => {
  it("nur Admins des eigenen Vereins", async () => {
    const parent = await userId("eltern@dummy.test");
    for (const email of ["eltern@dummy.test", "trainer@dummy.test", "kader@dummy.test"]) {
      const who = await login(email);
      for (const path of ["/admin/status", "/admin/audit", "/admin/audit/export", `/admin/users/${parent}`]) await who.get(path).expect(403);
    }
    const foreign = (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.name, "Admin Fremdverein")))[0]!.id;
    await (await login("admin@dummy.test")).get(`/admin/users/${foreign}`).expect(404);
  });

  it("Protokoll: nur Verwaltungsvorgänge, aufgelöste Namen, anonymisierte Spieler namenlos", async () => {
    const admin = await login("admin@dummy.test");
    const actor = await userId("admin@dummy.test"), person = await userId("trainer@dummy.test");
    const [a, b] = await db.select().from(s.players).where(eq(s.players.clubId, clubId));
    await db.update(s.players).set({ anonymizedAt: new Date() }).where(eq(s.players.id, b!.id));
    for (const hidden of ["rsvp:answer", "health:record", "consent:answer", "privacy:export", "wellness:view"]) await log(hidden, { playerId: a!.id });
    await log("privacy:request", { playerId: a!.id, repeat: true });
    await log("player:manage", { op: "update", playerId: a!.id, geheim: "Inhalt" }, undefined, actor);
    await log("privacy:erase", { playerId: b!.id });
    await log("role:manage", { op: "club-role:add", userId: person, role: "admin" }, undefined, actor);
    const r = await admin.get("/admin/audit").expect(200);
    const e = r.body.entries as AdminAuditEntry[];
    expect(e.map((x) => x.action)).toEqual(["role:manage", "privacy:erase", "player:manage"]);
    expect(e[0]).toMatchObject({ op: "club-role:add", role: "admin", person: { id: person } });
    expect(e[0]!.actor).toBeTruthy();
    expect(e[1]).toMatchObject({ player: null, actor: null });
    expect(e[2]!.player).toBe(`${a!.firstName} ${a!.lastName}`);
    expect(JSON.stringify(r.body)).not.toContain("geheim");
    expect((await admin.get("/admin/audit?category=people").expect(200)).body.entries).toHaveLength(1);
    await admin.get("/admin/audit?category=health").expect(400);
    // Was eine andere Person im fremden Verein tut, bleibt dort.
    const other = (await db.select().from(s.users).where(eq(s.users.name, "Admin Fremdverein")))[0]!;
    expect((await (await login(other.email)).get("/admin/audit").expect(200)).body.entries).toEqual([]);
    // Seite der Person: nur Änderungen an ihr, auch aus Sammelaktionen.
    await log("role:manage", { op: "bulk:club-role:remove", role: "admin", userIds: [person, actor] });
    const p = (await admin.get(`/admin/users/${person}`).expect(200)).body;
    expect(p.person.id).toBe(person);
    expect(p.changes.map((x: AdminAuditEntry) => [x.op, x.count])).toEqual([["bulk:club-role:remove", 2], ["club-role:add", null]]);
    expect(p.teams.length).toBeGreaterThan(0);
  });

  it("Protokoll blättert lückenlos, auch wenn Einträge in derselben Millisekunde liegen; Datei mit allem", async () => {
    const admin = await login("admin@dummy.test");
    await db.execute(`insert into audit_log (club_id, action, subject, at) select '${clubId}', 'season:manage', jsonb_build_object('op', 'x' || i), '2026-06-01 10:00:00.123+00'::timestamptz + (i % 4) * interval '1 microsecond' from generate_series(1, 25) i`);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r: { body: { entries: AdminAuditEntry[]; nextCursor: string | null } } = await admin.get("/admin/audit").query({ category: "teams", limit: 7, ...(cursor && { cursor }) }).expect(200);
      seen.push(...r.body.entries.map((x) => x.id)); cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(26);
    expect(new Set(seen).size).toBe(26);
    await admin.get("/admin/audit?cursor=quatsch").expect(400);

    const csv = (await admin.get("/admin/audit/export?category=teams").expect(200).expect("Content-Type", /text\/csv/)).text.trim().split("\r\n");
    expect(csv).toHaveLength(27);
    // Der Abruf steht selbst im Protokoll.
    expect((await admin.get("/admin/audit?category=privacy&limit=1").expect(200)).body.entries[0].action).toBe("audit:export");
  });

  it("Übersicht zählt, was zu tun ist", async () => {
    const admin = await login("admin@dummy.test");
    const before = (await admin.get("/admin/status").expect(200)).body;
    expect(before.privacy).toMatchObject({ auditDays: 365, auditProofYears: 3 });
    const [player] = await db.select().from(s.players).where(eq(s.players.firstName, "Greta"));
    await log("privacy:request", { playerId: player!.id });
    const invited = await userId("trainer@dummy.test");
    await db.insert(s.clubInvitations).values({ clubId, userId: invited, email: "x@dummy.test", name: "X", grants: {}, tokenHash: "x", expiresAt: new Date(0) });
    await db.insert(s.notifications).values({ clubId, userId: invited, kind: "invite_notice", payload: {}, channel: "email", status: "failed" });
    const now = (await admin.get("/admin/status").expect(200)).body;
    for (const k of ["erasureRequests", "expiredInvitations", "failedMails"]) expect(now.todo[k] - before.todo[k], k).toBe(1);
    expect(now.todo.singleAdmin).toBe(1);
    expect(now.privacy).toMatchObject({ admins: 1, adminsWithoutTwoFactor: 1, twoFactorRequired: false, sensitiveModules: [] });
    // Abgelehnt: kein offener Antrag mehr.
    await log("privacy:erase", { op: "decline", playerId: player!.id }, new Date(Date.now() + 1000));
    expect((await admin.get("/admin/status").expect(200)).body.todo.erasureRequests).toBe(before.todo.erasureRequests);
  });

  it("Untermodul: steht bei seinem Hauptmodul und lässt sich nur mit ihm einschalten", async () => {
    const admin = await login("admin@dummy.test");
    const put = (id: string, enabled: boolean) => admin.put(`/club/modules/${id}`).set("Origin", ORIGIN).send({ enabled });
    const list = (await admin.get("/club/modules").expect(200)).body.modules as { id: string; parent: string | null; area: string }[];
    expect(list.find((m) => m.id === "video")).toMatchObject({ parent: "games", area: "sport" });
    await put("games", false).expect(200);
    expect((await put("video", true).expect(409)).body.message).toContain("Spiele und Statistik");
    await put("games", true).expect(200);
    await put("video", true).expect(200);
    expect((await put("games", false).expect(409)).body.message).toContain("Video");
    await put("video", false).expect(200);
  });

  it("Einladungen nennen den eingetragenen Namen", async () => {
    const admin = await login("admin@dummy.test");
    const other = (await db.select().from(s.users).where(eq(s.users.name, "Admin Fremdverein")))[0]!;
    const grants = { staff: [], parentOfPlayerIds: [], clubRole: "admin" };
    for (const [email, name] of [[other.email, "Kim Bekannt"], ["neu@dummy.test", "Kim Neu"]]) await admin.post("/admin/users").set("Origin", ORIGIN).send({ email, name, ...grants }).expect(201);
    const people = async () => (await admin.get("/admin/audit?category=people").expect(200)).body.entries as AdminAuditEntry[];
    expect((await people()).slice(0, 2).map((x) => [x.action, x.person])).toEqual([["user:invite", { id: null, name: "Kim Neu" }], ["user:invite", { id: null, name: "Kim Bekannt" }]]);

    // Ablehnen.
    const token = "einladung-fremdverein";
    await db.update(s.clubInvitations).set({ tokenHash: hashToken(token) }).where(eq(s.clubInvitations.userId, other.id));
    await (await login(other.email)).post("/invitations/decline").set("Origin", ORIGIN).send({ token }).expect(201);
    expect((await people())[0]).toMatchObject({ action: "invitation:decline", actor: "Kim Bekannt", person: null });

    // Einträge von vor dieser Änderung und Einladungen des Betreibers an ein bestehendes Konto.
    await log("user:invite", { email: other.email, userId: other.id, pendingConfirmation: true });
    await log("invitation:decline", { invitationId: other.id }, undefined, other.id);
    await log("club:resend_admin_invite", { adminUserId: other.id, mail: "invite_existing" });
    await log("club:create", { adminUserId: other.id, newAccount: false });
    expect((await people()).slice(0, 3).map((x) => [x.actor, x.person?.name ?? null])).toEqual([[null, null], [null, null], [null, other.email]]);
    expect((await admin.get("/admin/audit?category=club&limit=1").expect(200)).body.entries[0]).toMatchObject({ action: "club:create", person: null });
    const csv = (await admin.get("/admin/audit/export").expect(200)).text;
    expect(csv).toContain("Kim Bekannt");
    expect(csv).not.toContain(other.name);

    // Einladung durch den Betreiber.
    await resendAdminInvite(db, { adminEmail: other.email, clubId });
    expect((await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, other.id)))[0]!.name).toBe(other.email);

    // Anonymisieren entfernt den eingetragenen Namen eines Spielers.
    const [player] = await db.select().from(s.players).where(eq(s.players.firstName, "Greta"));
    await log("user:invite", { email: "greta@dummy.test", name: "Greta Eingetragen", playerSelfId: player!.id });
    expect((await people())[0]!.person?.name).toBe("Greta Eingetragen");
    await db.transaction((tx) => anonymizePlayer(tx, player!.id, null));
    expect((await people())[0]).toMatchObject({ action: "user:invite", person: null });
  });
});
