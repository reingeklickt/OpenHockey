import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { NotificationWorker } from "./notifications";

const DB = "openhockey_spieltag_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
let db: ReturnType<typeof createDb>["db"];

const anon = () => request(app.getHttpServer());
const post = (agent: any, path: string, body: object) => agent.post(path).set("Origin", ORIGIN).send(body);
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await post(agent, "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const body = (over: object = {}) => ({ type: "game", startsAt: inHours(48).toISOString(), endsAt: inHours(50).toISOString(), location: "Dummy-Eishalle", ...over });
const player = async (first: string) => (await db.select().from(s.players).where(eq(s.players.firstName, first)))[0]!;
const mailsTo = (email: string) => outbox.filter((m) => m.to === email);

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
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth);
  await app.init();
  worker = app.get(NotificationWorker);
});
afterAll(() => app.close());

describe("Dummy-Spieltag", () => {
  let eventId: string;

  it("Trainer legt ein Spiel an, Eltern des Teams bekommen eine Mail, der Trainer selbst nicht", async () => {
    outbox.length = 0;
    const coach = await login("trainer@dummy.test");
    const r = await post(coach, `/teams/${ids.u11}/events`, body()).expect(201);
    eventId = r.body[0].id;
    expect(await worker.runOnce()).toMatchObject({ failed: 0 });
    expect(mailsTo("eltern@dummy.test")).toHaveLength(1);
    expect(mailsTo("eltern@dummy.test")[0]!.text).toContain("Für: Anna");
    expect(mailsTo("eltern@dummy.test")[0]!.text).not.toContain("Paul"); // Paul spielt in der U13
    expect(mailsTo("eltern1@dummy.test")).toHaveLength(1);
    expect(mailsTo("eltern12@dummy.test")).toHaveLength(0); // anderes Team
    expect(mailsTo("trainer@dummy.test")).toHaveLength(0);
    expect(await worker.runOnce()).toEqual({ sent: 0, failed: 0 }); // nichts doppelt
  });

  it("Eltern dürfen keine Termine anlegen, fremde Trainer nicht im Team", async () => {
    await post(await login("eltern@dummy.test"), `/teams/${ids.u11}/events`, body()).expect(403);
    await post(await login("trainer@dummy.test"), `/teams/${ids.u13}/events`, body()).expect(404); // Trainer kennt das Team nicht
    await post(await login("admin@fremd.test"), `/teams/${ids.u11}/events`, body()).expect(404);
  });

  it("Eltern sagen für Anna zu, Zusage ist ein Upsert (letzte Antwort gewinnt)", async () => {
    const parent = await login("eltern@dummy.test");
    const anna = await player("Anna");
    const put = (status: string) => parent.put(`/events/${eventId}/rsvp?player=${anna.id}`).set("Origin", ORIGIN).send({ status });
    await put("yes").expect(200);
    await put("no").expect(200);
    await put("maybe").expect(200);
    const rows = await db.select().from(s.rsvps).where(eq(s.rsvps.eventId, eventId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("maybe");
  });

  it("Zusage für ein Kind aus anderem Team (Paul, U13) wird abgelehnt", async () => {
    const parent = await login("eltern@dummy.test");
    const paul = await player("Paul");
    await parent.put(`/events/${eventId}/rsvp?player=${paul.id}`).set("Origin", ORIGIN).send({ status: "yes" }).expect(403);
  });

  it("Fremdes Kind und fremder Verein: keine Zusage", async () => {
    const parent = await login("eltern1@dummy.test"); // Elternteil von Ben
    const anna = await player("Anna");
    await parent.put(`/events/${eventId}/rsvp?player=${anna.id}`).set("Origin", ORIGIN).send({ status: "yes" }).expect(403);
    await (await login("admin@fremd.test")).put(`/events/${eventId}/rsvp?player=${anna.id}`).set("Origin", ORIGIN).send({ status: "yes" }).expect(404);
  });

  it("ungültiger Status: 400", async () => {
    const anna = await player("Anna");
    await (await login("eltern@dummy.test")).put(`/events/${eventId}/rsvp?player=${anna.id}`).set("Origin", ORIGIN).send({ status: "vielleicht" }).expect(400);
  });

  it("Trainer sieht Namen und Status, Eltern nur Zahlen und eigene Kinder", async () => {
    const ben = await player("Ben");
    await (await login("eltern1@dummy.test")).put(`/events/${eventId}/rsvp?player=${ben.id}`).set("Origin", ORIGIN).send({ status: "yes" }).expect(200);
    const coach = await (await login("trainer@dummy.test")).get(`/events/${eventId}/rsvps`).expect(200);
    expect(coach.body.counts).toEqual({ yes: 1, no: 0, maybe: 1, open: 8 });
    expect(coach.body.players).toHaveLength(10);
    expect(coach.body.players.find((p: any) => p.firstName === "Ben").status).toBe("yes");

    const parent = await (await login("eltern@dummy.test")).get(`/events/${eventId}/rsvps`).expect(200);
    expect(parent.body.counts).toEqual(coach.body.counts);
    expect(parent.body.players).toHaveLength(1);
    expect(parent.body.players[0].firstName).toBe("Anna");
    expect(JSON.stringify(parent.body)).not.toContain("Ben");
    expect(JSON.stringify(parent.body)).not.toContain("Muster"); // keine Nachnamen anderer
  });

  it("Eltern sehen im Plan beide Kinder in ihren Teams mit Status", async () => {
    const r = await (await login("eltern@dummy.test")).get("/me/events").expect(200);
    const mine = r.body.find((e: any) => e.id === eventId);
    expect(mine.players).toEqual([{ playerId: expect.any(String), firstName: "Anna", status: "maybe" }]);
    expect(r.body.every((e: any) => e.players.length >= 1)).toBe(true);
  });

  it("Trainer trägt für einen Spieler nach", async () => {
    const carla = await player("Carla");
    await (await login("trainer@dummy.test")).put(`/events/${eventId}/rsvp?player=${carla.id}`).set("Origin", ORIGIN).send({ status: "no" }).expect(200);
    const [row] = await db.select().from(s.rsvps).where(eq(s.rsvps.playerId, carla.id));
    const [coach] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    expect(row!.answeredByUserId).toBe(coach!.id);
  });

  it("Änderung der Uhrzeit benachrichtigt, reine Notiz nicht", async () => {
    outbox.length = 0;
    const coach = await login("trainer@dummy.test");
    await coach.patch(`/events/${eventId}`).set("Origin", ORIGIN).send({ note: "Bitte Trikots mitbringen" }).expect(200);
    await worker.runOnce();
    expect(outbox).toHaveLength(0);
    await coach.patch(`/events/${eventId}`).set("Origin", ORIGIN).send({ location: "Halle Nord" }).expect(200);
    await worker.runOnce();
    expect(mailsTo("eltern@dummy.test")[0]!.text).toMatch(/Halle Nord \(vorher Dummy-Eishalle\)/);
  });

  it("Ende vor Beginn: 400", async () => {
    await (await login("trainer@dummy.test")).patch(`/events/${eventId}`).set("Origin", ORIGIN).send({ endsAt: inHours(1).toISOString() }).expect(400);
  });

  it("Absage benachrichtigt einmal, ist idempotent und sperrt Zusagen", async () => {
    outbox.length = 0;
    const coach = await login("trainer@dummy.test");
    await post(coach, `/events/${eventId}/cancel`, {}).expect(201);
    await post(coach, `/events/${eventId}/cancel`, {}).expect(201);
    await worker.runOnce();
    expect(mailsTo("eltern@dummy.test")).toHaveLength(1);
    expect(mailsTo("eltern@dummy.test")[0]!.subject).toContain("Abgesagt");
    const anna = await player("Anna");
    await (await login("eltern@dummy.test")).put(`/events/${eventId}/rsvp?player=${anna.id}`).set("Origin", ORIGIN).send({ status: "yes" }).expect(409);
    await coach.patch(`/events/${eventId}`).set("Origin", ORIGIN).send({ location: "x" }).expect(409);
  });

  it("jede Schreibaktion hat einen Audit-Eintrag", async () => {
    const rows = await db.select().from(s.auditLog);
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["event:create", "event:update", "rsvp:answer"]));
    expect(rows.every((r) => r.clubId === ids.clubId)).toBe(true);
  });

  it("Zusage zu einem vergangenen Termin: 409", async () => {
    const anna = await player("Anna");
    const [past] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: inHours(-5), endsAt: inHours(-4), location: "x" }).returning();
    await (await login("eltern@dummy.test")).put(`/events/${past!.id}/rsvp?player=${anna.id}`).set("Origin", ORIGIN).send({ status: "yes" }).expect(409);
  });
});

describe("Terminserie", () => {
  it("wöchentliche Serie: eine Sammel-Mail, Uhrzeit bleibt über die Zeitumstellung gleich", async () => {
    outbox.length = 0;
    const coach = await login("trainer@dummy.test");
    // Samstag 17:30 Berlin (Winterzeit = 16:30Z), Serie über die Umstellung am 28.03.2027
    const r = await post(coach, `/teams/${ids.u11}/events`, {
      type: "training", startsAt: "2027-03-20T16:30:00Z", endsAt: "2027-03-20T17:30:00Z", location: "Halle", weeklyCount: 3,
    }).expect(201);
    expect(r.body.map((e: any) => e.startsAt)).toEqual(["2027-03-20T16:30:00.000Z", "2027-03-27T16:30:00.000Z", "2027-04-03T15:30:00.000Z"]);
    expect(new Set(r.body.map((e: any) => e.seriesId)).size).toBe(1);
    await worker.runOnce();
    expect(mailsTo("eltern@dummy.test")).toHaveLength(1);
    expect(mailsTo("eltern@dummy.test")[0]!.text).toContain("3 neue Termine");
  });
});

describe("Benachrichtigungen: Zuverlässigkeit", () => {
  it("Mailfehler werden wiederholt und gehen nicht verloren; Abmelden wird respektiert", async () => {
    await db.update(s.users).set({ notifyEmail: false }).where(eq(s.users.email, "eltern2@dummy.test"));
    outbox.length = 0;
    await post(await login("trainer@dummy.test"), `/teams/${ids.u11}/events`, body({ location: "Retry-Halle" })).expect(201);
    expect(mailsTo("eltern2@dummy.test")).toHaveLength(0); // gar nicht erst eingereiht
    const pending = await db.select().from(s.notifications).where(eq(s.notifications.status, "pending"));
    expect(pending.length).toBeGreaterThan(0);
    // Mailer fällt aus: Worker mit kaputter Zustellung
    const broken = new NotificationWorker(db as any, { NODE_ENV: "test", WEB_URL: ORIGIN } as any, async () => { throw new Error("SMTP down"); });
    const res = await broken.runOnce();
    expect(res.failed).toBe(pending.length);
    const after = await db.select().from(s.notifications).where(eq(s.notifications.status, "pending"));
    expect(after).toHaveLength(pending.length);
    expect(after.every((n) => n.attempts === 1 && n.lastError?.includes("SMTP down"))).toBe(true);
    expect((await worker.runOnce()).sent).toBe(0); // Wartezeit läuft noch
    await db.update(s.notifications).set({ nextAttemptAt: new Date(0) });
    expect((await worker.runOnce()).sent).toBe(pending.length);
  });
});

describe("Konten durch den Admin", () => {
  it("nur Admin darf Konten anlegen", async () => {
    const b = { email: "neu@dummy.test", name: "Neu" };
    await post(await login("trainer@dummy.test"), "/admin/users", b).expect(403);
    await post(await login("kader@dummy.test"), "/admin/users", b).expect(403);
    await post(await login("eltern@dummy.test"), "/admin/users", b).expect(403);
    await post(anon(), "/admin/users", b).expect(401);
  });

  it("Einladung: Konto ohne Passwort, Link setzt Passwort, danach Login und Sicht auf das Kind", async () => {
    outbox.length = 0;
    const admin = await login("admin@dummy.test");
    const ole = await player("Olivia");
    await post(admin, "/admin/users", { email: "Olivias.Mama@Dummy.test", name: "Olivias Mama", parentOfPlayerIds: [ole.id] }).expect(201);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.text).not.toMatch(/passwort:/i);
    // vor dem Setzen des Passworts ist keine Anmeldung möglich
    expect((await post(anon(), "/api/auth/sign-in/email", { email: "olivias.mama@dummy.test", password: "irgendwas-langes" })).status).toBe(401);
    const token = outbox[0]!.text.match(/reset-password\/([^?\s]+)/)![1]!;
    await post(anon(), "/api/auth/reset-password", { token, newPassword: "mein-eigenes-passwort" }).expect(200);
    const mama = await login("olivias.mama@dummy.test", "mein-eigenes-passwort");
    const me = await mama.get("/me").expect(200);
    expect(me.body.children).toEqual([ole.id]);
    const list = await (await login("admin@dummy.test")).get("/admin/users").expect(200);
    expect(list.body.users.find((u: any) => u.email === "olivias.mama@dummy.test").status).toBe("active");
    // Link ist einmalig
    await post(anon(), "/api/auth/reset-password", { token, newPassword: "zweites-passwort-1" }).expect(400);
  });

  it("neues Konto ohne Rolle oder Kind hat keinen Zugriff auf Vereinsdaten", async () => {
    outbox.length = 0;
    await post(await login("admin@dummy.test"), "/admin/users", { email: "leer@dummy.test", name: "Leer" }).expect(201);
    const token = outbox[0]!.text.match(/reset-password\/([^?\s]+)/)![1]!;
    await post(anon(), "/api/auth/reset-password", { token, newPassword: "mein-eigenes-passwort" }).expect(200);
    const leer = await login("leer@dummy.test", "mein-eigenes-passwort");
    await leer.get(`/teams/${ids.u11}/events`).expect(403);
    await leer.get("/me/events").expect(403);
  });

  it("Teams und Spieler anderer Vereine werden abgelehnt", async () => {
    const admin = await login("admin@dummy.test");
    const [club2team] = await db.insert(s.teams).values({ clubId: ids.otherClubId, seasonId: (await db.select().from(s.seasons))[0]!.id, name: "Fremd", ageGroup: "U9" }).returning();
    await post(admin, "/admin/users", { email: "x@dummy.test", name: "X", staff: [{ teamId: club2team!.id, role: "head_coach" }] }).expect(400);
    await post(admin, "/admin/users", { email: "x@dummy.test", name: "X", parentOfPlayerIds: [ids.clubId] }).expect(400);
  });

  it("vorhandene E-Mail: Antwort gleich, kein zweites Konto, kein Link, bestehendes Passwort bleibt", async () => {
    outbox.length = 0;
    const admin = await login("admin@dummy.test");
    const anna = await player("Anna");
    const r = await post(admin, "/admin/users", { email: "eltern@dummy.test", name: "Egal", parentOfPlayerIds: [anna.id] }).expect(201);
    expect(r.body).toEqual({ ok: true });
    expect(outbox[0]!.text).not.toContain("reset-password");
    const users = await db.select().from(s.users).where(eq(s.users.email, "eltern@dummy.test"));
    expect(users).toHaveLength(1);
    await login("eltern@dummy.test");
    const links = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, users[0]!.id));
    expect(links).toHaveLength(2); // keine doppelte Verknüpfung
  });

  it("Trainer per Einladung: bekommt Rechte nur im eigenen Team", async () => {
    outbox.length = 0;
    const admin = await login("admin@dummy.test");
    await post(admin, "/admin/users", { email: "co@dummy.test", name: "Co Trainer", staff: [{ teamId: ids.u13, role: "assistant_coach" }] }).expect(201);
    const token = outbox[0]!.text.match(/reset-password\/([^?\s]+)/)![1]!;
    await post(anon(), "/api/auth/reset-password", { token, newPassword: "mein-eigenes-passwort" }).expect(200);
    const co = await login("co@dummy.test", "mein-eigenes-passwort");
    await post(co, `/teams/${ids.u13}/events`, body()).expect(201);
    await post(co, `/teams/${ids.u11}/events`, body()).expect(404);
  });

  it("erneut einladen funktioniert nur für Personen des eigenen Vereins", async () => {
    const admin = await login("admin@dummy.test");
    const [foreign] = await db.select().from(s.users).where(eq(s.users.email, "admin@fremd.test"));
    await post(admin, "/admin/users/reinvite", { userId: foreign!.id }).expect(404);
    outbox.length = 0;
    const [leer] = await db.select().from(s.users).where(eq(s.users.email, "co@dummy.test"));
    await post(admin, "/admin/users/reinvite", { userId: leer!.id }).expect(201);
    expect(outbox).toHaveLength(1);
  });
});

describe("Review-Fixes", () => {
  it("/me spiegelt Abbestellen und Wieder-Anmelden", async () => {
    const p = await login("eltern@dummy.test");
    await p.patch("/me/settings").set("Origin", ORIGIN).send({ notifyEmail: false }).expect(200);
    expect((await p.get("/me")).body.user.notifyEmail).toBe(false);
    await p.patch("/me/settings").set("Origin", ORIGIN).send({ notifyEmail: true }).expect(200);
    expect((await p.get("/me")).body.user.notifyEmail).toBe(true);
  });

  it("Mailversand: erfolgreiche Mails bleiben gebucht, auch wenn eine spätere fehlschlägt", async () => {
    await db.delete(s.notifications);
    await post(await login("trainer@dummy.test"), `/teams/${ids.u11}/events`, body({ location: "Teilfehler-Halle" })).expect(201);
    const total = (await db.select().from(s.notifications).where(eq(s.notifications.status, "pending"))).length;
    expect(total).toBeGreaterThan(1);
    let calls = 0;
    const flaky = new NotificationWorker(db as any, { NODE_ENV: "test", WEB_URL: ORIGIN } as any, async () => { if (++calls === 2) throw new Error("SMTP hickst"); });
    expect(await flaky.runOnce()).toEqual({ sent: total - 1, failed: 1 });
    expect((await db.select().from(s.notifications).where(eq(s.notifications.status, "sent"))).length).toBe(total - 1);
    // Beanspruchte Zeilen werden nicht parallel ein zweites Mal vergeben.
    await db.update(s.notifications).set({ nextAttemptAt: new Date(0) });
    expect((await worker.runOnce()).sent).toBe(1);
  });

  it("/me/events: Zusagen der Kinder je Team, ein Kind nur im Termin seines Teams", async () => {
    const p = await login("eltern@dummy.test"); // Anna (U11) und Paul (U13)
    const r = await p.get("/me/events").expect(200);
    expect(r.body.length).toBeGreaterThan(0);
    for (const e of r.body) {
      expect(e.players).toHaveLength(1);
      expect(e.players[0].firstName).toBe(e.teamName.includes("U11") ? "Anna" : "Paul");
    }
  });
});
