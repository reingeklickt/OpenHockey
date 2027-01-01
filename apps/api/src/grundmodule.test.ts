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
import type { ReminderPlanner } from "./reminders";

const DB = "openhockey_grundmodule_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const TZ = "Europe/Berlin";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let planner: ReminderPlanner;

const send = (agent: ReturnType<typeof request.agent>, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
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

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth);
  await app.init();
  planner = app.get(NotificationWorker).reminders;
  // Das Seed-Spiel liegt im Dezember 2026 und stört die Tests mit Uhr im Januar 2027 nicht; zur Sicherheit absagen.
  await db.update(s.events).set({ status: "cancelled" });
});
afterAll(() => app?.close());

/** docs/Grundmodule.md: Helferdienste, Fahrgemeinschaften und Teamwechsel sind abschaltbar. Aus heißt: nirgends zu sehen, keine Mails, Daten bleiben. */
const SWITCHES = ["duties", "carpools", "transfers"] as const;
const set = async (enabled: boolean) => { const admin = await login("admin@dummy.test"); for (const m of SWITCHES) await send(admin, "put", `/club/modules/${m}`, { enabled }).expect(200); };

describe("Grundmodule und abschaltbare Teile des früheren Kerns", () => {
  it("Grundmodule sind fest, die drei neuen Schalter stehen als Untermodul auf an", async () => {
    const { modules } = (await (await login("admin@dummy.test")).get("/club/modules").expect(200)).body as { modules: { id: string; state: string; enabled: boolean; parent: string | null; area: string }[] };
    expect(modules.filter((m) => m.state === "always").map((m) => m.id)).toEqual(["people", "squads", "core", "notify", "privacy", "values"]);
    expect(modules.filter((m) => m.area === "base" && m.state !== "always").map((m) => [m.id, m.parent, m.enabled])).toEqual([["transfers", "squads", true], ["duties", "core", true], ["carpools", "core", true]]);
  });

  it("aus: 404, kein Hinweis beim Absagen, keine Erinnerung, keine Mail beim Entfernen; wieder an: alles noch da", async () => {
    const coach = await login("trainer@dummy.test"), parent = await login("eltern@dummy.test"), admin = await login("admin@dummy.test");
    const anna = await player("Anna"), driver = await userId("eltern@dummy.test");
    const e = await mkEvent("2027-02-10T18:00"), soon = await mkEvent(inHours(100));
    for (const eventId of [e, soon]) {
      const [task] = await db.insert(s.helperTasks).values({ eventId, kind: "Zeitnahme", slots: 2, createdBy: driver, createdAt: new Date("2026-01-01T00:00:00Z") }).returning();
      await db.insert(s.helperSignups).values({ taskId: task!.id, userId: driver, forPlayerId: anna.id });
    }
    const [pool] = await db.insert(s.carpools).values({ eventId: soon, driverUserId: driver, seats: 3, departurePlace: "Rathaus", departsAt: inHours(99) }).returning();
    await db.insert(s.carpoolRiders).values({ carpoolId: pool!.id, playerId: (await player("Ben")).id, requestedBy: driver });
    const no = () => send(parent, "put", `/events/${soon}/rsvp?player=${anna.id}`, { status: "no" }).expect(200);
    expect((await no()).body.duties).toEqual(["Zeitnahme"]);
    expect((await coach.get("/me").expect(200)).body.canTransfer).toBe(true);

    await set(false);
    await coach.get(`/events/${soon}/helpers`).expect(404);
    await parent.get(`/events/${soon}/carpools`).expect(404);
    await coach.get("/transfer-requests").expect(404);
    expect((await coach.get(`/events/${soon}`).expect(200)).body.canViewHelpers).toBe(false);
    expect((await no()).body.duties).toEqual([]);
    expect((await coach.get("/me").expect(200)).body.canTransfer).toBe(false);
    expect((await admin.get("/imports").expect(200)).text).not.toContain('"duties"');
    await planner.sweep(at("2027-02-07T18:05")); await planner.sweep(at("2027-02-08T18:05")); await planner.sweep(at("2027-02-09T18:05"));
    for (const kind of ["reminder_open", "reminder_helper"]) expect(await rows(e, kind), kind).toHaveLength(0);
    expect((await rows(e, "reminder_rsvp")).length).toBeGreaterThan(0);

    // Austritt gibt Dienst und Fahrt auch jetzt frei, nur ohne Mail.
    const mails = () => db.select().from(s.notifications).where(inArray(s.notifications.kind, ["helper_freed", "carpool_cancelled"]));
    const before = (await mails()).length;
    await send(admin, "post", `/admin/users/${driver}/remove`).expect((r: { status: number }) => { if (r.status >= 300) throw new Error(String(r.status)); });
    expect(await mails()).toHaveLength(before);
    expect(await db.select().from(s.carpools).where(eq(s.carpools.eventId, soon))).toHaveLength(0);

    await set(true);
    const back = (await coach.get(`/events/${soon}/helpers`).expect(200)).text;
    expect(back).toContain("Zeitnahme");
    await coach.get("/transfer-requests").expect(200);
  });

  it("Gruppe mit Dienst sieht den Termin nur, solange Helferdienste an sind", async () => {
    const member = await userId("kader@dummy.test");
    await db.delete(s.clubRoles).where(eq(s.clubRoles.userId, member));
    const [team] = await db.select().from(s.teams).where(eq(s.teams.id, ids.u11));
    const [g] = await db.insert(s.groups).values({ clubId: team!.clubId, name: "Kampfgericht" }).returning();
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: member, validFrom: new Date("2026-01-01") });
    const e = await mkEvent(inHours(200));
    await db.insert(s.helperTasks).values({ eventId: e, kind: "Uhr", slots: 1, groupId: g!.id, createdBy: member });
    const who = await login("kader@dummy.test");
    await who.get(`/events/${e}`).expect(200);
    await set(false);
    await who.get(`/events/${e}`).expect(404);
    await set(true);
    await who.get(`/events/${e}`).expect(200);
  });
});
