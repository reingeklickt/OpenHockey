import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, isNotNull } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_rollenwechsel_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const PW = "dummy-passwort";
const ENV = { DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" };
let app: INestApplication, off: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

type Agent = ReturnType<typeof request.agent>;
const post = (a: Agent, path: string, body: object = {}) => a.post(path).set("Origin", ORIGIN).send(body);
async function login(email: string, on = app) {
  const a = request.agent(on.getHttpServer());
  await post(a, "/api/auth/sign-in/email", { email, password: PW }).expect(200);
  return a;
}
const userId = async (email: string) => (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email)))[0]!.id;
const me = async (a: Agent) => (await a.get("/me").expect(200)).body;
const switched = async () => (await db.select({ id: s.sessions.id }).from(s.sessions).where(isNotNull(s.sessions.switchedFrom))).length;

async function start(env: Record<string, string>) {
  const m = appModule(loadConfig({ ...ENV, ...env }));
  const mod = await Test.createTestingModule({ imports: [m.module] }).compile();
  const a = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), m.auth, false, [ORIGIN]);
  await a.init();
  return a;
}

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`);
  await pg.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  app = await start({ TEST_ROLE_SWITCH: "1" });
  off = await start({});
});
afterAll(async () => { process.env.MFA_ENFORCE = "0"; await app?.close(); await off?.close(); });

describe("Rollenwechsel im Testsystem", () => {
  it("ohne TEST_ROLE_SWITCH gibt es nichts davon", async () => {
    const a = await login("admin@dummy.test", off);
    expect((await me(a)).roleSwitch).toBeNull();
    await a.get("/role-switch").expect(404);
    await post(a, "/role-switch", { userId: await userId("trainer@dummy.test") }).expect(404);
    await post(a, "/role-switch/end").expect(404);
    expect((await me(a)).user.email).toBe("admin@dummy.test");
  });

  it("nur Admins, auch über die Adressen von Better Auth geht nichts", async () => {
    const a = await login("trainer@dummy.test");
    expect((await me(a)).roleSwitch).toBeNull();
    await a.get("/role-switch").expect(404);
    await post(a, "/role-switch", { userId: await userId("admin@dummy.test") }).expect(404);
    await post(a, "/api/auth/open-switched-session", { userId: await userId("admin@dummy.test"), switchedFrom: "x" }).expect(404);
    expect((await me(a)).user.email).toBe("trainer@dummy.test");
    await request(app.getHttpServer()).get("/role-switch").expect(401);
  });

  it("Liste: Rollen mit Konten und Teams, ohne das eigene Konto und ohne fremde Vereine", async () => {
    const a = await login("admin@dummy.test");
    const { roles } = (await a.get("/role-switch").expect(200)).body as { roles: { key: string; people: { name: string; detail: string | null }[] }[] };
    expect(roles.map((r) => r.key)).toEqual(expect.arrayContaining(["squad_manager", "head_coach", "team_manager", "parent"]));
    expect(roles.find((r) => r.key === "head_coach")!.people).toEqual([expect.objectContaining({ name: "Tom Trainer", detail: "U11 A" })]);
    expect(roles.find((r) => r.key === "parent")!.people.find((p) => p.name.startsWith("Petra"))!.detail).toBe("U11 A, U13 A");
    expect(JSON.stringify(roles)).not.toContain("Alex Admin");
    expect(JSON.stringify(roles)).not.toContain("Fremdverein");
  });

  it("wechselt, wechselt weiter und zurück; die Rechte sind die des Kontos; jeder Wechsel steht im Audit-Log", async () => {
    const a = await login("admin@dummy.test");
    const coach = await userId("trainer@dummy.test"), parent = await userId("eltern@dummy.test"), admin = await userId("admin@dummy.test");
    await post(a, "/role-switch", { userId: coach }).expect(201);
    expect(await me(a)).toMatchObject({ user: { email: "trainer@dummy.test" }, isAdmin: false, roleSwitch: { self: "Alex Admin" } });
    await a.get("/admin/users").expect(403);
    await a.get("/role-switch").expect(200); // das Recht hängt an der Admin-Person
    await post(a, "/role-switch", { userId: parent }).expect(201);
    expect(await me(a)).toMatchObject({ user: { email: "eltern@dummy.test" }, roleSwitch: { self: "Alex Admin" } });
    expect(await switched()).toBe(1); // die Sitzung als Trainer ist beendet
    await post(a, "/role-switch/end").expect(201);
    expect(await me(a)).toMatchObject({ user: { email: "admin@dummy.test" }, isAdmin: true, roleSwitch: { self: null } });
    expect(await switched()).toBe(0);
    const log = await db.select({ subject: s.auditLog.subject }).from(s.auditLog).where(and(eq(s.auditLog.action, "test:role_switch"), eq(s.auditLog.actorId, admin), eq(s.auditLog.clubId, ids.clubId)));
    expect(log.map((x) => x.subject)).toEqual([{ userId: coach }, { userId: parent }]);
  });

  it("nicht in Konten, die auch zu einem Verein ohne eigenes Admin-Recht gehören", async () => {
    const a = await login("admin@dummy.test");
    await post(a, "/role-switch", { userId: await userId("admin@fremd.test") }).expect(404);
    const squad = await userId("kader@dummy.test");
    const [other] = await db.select({ clubId: s.clubRoles.clubId }).from(s.clubRoles).where(eq(s.clubRoles.userId, await userId("admin@fremd.test")));
    await db.insert(s.clubRoles).values({ userId: squad, clubId: other!.clubId, role: "squad_manager" });
    await post(a, "/role-switch", { userId: squad }).expect(404);
    await db.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, squad), eq(s.clubRoles.clubId, other!.clubId)));
    await post(a, "/role-switch", { userId: squad }).expect(201);
    // Kommt das Konto später in einen fremden Verein, endet der Wechsel, auch auf Wegen ohne gewählten Verein.
    await a.get("/me/export").expect(200);
    await db.insert(s.clubRoles).values({ userId: squad, clubId: other!.clubId, role: "squad_manager" });
    await a.get("/me/export").expect(401);
    await a.get("/me").set("x-club-id", ids.clubId).expect(401);
    await db.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, squad), eq(s.clubRoles.clubId, other!.clubId)));
  });

  it("verliert die Admin-Person ihr Recht oder endet ihre Sitzung, endet auch der Wechsel", async () => {
    const a = await login("admin@dummy.test");
    const admin = await userId("admin@dummy.test"), coach = await userId("trainer@dummy.test");
    await post(a, "/role-switch", { userId: coach }).expect(201);
    await db.delete(s.clubRoles).where(eq(s.clubRoles.userId, admin));
    await a.get("/me").expect(401);
    await post(a, "/role-switch", { userId: await userId("eltern@dummy.test") }).expect(401);
    await db.insert(s.clubRoles).values({ userId: admin, clubId: ids.clubId, role: "admin" });
    await db.delete(s.sessions).where(eq(s.sessions.userId, admin));
    await a.get("/me").expect(401);

    const b = await login("admin@dummy.test");
    await post(b, "/role-switch", { userId: coach }).expect(201);
    await db.update(s.sessions).set({ expiresAt: new Date(0) }).where(eq(s.sessions.userId, admin));
    await b.get("/me").expect(401);
    await post(b, "/role-switch/end").expect(401);
  });

  it("Schalter wieder aus: laufende Wechsel gelten nicht weiter", async () => {
    const a = await login("admin@dummy.test");
    const res = await post(a, "/role-switch", { userId: await userId("eltern@dummy.test") }).expect(201);
    const cookie = (res.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
    await request(app.getHttpServer()).get("/me").set("Cookie", cookie).expect(200);
    await request(off.getHttpServer()).get("/me").set("Cookie", cookie).expect(401);
  });

  it("zweiter Faktor der Admin-Person gilt im Testkonto mit, ohne ihn ruhen Rechte", async () => {
    process.env.MFA_ENFORCE = "1";
    for (const moduleId of ["surveys", "wellness"]) await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId, enabled: true, changedAt: new Date() });
    const admin = await userId("admin@dummy.test"), coach = await userId("trainer@dummy.test");
    const a = await login("admin@dummy.test");
    await post(a, "/role-switch", { userId: coach }).expect(404); // Admin-Rolle ruht
    await db.update(s.users).set({ twoFactorEnabled: true }).where(eq(s.users.id, admin));
    await post(a, "/role-switch", { userId: coach }).expect(201);
    const m = await me(a);
    expect(m.mfa.missing).toBe(false);
    expect(m.teams[0].canViewWellness).toBe(true);
    expect((await me(await login("trainer@dummy.test"))).mfa.missing).toBe(true);
  });
});
