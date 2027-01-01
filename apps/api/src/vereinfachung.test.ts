import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_vereinfachung_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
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
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;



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

async function newEvent(coach: any, days = 3) {
  const start = new Date(Date.now() + days * 86400_000);
  const r = await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 5400_000).toISOString(), location: "Halle" }).expect(201);
  return (Array.isArray(r.body) ? r.body[0] : r.body.events?.[0] ?? r.body).id as string;
}

describe("Vereinfachung 21.12.: Termin als Kalenderdatei, Positionen, eigenes Konto", () => {
  it("GET /events/:id/ics: gleiche Sicht wie die Terminseite, ohne Namen", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await newEvent(coach);
    const parent = await login("eltern1@dummy.test");
    const r = await parent.get(`/events/${id}/ics`).expect(200);
    expect(r.headers["content-type"]).toMatch(/text\/calendar/);
    expect(r.headers["content-disposition"]).toMatch(/attachment; filename="termin-/);
    expect(r.text).toContain("BEGIN:VEVENT");
    expect(r.text).toContain("Halle");
    expect(r.text).not.toMatch(/Ben|Anna/);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/events/${id}/ics`).expect(404);
    // #216: Dateiname nach dem Vereinstag (Berlin), auch kurz nach Mitternacht in Winter- und Sommerzeit.
    for (const [startsAt, name] of [["2026-12-23T23:30:00Z", "2026-12-24"], ["2027-06-30T22:30:00Z", "2027-07-01"], ["2026-12-24T14:00:00Z", "2026-12-24"]] as const) {
      await db.update(s.events).set({ startsAt: new Date(startsAt), endsAt: new Date(Date.parse(startsAt) + 3600_000) }).where(eq(s.events.id, id));
      const f = await parent.get(`/events/${id}/ics`).expect(200);
      expect(f.headers["content-disposition"]).toBe(`attachment; filename="termin-${name}.ics"`);
      expect(f.text).toContain(`DTSTART:${startsAt.replace(/[-:]/g, "")}`);
    }
  });

  it("Zusagenliste des Trainers nennt die Position, Eltern sehen weiter nur ihr Kind", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await newEvent(coach, 4);
    const ben = await playerId("Ben");
    await db.update(s.players).set({ position: "goalie" }).where(eq(s.players.id, ben));
    const r = await coach.get(`/events/${id}/rsvps`).expect(200);
    expect(r.body.players.find((p: any) => p.playerId === ben).position).toBe("goalie");
    const parent = await login("eltern1@dummy.test");
    const own = await parent.get(`/events/${id}/rsvps`).expect(200);
    expect(own.body.players.every((p: any) => p.position === undefined)).toBe(true);
  });

  it("/me/events markiert das eigene Spielerkonto mit self", async () => {
    const parent = await login("eltern1@dummy.test");
    const r = await parent.get("/me/events").expect(200);
    const players = r.body.flatMap((e: any) => e.players);
    expect(players.length).toBeGreaterThan(0);
    expect(players.every((p: any) => p.self === false)).toBe(true);
  });

  it("GET /teams/:id/ice-slots: Eiszeiten für das Terminformular, nur für wer Termine anlegen darf", async () => {
    const admin = await login("admin@dummy.test");
    const halle = (await send(admin, "post", "/venues", { name: "Eishalle Vereinfachung", kind: "ice" }).expect(201)).body.id;
    await send(admin, "post", `/venues/${halle}/slots`, { teamId: ids.u11, weekday: 3, startsAt: "17:00", endsAt: "18:15", validFrom: "2020-01-01" }).expect(201);
    await send(admin, "post", `/venues/${halle}/slots`, { teamId: ids.u11, weekday: 5, startsAt: "16:00", endsAt: "17:00", validFrom: "2020-01-01", validTo: "2020-12-31" }).expect(201);
    const r = await (await login("trainer@dummy.test")).get(`/teams/${ids.u11}/ice-slots`).expect(200);
    expect(r.body.slots).toEqual([expect.objectContaining({ venueId: halle, venueName: "Eishalle Vereinfachung", weekday: 3, startsAt: "17:00", endsAt: "18:15" })]);
    await (await login("eltern1@dummy.test")).get(`/teams/${ids.u11}/ice-slots`).expect(403);
    // /review 22.12.: archivierte Halle nicht vorschlagen, dort lehnt der Server den Termin ab.
    await send(admin, "patch", `/venues/${halle}`, { archived: true }).expect(200);
    expect((await (await login("trainer@dummy.test")).get(`/teams/${ids.u11}/ice-slots`).expect(200)).body.slots).toEqual([]);
  });

  it("PUT /events/:id/rsvp mit „Nein“ nennt eigene Dienste für das Kind (D6), sonst keine", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await newEvent(coach, 6);
    const task = (await send(coach, "post", `/events/${id}/helpers`, { kind: "Kasse", slots: 1 }).expect(201)).body.id;
    const parent = await login("eltern1@dummy.test");
    const ben = await playerId("Ben");
    await send(parent, "put", `/helpers/${task}/signup?player=${ben}`).expect(200);
    expect((await send(parent, "put", `/events/${id}/rsvp?player=${ben}`, { status: "no" }).expect(200)).body.duties).toEqual(["Kasse"]);
    expect((await send(parent, "put", `/events/${id}/rsvp?player=${ben}`, { status: "yes" }).expect(200)).body.duties).toEqual([]);
  });

  it("eine ohne Netz gegebene, ältere Antwort überschreibt keine neuere (/review PR 199)", async () => {
    const coach = await login("trainer@dummy.test");
    const id = await newEvent(coach, 7);
    const parent = await login("eltern1@dummy.test");
    const ben = await playerId("Ben");
    const answer = (body: object) => send(parent, "put", `/events/${id}/rsvp?player=${ben}`, body);
    const row = async () => (await db.select().from(s.rsvps).where(and(eq(s.rsvps.eventId, id), eq(s.rsvps.playerId, ben))))[0]!;
    // Noch keine Antwort: die nachgereichte gilt, mit dem Zeitpunkt des Tippens
    expect((await answer({ status: "maybe", ageMs: 3_600_000 }).expect(200)).body.status).toBe("maybe");
    expect(Date.now() - (await row()).answeredAt.getTime()).toBeGreaterThanOrEqual(3_600_000);
    await answer({ status: "yes" }).expect(200);
    const late = (await answer({ status: "no", ageMs: 600_000 }).expect(200)).body;
    expect(late).toMatchObject({ status: "yes", superseded: true, duties: [] });
    expect((await row()).status).toBe("yes");
    // /review 23.12.: dieselbe Antwort noch einmal (Bestätigung ging verloren) ist keine „neuere Antwort“; der Zeitpunkt bleibt der spätere.
    const before = (await row()).answeredAt;
    expect((await answer({ status: "yes", ageMs: 600_000 }).expect(200)).body).toEqual({ eventId: id, playerId: ben, status: "yes", duties: [] });
    expect((await row()).answeredAt).toEqual(before);
    // Später getippt als die gespeicherte Antwort: gilt
    await db.update(s.rsvps).set({ answeredAt: new Date(Date.now() - 3_600_000) }).where(and(eq(s.rsvps.eventId, id), eq(s.rsvps.playerId, ben)));
    expect((await answer({ status: "no", ageMs: 600_000 }).expect(200)).body.status).toBe("no");
    await answer({ status: "no", ageMs: -1 }).expect(400);
  });
});

