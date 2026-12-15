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
import { loadConfig } from "./config";
import { setupApp } from "./setup";

/** Skalierbare Rollenverwaltung (docs/Rollen-Skalierung-Plan.md): Suche/Filter/Seiten, Zähler, Massenaktionen, Rechte-Übersicht. */
const DB = "openhockey_rollen_skalierung_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 86400_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const player = async (first: string) => (await db.select().from(s.players).where(eq(s.players.firstName, first)))[0]!;
async function account(email: string, name = "Jemand") {
  const [u] = await db.insert(s.users).values({ email, name, emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  return u!;
}
const lastAudit = async () => (await db.select().from(s.auditLog).where(eq(s.auditLog.action, "role:manage"))).at(-1)!;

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
afterAll(() => app.close());

const names = (r: any) => r.body.users.map((u: any) => u.name);

describe("Personenliste: Suche, Filter, Seiten", () => {
  it("ohne Parameter wie bisher alle Personen, ohne nextCursor", async () => {
    const admin = await login("admin@dummy.test");
    const r = await admin.get("/admin/users").expect(200);
    expect(r.body.users).toHaveLength(14);
    expect(r.body.nextCursor).toBeNull();
    expect(r.body).toHaveProperty("invitations");
    expect(r.body).toHaveProperty("failedNotifications");
    expect(names(r)).not.toContain("Admin Fremdverein");
  });

  it("blättert nach Name ohne Doppelte und Lücken", async () => {
    const admin = await login("admin@dummy.test");
    const all = names(await admin.get("/admin/users").expect(200));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r: any = await admin.get("/admin/users").query({ limit: 5, ...(cursor ? { cursor } : {}) }).expect(200);
      seen.push(...names(r));
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    // Gleiche Reihenfolge wie die ungeteilte Liste (Sortierung der Datenbank, nicht von JavaScript).
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(14);
  });

  it("sucht in Name und E-Mail, Groß/klein egal, Platzhalter wörtlich, 0 Treffer", async () => {
    const admin = await login("admin@dummy.test");
    expect(names(await admin.get("/admin/users").query({ q: "TRAINER" }).expect(200))).toEqual(["Tom Trainer"]);
    expect(names(await admin.get("/admin/users").query({ q: "kader@" }).expect(200))).toEqual(["Sabine Kader"]);
    expect(names(await admin.get("/admin/users").query({ q: "%" }).expect(200))).toEqual([]);
    expect(names(await admin.get("/admin/users").query({ q: "_" }).expect(200))).toEqual([]);
    expect(names(await admin.get("/admin/users").query({ q: "gibt es nicht" }).expect(200))).toEqual([]);
    // Personen anderer Vereine findet die Suche nicht.
    expect(names(await admin.get("/admin/users").query({ q: "Fremdverein" }).expect(200))).toEqual([]);
  });

  it("findet Umlaute", async () => {
    const admin = await login("admin@dummy.test");
    const u = await account("joerg@dummy.test", "Jörg Übel");
    await db.insert(s.clubRoles).values({ userId: u.id, clubId: ids.clubId, role: "squad_manager" });
    expect(names(await admin.get("/admin/users").query({ q: "übel" }).expect(200))).toEqual(["Jörg Übel"]);
    await db.delete(s.clubRoles).where(eq(s.clubRoles.userId, u.id));
  });

  it("filtert nach Team, Rolle und Status", async () => {
    const admin = await login("admin@dummy.test");
    const u13 = names(await admin.get("/admin/users").query({ teamId: ids.u13 }).expect(200));
    expect(u13).toEqual(["Petra Elternteil"]);
    const u11 = names(await admin.get("/admin/users").query({ teamId: ids.u11, limit: 200 }).expect(200));
    expect(u11).toHaveLength(12);
    expect(u11).toContain("Tom Trainer");
    expect(u11).not.toContain("Alex Admin");
    expect(names(await admin.get("/admin/users").query({ role: "staff" }).expect(200)).sort()).toEqual(["Maria Manager", "Tom Trainer"]);
    expect(names(await admin.get("/admin/users").query({ role: "admin" }).expect(200))).toEqual(["Alex Admin"]);
    expect(names(await admin.get("/admin/users").query({ role: "parent", teamId: ids.u13 }).expect(200))).toEqual(["Petra Elternteil"]);
    expect(names(await admin.get("/admin/users").query({ status: "invited" }).expect(200))).toEqual([]);
    expect(names(await admin.get("/admin/users").query({ status: "active", q: "alex" }).expect(200))).toEqual(["Alex Admin"]);
  });

  it("prüft Parameter; Team eines anderen Vereins liefert leer", async () => {
    const admin = await login("admin@dummy.test");
    await admin.get("/admin/users").query({ limit: 0 }).expect(400);
    await admin.get("/admin/users").query({ limit: 201 }).expect(400);
    await admin.get("/admin/users").query({ role: "team_manager" }).expect(400);
    await admin.get("/admin/users").query({ teamId: "kein-uuid" }).expect(400);
    await admin.get("/admin/users").query({ cursor: "kaputt" }).expect(400);
    await admin.get("/admin/users").query({ unbekannt: 1 }).expect(400);
    const [other] = await db.insert(s.teams).values({ clubId: ids.otherClubId, seasonId: (await db.select().from(s.seasons))[0]!.id, name: "B", ageGroup: "U9" }).returning();
    expect(names(await admin.get("/admin/users").query({ teamId: other!.id }).expect(200))).toEqual([]);
  });

  it("nur Admins; Zähler stimmen", async () => {
    for (const email of ["kader@dummy.test", "trainer@dummy.test", "eltern@dummy.test"]) {
      const agent = await login(email);
      await agent.get("/admin/users").query({ q: "a" }).expect(403);
      await agent.get("/admin/users/summary").expect(403);
      await agent.get("/admin/permissions").expect(403);
    }
    const admin = await login("admin@dummy.test");
    const sum = (await admin.get("/admin/users/summary").expect(200)).body;
    expect(sum).toMatchObject({ total: 14, active: 14, invited: 0, byRole: { admin: 1, squad_manager: 1, staff: 2, parent: 10, player: 0 } });
    const other = await login("admin@fremd.test");
    expect((await other.get("/admin/users/summary").expect(200)).body.total).toBe(1);
  });
});

describe("Massenaktionen", () => {
  it("gibt mehreren Personen eine Rolle und nimmt sie wieder, Ergebnis je Person, ein Audit-Eintrag ohne Namen", async () => {
    const admin = await login("admin@dummy.test");
    const t = await userId("trainer@dummy.test");
    const m = await userId("manager@dummy.test");
    const k = await userId("kader@dummy.test");
    const r = await send(admin, "post", "/admin/users/bulk", { op: "club-role:add", role: "squad_manager", userIds: [t, m, k] }).expect(201);
    expect(r.body.changed).toBe(2);
    expect(r.body.results).toEqual([{ userId: t, changed: true }, { userId: m, changed: true }, { userId: k, changed: false }]);
    const audit = await lastAudit();
    expect(audit.subject).toEqual({ op: "bulk:club-role:add", role: "squad_manager", userIds: [t, m, k] });
    expect(JSON.stringify(audit.subject)).not.toMatch(/Tom|Maria|Sabine|@/);
    await (await login("trainer@dummy.test")).get("/players").expect(200);
    const back = await send(admin, "post", "/admin/users/bulk", { op: "club-role:remove", role: "squad_manager", userIds: [t, m] }).expect(201);
    expect(back.body.changed).toBe(2);
    await (await login("trainer@dummy.test")).get("/players").expect(403);
  });

  it("letzte Admin-Person in der Auswahl: 409, nichts geändert", async () => {
    const admin = await login("admin@dummy.test");
    const a = await userId("admin@dummy.test");
    const k = await userId("kader@dummy.test");
    await send(admin, "post", "/admin/users/bulk", { op: "club-role:add", role: "admin", userIds: [k] }).expect(201);
    // Beide Admins auf einmal entziehen: der zweite wäre der letzte.
    await send(admin, "post", "/admin/users/bulk", { op: "club-role:remove", role: "admin", userIds: [k, a] }).expect(409);
    const admins = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, ids.clubId), eq(s.clubRoles.role, "admin")));
    expect(admins.map((x) => x.userId).sort()).toEqual([a, k].sort());
    await send(admin, "post", "/admin/users/bulk", { op: "club-role:remove", role: "admin", userIds: [k] }).expect(201);
  });

  it("fremde ID in der Auswahl: 404, nichts geändert; Grenzen der Auswahl", async () => {
    const admin = await login("admin@dummy.test");
    const t = await userId("trainer@dummy.test");
    const foreign = await userId("admin@fremd.test");
    const before = (await db.select().from(s.auditLog)).length;
    await send(admin, "post", "/admin/users/bulk", { op: "club-role:add", role: "squad_manager", userIds: [t, foreign] }).expect(404);
    expect(await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, t))).toEqual([]);
    expect((await db.select().from(s.auditLog)).length).toBe(before);
    const many = Array.from({ length: 201 }, () => crypto.randomUUID());
    await send(admin, "post", "/admin/users/bulk", { op: "reinvite", userIds: many }).expect(400);
    await send(admin, "post", "/admin/users/bulk", { op: "reinvite", userIds: [] }).expect(400);
    await send(admin, "post", "/admin/users/bulk", { op: "club-role:add", role: "team_manager", userIds: [t] }).expect(400);
    await send(admin, "post", "/admin/users/bulk", { op: "remove", userIds: [await userId("admin@dummy.test")] }).expect(400);
    for (const email of ["kader@dummy.test", "trainer@dummy.test", "admin@fremd.test"]) {
      await send(await login(email), "post", "/admin/users/bulk", { op: "remove", userIds: [t] }).expect((r: any) => expect([403, 404]).toContain(r.status));
    }
    expect(await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.userId, t))).toHaveLength(1);
  });

  it("Einladung erneut senden an mehrere: eine Mail je Person", async () => {
    const admin = await login("admin@dummy.test");
    const e1 = await userId("eltern1@dummy.test");
    const e2 = await userId("eltern2@dummy.test");
    const before = (await db.select().from(s.notifications)).length;
    const r = await send(admin, "post", "/admin/users/bulk", { op: "reinvite", userIds: [e1, e2, e1] }).expect(201);
    expect(r.body.changed).toBe(2);
    const mails = (await db.select().from(s.notifications)).slice(before);
    expect(mails.map((x) => x.userId).sort()).toEqual([e1, e2].sort());
    expect(mails.every((x) => x.kind === "invite_notice")).toBe(true);
  });

  it("entfernt mehrere Personen mit denselben Folgen wie einzeln", async () => {
    const admin = await login("admin@dummy.test");
    const e3 = await userId("eltern3@dummy.test");
    const e4 = await userId("eltern4@dummy.test");
    await send(admin, "post", "/admin/users/bulk", { op: "remove", userIds: [e3, e4] }).expect(201);
    const list = names(await admin.get("/admin/users").expect(200));
    expect(list).not.toContain("Elternteil 3");
    expect(list).not.toContain("Elternteil 4");
    expect(list).toHaveLength(12);
    // Konten bleiben.
    expect(await db.select().from(s.users).where(eq(s.users.id, e3))).toHaveLength(1);
  });
});

describe("Rechte-Übersicht", () => {
  it("zeigt Rollen aus dem Katalog und die Regeln für Eltern und Spieler", async () => {
    const admin = await login("admin@dummy.test");
    const r = (await admin.get("/admin/permissions").expect(200)).body;
    expect(r.roles.map((x: any) => x.id)).toEqual(["admin", "squad_manager", "head_coach", "assistant_coach", "team_manager", "caretaker"]);
    const tm = r.roles.find((x: any) => x.id === "team_manager");
    expect(tm.scope).toBe("team");
    expect(tm.actions.map((x: any) => x.action)).not.toContain("transfer:request");
    expect(r.rules.map((x: any) => x.id)).toEqual(["parent", "player", "everyone"]);
  });
});
