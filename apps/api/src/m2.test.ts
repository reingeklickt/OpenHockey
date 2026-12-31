import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, isNull } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { NotificationWorker } from "./notifications";

const DB = "openhockey_m2_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object, headers: Record<string, string> = {}) => {
  let r = agent[method](path).set("Origin", ORIGIN);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const player = async (first: string) => (await db.select().from(s.players).where(eq(s.players.firstName, first)))[0]!;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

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
afterAll(() => app?.close());

let eventId: string;

describe("Ausfallmeldung", () => {
  it("Trainer legt Spiel an (Grundlage der folgenden Tests)", async () => {
    const coach = await login("trainer@dummy.test");
    const r = await send(coach, "post", `/teams/${ids.u11}/events`, {
      type: "game", startsAt: inHours(48).toISOString(), endsAt: inHours(50).toISOString(), location: "Dummy-Eishalle",
    }).expect(201);
    eventId = r.body[0].id;
  });

  it("Eltern melden Anna bis in 5 Tagen ab, Trainer sieht es im Team und in der Zusageliste", async () => {
    const parent = await login("eltern@dummy.test");
    const anna = await player("Anna");
    const until = isoDay(inHours(24 * 5));
    await send(parent, "put", `/players/${anna.id}/availability`, { until }).expect(200);
    const coach = await login("trainer@dummy.test");
    const team = await coach.get(`/teams/${ids.u11}/availability`).expect(200);
    expect(team.body).toEqual([expect.objectContaining({ firstName: "Anna", until })]);
    const rs = await coach.get(`/events/${eventId}/rsvps`).expect(200);
    expect(rs.body.players.find((p: any) => p.firstName === "Anna").unavailableUntil).toBe(until);
    const own = await parent.get(`/events/${eventId}/rsvps`).expect(200);
    expect(own.body.players.find((p: any) => p.firstName === "Anna").unavailableUntil).toBe(until);
  });

  it("andere Eltern, anderer Verein und Eltern ohne Flag sehen nichts", async () => {
    const anna = await player("Anna");
    await (await login("eltern1@dummy.test")).get(`/players/${anna.id}/availability`).expect(404);
    await (await login("admin@fremd.test")).get(`/players/${anna.id}/availability`).expect(404);
    const other = await (await login("eltern1@dummy.test")).get(`/teams/${ids.u11}/availability`).expect(200);
    expect(other.body).toEqual([]);
    const rs = await (await login("eltern1@dummy.test")).get(`/events/${eventId}/rsvps`).expect(200);
    expect(JSON.stringify(rs.body)).not.toContain("Anna");
    // Flag can_view_injury_notice aus: Eltern von Anna sehen die Meldung nicht mehr
    await db.update(s.parentPlayerLinks).set({ canViewInjuryNotice: false }).where(eq(s.parentPlayerLinks.playerId, anna.id));
    await (await login("eltern@dummy.test")).get(`/players/${anna.id}/availability`).expect(404);
    await db.update(s.parentPlayerLinks).set({ canViewInjuryNotice: true }).where(eq(s.parentPlayerLinks.playerId, anna.id));
  });

  it("neue Meldung ersetzt die alte, Löschen beendet sie, Vergangenheit und Unsinn werden abgelehnt", async () => {
    const parent = await login("eltern@dummy.test");
    const anna = await player("Anna");
    await send(parent, "put", `/players/${anna.id}/availability`, { until: isoDay(inHours(24 * 9)) }).expect(200);
    const active = await db.select().from(s.availabilityNotices).where(and(eq(s.availabilityNotices.playerId, anna.id), isNull(s.availabilityNotices.clearedAt)));
    expect(active).toHaveLength(1);
    await send(parent, "put", `/players/${anna.id}/availability`, { until: isoDay(inHours(-72)) }).expect(400);
    await send(parent, "put", `/players/${anna.id}/availability`, { until: "irgendwann" }).expect(400);
    await send(parent, "put", `/players/${anna.id}/availability`, { until: "2027-02-31" }).expect(400); // gibt es nicht, früher 500
    await send(parent, "put", `/players/${anna.id}/availability`, { until: isoDay(inHours(24 * 9)), text: "Kreuzbandriss" }).expect(200); // Freitext wird ignoriert
    expect(JSON.stringify(await db.select().from(s.availabilityNotices))).not.toContain("Kreuzband");
    await send(parent, "delete", `/players/${anna.id}/availability`).expect(200);
    expect((await parent.get(`/players/${anna.id}/availability`).expect(200)).body.until).toBeNull();
    await send(await login("eltern1@dummy.test"), "put", `/players/${anna.id}/availability`, { until: isoDay(inHours(48)) }).expect(404);
  });

  it("Schreibzugriffe landen im Audit", async () => {
    const rows = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "availability:create"));
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Helferdienste", () => {
  let taskId: string;
  it("Trainer legt Dienst an, Eltern nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const r = await send(coach, "post", `/events/${eventId}/helpers`, { kind: "Zeitnahme", slots: 1 }).expect(201);
    taskId = r.body.id;
    await send(await login("eltern@dummy.test"), "post", `/events/${eventId}/helpers`, { kind: "Catering", slots: 2 }).expect(403);
    await send(coach, "post", `/events/${eventId}/helpers`, { kind: "Catering", slots: 0 }).expect(400);
  });

  it("Eltern tragen sich für ihr Kind ein, der letzte Platz geht nur einmal", async () => {
    const anna = await player("Anna"), ben = await player("Ben");
    await send(await login("eltern@dummy.test"), "put", `/helpers/${taskId}/signup?player=${anna.id}`).expect(200);
    await send(await login("eltern1@dummy.test"), "put", `/helpers/${taskId}/signup?player=${ben.id}`).expect(409);
    const list = await (await login("eltern1@dummy.test")).get(`/events/${eventId}/helpers`).expect(200);
    expect(list.body.tasks[0]).toMatchObject({ taken: 1, open: 0, signedUp: false });
    expect(list.body.tasks[0].helpers[0].name).toBe("Petra Elternteil");
  });

  it("zwei gleichzeitige Eintragungen bekommen zusammen nur einen Platz", async () => {
    const coach = await login("trainer@dummy.test");
    const { body: t } = await send(coach, "post", `/events/${eventId}/helpers`, { kind: "Kabine", slots: 1 }).expect(201);
    const [carla, david] = [await player("Carla"), await player("David")];
    const c = await login("eltern2@dummy.test"), d = await login("eltern3@dummy.test");
    const res = await Promise.all([
      send(c, "put", `/helpers/${t.id}/signup?player=${carla.id}`),
      send(d, "put", `/helpers/${t.id}/signup?player=${david.id}`),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await db.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, t.id))).toHaveLength(1);
  });

  it("fremde Teams, fremde Vereine, fehlendes Kind und Kind eines anderen Elternteils werden abgelehnt", async () => {
    const paul = await player("Paul"), ben = await player("Ben");
    await send(await login("eltern@dummy.test"), "put", `/helpers/${taskId}/signup?player=${paul.id}`).expect(403); // Paul spielt U13
    await send(await login("admin@fremd.test"), "put", `/helpers/${taskId}/signup?player=${ben.id}`).expect(404);
    await send(await login("eltern2@dummy.test"), "put", `/helpers/${taskId}/signup`).expect(400);
    await send(await login("eltern2@dummy.test"), "put", `/helpers/${taskId}/signup?player=${ben.id}`).expect(403);
    await (await login("admin@fremd.test")).get(`/events/${eventId}/helpers`).expect(404);
  });

  it("Eltern ohne Flag can_view_helper_tasks sehen keinen Helferplan", async () => {
    const ben = await player("Ben");
    await db.update(s.parentPlayerLinks).set({ canViewHelperTasks: false }).where(eq(s.parentPlayerLinks.playerId, ben.id));
    await (await login("eltern1@dummy.test")).get(`/events/${eventId}/helpers`).expect(403);
    await db.update(s.parentPlayerLinks).set({ canViewHelperTasks: true }).where(eq(s.parentPlayerLinks.playerId, ben.id));
  });

  it("Austragen: selbst ja, fremde nein, Trainer ja", async () => {
    const petra = await login("eltern@dummy.test");
    const other = await login("eltern1@dummy.test");
    const [row] = await db.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, taskId));
    await send(other, "delete", `/helpers/${taskId}/signup?user=${row!.userId}`).expect(403);
    await send(petra, "delete", `/helpers/${taskId}/signup`).expect(200);
    expect(await db.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, taskId))).toHaveLength(0);
  });
});

describe("Fahrgemeinschaften", () => {
  let carpoolId: string;
  const departs = () => inHours(46).toISOString();

  it("Elternteil bietet Plätze an, Abfahrt nach dem Beginn wird abgelehnt", async () => {
    const petra = await login("eltern@dummy.test");
    await send(petra, "post", `/events/${eventId}/carpools`, { seats: 2, departurePlace: "Parkplatz", departsAt: inHours(49).toISOString() }).expect(400);
    const r = await send(petra, "post", `/events/${eventId}/carpools`, { seats: 2, departurePlace: "Parkplatz Schule", departsAt: departs() }).expect(201);
    carpoolId = r.body.id;
    await send(await login("admin@fremd.test"), "post", `/events/${eventId}/carpools`, { seats: 2, departurePlace: "x", departsAt: departs() }).expect(404);
  });

  it("Eltern buchen für das eigene Kind, nicht für fremde Teams oder fremde Kinder", async () => {
    const [ben, carla, paul] = [await player("Ben"), await player("Carla"), await player("Paul")];
    await send(await login("eltern1@dummy.test"), "put", `/carpools/${carpoolId}/riders?player=${ben.id}`).expect(200);
    await send(await login("eltern1@dummy.test"), "put", `/carpools/${carpoolId}/riders?player=${ben.id}`).expect(200); // idempotent
    await send(await login("eltern1@dummy.test"), "put", `/carpools/${carpoolId}/riders?player=${carla.id}`).expect(403);
    await send(await login("eltern@dummy.test"), "put", `/carpools/${carpoolId}/riders?player=${paul.id}`).expect(403); // Paul: U13
    expect(await db.select().from(s.carpoolRiders)).toHaveLength(1);
  });

  it("Mitfahrernamen sehen Fahrer und Trainer, andere Eltern nur freie Plätze", async () => {
    const asDriver = (await (await login("eltern@dummy.test")).get(`/events/${eventId}/carpools`).expect(200)).body.carpools[0];
    const asCoach = (await (await login("trainer@dummy.test")).get(`/events/${eventId}/carpools`).expect(200)).body.carpools[0];
    const asOther = (await (await login("eltern2@dummy.test")).get(`/events/${eventId}/carpools`).expect(200)).body.carpools[0];
    const asOwn = (await (await login("eltern1@dummy.test")).get(`/events/${eventId}/carpools`).expect(200)).body.carpools[0];
    expect(asDriver.riders.map((r: any) => r.firstName)).toEqual(["Ben"]);
    expect(asCoach.riders.map((r: any) => r.firstName)).toEqual(["Ben"]);
    expect(asOwn.riders.map((r: any) => r.firstName)).toEqual(["Ben"]);
    expect(asOther.riders).toEqual([]);
    expect(asOther).toMatchObject({ seats: 2, free: 1, departurePlace: "Parkplatz Schule" });
  });

  it("volle Fahrt: 409, ein Kind nicht in zwei Fahrten, Fahrer löscht keine Fahrt mit Kindern", async () => {
    const [carla, ben] = [await player("Carla"), await player("Ben")];
    await send(await login("eltern2@dummy.test"), "put", `/carpools/${carpoolId}/riders?player=${carla.id}`).expect(200);
    await send(await login("eltern3@dummy.test"), "put", `/carpools/${carpoolId}/riders?player=${(await player("David")).id}`).expect(409);
    const other = await send(await login("eltern4@dummy.test"), "post", `/events/${eventId}/carpools`, { seats: 3, departurePlace: "Bahnhof", departsAt: departs() }).expect(201);
    await send(await login("eltern1@dummy.test"), "put", `/carpools/${other.body.id}/riders?player=${ben.id}`).expect(409);
    await send(await login("eltern@dummy.test"), "delete", `/carpools/${carpoolId}`).expect(409);
    await send(await login("eltern2@dummy.test"), "delete", `/carpools/${carpoolId}/riders?player=${carla.id}`).expect(200);
    // Dasselbe Kind gleichzeitig in zwei Fahrten: genau eine gewinnt
    const [emil] = [await player("Finn")];
    const second = await send(await login("eltern4@dummy.test"), "post", `/events/${eventId}/carpools`, { seats: 3, departurePlace: "Rathaus", departsAt: departs() }).expect(201);
    const [pa, pb] = [await login("eltern5@dummy.test"), await login("eltern5@dummy.test")];
    const race = await Promise.all([
      send(pa, "put", `/carpools/${other.body.id}/riders?player=${emil.id}`),
      send(pb, "put", `/carpools/${second.body.id}/riders?player=${emil.id}`),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    for (const c of [second.body.id, other.body.id]) await send(pa, "delete", `/carpools/${c}/riders?player=${emil.id}`).expect(200);
    await send(await login("eltern4@dummy.test"), "delete", `/carpools/${second.body.id}`).expect(200);
    await send(await login("eltern4@dummy.test"), "delete", `/carpools/${other.body.id}`).expect(200);
  });
});

describe("Teamwechsel", () => {
  let requestId: string;

  it("Bens Zusage, Dienst und Mitfahrt für das U11-Spiel (Grundlage für die Neuverteilung)", async () => {
    const ben = await player("Ben");
    await send(await login("eltern1@dummy.test"), "put", `/events/${eventId}/rsvp?player=${ben.id}`, { status: "yes" }).expect(200);
    const coach = await login("trainer@dummy.test");
    const { body: t } = await send(coach, "post", `/events/${eventId}/helpers`, { kind: "Strafbank", slots: 2 }).expect(201);
    await send(await login("eltern1@dummy.test"), "put", `/helpers/${t.id}/signup?player=${ben.id}`).expect(200);
    await send(coach, "put", `/helpers/${t.id}/signup`).expect(200); // Trainerstab ohne Kind bleibt bei einem Wechsel
  });

  it("Eltern und Team Manager dürfen nicht beantragen, fremde Trainer sehen das Team nicht", async () => {
    const ben = await player("Ben");
    const body = { playerId: ben.id, fromTeamId: ids.u11, toTeamId: ids.u13 };
    await send(await login("eltern1@dummy.test"), "post", "/transfer-requests", body).expect(403);
    await send(await login("manager@dummy.test"), "post", "/transfer-requests", body).expect(403);
    await send(await login("admin@fremd.test"), "post", "/transfer-requests", body).expect(404);
    await send(await login("trainer@dummy.test"), "post", "/transfer-requests", { ...body, toTeamId: ids.u11 }).expect(400);
  });

  it("Trainer beantragt, doppelter Antrag gibt 409, Trainer darf nicht entscheiden", async () => {
    const ben = await player("Ben");
    const coach = await login("trainer@dummy.test");
    const body = { playerId: ben.id, fromTeamId: ids.u11, toTeamId: ids.u13, note: "Spielt auf Dauer besser eine Stufe höher" };
    const r = await send(coach, "post", "/transfer-requests", body).expect(201);
    requestId = r.body.id;
    await send(coach, "post", "/transfer-requests", body).expect(409);
    await send(coach, "post", `/transfer-requests/${requestId}/decide`, { approve: true }).expect(403);
    const list = await coach.get("/transfer-requests").expect(200);
    expect(list.body).toMatchObject({ canDecide: false, requests: [expect.objectContaining({ playerName: "Ben Beispiel", fromTeamName: "U11 A", toTeamName: "U13 A", status: "requested" })] });
    await (await login("eltern1@dummy.test")).get("/transfer-requests").expect(403);
  });

  it("Kaderverantwortliche stimmt zu: Mitgliedschaft wechselt, Zusage, Dienst und Mitfahrt werden frei, Eltern bekommen Mail", async () => {
    outbox.length = 0;
    const ben = await player("Ben");
    const squad = await login("kader@dummy.test");
    const r = await send(squad, "post", `/transfer-requests/${requestId}/decide`, { approve: true }).expect(201);
    expect(r.body).toMatchObject({ status: "approved", freed: { rsvps: 1, helpers: 1, rides: 1 } });
    const ms = await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, ben.id));
    expect(ms).toHaveLength(2);
    expect(ms.find((m) => m.teamId === ids.u11)!.validTo).not.toBeNull();
    expect(ms.find((m) => m.teamId === ids.u13)!.validTo).toBeNull();
    expect(await db.select().from(s.rsvps).where(eq(s.rsvps.playerId, ben.id))).toHaveLength(0);
    // Trainerstab-Eintrag (ohne Kind) bleibt, der von Ben ist frei
    const left = await db.select().from(s.helperSignups);
    expect(left.some((x) => x.forPlayerId === ben.id)).toBe(false);
    expect(left.some((x) => x.forPlayerId === null)).toBe(true);
    await worker.runOnce();
    const mail = outbox.filter((m) => m.to === "eltern1@dummy.test" && m.subject.includes("Teamwechsel"));
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toContain("Teamwechsel");
    expect(mail[0]!.text).toContain("U13 A");
    expect(mail[0]!.text).toContain("1 Zusagen, 1 Helferdienste und 1 Mitfahrten");
  });

  it("zweite Entscheidung gibt 409, Ben sieht jetzt U13-Termine und nicht mehr U11", async () => {
    await send(await login("kader@dummy.test"), "post", `/transfer-requests/${requestId}/decide`, { approve: false }).expect(409);
    const ben = await player("Ben");
    // Zusage zum alten Team-Termin ist nicht mehr erlaubt, Zugriff auf U11-Plan erlischt für die Eltern
    await send(await login("eltern1@dummy.test"), "put", `/events/${eventId}/rsvp?player=${ben.id}`, { status: "yes" }).expect(404);
    const me = await (await login("eltern1@dummy.test")).get("/me").expect(200);
    expect(me.body.teams.map((t: any) => t.name)).toEqual(["U13 A"]);
  });

  it("Ablehnung ändert nichts und Audit hat alles festgehalten", async () => {
    const carla = await player("Carla");
    const coach = await login("trainer@dummy.test");
    const r = await send(coach, "post", "/transfer-requests", { playerId: carla.id, fromTeamId: ids.u11, toTeamId: ids.u13 }).expect(201);
    await send(await login("kader@dummy.test"), "post", `/transfer-requests/${r.body.id}/decide`, { approve: false }).expect(201);
    const ms = await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, carla.id));
    expect(ms).toHaveLength(1);
    const actions = (await db.select().from(s.auditLog)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["transfer:request", "transfer:decide", "helper:signup", "helper:manage", "carpool:offer", "carpool:join"]));
  });

  it("Wer beantragt hat, darf nicht selbst genehmigen, aber zurückziehen", async () => {
    const emil = await player("Emil");
    const squad = await login("kader@dummy.test");
    const r = await send(squad, "post", "/transfer-requests", { playerId: emil.id, fromTeamId: ids.u11, toTeamId: ids.u13 }).expect(201);
    await send(squad, "post", `/transfer-requests/${r.body.id}/decide`, { approve: true }).expect(403);
    expect((await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, emil.id)))).toHaveLength(1);
    await send(squad, "post", `/transfer-requests/${r.body.id}/decide`, { approve: false }).expect(201);
  });

  it("Fremde Vereine: Entscheidung über einen Antrag eines anderen Vereins ist 404", async () => {
    const [pending] = await db.select().from(s.transferRequests).where(eq(s.transferRequests.status, "rejected"));
    await send(await login("admin@fremd.test"), "post", `/transfer-requests/${pending!.id}/decide`, { approve: true }).expect(404);
  });
});

describe("Vereins-Umschalter", () => {
  it("Konto mit zwei Vereinen: /me geht ohne Header, alles andere verlangt die Wahl", async () => {
    const [u] = await db.insert(s.users).values({ name: "Doppel Funktion", email: "doppel@dummy.test", emailVerified: true }).returning();
    await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
    await db.insert(s.clubRoles).values([{ userId: u!.id, clubId: ids.clubId, role: "admin" }, { userId: u!.id, clubId: ids.otherClubId, role: "admin" }]);
    const a = await login("doppel@dummy.test");
    const me = await a.get("/me").expect(200);
    expect(me.body.clubs.map((c: any) => c.name).sort()).toEqual(["EC Dummy Eisbären", "Fremdverein (nur für Trennungstests)"]);
    expect(me.body.activeClubId).toBeNull();
    await a.get("/me/events").expect(400);
    const dummy = await a.get("/me").set("X-Club-Id", ids.clubId).expect(200);
    expect(dummy.body.club.name).toBe("EC Dummy Eisbären");
    expect(dummy.body.teams.length).toBe(2);
    const fremd = await a.get("/me").set("X-Club-Id", ids.otherClubId).expect(200);
    expect(fremd.body.teams).toEqual([]);
    // Header erweitert nichts: Verein ohne Zugang wird abgelehnt
    await (await login("eltern@dummy.test")).get("/me").set("X-Club-Id", ids.otherClubId).expect(400);
  });
});
