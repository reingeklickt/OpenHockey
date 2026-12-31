import "reflect-metadata";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ThrottlerStorage } from "@nestjs/throttler";
import { and, eq, like } from "drizzle-orm";
import { createDb, loadActorContext, mfaEnforced, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { main as mfaReset } from "./mfa-reset";
import { anonymizeAccount } from "./privacy.controller";
import { setupApp } from "./setup";
import { resetTwoFactor } from "./two-factor";

const DB = "openhockey_zweiter_faktor_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const PW = "dummy-passwort";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let auth: ReturnType<typeof appModule>["auth"];

/** Code nach RFC 6238 aus dem otpauth-Link, bewusst ohne die Bibliothek: so rechnet auch die App auf dem Handy. */
function totp(uri: string, at = Date.now()): string {
  const secret = new globalThis.URL(uri).searchParams.get("secret")!;
  const bits = [...secret.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", key).update(step).digest();
  return String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const wrong = (code: string) => String((Number(code) + 500_000) % 1_000_000).padStart(6, "0");

type Agent = ReturnType<typeof request.agent>;
const send = (agent: Agent, method: "post" | "put" | "patch" | "delete", path: string, body: object = {}) => agent[method](path).set("Origin", ORIGIN).send(body);
const signIn = (agent: Agent, email: string, password = PW) => send(agent, "post", "/api/auth/sign-in/email", { email, password });
const agent = () => request.agent(app.getHttpServer());
async function login(email: string) {
  const a = agent();
  await signIn(a, email).expect(200);
  return a;
}
async function setUp(a: Agent) {
  const { uri, backupCodes } = (await send(a, "post", "/me/two-factor/start", { password: PW }).expect(201)).body as { uri: string; backupCodes: string[] };
  await send(a, "post", "/me/two-factor/confirm", { code: totp(uri) }).expect(201);
  return { uri, backupCodes };
}
const userId = async (email: string) => (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email)))[0]!.id;
/** Grenzwerte je Konto zurücksetzen, damit ein Test nicht vom vorigen abhängt. */
const freshLimits = () => {
  const st = app.get(ThrottlerStorage) as unknown as { storage: Map<string, unknown>; hitExpirations: Map<string, unknown> };
  st.storage.clear(); st.hitExpirations.clear();
};
const modules = async (enabled: boolean) => {
  for (const moduleId of ["surveys", "wellness", "health"]) {
    await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId, enabled, changedAt: new Date() }).onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled } });
  }
};

beforeAll(async () => {
  process.env.MFA_ENFORCE = "1";
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`);
  await pg.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const m = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" }));
  auth = m.auth;
  const mod = await Test.createTestingModule({ imports: [m.module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(async () => { process.env.MFA_ENFORCE = "0"; await app?.close(); });

describe("Zweiter Faktor: einrichten und anmelden", () => {
  it("braucht das Passwort, wirkt erst nach dem ersten Code und beendet alle anderen Sitzungen", async () => {
    freshLimits();
    const a = await login("eltern1@dummy.test"), other = await login("eltern1@dummy.test");
    await send(a, "post", "/me/two-factor/start", { password: "falsch-falsch" }).expect(403);
    const { uri, backupCodes } = (await send(a, "post", "/me/two-factor/start", { password: PW }).expect(201)).body;
    expect(uri).toContain("otpauth://totp/OpenHockey");
    expect(backupCodes).toHaveLength(10);
    // Begonnen, aber nicht bestätigt: Die Anmeldung bleibt wie bisher.
    await login("eltern1@dummy.test");
    expect((await a.get("/me").expect(200)).body.mfa).toEqual({ enabled: false, required: false, missing: false });

    const code = totp(uri);
    await send(a, "post", "/me/two-factor/confirm", { code: wrong(code) }).expect(403);
    const before = (await db.select({ id: s.sessions.id }).from(s.sessions).where(eq(s.sessions.userId, await userId("eltern1@dummy.test")))).map((x) => x.id);
    const done = await send(a, "post", "/me/two-factor/confirm", { code: `${code.slice(0, 3)} ${code.slice(3)}` }).expect(201);
    expect(String(done.headers["set-cookie"])).toContain("session_token");
    expect((await a.get("/me").expect(200)).body.mfa.enabled).toBe(true);
    await other.get("/me").expect(401);
    const after = await db.select({ id: s.sessions.id }).from(s.sessions).where(eq(s.sessions.userId, await userId("eltern1@dummy.test")));
    expect(after).toHaveLength(1);
    expect(before).not.toContain(after[0]!.id);
    await send(a, "post", "/me/two-factor/start", { password: PW }).expect(409);
    await send(a, "post", "/me/two-factor/confirm", { code: totp(uri) }).expect(409);

    // Nichts davon liegt im Klartext in der Datenbank.
    const [row] = await db.select().from(s.twoFactors).where(eq(s.twoFactors.userId, await userId("eltern1@dummy.test")));
    expect(row!.backupCodes).not.toContain(backupCodes[0]);
    expect(await db.select().from(s.auditLog).where(eq(s.auditLog.action, "mfa:on"))).toHaveLength(1);
    expect(await db.select().from(s.notifications).where(eq(s.notifications.kind, "mfa_changed"))).toHaveLength(1);

    // Anmeldung: Passwort allein gibt keine Sitzung, erst der Code.
    const b = agent();
    const first = await signIn(b, "eltern1@dummy.test").expect(200);
    expect(first.body).toMatchObject({ twoFactorRedirect: true });
    await b.get("/me").expect(401);
    await send(b, "post", "/api/auth/two-factor/verify-totp", { code: wrong(totp(uri)) }).expect(401);
    await b.get("/me").expect(401);
    await send(b, "post", "/api/auth/two-factor/verify-totp", { code: totp(uri) }).expect(200);
    await b.get("/me").expect(200);

    // Ein Wiederherstellungscode gilt genau einmal.
    const c = agent();
    await signIn(c, "eltern1@dummy.test").expect(200);
    await send(c, "post", "/api/auth/two-factor/verify-backup-code", { code: backupCodes[0] }).expect(200);
    expect((await c.get("/me/two-factor").expect(200)).body).toEqual({ enabled: true, codesLeft: 9 });
    const d = agent();
    await signIn(d, "eltern1@dummy.test").expect(200);
    await send(d, "post", "/api/auth/two-factor/verify-backup-code", { code: backupCodes[0] }).expect(401);
  });

  it("ein vertrautes Gerät fragt nicht nach dem Code, nach einem neuen Passwort wieder", async () => {
    freshLimits();
    const email = "eltern@dummy.test";
    const { uri } = await setUp(await login(email));
    const a = agent();
    await signIn(a, email).expect(200);
    await send(a, "post", "/api/auth/two-factor/verify-totp", { code: totp(uri), trustDevice: true }).expect(200);
    await send(a, "post", "/api/auth/sign-out").expect(200);
    expect((await signIn(a, email).expect(200)).body.twoFactorRedirect).toBeUndefined();
    await a.get("/me").expect(200);

    const uid = await userId(email);
    const trusted = () => db.select().from(s.verifications).where(and(eq(s.verifications.value, uid), like(s.verifications.identifier, "trust-device-%")));
    expect(await trusted()).toHaveLength(1);
    const ctx = await auth.$context;
    await ctx.internalAdapter.createVerificationValue({ value: uid, identifier: "reset-password:neues-passwort", expiresAt: new Date(Date.now() + 60_000) });
    await send(a, "post", "/api/auth/reset-password", { token: "neues-passwort", newPassword: PW }).expect(200);
    expect(await trusted()).toHaveLength(0);
    expect((await signIn(a, email).expect(200)).body.twoFactorRedirect).toBe(true);
  });

  it("die Routen des Plugins sind zu, der zweite Schritt gilt nicht in einer laufenden Sitzung", async () => {
    freshLimits();
    const a = await login("trainer@dummy.test");
    for (const p of ["enable", "disable", "generate-backup-codes", "get-totp-uri", "send-otp", "verify-otp"]) await send(a, "post", `/api/auth/two-factor/${p}`, { password: PW }).expect(404);
    await send(a, "post", "/api/auth/two-factor/verify-totp", { code: "123456" }).expect(404);
    await send(a, "post", "/api/auth/two-factor/verify-backup-code", { code: "abcde-fghij" }).expect(404);
  });

  it("begrenzt das Raten: nach fünf Fehlern beginnt die Anmeldung neu, nach zehn ist das Konto eine Weile gesperrt", async () => {
    freshLimits();
    const email = "eltern@dummy.test";
    const [row] = await db.select({ id: s.twoFactors.id }).from(s.twoFactors).where(eq(s.twoFactors.userId, await userId(email)));
    for (let round = 0; round < 2; round++) {
      const a = agent();
      await signIn(a, email).expect(200);
      for (let i = 0; i < 5; i++) await send(a, "post", "/api/auth/two-factor/verify-backup-code", { code: "aaaaa-bbbbb" }).expect(401);
      await send(a, "post", "/api/auth/two-factor/verify-backup-code", { code: "aaaaa-bbbbb" }).expect((r) => expect([400, 429]).toContain(r.status));
    }
    const [locked] = await db.select().from(s.twoFactors).where(eq(s.twoFactors.id, row!.id));
    expect(locked!.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    await db.update(s.twoFactors).set({ lockedUntil: null, failedVerificationCount: 0 }).where(eq(s.twoFactors.id, row!.id));
  });

  it("abschalten und neue Codes nur mit Passwort und Code, begrenzt je Konto", async () => {
    freshLimits();
    const email = "eltern1@dummy.test", uid = await userId(email);
    await db.transaction((tx) => resetTwoFactor(tx, uid));
    const a = await login(email);
    const { uri, backupCodes } = await setUp(a);
    await send(a, "post", "/me/two-factor/codes", { password: PW, code: wrong(totp(uri)) }).expect(403);
    await send(a, "post", "/me/two-factor/codes", { password: "falsch-falsch", code: totp(uri) }).expect(403);
    const fresh = (await send(a, "post", "/me/two-factor/codes", { password: PW, code: totp(uri) }).expect(201)).body.backupCodes as string[];
    await send(a, "post", "/me/two-factor/disable", { password: PW }).expect(400);
    const typo = await send(a, "post", "/me/two-factor/disable", { password: PW, code: `${totp(uri)}1` }).expect(403); // eine Ziffer zu viel
    expect(typo.body.message).not.toContain("Wiederherstellungscode");
    const old = await send(a, "post", "/me/two-factor/disable", { password: PW, code: backupCodes[0] }).expect(403); // alte Codes gelten nicht mehr
    expect(old.body.message).toContain("Wiederherstellungscode"); // QA 27.12.: mit der Uhr des Handys hat das nichts zu tun
    await send(a, "post", "/me/two-factor/disable", { password: PW, code: fresh[0]!.replace("-", "") }).expect(201); // ohne Bindestrich abgetippt
    expect((await a.get("/me").expect(200)).body.mfa.enabled).toBe(false); // die eigene Sitzung bleibt
    expect(await db.select().from(s.twoFactors).where(eq(s.twoFactors.userId, uid))).toHaveLength(0);
    freshLimits();
    for (let i = 0; i < 5; i++) await send(a, "post", "/me/two-factor/start", { password: "falsch-falsch" }).expect(403);
    await send(a, "post", "/me/two-factor/start", { password: PW }).expect(429);
  });
});

describe("Zweiter Faktor: Pflicht mit sensiblen Bereichen", () => {
  afterAll(() => modules(false));

  it("MFA_ENFORCE=0 wirkt im Betrieb nicht", () => {
    expect(mfaEnforced({ MFA_ENFORCE: "0", NODE_ENV: "production" })).toBe(true);
    expect(mfaEnforced({ MFA_ENFORCE: "0", NODE_ENV: "development" })).toBe(false);
    expect(mfaEnforced({ NODE_ENV: "development" })).toBe(true);
  });

  it("ein sensibler Bereich lässt sich nur mit eigenem zweitem Faktor einschalten", async () => {
    freshLimits();
    const a = await login("admin@dummy.test");
    const list = (await a.get("/club/modules").expect(200)).body.modules;
    expect(list.find((m: { id: string }) => m.id === "wellness").needsTwoFactor).toBe(true);
    expect(list.find((m: { id: string }) => m.id === "games").needsTwoFactor).toBe(false);
    await send(a, "put", "/club/modules/surveys", { enabled: true }).expect(200);
    await send(a, "put", "/club/modules/wellness", { enabled: true }).expect(409);
    await setUp(a);
    await send(a, "put", "/club/modules/wellness", { enabled: true }).expect(200);
    await modules(true);
    expect((await a.get("/me").expect(200)).body).toMatchObject({ isAdmin: true, mfa: { enabled: true, required: true, missing: false } });
  });

  it("ohne zweiten Faktor ruhen nur Admin-Rolle und sensible Rechte", async () => {
    freshLimits();
    await modules(true);
    const coach = await login("trainer@dummy.test");
    const me = (await coach.get("/me").expect(200)).body;
    expect(me.mfa).toEqual({ enabled: false, required: true, missing: true });
    const team = me.teams.find((t: { id: string }) => t.id === ids.u11);
    expect(team).toMatchObject({ canCreateEvents: true, canManageGames: true, canViewWellness: false, canViewHealthStatus: false });
    const wellness = async () => (await coach.get(`/teams/${ids.u11}/wellness`).expect(200)).body.canView;
    expect(await wellness()).toBe(false);
    await setUp(coach);
    const now = (await coach.get("/me").expect(200)).body;
    expect(now.mfa.missing).toBe(false);
    expect(now.teams.find((t: { id: string }) => t.id === ids.u11).canViewWellness).toBe(true);
    expect(await wellness()).toBe(true);

    // Zweite Admin-Person ohne Faktor: keine Verwaltung.
    const uid = await userId("eltern1@dummy.test");
    await db.insert(s.clubRoles).values({ clubId: ids.clubId, userId: uid, role: "admin" });
    const half = await login("eltern1@dummy.test");
    const h = (await half.get("/me").expect(200)).body;
    expect(h).toMatchObject({ isAdmin: false, canManagePlayers: false, mfa: { missing: true } });
    expect(h.kids.length).toBeGreaterThan(0); // die eigenen Kinder bleiben
    await half.get("/admin/users").expect(403);
    // Das Kalender-Abo läuft ohne Anmeldung und bleibt, wie es war.
    expect((await loadActorContext(db, uid, ids.clubId, { ignoreMfa: true })).mfaMissing).toBe(false);
    await db.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, uid), eq(s.clubRoles.role, "admin")));
    // Familien ohne solche Rechte brauchen nichts.
    expect((await half.get("/me").expect(200)).body.mfa).toEqual({ enabled: false, required: false, missing: false });
  });
});

describe("Zweiter Faktor: zurücksetzen und löschen", () => {
  it("Admin setzt ihn nur bei Konten zurück, die allein zu diesem Verein gehören", async () => {
    freshLimits();
    await modules(false);
    const adminId = await userId("admin@dummy.test");
    await db.transaction((tx) => resetTwoFactor(tx, adminId));
    const admin = await login("admin@dummy.test");
    const uid = await userId("eltern1@dummy.test");
    const reset = (id: string) => send(admin, "post", `/admin/users/${id}/two-factor/reset`);
    await reset(uid).expect(409); // hat keinen
    await reset(adminId).expect(400);
    await reset(await userId("admin@fremd.test")).expect(404);
    const target = await login("eltern1@dummy.test");
    await setUp(target);
    expect((await admin.get("/admin/users").expect(200)).body.users.find((u: { id: string }) => u.id === uid).twoFactor).toBe(true);
    await db.insert(s.clubRoles).values({ clubId: ids.otherClubId, userId: uid, role: "squad_manager" });
    await reset(uid).expect(409);
    expect((await target.get("/me").expect(200)).body.mfa.enabled).toBe(true);
    await db.delete(s.clubRoles).where(and(eq(s.clubRoles.clubId, ids.otherClubId), eq(s.clubRoles.userId, uid)));
    await reset(uid).expect(201);
    await target.get("/me").expect(401);
    expect((await signIn(agent(), "eltern1@dummy.test").expect(200)).body.twoFactorRedirect).toBeUndefined();
    const log = await db.select().from(s.auditLog).where(and(eq(s.auditLog.actorId, adminId), eq(s.auditLog.action, "role:manage")));
    expect(log.map((x) => (x.subject as { op?: string }).op)).toContain("mfa:reset");
    // Trainer dürfen das nicht.
    const coachId = await userId("trainer@dummy.test");
    await db.transaction((tx) => resetTwoFactor(tx, coachId));
    await send(await login("trainer@dummy.test"), "post", `/admin/users/${uid}/two-factor/reset`).expect(403);
  });

  it("Server-Befehl setzt zurück, schreibt ins Audit-Log und meldet Fehler lesbar", async () => {
    freshLimits();
    const out: string[] = [];
    const run = (...argv: string[]) => mfaReset(argv, { DATABASE_URL: URL } as NodeJS.ProcessEnv, (l) => out.push(l));
    expect(await run()).toBe(2);
    expect(await run("niemand@dummy.test")).toBe(1);
    const a = await login("admin@dummy.test");
    await setUp(a);
    expect(await run("Admin@Dummy.test")).toBe(0);
    await a.get("/me").expect(401);
    expect(await run("admin@dummy.test")).toBe(1);
    const [row] = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "mfa:reset"));
    expect(row!.actorId).toBeNull();
  });

  it("Konto löschen entfernt Geheimnis und Kennzeichen", async () => {
    freshLimits();
    const uid = await userId("eltern@dummy.test");
    expect(await db.select().from(s.twoFactors).where(eq(s.twoFactors.userId, uid))).toHaveLength(1);
    await db.transaction((tx) => anonymizeAccount(tx, uid, new Date()));
    expect(await db.select().from(s.twoFactors).where(eq(s.twoFactors.userId, uid))).toHaveLength(0);
    expect((await db.select().from(s.users).where(eq(s.users.id, uid)))[0]!.twoFactorEnabled).toBe(false);
  });
});
