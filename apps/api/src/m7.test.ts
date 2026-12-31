import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, eventRecipients, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { NotificationWorker } from "./notifications";
import { renderMail } from "./mail-texts";

const DB = "openhockey_m7_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 86400_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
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
const player = async (first: string) => (await db.select().from(s.players).where(eq(s.players.firstName, first)))[0]!;
/** Geburtsdatum für jemanden, der heute `years` Jahre alt ist und in `daysToBirthday` Tagen Geburtstag hat. */
function birth(years: number, daysToBirthday: number) {
  const d = new Date(Date.now() + daysToBirthday * DAY);
  return `${d.getUTCFullYear() - years - 1}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
async function setBirth(first: string, date: string) {
  await db.update(s.players).set({ birthDate: date }).where(eq(s.players.firstName, first));
}
/** Konto mit Passwort, ohne Rolle im Verein (wie eine Person, die OpenHockey schon anderswo nutzt). */
async function account(email: string, name = "Jemand") {
  const [u] = await db.insert(s.users).values({ email, name, emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  return u!;
}
async function setPassword(email: string) {
  const [u] = await db.select().from(s.users).where(eq(s.users.email, email));
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  return u!;
}
async function inviteToken(email: string) {
  await worker.runOnce();
  const m = outbox.filter((x) => x.to === email).at(-1)!;
  return m.text.match(/invite\?token=([^\s]+)/)![1]!;
}
const kidsOf = async (agent: any) => (await agent.get("/me").expect(200)).body.kids.map((k: any) => k.firstName) as string[];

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
  worker = app.get(NotificationWorker);
});
afterAll(() => app?.close());

describe("M7 Spielerkonto einladen", () => {
  it("unter 14: kein eigenes Konto (D1)", async () => {
    const admin = await login("admin@dummy.test");
    const ben = await player("Ben"); // Jahrgang 2016
    const r = await send(admin, "post", "/admin/users", { email: "ben@dummy.test", name: "Ben", playerSelfId: ben.id }).expect(400);
    expect(JSON.stringify(r.body)).toContain("ab 14");
  });

  it("nur Admin lädt ein; neue E-Mail verknüpft sofort, Mail nennt den Spieler, Spieler sieht und beantwortet seine Termine", async () => {
    await setBirth("Paul", birth(16, 100)); // Petra ist Elternteil, Paul ist 16
    const paul = await player("Paul");
    await send(await login("kader@dummy.test"), "post", "/admin/users", { email: "paul@dummy.test", name: "Paul", playerSelfId: paul.id }).expect(403);
    await worker.runOnce(); outbox.length = 0;
    const admin = await login("admin@dummy.test");
    await send(admin, "post", "/admin/users", { email: "paul@dummy.test", name: "Paul", playerSelfId: paul.id }).expect(201);
    const u = (await db.select().from(s.users).where(eq(s.users.email, "paul@dummy.test")))[0]!;
    expect((await player("Paul")).userId).toBe(u.id);
    await worker.runOnce();
    expect(outbox.find((m) => m.to === "paul@dummy.test")!.text).toContain("als Spieler Paul");
    await setPassword("paul@dummy.test");

    const [ev] = await db.insert(s.events).values({ teamId: ids.u13, type: "training", startsAt: new Date(Date.now() + 5 * DAY), endsAt: new Date(Date.now() + 5 * DAY + 3600_000), location: "Halle M7" }).returning();
    const me = await login("paul@dummy.test");
    expect(await kidsOf(me)).toEqual(["Paul"]);
    const events = (await me.get("/me/events").expect(200)).body;
    expect(JSON.stringify(events)).toContain(ev!.id);
    await send(me, "put", `/events/${ev!.id}/rsvp?player=${paul.id}`, { status: "yes" }).expect(200);

    // Stammdaten zeigen das Konto; E-Mail nur für Admins
    const pa = (await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === paul.id);
    expect(pa.account).toEqual({ status: "active", email: "paul@dummy.test" });
    const pk = (await (await login("kader@dummy.test")).get("/players").expect(200)).body.players.find((p: any) => p.id === paul.id);
    expect(pk.account).toEqual({ status: "active", email: null });
    // Personenliste im Admin führt das Spielerkonto
    const list = (await admin.get("/admin/users").expect(200)).body.users;
    expect(list.find((x: any) => x.email === "paul@dummy.test").player).toMatchObject({ playerId: paul.id, firstName: "Paul" });
  });

  it("zweites Konto für denselben Spieler: 409; ein Konto ist nur ein Spieler", async () => {
    const admin = await login("admin@dummy.test");
    const paul = await player("Paul");
    await account("zweit@dummy.test");
    await send(admin, "post", "/admin/users", { email: "zweit@dummy.test", name: "X", playerSelfId: paul.id }).expect(409);
    await setBirth("Quirin", birth(15, 50));
    const quirin = await player("Quirin");
    await send(admin, "post", "/admin/users", { email: "paul@dummy.test", name: "X", playerSelfId: quirin.id }).expect(409);
  });

  it("Eltern-E-Mail wird kein Spielerkonto: beim Einladen und beim Bestätigen gesperrt", async () => {
    const admin = await login("admin@dummy.test");
    await setBirth("Anna", birth(15, 200)); // Petra ist Elternteil von Anna
    const anna = await player("Anna");
    const r = await send(admin, "post", "/admin/users", { email: "eltern@dummy.test", name: "Anna", playerSelfId: anna.id }).expect(400);
    expect(JSON.stringify(r.body)).toContain("Elternteil");
    // Gleichzeitig Elternteil und Spieler im selben Antrag
    await send(admin, "post", "/admin/users", { email: "neu-x@dummy.test", name: "X", playerSelfId: anna.id, parentOfPlayerIds: [anna.id] }).expect(400);
    // Verknüpfung entsteht erst nach der Einladung: Bestätigen scheitert, nichts wird verknüpft
    const opa = await account("opa@dummy.test", "Opa");
    await worker.runOnce(); outbox.length = 0;
    await send(admin, "post", "/admin/users", { email: "opa@dummy.test", name: "Anna", playerSelfId: anna.id }).expect(201);
    const token = await inviteToken("opa@dummy.test");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: opa.id, playerId: anna.id });
    await send(await login("opa@dummy.test"), "post", "/invitations/accept", { token }).expect(400);
    expect((await player("Anna")).userId).toBeNull();
    expect((await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, opa.id)))).toHaveLength(1); // zurückgerollt
  });

  it("bestehendes Konto: verknüpft erst nach Bestätigung; zwei Bestätigungen gleichzeitig: genau eine gewinnt", async () => {
    const admin = await login("admin@dummy.test");
    const quirin = await player("Quirin");
    await account("q1@dummy.test"); await account("q2@dummy.test");
    await worker.runOnce(); outbox.length = 0;
    await send(admin, "post", "/admin/users", { email: "q1@dummy.test", name: "Quirin", playerSelfId: quirin.id }).expect(201);
    await send(admin, "post", "/admin/users", { email: "q2@dummy.test", name: "Quirin", playerSelfId: quirin.id }).expect(201);
    expect((await player("Quirin")).userId).toBeNull();
    const t1 = await inviteToken("q1@dummy.test");
    const t2 = await inviteToken("q2@dummy.test");
    expect(outbox.find((m) => m.to === "q1@dummy.test")!.text).toContain("Spielerkonto von Quirin");
    const a1 = await login("q1@dummy.test"); const a2 = await login("q2@dummy.test");
    expect((await send(a1, "post", "/invitations/preview", { token: t1 }).expect(201)).body.player).toBe(`Quirin ${quirin.lastName}`);
    const [r1, r2] = await Promise.all([send(a1, "post", "/invitations/accept", { token: t1 }), send(a2, "post", "/invitations/accept", { token: t2 })]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const owner = (await player("Quirin")).userId;
    const winners = await db.select().from(s.users).where(eq(s.users.id, owner!));
    expect(["q1@dummy.test", "q2@dummy.test"]).toContain(winners[0]!.email);
  });
});

describe("M7 Eltern-Zugriff ab der Altersgrenze", () => {
  it("nur der Spieler selbst entscheidet; Eltern sehen und antworten erst mit Zustimmung", async () => {
    const paul = await player("Paul");
    const petra = await login("eltern@dummy.test");
    expect(await kidsOf(petra)).not.toContain("Paul"); // Paul ist 16, noch keine Zustimmung
    const me = await login("paul@dummy.test");
    const info = (await me.get("/me/parent-access").expect(200)).body;
    expect(info.player).toMatchObject({ firstName: "Paul", limit: 16, overLimit: true });
    expect(info.parents).toEqual([{ linkId: expect.any(String), name: "Petra Elternteil", optIn: false }]);
    const linkId = info.parents[0].linkId;
    // Elternteil, Admin, Trainer: gibt es nicht
    await send(petra, "patch", `/me/parent-access/${linkId}`, { optIn: true }).expect(404);
    await send(await login("admin@dummy.test"), "patch", `/me/parent-access/${linkId}`, { optIn: true }).expect(404);
    await send(await login("trainer@dummy.test"), "patch", `/me/parent-access/${linkId}`, { optIn: true }).expect(404);
    await send(me, "patch", `/me/parent-access/${linkId}`, { optIn: "ja" }).expect(400);
    // fremde Verknüpfung (Anna/Petra) kann Paul nicht schalten
    const anna = await player("Anna");
    const [annaLink] = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.playerId, anna.id));
    await send(me, "patch", `/me/parent-access/${annaLink!.id}`, { optIn: true }).expect(404);

    await send(me, "patch", `/me/parent-access/${linkId}`, { optIn: true }).expect(200);
    expect(await kidsOf(petra)).toContain("Paul");
    const [ev] = await db.insert(s.events).values({ teamId: ids.u13, type: "game", startsAt: new Date(Date.now() + 6 * DAY), endsAt: new Date(Date.now() + 6 * DAY + 3600_000), location: "Halle M7b" }).returning();
    await send(petra, "put", `/events/${ev!.id}/rsvp?player=${paul.id}`, { status: "no" }).expect(200);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "parent_access:decide"));
    expect(audit.at(-1)!.subject).toMatchObject({ playerId: paul.id, linkId, optIn: true });

    await send(me, "patch", `/me/parent-access/${linkId}`, { optIn: false }).expect(200);
    expect(await kidsOf(petra)).not.toContain("Paul");
    await send(petra, "put", `/events/${ev!.id}/rsvp?player=${paul.id}`, { status: "yes" }).expect(404); // Termin ist für Petra nicht mehr sichtbar
    // Konto ohne Spieler: leer
    expect((await petra.get("/me/parent-access").expect(200)).body).toEqual({ player: null, parents: [] });
  });

  it("Konto trennen setzt Zustimmungen zurück; nur Admin", async () => {
    const paul = await player("Paul");
    const me = await login("paul@dummy.test");
    const linkId = (await me.get("/me/parent-access").expect(200)).body.parents[0].linkId;
    await send(me, "patch", `/me/parent-access/${linkId}`, { optIn: true }).expect(200);
    await send(await login("kader@dummy.test"), "post", `/players/${paul.id}/account/unlink`).expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "post", `/players/${paul.id}/account/unlink`).expect(201);
    expect((await player("Paul")).userId).toBeNull();
    expect((await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.playerId, paul.id)))[0]!.playerOptIn).toBe(false);
    await send(admin, "post", `/players/${paul.id}/account/unlink`).expect(404);
    expect(await kidsOf(me)).toEqual([]);
  });

  it("Konto löschen durch den Spieler lässt seine Zustimmung stehen", async () => {
    const admin = await login("admin@dummy.test");
    const paul = await player("Paul");
    await send(admin, "post", "/admin/users", { email: "paul2@dummy.test", name: "Paul", playerSelfId: paul.id }).expect(201);
    await setPassword("paul2@dummy.test");
    const me = await login("paul2@dummy.test");
    const linkId = (await me.get("/me/parent-access").expect(200)).body.parents[0].linkId;
    await send(me, "patch", `/me/parent-access/${linkId}`, { optIn: true }).expect(200);
    await send(me, "post", "/me/delete", { password: "dummy-passwort" }).expect(201);
    expect((await player("Paul")).userId).toBeNull();
    expect((await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.id, linkId)))[0]!.playerOptIn).toBe(true);
    expect(await kidsOf(await login("eltern@dummy.test"))).toContain("Paul");
  });

  it("unter der Grenze darf der Spieler schon zustimmen; Eltern behalten bis dahin ihren Zugriff", async () => {
    const quirin = await player("Quirin"); // 15, hat seit dem Paralleltest ein Konto
    const owner = (await db.select().from(s.users).where(eq(s.users.id, quirin.userId!)))[0]!;
    const mama = await account("quirin-mama@dummy.test", "Quirins Mama");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: mama.id, playerId: quirin.id });
    expect(await kidsOf(await login("quirin-mama@dummy.test"))).toContain("Quirin");
    const me = await login(owner.email);
    const info = (await me.get("/me/parent-access").expect(200)).body;
    expect(info.player.overLimit).toBe(false);
    await send(me, "patch", `/me/parent-access/${info.parents[0].linkId}`, { optIn: true }).expect(200);
    expect(await kidsOf(me)).toEqual(["Quirin"]);
  });
});

describe("M7 Vorlauf vor dem Stichtag", () => {
  it("genau eine Mail an die Eltern, nur im Sendefenster, nicht mit Konto, nicht nach dem Stichtag", async () => {
    await setBirth("Rosa", birth(15, 10));
    const rosa = await player("Rosa");
    const mama = await account("rosa-mama@dummy.test", "Rosas Mama");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: mama.id, playerId: rosa.id });
    // Morgen (nach dem Anlegen der Elternverknüpfung, die ab jetzt gilt), feste Uhrzeiten in UTC.
    const day = new Date(Date.now() + DAY);
    const at = (hhUtc: number) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hhUtc, 0));
    const rows = () => db.select().from(s.notifications).where(and(eq(s.notifications.userId, mama.id), eq(s.notifications.kind, "age_limit_notice")));
    expect(await worker.reminders.ageLimitNotices(at(22))).toBe(0); // 23 Uhr Vereinszeit: außerhalb
    expect(await rows()).toHaveLength(0);
    await worker.reminders.ageLimitNotices(at(9));
    await worker.reminders.ageLimitNotices(at(10));
    expect(await rows()).toHaveLength(1);
    await worker.runOnce();
    const m = outbox.filter((x) => x.to === "rosa-mama@dummy.test").at(-1)!;
    expect(m.subject).toContain("Rosa wird 16");
    expect(m.text).toContain("eigenes Konto");

    // Stichtag vorbei oder schon ein Konto: nichts
    await setBirth("Sven", birth(16, 360)); // Geburtstag war vor 5 Tagen
    const sven = await player("Sven");
    const papa = await account("sven-papa@dummy.test");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: papa.id, playerId: sven.id });
    await setBirth("Tilda", birth(15, 5));
    const tilda = await player("Tilda");
    const tPapa = await account("tilda-papa@dummy.test");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: tPapa.id, playerId: tilda.id });
    await db.update(s.players).set({ userId: (await account("tilda@dummy.test")).id }).where(eq(s.players.id, tilda.id));
    await worker.reminders.ageLimitNotices(at(10));
    expect(await db.select().from(s.notifications).where(eq(s.notifications.kind, "age_limit_notice"))).toHaveLength(1);

    // Ehemaliger ohne Team: über der Grenze, aber kein Hinweis (niemand muss für ihn zusagen)
    const [ex] = await db.insert(s.players).values({ clubId: sven.clubId, firstName: "Ehemalig", lastName: "Ohneteam", birthDate: "2000-03-01" }).returning();

    // Stammdaten markieren "bald 16 ohne Konto"
    const list = (await (await login("admin@dummy.test")).get("/players").expect(200)).body.players;
    expect(list.find((p: any) => p.id === rosa.id).ageLimitSoon).toBe(true);
    expect(list.find((p: any) => p.id === tilda.id).ageLimitSoon).toBe(false);
    expect(list.find((p: any) => p.id === sven.id).ageLimitSoon).toBe(false);
    // QA M7 ISSUE-001: Stichtag schon erreicht und kein Konto: eigener Hinweis, denn niemand kann mehr zusagen
    expect(list.find((p: any) => p.id === sven.id).ageLimitReached).toBe(true);
    expect(list.find((p: any) => p.id === tilda.id).ageLimitReached).toBe(false);
    expect(list.find((p: any) => p.id === rosa.id).ageLimitReached).toBe(false);
    expect(list.find((p: any) => p.id === ex!.id).ageLimitReached).toBe(false);
  });
});

describe("M7 Altersgrenze im Verein", () => {
  it("nur Admin, 14 bis 18, Vorschau zählt, wer beim Senken sofort Zugriff verliert", async () => {
    const coach = await login("trainer@dummy.test");
    expect((await coach.get("/club/age-limit").expect(200)).body).toEqual({ limit: 16, canEdit: false });
    await send(coach, "put", "/club/age-limit", { limit: 15 }).expect(403);
    await coach.get("/club/age-limit/preview?limit=15").expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/age-limit", { limit: 13 }).expect(400);
    await send(admin, "put", "/club/age-limit", { limit: 19 }).expect(400);
    // 15 Jahre mit Eltern ohne Zustimmung: Anna (Petra), Rosa (Mama). Quirin hat zugestimmt. Tilda: Konto, aber ohne Zustimmung.
    const pv = (await admin.get("/club/age-limit/preview?limit=15").expect(200)).body;
    expect(pv).toEqual({ limit: 15, losing: 3 });
    expect((await admin.get("/club/age-limit/preview?limit=17").expect(200)).body.losing).toBe(0);
    expect((await send(admin, "put", "/club/age-limit", { limit: 15 }).expect(200)).body).toMatchObject({ limit: 15, losing: 3 });
    expect(await kidsOf(await login("eltern@dummy.test"))).not.toContain("Anna");
    await send(admin, "put", "/club/age-limit", { limit: 16 }).expect(200);
    expect(await kidsOf(await login("eltern@dummy.test"))).toContain("Anna");
  });
});

describe("M7 Texte an den Spieler selbst", () => {
  it("Empfänger kennt das eigene Spielerkonto; Mails sagen dich/du", async () => {
    const quirin = await player("Quirin");
    const rec = await eventRecipients(db, ids.u13, ids.clubId, new Date(Date.now() + DAY));
    const self = rec.find((r) => r.userId === quirin.userId)!;
    expect(self.selfPlayerId).toBe(quirin.id);
    // Eltern bekommen nie ein selfPlayerId; wer eines hat, ist genau dieser Spieler.
    for (const r of rec.filter((x) => x.selfPlayerId)) expect((await db.select().from(s.players).where(eq(s.players.id, r.selfPlayerId!)))[0]!.userId).toBe(r.userId);
    const petraId = (await db.select().from(s.users).where(eq(s.users.email, "eltern@dummy.test")))[0]!.id;
    expect(rec.find((r) => r.userId === petraId)?.selfPlayerId).toBeUndefined();
    const base = { teamName: "U13", type: "training" as const, startsAt: new Date().toISOString(), location: "Halle", timezone: "Europe/Berlin" };
    expect(renderMail("reminder_rsvp", { ...base, children: ["Quirin"], selfName: "Quirin" }, "https://x").body).toContain("Für dich fehlt");
    expect(renderMail("reminder_rsvp", { ...base, children: ["Max", "Quirin"], selfName: "Quirin" }, "https://x").body).toContain("Für dich und Max fehlt");
    expect(renderMail("reminder_rsvp", { ...base, children: ["Quirin"] }, "https://x").body).toContain("Für Quirin fehlt");
    expect(renderMail("player_left", { ...base, children: ["Quirin"], selfName: "Quirin" }, "https://x").subject).toBe("Du bist nicht mehr im Team U13");
    expect(renderMail("carpool_rider_removed", { ...base, children: ["Quirin"], selfName: "Quirin" }, "https://x").body).toMatch(/^Du wurdest/);
  });
});
