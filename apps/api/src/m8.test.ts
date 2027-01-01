import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { APP_COMMIT, APP_VERSION, gitCommit, HealthController } from "./app.controller";
import { CliError, createClub, main, resendAdminInvite } from "./club-create";
import { DEFAULT_SOURCE_URL, loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { NotificationWorker, WORKER_STALE_MS } from "./notifications";

const DB = "openhockey_m8_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "get", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const clubsNamed = (name: string) => db.select().from(s.clubs).where(eq(s.clubs.name, name));
const userByEmail = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0];
const pendingMails = (userId: string, kind: string) => db.select().from(s.notifications)
  .where(and(eq(s.notifications.userId, userId), eq(s.notifications.kind, kind), eq(s.notifications.status, "pending")));

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", IMPRINT_URL: "https://verein.example/impressum" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  worker = app.get(NotificationWorker);
});
afterAll(() => app?.close());

describe("M8 club:create", () => {
  it("legt Verein, Einstellungen, Admin, Einladung und Audit-Eintrag an; die Mail führt zum Passwort", async () => {
    const r = await createClub(db, { name: "  EC Musterstadt ", adminEmail: "Chefin@Musterstadt.example", adminName: "Clara Chefin", timezone: "Europe/Vienna" });
    expect(r.newAccount).toBe(true);
    const [club] = await clubsNamed("EC Musterstadt");
    expect(club).toMatchObject({ id: r.clubId, timezone: "Europe/Vienna" });
    expect(await db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, r.clubId))).toHaveLength(1);
    const user = await userByEmail("chefin@musterstadt.example");
    expect(user?.id).toBe(r.adminUserId);
    expect(await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, r.clubId), eq(s.clubRoles.userId, user!.id)))).toMatchObject([{ role: "admin" }]);
    expect(await pendingMails(user!.id, "invite_new")).toHaveLength(1);
    const [audit] = await db.select().from(s.auditLog).where(and(eq(s.auditLog.clubId, r.clubId), eq(s.auditLog.action, "club:create")));
    expect(audit).toMatchObject({ actorId: null, subject: { name: "EC Musterstadt", adminUserId: user!.id, newAccount: true } });

    outbox.length = 0;
    await worker.runOnce();
    const mail = outbox.find((m) => m.to === "chefin@musterstadt.example");
    expect(mail?.subject).toBe("OpenHockey: Einladung zu EC Musterstadt");
    expect(mail?.text).toMatch(/reset-password\//);
  });

  it("gleicher Name (auch anders geschrieben) bricht ohne --force ab und schreibt nichts", async () => {
    const before = (await db.select().from(s.clubs)).length;
    await expect(createClub(db, { name: "ec musterstadt", adminEmail: "zwei@musterstadt.example", adminName: "Zwei" })).rejects.toThrow(/schon einen Verein/);
    expect((await db.select().from(s.clubs)).length).toBe(before);
    expect(await userByEmail("zwei@musterstadt.example")).toBeUndefined();
    const forced = await createClub(db, { name: "EC Musterstadt", adminEmail: "zwei@musterstadt.example", adminName: "Zwei", force: true });
    expect((await db.select().from(s.clubs)).length).toBe(before + 1);
    expect(forced.newAccount).toBe(true);
  });

  it("bestehendes Konto bekommt eine Einladung zum Bestätigen statt eines zweiten Kontos", async () => {
    const r = await createClub(db, { name: "SC Zweitverein", adminEmail: "admin@dummy.test", adminName: "Egal" });
    expect(r.newAccount).toBe(false);
    expect((await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"))).length).toBe(1);
    const [inv] = await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.clubId, r.clubId));
    expect(inv).toMatchObject({ invitedBy: null, grants: { clubRole: "admin" } });
    expect(await pendingMails(r.adminUserId, "invite_existing")).toHaveLength(1);
    // Rolle gilt erst nach Bestätigung
    expect(await db.select().from(s.clubRoles).where(eq(s.clubRoles.clubId, r.clubId))).toHaveLength(0);
  });

  it("ungültige Zeitzone, E-Mail oder leerer Name brechen ab", async () => {
    await expect(createClub(db, { name: "X", adminEmail: "x@x.example", adminName: "X", timezone: "Mars/Olympus" })).rejects.toThrow(CliError);
    await expect(createClub(db, { name: "X", adminEmail: "keine-mail", adminName: "X" })).rejects.toThrow(/email/);
    await expect(createClub(db, { name: "   ", adminEmail: "x@x.example", adminName: "X" })).rejects.toThrow(/Vereinsname/);
    expect(await clubsNamed("X")).toHaveLength(0);
  });

  it("läuft auch mit NODE_ENV=production (anders als der Seed) und warnt ohne SMTP_URL", async () => {
    const lines: string[] = [];
    const code = await main(["--name", "HC Produktion", "--admin-email", "prod@hc.example", "--admin-name", "Paula Prod"], { DATABASE_URL: URL, NODE_ENV: "production" }, (l) => lines.push(l));
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/Warnung: SMTP_URL/);
    expect(lines.join("\n")).toMatch(/Verein angelegt: HC Produktion \(ID [0-9a-f-]{36}\)/);
    expect(await clubsNamed("HC Produktion")).toHaveLength(1);
  });

  it("main: fehlende Angaben und unbekannte Schalter geben Exit-Code 2, doppelter Name 1", async () => {
    const env = { DATABASE_URL: URL, SMTP_URL: "smtp://m:25" };
    const quiet = () => {};
    expect(await main(["--name", "Y"], env, quiet)).toBe(2);
    expect(await main(["--gibtsnicht"], env, quiet)).toBe(2);
    expect(await main(["--name", "HC Produktion", "--admin-email", "p2@hc.example", "--admin-name", "P"], env, quiet)).toBe(1);
  });

  it("--resend: Konto ohne Passwort bekommt eine neue Mail zum Passwort-Setzen", async () => {
    const [club] = await clubsNamed("HC Produktion");
    const user = (await userByEmail("prod@hc.example"))!;
    await db.update(s.notifications).set({ status: "failed" }).where(eq(s.notifications.userId, user.id));
    const r = await resendAdminInvite(db, { adminEmail: "PROD@hc.example", clubId: club!.id });
    expect(r).toEqual({ clubId: club!.id, mail: "invite_new" });
    expect(await pendingMails(user.id, "invite_new")).toHaveLength(1);
    expect(await db.select().from(s.auditLog).where(and(eq(s.auditLog.clubId, club!.id), eq(s.auditLog.action, "club:resend_admin_invite")))).toHaveLength(1);
  });

  it("--resend: Admin mit Passwort bekommt nichts, mehrere Vereine ohne --club-id brechen ab", async () => {
    const [club] = await clubsNamed("HC Produktion");
    const user = (await userByEmail("prod@hc.example"))!;
    await db.insert(s.accounts).values({ userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
    expect(await resendAdminInvite(db, { adminEmail: "prod@hc.example", clubId: club!.id })).toEqual({ clubId: club!.id, mail: "none" });
    await expect(resendAdminInvite(db, { adminEmail: "prod@hc.example" })).rejects.toThrow(/--club-id/);
    await expect(resendAdminInvite(db, { adminEmail: "prod@hc.example", clubId: "00000000-0000-0000-0000-000000000000" })).rejects.toThrow(/nicht gefunden/);
    await expect(resendAdminInvite(db, { adminEmail: "prod@hc.example", clubId: "kein-uuid" })).rejects.toThrow(CliError);
  });

  // QA 14.12. ISSUE-003: Ein Tippfehler in der E-Mail legte beim Neu-Schicken still einen zweiten Admin "Admin" an.
  it("--resend: unbekannte E-Mail ohne --admin-name legt nichts an, mit --admin-name einen neuen Admin", async () => {
    const [club] = await clubsNamed("HC Produktion");
    await expect(resendAdminInvite(db, { adminEmail: "tippfehler@hc.example", clubId: club!.id })).rejects.toThrow(/--admin-name/);
    expect(await userByEmail("tippfehler@hc.example")).toBeUndefined();
    const lines: string[] = [];
    expect(await main(["--resend", "--club-id", club!.id, "--admin-email", "neu@hc.example", "--admin-name", "Nina Neu"], { DATABASE_URL: URL, SMTP_URL: "smtp://m:25" }, (l) => lines.push(l))).toBe(0);
    expect(lines.join("\n")).toMatch(/neuer Admin/i);
    expect((await userByEmail("neu@hc.example"))?.name).toBe("Nina Neu");
  });

  // QA 14.12. ISSUE-002: Nach --resend gab es zwei gültige Links. Wer das Passwort mit dem neuen setzte, konnte es mit dem
  // alten (bis 7 Tage) still wieder ändern. Ein gesetztes Passwort macht alle übrigen Links ungültig und meldet andere Sitzungen ab.
  it("Passwort setzen macht ältere Einladungs-Links ungültig und meldet andere Sitzungen ab", async () => {
    const r = await createClub(db, { name: "HC Zwei Links", adminEmail: "zwei-links@hc.example", adminName: "Zora Zwei" });
    await resendAdminInvite(db, { adminEmail: "zwei-links@hc.example", clubId: r.clubId });
    outbox.length = 0;
    await worker.runOnce();
    const tokens = outbox.filter((m) => m.to === "zwei-links@hc.example").map((m) => /reset-password\/([^?\s]+)/.exec(m.text)![1]!);
    expect(tokens).toHaveLength(2);
    const agent = request.agent(app.getHttpServer());
    await send(agent, "post", "/api/auth/reset-password", { token: tokens[1], newPassword: "erstes-passwort-123" }).expect(200);
    await send(agent, "post", "/api/auth/reset-password", { token: tokens[0], newPassword: "zweites-passwort-123" }).expect(400);
    const session = await login("zwei-links@hc.example", "erstes-passwort-123");
    await session.get("/me").expect(200);
    await send(agent, "post", "/api/auth/request-password-reset", { email: "zwei-links@hc.example", redirectTo: `${ORIGIN}/reset` }).expect(200);
    const resetMail = outbox.filter((m) => m.to === "zwei-links@hc.example").at(-1)!;
    const resetToken = /reset-password\/([^?\s]+)/.exec(resetMail.text)![1]!;
    expect(tokens).not.toContain(resetToken);
    await send(agent, "post", "/api/auth/reset-password", { token: resetToken, newPassword: "drittes-passwort-123" }).expect(200);
    await session.get("/me").expect(401);
  });

  it("der neue Admin kann sich nach dem Passwort anmelden und verwaltet nur seinen Verein", async () => {
    const [club] = await clubsNamed("HC Produktion");
    const agent = await login("prod@hc.example");
    const me = (await agent.get("/me").set("x-club-id", club!.id).expect(200)).body;
    expect(me).toMatchObject({ activeClubId: club!.id, isAdmin: true, club: { name: "HC Produktion" } });
    expect(me.clubIds).toEqual([club!.id]);
  });
});

describe("M8 Health und Instanz", () => {
  it("/health ohne Anmeldung: 200 mit Version", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.body).toEqual({ status: "ok", version: APP_VERSION });
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("Worker-Takt älter als 60 s: 503 worker stale, danach wieder 200", async () => {
    worker.lastTickAt = Date.now() - WORKER_STALE_MS - 1000;
    const res = await request(app.getHttpServer()).get("/health").expect(503);
    expect(res.body).toEqual({ status: "error", checks: { db: "ok", worker: "stale" } });
    worker.lastTickAt = Date.now();
    await request(app.getHttpServer()).get("/health").expect(200);
    worker.lastTickAt = null;
  });

  it("Datenbank nicht erreichbar: 503 db fail, ohne Fehlertext", async () => {
    const { db: broken, pool } = createDb("postgres://oh:oh@127.0.0.1:1/nichts");
    const ctrl = new HealthController(broken, loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any), worker);
    let code = 200;
    const body = await ctrl.health({ status: (c: number) => { code = c; } });
    expect(code).toBe(503);
    expect(body).toEqual({ status: "error", checks: { db: "fail", worker: "ok" } });
    expect(JSON.stringify(body)).not.toMatch(/127\.0\.0\.1|ECONNREFUSED/);
    await pool.end();
  });

  it("/instance ohne Anmeldung: eingestellte Links, sonst null", async () => {
    const res = await request(app.getHttpServer()).get("/instance").expect(200);
    expect(res.body).toEqual({ imprintUrl: "https://verein.example/impressum", privacyUrl: null, sourceUrl: DEFAULT_SOURCE_URL, version: APP_VERSION, commit: APP_COMMIT });
  });

  it("SOURCE_URL: Standard ist das offizielle Repo, eigenes Repo nur mit https", () => {
    const base = { DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890" };
    expect(loadConfig({ ...base, SOURCE_URL: "" } as any).SOURCE_URL).toBe(DEFAULT_SOURCE_URL);
    expect(loadConfig({ ...base, SOURCE_URL: "https://git.verein.example/openhockey" } as any).SOURCE_URL).toBe("https://git.verein.example/openhockey");
    expect(() => loadConfig({ ...base, SOURCE_URL: "http://git.verein.example" } as any)).toThrow(/SOURCE_URL/);
  });

  it("Commit: GIT_COMMIT wird auf 7 Zeichen gekürzt, Unsinn ergibt null", () => {
    expect(gitCommit("1A9DD92abcdef0123")).toBe("1a9dd92");
    expect(gitCommit("kein-hash; rm -rf")).toBeNull();
    expect(gitCommit("abc")).toBeNull();
    expect(gitCommit("1a9dd92-dirty")).toBe("1a9dd92-dirty");
    expect(gitCommit("1a9dd92-dirty-x")).toBeNull();
    expect(APP_COMMIT === null || /^[0-9a-f]{7}(-dirty)?$/.test(APP_COMMIT)).toBe(true);
  });

  it("IMPRINT_URL und PRIVACY_URL nur mit https", () => {
    const base = { DATABASE_URL: URL, APP_SECRET: "x".repeat(20) };
    expect(loadConfig({ ...base, PRIVACY_URL: "" } as any).PRIVACY_URL).toBeUndefined();
    expect(() => loadConfig({ ...base, PRIVACY_URL: "http://verein.example/ds" } as any)).toThrow(/PRIVACY_URL/);
    expect(() => loadConfig({ ...base, IMPRINT_URL: "javascript:alert(1)" } as any)).toThrow(/IMPRINT_URL/);
  });
});

describe("M8 Hinweis fehlgeschlagene Mails", () => {
  it("zählt nur eigene, fehlgeschlagene E-Mails der letzten 7 Tage; nur für Admins", async () => {
    const admin = await login("admin@dummy.test");
    const before = (await admin.get("/admin/users").expect(200)).body.failedNotifications as number;
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "eltern@dummy.test"));
    const [other] = await db.select().from(s.clubs).where(eq(s.clubs.name, "Fremdverein (nur für Trennungstests)"));
    const old = new Date(Date.now() - 8 * 86400_000);
    await db.insert(s.notifications).values([
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: {}, status: "failed" },
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: {}, status: "failed", createdAt: old },
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", channel: "push", payload: {}, status: "failed" },
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: {}, status: "sent" },
      { clubId: other!.id, userId: u!.id, kind: "event_created", payload: {}, status: "failed" },
    ]);
    expect((await admin.get("/admin/users").expect(200)).body.failedNotifications).toBe(before + 1);
    const coach = await login("trainer@dummy.test");
    await coach.get("/admin/users").expect(403);
  });
});
