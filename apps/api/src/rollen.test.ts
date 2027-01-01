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

/** Benutzer- und Rollenverwaltung (docs/Rollen-Plan.md): Rollen geben/entziehen, Kind entfernen, Person entfernen, Fixes. */
const DB = "openhockey_rollen_test";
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
afterAll(() => app?.close());

describe("Vereinsrollen geben und entziehen", () => {
  it("Admin macht den Trainer zum Kaderverantwortlichen, das gilt sofort; Entziehen ebenso", async () => {
    const admin = await login("admin@dummy.test");
    const coach = await login("trainer@dummy.test");
    const coachId = await userId("trainer@dummy.test");
    await coach.get("/players").expect(403);
    await send(admin, "put", `/admin/users/${coachId}/club-roles`, { role: "squad_manager" }).expect(200);
    await coach.get("/players").expect(200);
    const audit = await lastAudit();
    expect(audit.subject).toEqual({ op: "club-role:add", userId: coachId, role: "squad_manager" });
    const list = (await admin.get("/admin/users").expect(200)).body.users;
    expect(list.find((u: any) => u.id === coachId).clubRoles).toEqual(["squad_manager"]);
    await send(admin, "delete", `/admin/users/${coachId}/club-roles`, { role: "squad_manager" }).expect(200);
    await coach.get("/players").expect(403);
    // Trainerstab bleibt unberührt.
    expect((await coach.get(`/teams/${ids.u11}/events`)).status).toBe(200);
    // Nichts mehr zu entziehen: 404 ohne Audit-Eintrag.
    const before = (await db.select().from(s.auditLog)).length;
    await send(admin, "delete", `/admin/users/${coachId}/club-roles`, { role: "squad_manager" }).expect(404);
    expect((await db.select().from(s.auditLog)).length).toBe(before);
  });

  it("nur Admins; nur bekannte Personen; nur vergebbare Rollen", async () => {
    const coachId = await userId("trainer@dummy.test");
    for (const email of ["kader@dummy.test", "trainer@dummy.test", "eltern@dummy.test", "admin@fremd.test"]) {
      const a = await login(email);
      const r = await send(a, "put", `/admin/users/${coachId}/club-roles`, { role: "admin" });
      // Fremdverein-Admin: in seinem Verein ist der Trainer unbekannt (404), alle anderen dürfen nicht (403).
      expect(r.status).toBe(email === "admin@fremd.test" ? 404 : 403);
    }
    const admin = await login("admin@dummy.test");
    const stranger = await account("fremd-konto@dummy.test");
    await send(admin, "put", `/admin/users/${stranger.id}/club-roles`, { role: "admin" }).expect(404);
    await send(admin, "put", `/admin/users/${coachId}/club-roles`, { role: "team_manager" }).expect(400);
    await send(admin, "put", `/admin/users/kein-uuid/club-roles`, { role: "admin" }).expect(400);
    expect(await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, stranger.id))).toEqual([]);
  });

  it("die letzte Admin-Rolle bleibt, mit zweitem Admin geht es", async () => {
    const admin = await login("admin@dummy.test");
    const adminId = await userId("admin@dummy.test");
    const r = await send(admin, "delete", `/admin/users/${adminId}/club-roles`, { role: "admin" }).expect(409);
    expect(r.body.message).toMatch(/einzige Admin-Person/);
    const managerId = await userId("manager@dummy.test");
    await send(admin, "put", `/admin/users/${managerId}/club-roles`, { role: "admin" }).expect(200);
    await send(admin, "delete", `/admin/users/${adminId}/club-roles`, { role: "admin" }).expect(200);
    await admin.get("/admin/users").expect(403);
    // Ohne weitere Rolle gehört Alex nicht mehr zum Verein: neu nur per Einladung (404 beim direkten Geben).
    const manager = await login("manager@dummy.test");
    await send(manager, "put", `/admin/users/${adminId}/club-roles`, { role: "admin" }).expect(404);
    await db.insert(s.clubRoles).values({ userId: adminId, clubId: ids.clubId, role: "admin" });
    await send(manager, "delete", `/admin/users/${managerId}/club-roles`, { role: "admin" }).expect(200);
  });

  it("zwei Admins nehmen sich gleichzeitig gegenseitig die Rolle: genau einer kommt durch", async () => {
    const admin = await login("admin@dummy.test");
    const adminId = await userId("admin@dummy.test");
    const squadId = await userId("kader@dummy.test");
    await send(admin, "put", `/admin/users/${squadId}/club-roles`, { role: "admin" }).expect(200);
    const squad = await login("kader@dummy.test");
    const [a, b] = await Promise.all([
      send(admin, "delete", `/admin/users/${squadId}/club-roles`, { role: "admin" }),
      send(squad, "delete", `/admin/users/${adminId}/club-roles`, { role: "admin" }),
    ]);
    // Wer zuerst durch ist, gewinnt. Der andere scheitert an der Sperre (409) oder, falls seine Anfrage erst danach
    // ankommt, schon an der fehlenden Admin-Rolle (403). In keinem Fall bleibt der Verein ohne Admin.
    expect([a.status, b.status].filter((x) => x === 200)).toHaveLength(1);
    expect([a.status, b.status].every((x) => [200, 403, 409].includes(x))).toBe(true);
    const admins = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, ids.clubId), eq(s.clubRoles.role, "admin")));
    expect(admins).toHaveLength(1);
    // Ausgangslage wiederherstellen: Alex Admin bleibt Admin.
    if (admins[0]!.userId !== adminId) {
      await db.insert(s.clubRoles).values({ userId: adminId, clubId: ids.clubId, role: "admin" });
      await db.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, squadId), eq(s.clubRoles.role, "admin")));
    }
  });
});

describe("Eltern-Verknüpfung beenden", () => {
  it("Eltern verlieren den Zugriff, erneutes Einladen gibt ihn zurück (Befund 3)", async () => {
    const admin = await login("admin@dummy.test");
    const parent = await login("eltern1@dummy.test");
    const parentId = await userId("eltern1@dummy.test");
    const ben = await player("Ben");
    expect((await parent.get("/me").expect(200)).body.kids.map((k: any) => k.firstName)).toEqual(["Ben"]);
    await send(admin, "post", `/admin/users/${parentId}/children/${ben.id}/end`).expect(201);
    await send(admin, "post", `/admin/users/${parentId}/children/${ben.id}/end`).expect(404);
    // Ohne Kind ist die Person nicht mehr im Verein: kein Vereinskontext, keine Kinder.
    const me = (await parent.get("/me").expect(200)).body;
    expect(me.kids ?? []).toEqual([]);
    expect(me.clubs ?? []).toEqual([]);
    // Verlauf bleibt (Datenauskunft), aber beendet.
    const links = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, parentId));
    expect(links).toHaveLength(1);
    expect(links[0]!.validTo).not.toBeNull();
    // Wieder einladen: bestehendes Konto bekommt eine Einladung, nach Bestätigung wieder Zugriff (neue Zeile).
    await send(admin, "post", "/admin/users", { email: "eltern1@dummy.test", name: "Elternteil 1", parentOfPlayerIds: [ben.id] }).expect(201);
    const [inv] = await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, parentId));
    const { applyGrants } = await import("./admin.controller");
    await db.transaction((tx) => applyGrants(tx, parentId, ids.clubId, inv!.grants as any));
    await db.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv!.id));
    expect((await parent.get("/me").expect(200)).body.kids.map((k: any) => k.firstName)).toEqual(["Ben"]);
    expect(await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, parentId))).toHaveLength(2);
  });

  it("Dienste für dieses Kind werden frei, andere Kinder bleiben (Review)", async () => {
    const admin = await login("admin@dummy.test");
    const petraId = await userId("eltern@dummy.test");
    const anna = await player("Anna");
    const paul = await player("Paul");
    const startsAt = new Date(Date.now() + 4 * DAY);
    const coachId = await userId("trainer@dummy.test");
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt, endsAt: new Date(startsAt.getTime() + 3600_000), location: "Halle" }).returning();
    const [task] = await db.insert(s.helperTasks).values({ eventId: ev!.id, kind: "Kabine", slots: 1, createdBy: coachId }).returning();
    await db.insert(s.helperSignups).values({ taskId: task!.id, userId: petraId, forPlayerId: anna.id });
    const [cp] = await db.insert(s.carpools).values({ eventId: ev!.id, driverUserId: petraId, seats: 2, departurePlace: "Schule", departsAt: startsAt }).returning();
    await send(admin, "post", `/admin/users/${petraId}/children/${anna.id}/end`).expect(201);
    expect(await db.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, task!.id))).toEqual([]);
    const mails = await db.select().from(s.notifications).where(and(eq(s.notifications.kind, "helper_freed"), eq(s.notifications.userId, coachId)));
    expect(mails.length).toBeGreaterThan(0);
    // Petra gehört über Paul weiter zum Verein: Fahrt bleibt, Paul bleibt sichtbar.
    expect(await db.select().from(s.carpools).where(eq(s.carpools.id, cp!.id))).toHaveLength(1);
    const petra = await login("eltern@dummy.test");
    expect((await petra.get("/me").expect(200)).body.kids.map((k: any) => k.id)).toEqual([paul.id]);
  });

  it("letzter Bezug weg (Rolle entzogen): Kalender-Abo des Vereins endet (Review)", async () => {
    const admin = await login("admin@dummy.test");
    const u = await account("nur-kader@dummy.test", "Nur Kader");
    await db.insert(s.clubRoles).values({ userId: u.id, clubId: ids.clubId, role: "squad_manager" });
    await db.insert(s.calendarFeeds).values({ userId: u.id, clubId: ids.clubId, tokenHash: "c".repeat(64) });
    await send(admin, "delete", `/admin/users/${u.id}/club-roles`, { role: "squad_manager" }).expect(200);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, u.id))).toEqual([]);
  });

  it("nicht für Kinder eines anderen Vereins, nicht für Nicht-Admins", async () => {
    const parentId = await userId("eltern2@dummy.test");
    const carla = await player("Carla");
    await send(await login("kader@dummy.test"), "post", `/admin/users/${parentId}/children/${carla.id}/end`).expect(403);
    await send(await login("admin@fremd.test"), "post", `/admin/users/${parentId}/children/${carla.id}/end`).expect(404);
    const [link] = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, parentId));
    expect(link!.validTo).toBeNull();
  });
});

describe("Person aus dem Verein entfernen", () => {
  it("entfernt nur den Bezug zu diesem Verein, gibt Dienste und Fahrten frei", async () => {
    const admin = await login("admin@dummy.test");
    const parentId = await userId("eltern3@dummy.test");
    const david = await player("David");
    const emil = await player("Emil");
    // Die Person ist auch Co-Trainer U13, Kaderverantwortliche und im Fremdverein Admin.
    await db.insert(s.staffAssignments).values({ userId: parentId, teamId: ids.u13, role: "assistant_coach" });
    await db.insert(s.clubRoles).values([{ userId: parentId, clubId: ids.clubId, role: "squad_manager" }, { userId: parentId, clubId: ids.otherClubId, role: "admin" }]);
    await db.insert(s.calendarFeeds).values([{ userId: parentId, clubId: ids.clubId, tokenHash: "a".repeat(64) }, { userId: parentId, clubId: ids.otherClubId, tokenHash: "b".repeat(64) }]);
    // Künftiger Termin mit Dienst und Fahrt (Mitfahrer Emil, Eltern: eltern4).
    const startsAt = new Date(Date.now() + 3 * DAY);
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "game", startsAt, endsAt: new Date(startsAt.getTime() + 7200_000), location: "Halle" }).returning();
    const coachId = await userId("trainer@dummy.test");
    const [task] = await db.insert(s.helperTasks).values({ eventId: ev!.id, kind: "Kasse", slots: 1, createdBy: coachId }).returning();
    await db.insert(s.helperSignups).values({ taskId: task!.id, userId: parentId, forPlayerId: david.id });
    const [cp] = await db.insert(s.carpools).values({ eventId: ev!.id, driverUserId: parentId, seats: 3, departurePlace: "Parkplatz", departsAt: startsAt }).returning();
    const emilParent = await userId("eltern4@dummy.test");
    await db.insert(s.carpoolRiders).values({ carpoolId: cp!.id, playerId: emil.id, requestedBy: emilParent });

    await send(admin, "post", `/admin/users/${parentId}/remove`).expect(201);

    expect(await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, parentId))).toEqual([{ userId: parentId, clubId: ids.otherClubId, role: "admin" }]);
    // M14: Trainerstab endet (Historie bleibt), statt gelöscht zu werden.
    const staffLeft = await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.userId, parentId));
    expect(staffLeft.length).toBeGreaterThan(0);
    expect(staffLeft.every((x) => x.validTo !== null && x.validTo <= new Date())).toBe(true);
    const [link] = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, parentId));
    expect(link!.validTo).not.toBeNull();
    expect(await db.select().from(s.helperSignups).where(eq(s.helperSignups.userId, parentId))).toEqual([]);
    expect(await db.select().from(s.carpools).where(eq(s.carpools.driverUserId, parentId))).toEqual([]);
    const feeds = await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, parentId));
    expect(feeds.map((f) => f.clubId)).toEqual([ids.otherClubId]);
    const mails = await db.select().from(s.notifications).where(eq(s.notifications.clubId, ids.clubId));
    expect(mails.some((m) => m.kind === "helper_freed" && m.userId === coachId)).toBe(true);
    expect(mails.some((m) => m.kind === "carpool_cancelled" && m.userId === emilParent)).toBe(true);
    // Konto bleibt, Anmeldung geht, im Dummy-Verein nichts mehr.
    const person = await login("eltern3@dummy.test");
    const me = (await person.get("/me").expect(200)).body;
    expect(me.clubs.map((c: any) => c.id)).toEqual([ids.otherClubId]);
    expect((await person.get("/me/events").set("x-club-id", ids.clubId)).status).toBe(400);
    expect((await admin.get("/admin/users").expect(200)).body.users.some((u: any) => u.id === parentId)).toBe(false);
    const audit = await lastAudit();
    expect(audit.subject).toEqual({ op: "remove", userId: parentId });
    // Erneut entfernen: unbekannt.
    await send(admin, "post", `/admin/users/${parentId}/remove`).expect(404);
  });

  it("trennt ein Spielerkonto und setzt Opt-ins zurück", async () => {
    const admin = await login("admin@dummy.test");
    const quirin = await player("Quirin");
    const u = await account("quirin@dummy.test", "Quirin");
    await db.update(s.players).set({ userId: u.id }).where(eq(s.players.id, quirin.id));
    const parent = await account("quirin-eltern@dummy.test");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: parent.id, playerId: quirin.id, playerOptIn: true });
    await send(admin, "post", `/admin/users/${u.id}/remove`).expect(201);
    expect((await player("Quirin")).userId).toBeNull();
    const [link] = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, parent.id));
    expect(link!.playerOptIn).toBe(false);
    expect(link!.validTo).toBeNull(); // die Eltern bleiben verknüpft
  });

  it("nicht sich selbst, nicht durch Nicht-Admins", async () => {
    const admin = await login("admin@dummy.test");
    const adminId = await userId("admin@dummy.test");
    const r = await send(admin, "post", `/admin/users/${adminId}/remove`).expect(400);
    expect(r.body.message).toMatch(/Konto löschen/);
    const managerId = await userId("manager@dummy.test");
    await send(await login("kader@dummy.test"), "post", `/admin/users/${managerId}/remove`).expect(403);
    await send(await login("trainer@dummy.test"), "post", `/admin/users/${managerId}/remove`).expect(403);
    await send(await login("admin@fremd.test"), "post", `/admin/users/${managerId}/remove`).expect(404);
  });

  it("zwei Admins entfernen sich gleichzeitig gegenseitig: einer bleibt (409 für den anderen)", async () => {
    const admin = await login("admin@dummy.test");
    const adminId = await userId("admin@dummy.test");
    const other = await account("zweit-admin@dummy.test", "Zweit Admin");
    await db.insert(s.clubRoles).values({ userId: other.id, clubId: ids.clubId, role: "admin" });
    const second = await login("zweit-admin@dummy.test");
    const [a, b] = await Promise.all([
      send(admin, "post", `/admin/users/${other.id}/remove`),
      send(second, "post", `/admin/users/${adminId}/remove`),
    ]);
    expect([a.status, b.status].filter((x) => x === 201)).toHaveLength(1);
    expect([a.status, b.status].every((x) => [201, 403, 404, 409].includes(x))).toBe(true);
    const admins = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, ids.clubId), eq(s.clubRoles.role, "admin")));
    expect(admins).toHaveLength(1);
    if (admins[0]!.userId !== adminId) await db.insert(s.clubRoles).values({ userId: adminId, clubId: ids.clubId, role: "admin" });
    await db.delete(s.clubRoles).where(eq(s.clubRoles.userId, other.id));
  });

  it("Admin eines anderen Vereins, der hier nur Elternteil ist: dort bleibt alles", async () => {
    const admin = await login("admin@dummy.test");
    const fremdId = await userId("admin@fremd.test");
    const greta = await player("Greta");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: fremdId, playerId: greta.id });
    await send(admin, "post", `/admin/users/${fremdId}/remove`).expect(201);
    expect(await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, fremdId))).toEqual([{ userId: fremdId, clubId: ids.otherClubId, role: "admin" }]);
    const fremd = await login("admin@fremd.test");
    await fremd.get("/admin/users").expect(200);
  });
});

describe("kleine Fixes", () => {
  it("Einladen mit anonymisiertem Kind wird abgelehnt (Befund 4)", async () => {
    const admin = await login("admin@dummy.test");
    const hannes = await player("Hannes");
    await db.update(s.players).set({ anonymizedAt: new Date() }).where(eq(s.players.id, hannes.id));
    await send(admin, "post", "/admin/users", { email: "neu-eltern@dummy.test", name: "Neu", parentOfPlayerIds: [hannes.id] }).expect(400);
    expect(await db.select().from(s.users).where(eq(s.users.email, "neu-eltern@dummy.test"))).toEqual([]);
  });

  it("beendete Verknüpfung macht niemanden zum Vereinsmitglied (Befund 5)", async () => {
    const admin = await login("admin@dummy.test");
    const parentId = await userId("eltern5@dummy.test");
    await db.update(s.parentPlayerLinks).set({ validTo: new Date() }).where(eq(s.parentPlayerLinks.parentUserId, parentId));
    // Trainerstab nur für Personen des Vereins.
    await send(admin, "put", `/teams/${ids.u11}/staff`, { userId: parentId, role: "assistant_coach" }).expect(404);
    const me = (await (await login("eltern5@dummy.test")).get("/me").expect(200)).body;
    expect(me.clubs).toEqual([]);
  });
});

describe("Trainerstab herausnehmen", () => {
  it("letzter Bezug zum Verein: Kalender-Abo endet wie beim Entfernen; weitere Bezüge bleiben unberührt", async () => {
    const admin = await login("admin@dummy.test");
    const u = await account("nur-trainer@dummy.test", "Nur Trainer");
    await db.insert(s.staffAssignments).values([{ userId: u.id, teamId: ids.u11, role: "assistant_coach" }, { userId: u.id, teamId: ids.u13, role: "assistant_coach" }]);
    await db.insert(s.calendarFeeds).values({ userId: u.id, clubId: ids.clubId, tokenHash: "d".repeat(64) });
    await send(admin, "delete", `/teams/${ids.u11}/staff`, { userId: u.id, role: "assistant_coach" }).expect(200);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, u.id))).toHaveLength(1);
    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: u.id, role: "assistant_coach" }).expect(200);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, u.id))).toHaveLength(0);
    expect((await admin.get("/admin/users").expect(200)).body.users.map((x: any) => x.id)).not.toContain(u.id);
  });
});

