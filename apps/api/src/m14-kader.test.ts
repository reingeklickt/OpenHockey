import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { createDb, isInvited, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { invitedBy } from "@openhockey/shared";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { buildMail } from "./notifications";
import { buildPush } from "./push";
import { setupApp } from "./setup";

const DB = "openhockey_m14_kader_test";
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
/** Konto ohne jeden Bezug zum Verein (z. B. neues Vorstandsmitglied). */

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



const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
/** Termin in `days` Tagen, 17 Uhr UTC, 90 Minuten. */
const ev = (days: number, extra: object = {}) => {
  const start = new Date(Date.now() + days * 86400_000); start.setUTCHours(17, 0, 0, 0);
  return { type: "training", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 90 * 60_000).toISOString(), location: "Halle", ...extra };
};
const myEvents = async (agent: any) => (await agent.get("/me/events").expect(200)).body as any[];

let torhueter: any;
let goalieEvent: any;

describe("M14 Teil C: Teilgruppen", () => {
  it("Trainer legt Teilgruppen an, nur aus dem eigenen Kader; Eltern dürfen nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const anna = await playerId("Anna"), paul = await playerId("Paul");
    await send(coach, "post", `/teams/${ids.u11}/subgroups`, { name: "Torhüter", playerIds: [paul] }).expect(400);
    torhueter = (await send(coach, "post", `/teams/${ids.u11}/subgroups`, { name: "Torhüter", playerIds: [anna] }).expect(201)).body;
    await send(coach, "post", `/teams/${ids.u11}/subgroups`, { name: " torhüter " }).expect(409);
    await send(coach, "post", `/teams/${ids.u13}/subgroups`, { name: "Gruppe A" }).expect(403);
    await send(await login("eltern@dummy.test"), "post", `/teams/${ids.u11}/subgroups`, { name: "Eltern" }).expect(403);
    await send(await login("admin@fremd.test"), "patch", `/subgroups/${torhueter.id}`, { name: "Gekapert" }).expect(404);
  });

  it("Trainer sieht Mitglieder; Eltern nur die Teilgruppen ihres Kindes und keine Namen", async () => {
    const coach = (await (await login("trainer@dummy.test")).get(`/teams/${ids.u11}/subgroups`).expect(200)).body;
    expect(coach.canManage).toBe(true);
    expect(coach.subgroups[0]).toMatchObject({ name: "Torhüter", memberCount: 1, members: [expect.objectContaining({ firstName: "Anna" })] });
    const petra = (await (await login("eltern@dummy.test")).get(`/teams/${ids.u11}/subgroups`).expect(200)).body;
    expect(petra.canManage).toBe(false);
    expect(petra.subgroups).toEqual([{ id: torhueter.id, name: "Torhüter", sort: 0, memberCount: 1 }]);
    const other = (await (await login("eltern1@dummy.test")).get(`/teams/${ids.u11}/subgroups`).expect(200)).body;
    expect(other.subgroups).toEqual([]);
    await (await login("eltern1@dummy.test")).get(`/teams/${ids.u13}/subgroups`).expect(404);
  });

  it("Termin für eine Teilgruppe: nur deren Eltern sehen ihn und dürfen zusagen (D1)", async () => {
    const coach = await login("trainer@dummy.test");
    goalieEvent = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(3, { subgroupId: torhueter.id })).expect(201)).body;
    goalieEvent = Array.isArray(goalieEvent) ? goalieEvent[0] : goalieEvent.events?.[0] ?? goalieEvent;
    expect(goalieEvent.subgroupId).toBe(torhueter.id);
    // Teilgruppe eines anderen Teams geht nicht
    const u13coachless = await login("admin@dummy.test");
    await send(u13coachless, "post", `/teams/${ids.u13}/events`, ev(3, { subgroupId: torhueter.id })).expect(400);

    const petra = await login("eltern@dummy.test");
    const mine = (await myEvents(petra)).find((e) => e.id === goalieEvent.id);
    expect(mine.players.map((p: any) => p.firstName)).toEqual(["Anna"]);
    expect(mine.subgroupName).toBe("Torhüter");
    const ben = await login("eltern1@dummy.test");
    expect((await myEvents(ben)).some((e) => e.id === goalieEvent.id)).toBe(false);
    await ben.get(`/events/${goalieEvent.id}`).expect(404);
    await send(ben, "put", `/events/${goalieEvent.id}/rsvp?player=${await playerId("Ben")}`, { status: "yes" }).expect(404);
    // Teamliste der Termine ebenso (Sicherheitsprüfung)
    expect((await ben.get(`/teams/${ids.u11}/events`).expect(200)).body.some((e: any) => e.id === goalieEvent.id)).toBe(false);
    expect((await petra.get(`/teams/${ids.u11}/events`).expect(200)).body.some((e: any) => e.id === goalieEvent.id)).toBe(true);
    // Spielerprofil zeigt nur Termine, zu denen das Kind eingeladen ist
    const prof = (await ben.get(`/players/${await playerId("Ben")}/profile`).expect(200)).body;
    expect(prof.next.some((e: any) => e.id === goalieEvent.id)).toBe(false);
    const annaProf = (await petra.get(`/players/${await playerId("Anna")}/profile`).expect(200)).body;
    expect(annaProf.next.some((e: any) => e.id === goalieEvent.id)).toBe(true);
    // Kalender und Suche ebenso
    const from = new Date().toISOString(), to = new Date(Date.now() + 10 * 86400_000).toISOString();
    expect((await ben.get(`/events?from=${from}&to=${to}`).expect(200)).body.events.some((e: any) => e.id === goalieEvent.id)).toBe(false);
    expect((await petra.get(`/events?from=${from}&to=${to}`).expect(200)).body.events.find((e: any) => e.id === goalieEvent.id)?.subgroupName).toBe("Torhüter");
    expect((await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body.upcoming.find((e: any) => e.id === goalieEvent.id)?.subgroupName).toBe("Torhüter");
    // Trainer sieht nur Anna in der Liste der Zusagen
    const rs = (await coach.get(`/events/${goalieEvent.id}/rsvps`).expect(200)).body;
    expect(rs.players.map((p: any) => p.firstName)).toEqual(["Anna"]);
    // Trainerstab sieht den Termin natürlich
    expect((await myEvents(await login("manager@dummy.test"))).some((e) => e.id === goalieEvent.id)).toBe(true);
  });

  it("Nominieren lädt zusätzlich ein; Zurücknehmen gibt die Zusage frei", async () => {
    const coach = await login("trainer@dummy.test");
    const benId = await playerId("Ben");
    await send(await login("eltern1@dummy.test"), "put", `/events/${goalieEvent.id}/nominations`, { playerIds: [benId] }).expect(404);
    await send(coach, "put", `/events/${goalieEvent.id}/nominations`, { playerIds: [await playerId("Paul")] }).expect(400);
    await send(coach, "put", `/events/${goalieEvent.id}/nominations`, { playerIds: [benId] }).expect(200);
    const list = (await coach.get(`/events/${goalieEvent.id}/nominations`).expect(200)).body;
    expect(list.find((p: any) => p.playerId === benId)).toMatchObject({ nominated: true, invitedAnyway: false });
    expect(list.find((p: any) => p.firstName === "Anna")).toMatchObject({ nominated: false, invitedAnyway: true });
    const ben = await login("eltern1@dummy.test");
    await ben.get(`/events/${goalieEvent.id}`).expect(200);
    await send(ben, "put", `/events/${goalieEvent.id}/rsvp?player=${benId}`, { status: "yes" }).expect(200);
    // Neu Nominierte bekommen eine Einladung
    const n = await db.select().from(s.notifications).where(eq(s.notifications.kind, "event_created"));
    expect(n.some((x) => x.userId === undefined || (x as any).payload?.eventId === goalieEvent.id)).toBe(true);

    await send(coach, "put", `/events/${goalieEvent.id}/nominations`, { playerIds: [] }).expect(200);
    await ben.get(`/events/${goalieEvent.id}`).expect(404);
    expect(await db.select().from(s.rsvps).where(and(eq(s.rsvps.eventId, goalieEvent.id), eq(s.rsvps.playerId, benId)))).toEqual([]);
  });

  it("Teilgruppe mit kommendem Termin lässt sich nicht löschen", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "delete", `/subgroups/${torhueter.id}`).expect(409);
    await send(coach, "patch", `/events/${goalieEvent.id}`, { subgroupId: null }).expect(200);
    // Ohne Teilgruppe sieht Ben den Termin wieder
    await (await login("eltern1@dummy.test")).get(`/events/${goalieEvent.id}`).expect(200);
    const tmp = (await send(coach, "post", `/teams/${ids.u11}/subgroups`, { name: "Weg damit" }).expect(201)).body;
    await send(coach, "delete", `/subgroups/${tmp.id}`).expect(200);
  });

  it("Neue Teilgruppe am Termin entfernt Zusagen der nicht mehr Eingeladenen", async () => {
    const coach = await login("trainer@dummy.test");
    const benId = await playerId("Ben");
    await send(await login("eltern1@dummy.test"), "put", `/events/${goalieEvent.id}/rsvp?player=${benId}`, { status: "yes" }).expect(200);
    await send(coach, "patch", `/events/${goalieEvent.id}`, { subgroupId: torhueter.id }).expect(200);
    expect(await db.select().from(s.rsvps).where(and(eq(s.rsvps.eventId, goalieEvent.id), eq(s.rsvps.playerId, benId)))).toEqual([]);
  });

  it("Mitteilung an eine Teilgruppe erreicht nur deren Eltern", async () => {
    const coach = await login("trainer@dummy.test");
    const t = (await coach.get("/announcements/targets").expect(200)).body;
    expect(t.subgroups).toEqual([{ id: torhueter.id, teamId: ids.u11, name: "U11: Torhüter" }].map((x) => ({ ...x, name: expect.stringContaining("Torhüter") })));
    await send(await login("eltern@dummy.test"), "post", "/announcements", { targets: [{ subgroupId: torhueter.id }], title: "x", body: "y", clientId: randomUUID() }).expect(403);
    const a = (await send(coach, "post", "/announcements", { targets: [{ subgroupId: torhueter.id }], title: "Torwarttraining", body: "Bitte Schläger mitbringen.", clientId: randomUUID() }).expect(201)).body;
    const petra = (await (await login("eltern@dummy.test")).get("/announcements").expect(200)).body;
    expect(JSON.stringify(petra)).toContain(a.id);
    const ben = (await (await login("eltern1@dummy.test")).get("/announcements").expect(200)).body;
    expect(JSON.stringify(ben)).not.toContain(a.id);
    await (await login("eltern1@dummy.test")).get(`/announcements/${a.id}`).expect(404);
    expect(JSON.stringify((await (await login("manager@dummy.test")).get("/announcements").expect(200)).body)).toContain(a.id);
  });
});

describe("M14 Teil D: Stammteam, Zweitteam, Gast", () => {
  it("Ohne Angabe: Stammteam, wenn noch keins läuft, sonst Zweitteam mit allen Terminen; zweites Stammteam ist 409", async () => {
    const admin = await login("admin@dummy.test");
    const anna = await playerId("Anna");
    await send(admin, "post", `/teams/${ids.u13}/members`, { playerId: anna, kind: "primary" }).expect(409);
    const m = (await send(admin, "post", `/teams/${ids.u13}/members`, { playerId: anna }).expect(201)).body;
    expect(m).toMatchObject({ kind: "secondary", eventsScope: "all" });
    await send(admin, "patch", `/teams/${ids.u13}/members/${anna}`, { kind: "primary" }).expect(409);
    await send(admin, "patch", `/teams/${ids.u13}/members/${anna}`, { position: "goalie" }).expect(200);
    const ov = (await admin.get(`/teams/${ids.u13}/overview`).expect(200)).body;
    expect(ov.players.find((p: any) => p.id === anna)).toMatchObject({ kind: "secondary", eventsScope: "all", position: "goalie" });
  });

  it("Gast sieht nur Termine, zu denen er nominiert ist", async () => {
    const admin = await login("admin@dummy.test");
    const benId = await playerId("Ben");
    const m = (await send(admin, "post", `/teams/${ids.u13}/members`, { playerId: benId, kind: "guest" }).expect(201)).body;
    expect(m).toMatchObject({ kind: "guest", eventsScope: "nominated" });
    const game = (await send(admin, "post", `/teams/${ids.u13}/events`, ev(4, { type: "game" })).expect(201)).body;
    const g = Array.isArray(game) ? game[0] : game.events?.[0] ?? game;
    const ben = await login("eltern1@dummy.test");
    await ben.get(`/events/${g.id}`).expect(404);
    expect((await admin.get(`/events/${g.id}/rsvps`).expect(200)).body.players.some((p: any) => p.playerId === benId)).toBe(false);
    await send(admin, "put", `/events/${g.id}/nominations`, { playerIds: [benId] }).expect(200);
    await ben.get(`/events/${g.id}`).expect(200);
    expect((await myEvents(ben)).find((e) => e.id === g.id).players.map((p: any) => p.firstName)).toEqual(["Ben"]);
    // Auf „alle Termine“ umgestellt: auch ohne Nominierung eingeladen
    await send(admin, "put", `/events/${g.id}/nominations`, { playerIds: [] }).expect(200);
    await send(admin, "patch", `/teams/${ids.u13}/members/${benId}`, { eventsScope: "all" }).expect(200);
    await ben.get(`/events/${g.id}`).expect(200);
  });

  it("SQL-Regel und reine Fassung stimmen überein", async () => {
    const evs = await db.select().from(s.events);
    const players = await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId));
    const ms = await db.select().from(s.teamMemberships);
    const subs = await db.select().from(s.teamSubgroupMembers);
    const noms = await db.select().from(s.eventNominations);
    let checked = 0;
    for (const e of evs) for (const p of players) {
      const pure = invitedBy({ teamId: e.teamId, subgroupId: e.subgroupId, nominatedOnly: e.nominatedOnly, startsAt: e.startsAt }, {
        memberships: ms.filter((m) => m.playerId === p.id),
        subgroupIds: subs.filter((x) => x.playerId === p.id).map((x) => x.subgroupId),
        nominated: noms.some((n) => n.eventId === e.id && n.playerId === p.id),
      });
      expect(await isInvited(db, { id: e.id, teamId: e.teamId, subgroupId: e.subgroupId, startsAt: e.startsAt }, p.id)).toBe(pure);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });
});

describe("Nur nominierte Spieler einladen (Kader für Spiel oder Turnier)", () => {
  type Nominee = { playerId: string; invitedAnyway: boolean; nominated: boolean };
  const outbox = async () => (await db.select().from(s.notifications)).length;
  it("Spiel nur für Nominierte: Stammspieler sehen es erst nach der Nominierung und können dann zusagen", async () => {
    const coach = await login("trainer@dummy.test"), parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna");
    const before = await outbox();
    const [e] = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(60, { type: "game", nominatedOnly: true })).expect(201)).body;
    expect(e.nominatedOnly).toBe(true);
    // Noch niemand nominiert: keine Einladung, kein Termin bei den Eltern, keine Antwort möglich.
    expect(await outbox()).toBe(before);
    await parent.get(`/events/${e.id}`).expect(404);
    expect((await myEvents(parent)).some((x) => x.id === e.id)).toBe(false);
    await send(parent, "put", `/events/${e.id}/rsvp?player=${anna}`, { status: "yes" }).expect(404);
    const list = (await coach.get(`/events/${e.id}/nominations`).expect(200)).body as Nominee[];
    expect(list.length).toBeGreaterThan(1);
    expect(list.every((p) => !p.invitedAnyway && !p.nominated)).toBe(true);
    await send(coach, "put", `/events/${e.id}/nominations`, { playerIds: [anna] }).expect(200);
    expect(await outbox()).toBeGreaterThan(before);
    await parent.get(`/events/${e.id}`).expect(200);
    await send(parent, "put", `/events/${e.id}/rsvp?player=${anna}`, { status: "yes" }).expect(200);
    const rs = (await coach.get(`/events/${e.id}/rsvps`).expect(200)).body;
    expect(rs.players.map((p: { playerId: string }) => p.playerId)).toEqual([anna]);
    // Zurücknehmen: Zusage weg, Termin wieder unsichtbar.
    await send(coach, "put", `/events/${e.id}/nominations`, { playerIds: [] }).expect(200);
    expect(await db.select().from(s.rsvps).where(eq(s.rsvps.eventId, e.id))).toHaveLength(0);
    await parent.get(`/events/${e.id}`).expect(404);
  });

  it("QA 27.12. (ISSUE-001): Übersicht und Kalender sagen, dass der Termin nur für Nominierte ist, auch ohne Auswahl", async () => {
    const coach = await login("trainer@dummy.test");
    const [e] = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(9, { type: "game", nominatedOnly: true })).expect(201)).body;
    const from = new Date().toISOString(), to = new Date(Date.now() + 12 * 86400_000).toISOString();
    const overview = async () => (await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body.upcoming as { id: string; nominatedOnly: boolean; nobodyNominated: boolean; counts: unknown }[];
    const up = await overview();
    const none = { yes: 0, maybe: 0, no: 0, open: 0 };
    expect(up.find((x) => x.id === e.id)).toMatchObject({ nominatedOnly: true, nobodyNominated: true, counts: none });
    expect(up.filter((x) => x.id !== e.id).every((x) => !x.nobodyNominated)).toBe(true);
    expect(up.filter((x) => x.id !== e.id).some((x) => x.nominatedOnly === false)).toBe(true);
    const cal = (await coach.get(`/events?from=${from}&to=${to}`).expect(200)).body.events as { id: string; nominatedOnly: boolean }[];
    expect(cal.find((x) => x.id === e.id)?.nominatedOnly).toBe(true);
    // Review: Wer erst bis zum Termin ins Team kommt, zählt noch nicht zum Kader von heute, ist aber nominiert.
    const [guest] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Gast", lastName: "Später", birthDate: "2015-01-01" }).returning();
    await db.insert(s.teamMemberships).values({ playerId: guest!.id, teamId: ids.u11, kind: "guest", validFrom: new Date(Date.now() + 86400_000) });
    await send(coach, "put", `/events/${e.id}/nominations`, { playerIds: [guest!.id] }).expect(200);
    expect((await overview()).find((x) => x.id === e.id)).toMatchObject({ nobodyNominated: false, counts: none });
    await db.delete(s.teamMemberships).where(eq(s.teamMemberships.playerId, guest!.id));
    await db.delete(s.players).where(eq(s.players.id, guest!.id));
    await db.delete(s.events).where(eq(s.events.id, e.id));
  });

  it("Umstellen: wer zugesagt hat, bleibt nominiert; andere Antworten fallen weg; zurück zum ganzen Team geht", async () => {
    const coach = await login("trainer@dummy.test"), parent = await login("eltern@dummy.test");
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    const [e] = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(61, { type: "tournament" })).expect(201)).body;
    await send(coach, "put", `/events/${e.id}/rsvp?player=${anna}`, { status: "yes" }).expect(200);
    await send(coach, "put", `/events/${e.id}/rsvp?player=${ben}`, { status: "maybe" }).expect(200);
    // Eltern dürfen nicht umstellen.
    await send(parent, "patch", `/events/${e.id}`, { nominatedOnly: true }).expect(403);
    const before = await outbox();
    await send(coach, "patch", `/events/${e.id}`, { nominatedOnly: true, subgroupId: null }).expect(200);
    expect(await outbox()).toBe(before);
    const kept = await db.select({ p: s.rsvps.playerId, st: s.rsvps.status }).from(s.rsvps).where(eq(s.rsvps.eventId, e.id));
    expect(kept).toEqual([{ p: anna, st: "yes" }]);
    const list = (await coach.get(`/events/${e.id}/nominations`).expect(200)).body as Nominee[];
    expect(list.filter((p) => p.nominated).map((p) => p.playerId)).toEqual([anna]);
    await send(coach, "patch", `/events/${e.id}`, { nominatedOnly: false, subgroupId: null }).expect(200);
    expect(await isInvited(db, { id: e.id, teamId: ids.u11, subgroupId: null, startsAt: new Date(e.startsAt) }, ben)).toBe(true);
    expect(await outbox()).toBeGreaterThan(before);
  });

  it("Umstellen: Fahrt und Dienst einer nicht mehr eingeladenen Familie entfallen, alle Betroffenen erfahren es", async () => {
    const coach = await login("trainer@dummy.test"), parent = await login("eltern@dummy.test"), benParent = await login("eltern1@dummy.test");
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    const uid = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
    const annaUser = await uid("eltern@dummy.test"), benUser = await uid("eltern1@dummy.test");
    const e = await setup(63);
    async function setup(days: number) {
      const [x] = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(days, { type: "game" })).expect(201)).body;
      const offer = { seats: 3, departurePlace: "Parkplatz", departsAt: new Date(new Date(x.startsAt).getTime() - 3600_000).toISOString() };
      const ride = (await send(benParent, "post", `/events/${x.id}/carpools`, offer).expect(201)).body;
      await send(parent, "post", `/events/${x.id}/carpools`, offer).expect(201);
      await send(parent, "put", `/carpools/${ride.id}/riders?player=${anna}`).expect(200);
      const [task] = await db.insert(s.helperTasks).values({ eventId: x.id, kind: "Kuchen", slots: 2, createdBy: annaUser }).returning();
      await db.insert(s.helperSignups).values([{ taskId: task!.id, userId: benUser, forPlayerId: ben }, { taskId: task!.id, userId: annaUser, forPlayerId: anna }]);
      await send(coach, "put", `/events/${x.id}/rsvp?player=${anna}`, { status: "yes" }).expect(200);
      return x;
    }
    const state = async (id: string) => ({
      drivers: (await db.select().from(s.carpools).where(eq(s.carpools.eventId, id))).map((c) => c.driverUserId),
      helpers: (await db.select({ u: s.helperSignups.userId }).from(s.helperSignups).innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId)).where(eq(s.helperTasks.eventId, id))).map((h) => h.u),
    });
    await send(coach, "patch", `/events/${e.id}`, { nominatedOnly: true, subgroupId: null }).expect(200);
    await benParent.get(`/events/${e.id}`).expect(404);
    // Annas Familie bleibt mit eigener Fahrt und Dienst dabei, Bens Fahrt und Dienst sind weg.
    expect(await state(e.id)).toEqual({ drivers: [annaUser], helpers: [annaUser] });
    const sent = (await db.select().from(s.notifications)).filter((n) => (n.payload as { eventId?: string }).eventId === e.id && n.channel === "email");
    expect(sent.filter((n) => n.kind === "carpool_deleted").map((n) => n.userId).sort()).toEqual([annaUser, benUser].sort());
    expect(sent.filter((n) => n.kind === "helper_removed").map((n) => n.userId)).toEqual([benUser]);
    // QA 27.12. (ISSUE-002): Wer den Termin nicht mehr sieht, bekommt keinen Link darauf; Annas Familie behält ihn.
    const url = (n: { kind: string; payload: unknown } | undefined) => buildPush(n!.kind, n!.payload as Parameters<typeof buildPush>[1], ids.clubId).url;
    const mail = (n: { kind: string; payload: unknown } | undefined) => buildMail(n!.kind, n!.payload as Parameters<typeof buildMail>[1], { name: "x", email: "x@dummy.test" }, "http://web", ids.clubId).text;
    for (const kind of ["carpool_deleted", "helper_removed"]) {
      const n = sent.find((x) => x.kind === kind && x.userId === benUser);
      expect(url(n)).toBe(`/me?club=${ids.clubId}`);
      expect(mail(n)).toContain(`Deine Termine: http://web/me?club=${ids.clubId}`);
    }
    const kept = sent.find((x) => x.kind === "carpool_deleted" && x.userId === annaUser);
    expect(url(kept)).toBe(`/events/${e.id}?club=${ids.clubId}`);
    expect(mail(kept)).toContain(`Zusagen und Details: http://web/events/${e.id}`);
    // Nominierung zurücknehmen wirkt genauso.
    await send(coach, "put", `/events/${e.id}/nominations`, { playerIds: [], expected: [anna] }).expect(200);
    expect(await state(e.id)).toEqual({ drivers: [], helpers: [] });
  });

  it("Eine veraltete Liste überschreibt die Nominierung nicht (409), Zusagen bleiben", async () => {
    const coach = await login("trainer@dummy.test");
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    const [e] = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(64, { type: "game" })).expect(201)).body;
    await send(coach, "put", `/events/${e.id}/rsvp?player=${anna}`, { status: "yes" }).expect(200);
    await send(coach, "patch", `/events/${e.id}`, { nominatedOnly: true, subgroupId: null }).expect(200);
    await send(coach, "put", `/events/${e.id}/nominations`, { playerIds: [ben], expected: [] }).expect(409);
    expect(await db.select().from(s.rsvps).where(eq(s.rsvps.eventId, e.id))).toHaveLength(1);
    await send(coach, "put", `/events/${e.id}/nominations`, { playerIds: [anna, ben], expected: [anna] }).expect(200);
  });

  it("Trainingsbericht: „nicht erfasst“ zählt nur Eingeladene", async () => {
    const coach = await login("trainer@dummy.test");
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
    const missing = async () => {
      const r = (await coach.get(`/teams/${ids.u11}/training-report?from=${day(-5)}&to=${day(1)}`).expect(200)).body;
      const of = (id: string) => r.players.find((p: { playerId: string }) => p.playerId === id)?.notRecorded ?? 0;
      return [of(anna), of(ben)];
    };
    const before = await missing();
    const [e] = await db.insert(s.events).values({ teamId: ids.u11, type: "game", nominatedOnly: true, location: "Halle",
      startsAt: new Date(Date.now() - 86400_000), endsAt: new Date(Date.now() - 82800_000) }).returning();
    await db.insert(s.eventNominations).values({ eventId: e!.id, playerId: anna, nominatedBy: (await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test")))[0]!.id });
    expect(await missing()).toEqual([before[0] + 1, before[1]]);
  });

  it("Teilgruppe und „nur Nominierte“ zusammen gibt es nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const [g] = await db.select().from(s.teamSubgroups).where(eq(s.teamSubgroups.teamId, ids.u11));
    await send(coach, "post", `/teams/${ids.u11}/events`, ev(62, { nominatedOnly: true, subgroupId: g!.id })).expect(400);
    const [e] = (await send(coach, "post", `/teams/${ids.u11}/events`, ev(62, { nominatedOnly: true })).expect(201)).body;
    await send(coach, "patch", `/events/${e.id}`, { subgroupId: g!.id }).expect(400);
  });

  it("die reine Regel und die SQL-Regel sagen auch hier dasselbe", async () => {
    const evs = (await db.select().from(s.events)).filter((e) => e.nominatedOnly);
    const noms = await db.select().from(s.eventNominations), ms = await db.select().from(s.teamMemberships);
    expect(evs.length).toBeGreaterThan(0);
    for (const e of evs) for (const p of await db.select().from(s.players)) {
      const pure = invitedBy({ ...e }, { memberships: ms.filter((m) => m.playerId === p.id), subgroupIds: [], nominated: noms.some((n) => n.eventId === e.id && n.playerId === p.id) });
      expect(await isInvited(db, e, p.id)).toBe(pure);
    }
  });
});

describe("0.9.0 Teil A: Saisonwechsel übernimmt Teilgruppen", () => {
  it("Teilgruppen wandern mit, Mitglied bleibt nur, wer ins Nachfolgeteam wechselt", async () => {
    const admin = await login("admin@dummy.test");
    const now = new Date();
    const u11 = (await db.select({ playerId: s.teamMemberships.playerId }).from(s.teamMemberships).where(eq(s.teamMemberships.teamId, ids.u11)))
      .map((m) => m.playerId);
    const members = [...new Set(u11)];
    expect(members.length).toBeGreaterThan(1);
    const [sub] = await db.insert(s.teamSubgroups).values({ clubId: ids.clubId, teamId: ids.u11, name: "Reihe Saisonwechsel", sort: 7 }).returning();
    await db.insert(s.teamSubgroupMembers).values(members.map((playerId) => ({ subgroupId: sub!.id, playerId })));
    const [season] = await db.select().from(s.seasons).where(eq(s.seasons.clubId, ids.clubId));
    const next = (await send(admin, "post", "/seasons", { name: "2027/28", startDate: `${now.getUTCFullYear() + 1}-08-01`, endDate: `${now.getUTCFullYear() + 2}-07-31` }).expect(201)).body;
    const leaver = members[0]!;
    const r = (await send(admin, "post", `/seasons/${season!.id}/rollover`, {
      targetSeasonId: next.id,
      teams: [{ fromTeamId: ids.u11, name: "U11", ageGroup: "U11" }, { fromTeamId: ids.u13, name: "U13", ageGroup: "U13", copySubgroups: false }],
      moves: [{ playerId: leaver, fromTeamId: ids.u11, toFromTeamId: null }],
    }).expect(201)).body;
    expect(r.subgroups).toBeGreaterThanOrEqual(1);
    const [newU11] = await db.select().from(s.teams).where(eq(s.teams.previousTeamId, ids.u11));
    const [ns] = await db.select().from(s.teamSubgroups).where(and(eq(s.teamSubgroups.teamId, newU11!.id), eq(s.teamSubgroups.name, "Reihe Saisonwechsel")));
    expect(ns!.sort).toBe(7);
    const nm = (await db.select().from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, ns!.id))).map((m) => m.playerId);
    expect(nm).not.toContain(leaver);
    expect(nm.length).toBe(members.length - 1);
    // Die alte Teilgruppe bleibt am alten Team.
    expect((await db.select().from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, sub!.id))).length).toBe(members.length);
    const [newU13] = await db.select().from(s.teams).where(eq(s.teams.previousTeamId, ids.u13));
    expect((await db.select().from(s.teamSubgroups).where(eq(s.teamSubgroups.teamId, newU13!.id))).length).toBe(0);
  });
});
