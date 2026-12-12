import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { localToUtc } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { NotificationWorker } from "./notifications";
import { ReminderPlanner } from "./reminders";
import { MAIL_TEXTS, renderMail, type MailKind } from "./mail-texts";
import { buildPush } from "./push";
import { outbox } from "./mailer";

const DB = "openhockey_m5_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const TZ = "Europe/Berlin";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let planner: ReminderPlanner;
let worker: NotificationWorker;

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const at = (local: string) => localToUtc(local, TZ);
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const player = async (first: string) => (await db.select().from(s.players).where(eq(s.players.firstName, first)))[0]!;
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const emailsOf = async (list: string[]) => Promise.all(list.map(userId));

async function mkEvent(startLocal: string | Date, opts: { teamId?: string; createdAt?: Date; status?: "planned" | "cancelled" } = {}) {
  const startsAt = typeof startLocal === "string" ? at(startLocal) : startLocal;
  const [e] = await db.insert(s.events).values({
    teamId: opts.teamId ?? ids.u11, type: "game", startsAt, endsAt: new Date(startsAt.getTime() + 2 * 3600_000), location: "Halle M5",
    status: opts.status ?? "planned", createdAt: opts.createdAt ?? new Date("2026-01-01T00:00:00Z"),
  }).returning();
  return e!.id;
}
const rows = (eventId: string, kind: string) => db.select().from(s.notifications)
  .where(and(eq(s.notifications.kind, kind), sql`${s.notifications.payload}->>'eventId' = ${eventId}`));
const usersOf = async (eventId: string, kind: string, channel = "email") =>
  (await rows(eventId, kind)).filter((r) => r.channel === channel).map((r) => r.userId).sort();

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
  planner = worker.reminders;
  // Das Seed-Spiel liegt im Dezember 2026 und stört die Tests mit Uhr im Januar 2027 nicht; zur Sicherheit absagen.
  await db.update(s.events).set({ status: "cancelled" });
});
afterAll(() => app.close());

describe("Erinnerung „Zusage fehlt“", () => {
  let e1: string;
  it("genau einmal, auch bei zwei Planern gleichzeitig; Empfänger nur Familien ohne Antwort", async () => {
    e1 = await mkEvent("2027-01-22T18:00"); // fällig 20.01. 18:00
    const parent = await userId("eltern@dummy.test");
    await db.insert(s.rsvps).values({ eventId: e1, playerId: (await player("Anna")).id, status: "yes", answeredByUserId: parent });
    await db.insert(s.availabilityNotices).values({ playerId: (await player("Ben")).id, untilDate: "2027-01-25", createdBy: parent });
    await db.update(s.users).set({ notifyReminders: false }).where(eq(s.users.email, "eltern2@dummy.test"));

    expect((await planner.sweep(at("2027-01-20T17:55"))).queued).toBe(0); // noch nicht fällig
    const second = new ReminderPlanner(db, { pushEnabled: false });
    await Promise.all([planner.sweep(at("2027-01-20T18:05")), second.sweep(at("2027-01-20T18:05"))]);
    await planner.sweep(at("2027-01-20T18:10"));
    const expected = await emailsOf(["eltern3@dummy.test", "eltern4@dummy.test", "eltern5@dummy.test", "eltern6@dummy.test", "eltern7@dummy.test", "eltern8@dummy.test", "eltern9@dummy.test"]);
    expect(await usersOf(e1, "reminder_rsvp")).toEqual(expected.sort());
    // Trainer nie, Anna (geantwortet), Ben (Ausfallmeldung) und Carla (Schalter aus) nicht
    const r = await rows(e1, "reminder_rsvp");
    expect(r.every((x) => (x.payload as any).children.length === 1)).toBe(true);
    await db.update(s.users).set({ notifyReminders: true }).where(eq(s.users.email, "eltern2@dummy.test"));
  });

  it("15 Minuten verschoben: keine zweite Erinnerung; einen Tag verschoben: neue; danach 2 h verschoben: wieder neue", async () => {
    const before = (await rows(e1, "reminder_rsvp")).length;
    await db.update(s.events).set({ startsAt: at("2027-01-22T18:15") }).where(eq(s.events.id, e1));
    await planner.sweep(at("2027-01-20T18:30"));
    expect((await rows(e1, "reminder_rsvp")).length).toBe(before);
    await db.update(s.events).set({ startsAt: at("2027-01-23T18:15") }).where(eq(s.events.id, e1));
    await planner.sweep(at("2027-01-21T18:20"));
    const n1 = (await rows(e1, "reminder_rsvp")).length;
    expect(n1).toBeGreaterThan(before); // Carla hat den Schalter inzwischen wieder an, deshalb nicht genau doppelt
    await db.update(s.events).set({ startsAt: at("2027-01-23T20:15") }).where(eq(s.events.id, e1)); // gleicher Tag, +2 h
    await planner.sweep(at("2027-01-21T19:00")); // Fälligkeit 21.01. 19:00 (aus 20:15 geschoben)
    expect((await rows(e1, "reminder_rsvp")).length).toBe(n1 + (n1 - before));
  });

  it("Absagen vor dem Fenster: nichts", async () => {
    const e = await mkEvent("2027-01-22T17:00", { status: "cancelled" });
    await planner.sweep(at("2027-01-20T17:30"));
    expect(await rows(e, "reminder_rsvp")).toHaveLength(0);
  });

  it("Ruhezeit: Fälligkeit 19:00, Lauf erst 20:04 sendet noch am Abend; nachts nichts, ab 08:00 nachholen", async () => {
    const late = await mkEvent("2027-01-27T22:00"); // 48 h vorher 22:00 -> 19:00
    await planner.sweep(at("2027-01-25T20:04"));
    expect((await rows(late, "reminder_rsvp")).length).toBeGreaterThan(0);

    const e = await mkEvent("2027-01-28T09:00"); // fällig 26.01. 09:00
    await planner.sweep(at("2027-01-27T03:00"));
    expect(await rows(e, "reminder_rsvp")).toHaveLength(0);
    await planner.sweep(at("2027-01-27T08:00"));
    expect((await rows(e, "reminder_rsvp")).length).toBeGreaterThan(0);
  });

  it("zu spät: Termin um 09:30 nach nächtlichem Ausfall entfällt, Termin in 90 Minuten bekommt nichts", async () => {
    const e = await mkEvent("2027-01-29T09:30");
    await planner.sweep(at("2027-01-29T08:00")); // nur noch 1,5 h
    expect(await rows(e, "reminder_rsvp")).toHaveLength(0);
    expect(await db.select().from(s.reminderRuns).where(eq(s.reminderRuns.eventId, e))).toHaveLength(0);
  });

  it("frisch angelegt: keine „Zusage fehlt“, aber einmal entschieden (skipped); „Dein Dienst“ läuft normal", async () => {
    const e = await mkEvent("2027-02-03T18:00", { createdAt: at("2027-02-01T08:00") }); // fällig 01.02. 18:00, angelegt 10 h vorher
    const [task] = await db.insert(s.helperTasks).values({ eventId: e, kind: "Kasse", slots: 1, createdBy: await userId("trainer@dummy.test") }).returning();
    await db.insert(s.helperSignups).values({ taskId: task!.id, userId: await userId("eltern5@dummy.test") });
    await planner.sweep(at("2027-02-01T18:05"));
    expect(await rows(e, "reminder_rsvp")).toHaveLength(0);
    const runs = await db.select().from(s.reminderRuns).where(and(eq(s.reminderRuns.eventId, e), eq(s.reminderRuns.kind, "reminder_rsvp")));
    expect(runs).toEqual([expect.objectContaining({ kind: "reminder_rsvp", skipped: true })]);
    await planner.sweep(at("2027-02-02T18:05"));
    expect(await usersOf(e, "reminder_helper")).toEqual([await userId("eltern5@dummy.test")]);
    expect(await rows(e, "reminder_rsvp")).toHaveLength(0); // die Entscheidung fällt nur einmal
  });

  it("gleich heißende Geschwister: Filter über die Spieler-ID, nicht den Vornamen", async () => {
    const parent = await userId("eltern9@dummy.test");
    const twins = await db.insert(s.players).values([
      { clubId: ids.clubId, firstName: "Mia", lastName: "Zwilling", birthDate: "2016-05-01" },
      { clubId: ids.clubId, firstName: "Mia", lastName: "Zwilling-Zwei", birthDate: "2016-05-02" },
    ]).returning();
    const since = new Date("2026-08-01T00:00:00Z");
    await db.insert(s.teamMemberships).values(twins.map((p) => ({ playerId: p.id, teamId: ids.u11, validFrom: since })));
    await db.insert(s.parentPlayerLinks).values(twins.map((p) => ({ parentUserId: parent, playerId: p.id, validFrom: since })));
    const e = await mkEvent("2027-02-05T18:00");
    await db.insert(s.rsvps).values({ eventId: e, playerId: twins[0]!.id, status: "no", answeredByUserId: parent });
    await planner.sweep(at("2027-02-03T18:05"));
    const mine = (await rows(e, "reminder_rsvp")).filter((r) => r.userId === parent && r.channel === "email");
    expect(mine).toHaveLength(1);
    expect((mine[0]!.payload as any).children.sort()).toEqual(["Jonas", "Mia"]); // eine Mia hat geantwortet, die andere nicht
    const e2 = await mkEvent("2027-02-06T18:00");
    await planner.sweep(at("2027-02-04T18:05"));
    const both = (await rows(e2, "reminder_rsvp")).find((r) => r.userId === parent && r.channel === "email")!;
    expect((both.payload as any).children.sort()).toEqual(["Jonas", "Mia", "Mia"]); // früher per Set zu einer Mia zusammengefallen
  });
});

describe("Erinnerungen zu Diensten", () => {
  it("„Dein Dienst“ an Eingetragene (mit Hinweis auf offenes Angebot), „Offene Dienste“ an den Trainerstab", async () => {
    const e = await mkEvent("2027-02-10T18:00");
    const coach = await userId("trainer@dummy.test");
    const [t] = await db.insert(s.helperTasks).values({ eventId: e, kind: "Zeitnahme", slots: 2, createdBy: coach }).returning();
    await db.insert(s.helperSignups).values({ taskId: t!.id, userId: await userId("eltern3@dummy.test"), offeredAt: new Date() });
    await planner.sweep(at("2027-02-07T18:05")); // 72 h vorher: Offene Dienste
    expect(await usersOf(e, "reminder_open")).toEqual((await emailsOf(["trainer@dummy.test", "manager@dummy.test"])).sort());
    expect((await rows(e, "reminder_open"))[0]!.payload).toMatchObject({ open: [{ kind: "Zeitnahme", open: 2 }] }); // 1 frei + 1 angeboten
    await planner.sweep(at("2027-02-09T18:05")); // 24 h vorher: Dein Dienst
    const h = await rows(e, "reminder_helper");
    expect(h.map((x) => x.userId)).toEqual([await userId("eltern3@dummy.test")]);
    expect(h[0]!.payload).toMatchObject({ taskKinds: ["Zeitnahme"], offered: true });
  });

  it("Team ohne Trainerstab: „Offene Dienste“ an die Admins; keine offenen Plätze: nichts", async () => {
    const e = await mkEvent("2027-02-12T18:00", { teamId: ids.u13 });
    const admin = await userId("admin@dummy.test");
    await db.insert(s.helperTasks).values({ eventId: e, kind: "Kabine", slots: 1, createdBy: admin });
    const full = await mkEvent("2027-02-12T17:00");
    const [t] = await db.insert(s.helperTasks).values({ eventId: full, kind: "Kabine", slots: 1, createdBy: admin }).returning();
    await db.insert(s.helperSignups).values({ taskId: t!.id, userId: await userId("eltern4@dummy.test") });
    await planner.sweep(at("2027-02-09T18:05"));
    expect(await usersOf(e, "reminder_open")).toEqual([admin]);
    expect(await rows(full, "reminder_open")).toHaveLength(0);
  });

  it("„Offene Dienste“ wird erst entschieden, wenn der Termin Dienste hat (auch kurzfristig angelegte Termine)", async () => {
    // QA M5 (Nico, 12.12.): Termin weniger als 72 h vorher angelegt, Dienste erst danach: Erinnerung kommt trotzdem.
    const e = await mkEvent("2027-02-20T18:00", { createdAt: at("2027-02-18T18:00") });
    await planner.sweep(at("2027-02-18T18:05"));
    const open = () => db.select().from(s.reminderRuns).where(and(eq(s.reminderRuns.eventId, e), eq(s.reminderRuns.kind, "reminder_open")));
    expect(await open()).toHaveLength(0);
    await db.insert(s.helperTasks).values({ eventId: e, kind: "Kasse", slots: 2, createdBy: await userId("trainer@dummy.test"), createdAt: at("2027-02-18T18:08") });
    // Schonfrist (/review PR 38): nicht Minuten nach dem Anlegen, sondern frühestens 6 h danach (hier am nächsten Morgen, Ruhezeit).
    await planner.sweep(at("2027-02-18T18:10"));
    await planner.sweep(at("2027-02-18T20:55"));
    expect(await open()).toHaveLength(0);
    await planner.sweep(at("2027-02-19T08:00"));
    expect(await open()).toHaveLength(1);
    expect(await usersOf(e, "reminder_open")).toEqual((await emailsOf(["trainer@dummy.test", "manager@dummy.test"])).sort());
  });

  it("alle Plätze besetzt: noch nicht entschieden; wird später einer zum Tausch angeboten, kommt „Offene Dienste“", async () => {
    // /review PR 38 (Nico, 12.12.): ein voller Termin verbraucht die Erinnerung nicht mehr.
    const e = await mkEvent("2027-02-26T18:00");
    const [t] = await db.insert(s.helperTasks).values({ eventId: e, kind: "Kasse", slots: 1, createdBy: await userId("trainer@dummy.test") }).returning();
    const helper = await userId("eltern2@dummy.test");
    await db.insert(s.helperSignups).values({ taskId: t!.id, userId: helper });
    const open = () => db.select().from(s.reminderRuns).where(and(eq(s.reminderRuns.eventId, e), eq(s.reminderRuns.kind, "reminder_open")));
    await planner.sweep(at("2027-02-23T18:05"));
    expect(await open()).toHaveLength(0);
    expect(await rows(e, "reminder_open")).toHaveLength(0);
    await db.update(s.helperSignups).set({ offeredAt: at("2027-02-24T10:00") }).where(eq(s.helperSignups.taskId, t!.id));
    await planner.sweep(at("2027-02-24T10:05"));
    expect(await open()).toHaveLength(1);
    expect((await rows(e, "reminder_open"))[0]!.payload).toMatchObject({ open: [{ kind: "Kasse", open: 1 }] });
  });

  it("Vorlauf 0 schaltet eine Art ab", async () => {
    await db.update(s.clubSettings).set({ reminderHelperHours: 0 }).where(eq(s.clubSettings.clubId, ids.clubId));
    const e = await mkEvent("2027-02-15T18:00");
    const [t] = await db.insert(s.helperTasks).values({ eventId: e, kind: "Kasse", slots: 1, createdBy: await userId("trainer@dummy.test") }).returning();
    await db.insert(s.helperSignups).values({ taskId: t!.id, userId: await userId("eltern6@dummy.test") });
    await planner.sweep(at("2027-02-14T18:05"));
    expect(await rows(e, "reminder_helper")).toHaveLength(0);
    await db.update(s.clubSettings).set({ reminderHelperHours: 24 }).where(eq(s.clubSettings.clubId, ids.clubId));
  });

  it("Schalter beim Versand: wer Erinnerungen nach dem Einreihen abschaltet, bekommt keine Mail", async () => {
    const e = await mkEvent("2027-02-20T18:00");
    await planner.sweep(at("2027-02-18T18:05"));
    const target = (await rows(e, "reminder_rsvp")).find((r) => r.channel === "email")!;
    const [u] = await db.update(s.users).set({ notifyReminders: false }).where(eq(s.users.id, target.userId)).returning();
    await db.update(s.notifications).set({ status: "sent" }).where(and(eq(s.notifications.status, "pending"), sql`${s.notifications.id} <> ${target.id}`));
    outbox.length = 0;
    await worker.runOnce();
    expect(outbox.filter((m) => m.to === u!.email)).toHaveLength(0);
    expect((await db.select().from(s.notifications).where(eq(s.notifications.id, target.id)))[0]!.status).toBe("sent");
    await db.update(s.users).set({ notifyReminders: true }).where(eq(s.users.id, target.userId));
  });
});

describe("Änderungen an Diensten und Fahrten", () => {
  let eventId: string;
  beforeAll(async () => { eventId = await mkEvent(inHours(30)); });

  it("Trainerstab trägt eine Person aus: sie bekommt helper_removed; Dienst gestrichen: Eingetragene erfahren es", async () => {
    const coach = await login("trainer@dummy.test");
    const { body: t } = await send(coach, "post", `/events/${eventId}/helpers`, { kind: "Strafbank", slots: 2 }).expect(201);
    await send(await login("eltern1@dummy.test"), "put", `/helpers/${t.id}/signup?player=${(await player("Ben")).id}`).expect(200);
    await send(await login("eltern2@dummy.test"), "put", `/helpers/${t.id}/signup?player=${(await player("Carla")).id}`).expect(200);
    await send(coach, "delete", `/helpers/${t.id}/signup?user=${await userId("eltern1@dummy.test")}`).expect(200);
    expect(await usersOf(eventId, "helper_removed")).toEqual([await userId("eltern1@dummy.test")]);
    await send(coach, "delete", `/helpers/${t.id}`).expect(200);
    expect(await usersOf(eventId, "helper_task_deleted")).toEqual([await userId("eltern2@dummy.test")]);
  });

  it("selbst ausgetragen innerhalb von 72 h: Trainerstab erfährt es, die Person selbst nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const { body: t } = await send(coach, "post", `/events/${eventId}/helpers`, { kind: "Kabine", slots: 1 }).expect(201);
    const p3 = await login("eltern3@dummy.test");
    await send(p3, "put", `/helpers/${t.id}/signup?player=${(await player("David")).id}`).expect(200);
    await send(p3, "delete", `/helpers/${t.id}/signup`).expect(200);
    expect(await usersOf(eventId, "helper_reopened")).toEqual((await emailsOf(["trainer@dummy.test", "manager@dummy.test"])).sort());
    // Die Mail "Platz wieder frei" ersetzt "Offene Dienste" für diese Startzeit (keine zweite Mail an den Trainerstab).
    expect(await db.select().from(s.reminderRuns).where(and(eq(s.reminderRuns.eventId, eventId), eq(s.reminderRuns.kind, "reminder_open")))).toHaveLength(1);
    const self = await userId("eltern3@dummy.test");
    const mine = await db.select().from(s.notifications).where(and(eq(s.notifications.userId, self), sql`${s.notifications.payload}->>'eventId' = ${eventId}`));
    expect(mine).toHaveLength(0);
  });

  it("Trainerstab löscht Fahrt mit Mitfahrern: Eltern und Fahrer erfahren es", async () => {
    const petra = await login("eltern@dummy.test");
    const { body: c } = await send(petra, "post", `/events/${eventId}/carpools`, { seats: 3, departurePlace: "Schule", departsAt: inHours(29).toISOString() }).expect(201);
    await send(await login("eltern4@dummy.test"), "put", `/carpools/${c.id}/riders?player=${(await player("Emil")).id}`).expect(200);
    await send(await login("trainer@dummy.test"), "delete", `/carpools/${c.id}`).expect(200);
    const r = await rows(eventId, "carpool_deleted");
    const driver = await userId("eltern@dummy.test");
    expect(r.filter((x) => x.channel === "email").map((x) => x.userId).sort()).toEqual((await emailsOf(["eltern@dummy.test", "eltern4@dummy.test"])).sort());
    expect((r.find((x) => x.userId === driver)!.payload as any).forDriver).toBe(true);
    expect((r.find((x) => x.userId !== driver)!.payload as any).children).toEqual(["Emil"]);
  });

  it("Fahrer trägt ein Kind aus: Eltern erfahren es; Eltern tragen selbst aus: keine Mail", async () => {
    const petra = await login("eltern@dummy.test");
    const { body: c } = await send(petra, "post", `/events/${eventId}/carpools`, { seats: 3, departurePlace: "Markt", departsAt: inHours(29).toISOString() }).expect(201);
    const p5 = await login("eltern5@dummy.test"), p6 = await login("eltern6@dummy.test");
    await send(p5, "put", `/carpools/${c.id}/riders?player=${(await player("Finn")).id}`).expect(200);
    await send(p6, "put", `/carpools/${c.id}/riders?player=${(await player("Greta")).id}`).expect(200);
    await send(petra, "delete", `/carpools/${c.id}/riders?player=${(await player("Finn")).id}`).expect(200);
    await send(p6, "delete", `/carpools/${c.id}/riders?player=${(await player("Greta")).id}`).expect(200);
    expect(await usersOf(eventId, "carpool_rider_removed")).toEqual([await userId("eltern5@dummy.test")]);
  });
});

describe("Diensttausch (Abgeben und Übernehmen)", () => {
  let eventId: string, taskId: string;
  beforeAll(async () => {
    eventId = await mkEvent(inHours(40));
    const { body: t } = await send(await login("trainer@dummy.test"), "post", `/events/${eventId}/helpers`, { kind: "Catering", slots: 1 }).expect(201);
    taskId = t.id;
  });

  it("ohne Angebot: 409; anbieten nur mit eigenem Eintrag", async () => {
    const petra = await login("eltern@dummy.test");
    await send(petra, "post", `/helpers/${taskId}/offer`).expect(409);
    await send(petra, "put", `/helpers/${taskId}/signup?player=${(await player("Anna")).id}`).expect(200);
    const from = await userId("eltern@dummy.test");
    await send(await login("eltern1@dummy.test"), "post", `/helpers/${taskId}/take?from=${from}&player=${(await player("Ben")).id}`).expect(409);
    await send(petra, "post", `/helpers/${taskId}/offer`).expect(201);
    const list = await (await login("eltern1@dummy.test")).get(`/events/${eventId}/helpers`).expect(200);
    expect(list.body.tasks[0]).toMatchObject({ offered: 1, helpers: [expect.objectContaining({ offered: true })] });
  });

  it("Eltern übernehmen nur für das eigene Kind; zwei gleichzeitig: nur eine Person gewinnt", async () => {
    const from = await userId("eltern@dummy.test");
    const p1 = await login("eltern1@dummy.test"), p2 = await login("eltern2@dummy.test");
    await send(p1, "post", `/helpers/${taskId}/take?from=${from}&player=${(await player("Carla")).id}`).expect(403);
    await send(p1, "post", `/helpers/${taskId}/take?from=${from}`).expect(400);
    const [a, b] = await Promise.all([
      send(p1, "post", `/helpers/${taskId}/take?from=${from}&player=${(await player("Ben")).id}`),
      send(p2, "post", `/helpers/${taskId}/take?from=${from}&player=${(await player("Carla")).id}`),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const signups = await db.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, taskId));
    expect(signups).toHaveLength(1);
    expect(signups[0]!.offeredAt).toBeNull();
    const taker = signups[0]!.userId;
    expect(await usersOf(eventId, "helper_taken")).toEqual([from]);
    expect(await usersOf(eventId, "helper_takeover")).toEqual([taker]);
    const taken = (await rows(eventId, "helper_taken"))[0]!.payload as any;
    expect(taken.byName).toMatch(/^Elternteil [12]$/);
    expect((await rows(eventId, "helper_takeover"))[0]!.payload).toMatchObject({ taskKind: "Catering", location: "Halle M5" });
  });

  it("Audit für Angebot und Übernahme", async () => {
    const ops = (await db.select().from(s.auditLog).where(eq(s.auditLog.action, "helper:signup"))).map((r) => (r.subject as any).op);
    expect(ops).toEqual(expect.arrayContaining(["offer", "take"]));
  });
});

describe("Einstellungen", () => {
  it("/me: Schalter Erinnerungen", async () => {
    const p = await login("eltern7@dummy.test");
    expect((await p.get("/me").expect(200)).body.user.notifyReminders).toBe(true);
    expect((await send(p, "patch", "/me/settings", { notifyReminders: false }).expect(200)).body.notifyReminders).toBe(false);
    expect((await p.get("/me").expect(200)).body.user.notifyReminders).toBe(false);
    await send(p, "patch", "/me/settings", { notifyReminders: true }).expect(200);
  });

  it("Vorlaufzeiten: alle lesen, nur Admin ändert, Grenzen geprüft, Audit", async () => {
    const coach = await login("trainer@dummy.test");
    expect((await coach.get("/club/reminders").expect(200)).body).toMatchObject({ rsvpHours: 48, helperHours: 24, openHours: 72, canEdit: false });
    await send(coach, "put", "/club/reminders", { rsvpHours: 24, helperHours: 24, openHours: 72 }).expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/reminders", { rsvpHours: 400, helperHours: 24, openHours: 72 }).expect(400);
    await send(admin, "put", "/club/reminders", { rsvpHours: 24 }).expect(400);
    expect((await send(admin, "put", "/club/reminders", { rsvpHours: 36, helperHours: 12, openHours: 0 }).expect(200)).body).toMatchObject({ rsvpHours: 36, openHours: 0 });
    const fremd = await login("admin@fremd.test");
    expect((await fremd.get("/club/reminders").expect(200)).body.rsvpHours).toBe(48); // anderer Verein unberührt
    await send(admin, "put", "/club/reminders", { rsvpHours: 48, helperHours: 24, openHours: 72 }).expect(200);
    expect(await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "club:settings"), sql`${s.auditLog.subject}->>'op' = 'reminders'`))).toHaveLength(2);
  });
});

describe("Texte", () => {
  const base = { eventId: "e1", teamName: "U11 A", type: "game" as const, startsAt: "2027-02-10T17:00:00.000Z", location: "Halle", timezone: TZ };
  it("jede Art hat Betreff und Text, ohne Nachnamen oder Links mit Token", () => {
    for (const kind of Object.keys(MAIL_TEXTS) as MailKind[]) {
      const t = renderMail(kind, { ...base, children: ["Mia"], taskKind: "Kasse", taskKinds: ["Kasse"], open: [{ kind: "Kasse", open: 1 }], byName: "Elternteil 1",
        departurePlace: "Schule", departsAt: "2027-02-10T16:00:00.000Z", fromTeamName: "U11", toTeamName: "U13" }, "https://app.example");
      expect(t.subject.length, kind).toBeGreaterThan(5);
      expect(t.body.length, kind).toBeGreaterThan(10);
      expect(`${t.subject} ${t.body}`, kind).not.toMatch(/token|Muster|Zwilling/i);
    }
  });
  it("Push ohne Kinder- und Personennamen, eigenes Topic je Art", () => {
    const p = { ...base, children: ["Mia"], byName: "Elternteil 1" } as any;
    const kinds = ["reminder_rsvp", "reminder_helper", "reminder_open", "helper_removed", "helper_task_deleted", "helper_reopened", "helper_taken", "helper_takeover", "carpool_deleted", "carpool_rider_removed"];
    const msgs = kinds.map((k) => buildPush(k, p, "club1"));
    for (const m of msgs) expect(JSON.stringify(m)).not.toMatch(/Mia|Elternteil/);
    const topics = new Set([...msgs.map((m) => m.topic), buildPush("event_updated", p, "club1").topic]);
    expect(topics.size).toBe(kinds.length + 1);
    expect(buildPush("reminder_rsvp", p, "club1")).toMatchObject({ title: "Zusage fehlt", ttl: 6 * 3600 });
  });
});
