import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, isNull, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { NotificationWorker, OUTBOX_RETENTION_MS } from "./notifications";
import { csvHash } from "./csv-import";

const DB = "openhockey_m4_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
let db: ReturnType<typeof createDb>["db"];
let seasonId: string;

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
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const activeTeams = async (playerId: string) => (await db.select().from(s.teamMemberships)
  .where(and(eq(s.teamMemberships.playerId, playerId), isNull(s.teamMemberships.validTo)))).map((m) => m.teamId);

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  seasonId = (await db.select().from(s.seasons).where(eq(s.seasons.clubId, ids.clubId)))[0]!.id;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  worker = app.get(NotificationWorker);
});
afterAll(() => app?.close());

describe("Stammdaten", () => {
  it("Saisons: nur Admin, keine Überschneidung, Ende nach Beginn", async () => {
    const admin = await login("admin@dummy.test");
    await send(await login("kader@dummy.test"), "post", "/seasons", { name: "2027/28", startDate: "2027-08-01", endDate: "2028-07-31" }).expect(403);
    await send(await login("trainer@dummy.test"), "post", "/seasons", { name: "2027/28", startDate: "2027-08-01", endDate: "2028-07-31" }).expect(403);
    await send(admin, "post", "/seasons", { name: "Kaputt", startDate: "2027-08-01", endDate: "2027-07-31" }).expect(400);
    await send(admin, "post", "/seasons", { name: "Überlappt", startDate: "2027-07-01", endDate: "2028-06-30" }).expect(409);
    const r = await send(admin, "post", "/seasons", { name: "2027/28", startDate: "2027-08-01", endDate: "2028-07-31" }).expect(201);
    await send(admin, "patch", `/seasons/${r.body.id}`, { startDate: "2027-07-15" }).expect(409); // überlappt jetzt die laufende Saison
    // fremder Verein sieht und ändert nichts
    await send(await login("admin@fremd.test"), "patch", `/seasons/${r.body.id}`, { name: "x" }).expect(404);
    expect((await (await login("kader@dummy.test")).get("/seasons").expect(200)).body.map((x: any) => x.name)).toEqual(["2026/27", "2027/28"]);
  });

  it("Saisonnamen sind je Verein eindeutig, auch bei anderer Schreibweise (#7)", async () => {
    const admin = await login("admin@dummy.test");
    const dup = await send(admin, "post", "/seasons", { name: " 2026/27 ", startDate: "2029-08-01", endDate: "2030-07-31" }).expect(409);
    expect(dup.body.message).toMatch(/Saison mit diesem Namen gibt es schon/);
    const r = await send(admin, "post", "/seasons", { name: "2029/30", startDate: "2029-08-01", endDate: "2030-07-31" }).expect(201);
    await send(admin, "patch", `/seasons/${r.body.id}`, { name: "2027/28" }).expect(409);
    // Ein anderer Verein darf denselben Namen haben.
    await send(await login("admin@fremd.test"), "post", "/seasons", { name: "2029/30", startDate: "2029-08-01", endDate: "2030-07-31" }).expect(201);
  });

  it("Fehlerdetails sind deutsch, auch für Pflichtfelder und Formate", async () => {
    const admin = await login("admin@dummy.test");
    const cases = [{ name: "" }, { name: "x", startDate: "31.12.2027" }, {}];
    for (const body of cases) {
      const details: string[] = (await send(admin, "post", "/seasons", body).expect(400)).body.details;
      expect(details.length).toBeGreaterThan(0);
      for (const d of details) expect(d).not.toMatch(/Required|String must|Invalid|Expected|received/);
    }
    const p: string[] = (await send(admin, "post", "/players", { firstName: "", lastName: "x", birthDate: "2015-01-01" }).expect(400)).body.details;
    expect(p.join(" ")).toMatch(/firstName: Darf nicht leer sein/);
  });

  it("Teams: Admin legt an, archiviertes Team nimmt keine Termine und keine Spieler", async () => {
    const admin = await login("admin@dummy.test");
    await send(await login("kader@dummy.test"), "post", "/teams", { seasonId, name: "U9", ageGroup: "U9" }).expect(403);
    const t = (await send(admin, "post", "/teams", { seasonId, name: "U9", ageGroup: "U9" }).expect(201)).body;
    await send(admin, "patch", `/teams/${t.id}`, { archived: true }).expect(200);
    await send(admin, "post", `/teams/${t.id}/events`, { type: "training", startsAt: inHours(24).toISOString(), endsAt: inHours(25).toISOString(), location: "Halle" }).expect(409);
    const anna = await player("Anna");
    await send(await login("kader@dummy.test"), "post", `/teams/${t.id}/members`, { playerId: anna.id }).expect(409);
    const list = (await admin.get(`/teams?seasonId=${seasonId}`).expect(200)).body;
    expect(list.find((x: any) => x.id === t.id).archived).toBe(true);
    expect(list.find((x: any) => x.id === ids.u11)).toMatchObject({ playerCount: 10, staff: expect.arrayContaining([expect.objectContaining({ name: "Tom Trainer", role: "head_coach" })]) });
    await send(admin, "patch", `/teams/${t.id}`, { archived: false }).expect(200);
  });

  it("Trainerstab: nur Personen des Vereins, Fremde bekommen 404", async () => {
    const admin = await login("admin@dummy.test");
    const [trainer] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const [fremd] = await db.select().from(s.users).where(eq(s.users.email, "admin@fremd.test"));
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: trainer!.id, role: "assistant_coach" }).expect(200);
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: fremd!.id, role: "assistant_coach" }).expect(404);
    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: trainer!.id, role: "assistant_coach" }).expect(200);
    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: trainer!.id, role: "assistant_coach" }).expect(404);
  });

  it("Spieler: Kaderverantwortliche legen an, Duplikat 409, Trainer und Eltern nicht", async () => {
    const kader = await login("kader@dummy.test");
    const body = { firstName: "Zoe", lastName: "Neu", birthDate: "2016-05-05", teamId: ids.u11 };
    await send(await login("trainer@dummy.test"), "post", "/players", body).expect(403);
    await send(await login("eltern@dummy.test"), "post", "/players", body).expect(403);
    await send(kader, "post", "/players", { ...body, birthDate: "2999-01-01" }).expect(400);
    const p = (await send(kader, "post", "/players", body).expect(201)).body;
    expect(await activeTeams(p.id)).toEqual([ids.u11]);
    await send(kader, "post", "/players", { ...body, firstName: "zoe" }).expect(409);
    await send(kader, "patch", `/players/${p.id}`, { lastName: "Geändert" }).expect(200);
    // Audit ohne Namen
    const audit = await db.select().from(s.auditLog).where(sql`${s.auditLog.subject}->>'playerId' = ${p.id}`);
    expect(JSON.stringify(audit)).not.toContain("Geändert");
    const list = (await kader.get("/players").expect(200)).body;
    expect(list.players.find((x: any) => x.id === p.id)).toMatchObject({ lastName: "Geändert", parentCount: 0 });
  });

  it("Kader: Doppelspielrecht erlaubt, Überschneidung im selben Team 409, Austritt gibt frei und informiert", async () => {
    const kader = await login("kader@dummy.test");
    const ben = await player("Ben");
    await send(kader, "post", `/teams/${ids.u13}/members`, { playerId: ben.id }).expect(201);
    expect((await activeTeams(ben.id)).sort()).toEqual([ids.u11, ids.u13].sort());
    await send(kader, "post", `/teams/${ids.u13}/members`, { playerId: ben.id }).expect(409);
    // Ben hat eine Zusage für ein künftiges U13-Training
    const coach = await login("admin@dummy.test");
    const ev = (await send(coach, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: inHours(48).toISOString(), endsAt: inHours(49).toISOString(), location: "Halle" }).expect(201)).body[0];
    await db.insert(s.rsvps).values({ eventId: ev.id, playerId: ben.id, status: "yes", answeredByUserId: (await db.select().from(s.users).where(eq(s.users.email, "eltern1@dummy.test")))[0]!.id });
    await worker.runOnce(); outbox.length = 0;
    const r = await send(kader, "post", `/teams/${ids.u13}/members/${ben.id}/end`, {}).expect(201);
    expect(r.body.freed).toEqual({ rsvps: 1, helpers: 0, rides: 0 });
    expect(await activeTeams(ben.id)).toEqual([ids.u11]);
    await worker.runOnce();
    expect(outbox.find((m) => m.to === "eltern1@dummy.test")?.subject).toMatch(/nicht mehr im Team U13 A/);
    await send(kader, "post", `/teams/${ids.u13}/members/${ben.id}/end`, {}).expect(409);
    await send(await login("trainer@dummy.test"), "post", `/teams/${ids.u11}/members/${ben.id}/end`, {}).expect(403);
  });
});

describe("CSV-Import", () => {
  const csv = "Vorname;Nachname;Geburtsdatum;Team;Eltern_Email_1\nLina;Import;01.02.2017;U11 A;import-eltern@dummy.test\nLeo;Import;03.04.2018;U11 A;import-eltern@dummy.test\nAnna;Muster;15.01.2016;U11 A;\n";

  it("Vorschau zeigt neu/vorhanden, Commit nur mit derselben Datei", async () => {
    const kader = await login("kader@dummy.test");
    const pv = (await send(kader, "post", "/players/import/preview", { seasonId, csv }).expect(201)).body;
    expect(pv.ok).toBe(true);
    expect(pv.counts).toEqual({ new: 2, exists: 1, invites: 1 });
    expect(pv.hash).toBe(csvHash(csv));
    await send(kader, "post", "/players/import", { seasonId, csv: csv + "\n", hash: pv.hash }).expect(409);
    await worker.runOnce(); outbox.length = 0;
    const r = (await send(kader, "post", "/players/import", { seasonId, csv, hash: pv.hash }).expect(201)).body;
    expect(r).toEqual({ created: 2, skipped: 1, invited: 1 });
    // Geschwister: ein Konto, beide Kinder verknüpft, eine Einladung
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "import-eltern@dummy.test"));
    const links = await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, u!.id));
    expect(links).toHaveLength(2);
    await worker.runOnce();
    expect(outbox.filter((m) => m.to === "import-eltern@dummy.test")).toHaveLength(1);
    expect(await activeTeams((await player("Lina")).id)).toEqual([ids.u11]);
  });

  it("Fehler in einer Zeile: nichts wird geschrieben", async () => {
    const kader = await login("kader@dummy.test");
    const bad = "vorname;nachname;geburtsdatum;team\nOk;Kind;01.01.2016;U11 A\nFalsch;Team;01.01.2016;Gibt es nicht\n";
    const pv = (await send(kader, "post", "/players/import/preview", { seasonId, csv: bad }).expect(201)).body;
    expect(pv.ok).toBe(false);
    expect(pv.errors[0]).toMatchObject({ line: 3 });
    await send(kader, "post", "/players/import", { seasonId, csv: bad, hash: pv.hash }).expect(400);
    expect(await db.select().from(s.players).where(eq(s.players.firstName, "Ok"))).toHaveLength(0);
  });

  it("Rechte und fremde Saison", async () => {
    await send(await login("trainer@dummy.test"), "post", "/players/import/preview", { seasonId, csv }).expect(403);
    await send(await login("admin@fremd.test"), "post", "/players/import/preview", { seasonId, csv }).expect(404);
  });
});

describe("Saisonwechsel", () => {
  let target: string;
  const plan = () => ({
    targetSeasonId: target,
    teams: [
      { fromTeamId: ids.u11, name: "U11 A", ageGroup: "U11", copyStaff: true },
      { fromTeamId: ids.u13, name: "U13 A", ageGroup: "U13", copyStaff: false },
    ],
    moves: [] as { playerId: string; fromTeamId: string; toFromTeamId: string | null }[],
  });

  it("Vorschau schreibt nichts, Wechsel wirkt zum Saisonstart in der Vereinszeitzone", async () => {
    target = (await db.select().from(s.seasons).where(eq(s.seasons.name, "2027/28")))[0]!.id;
    const kader = await login("kader@dummy.test");
    const anna = await player("Anna");
    const paul = await player("Paul");
    const p = plan();
    p.moves = [{ playerId: anna.id, fromTeamId: ids.u11, toFromTeamId: ids.u13 }, { playerId: paul.id, fromTeamId: ids.u13, toFromTeamId: null }];
    // Ein offener Teamwechsel-Antrag wird durch den Saisonwechsel erledigt
    const [coach] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    await db.insert(s.transferRequests).values({ playerId: (await player("Carla")).id, fromTeamId: ids.u11, toTeamId: ids.u13, requestedBy: coach!.id });
    // Paul hat eine Zusage zu einem Termin nach dem Saisonstart
    const late = (await db.insert(s.events).values({ teamId: ids.u13, type: "game", startsAt: new Date("2027-08-05T10:00:00Z"), endsAt: new Date("2027-08-05T12:00:00Z"), location: "Halle" }).returning())[0]!;
    await db.insert(s.rsvps).values({ eventId: late.id, playerId: paul.id, status: "yes", answeredByUserId: coach!.id });

    const pv = (await send(kader, "post", `/seasons/${seasonId}/rollover/preview`, p).expect(201)).body;
    expect(pv.effectiveAt).toBe("2027-07-31T22:00:00.000Z"); // 01.08. 00:00 Europe/Berlin
    expect(pv.players.find((x: any) => x.playerId === anna.id).toName).toBe("U13 A");
    expect(pv.players.find((x: any) => x.playerId === paul.id).toName).toBeNull();
    expect(pv.freed.rsvps).toBe(1);
    expect(pv.closedRequests).toBe(1);
    expect(await db.select().from(s.teams).where(eq(s.teams.seasonId, target))).toHaveLength(0);

    await send(await login("trainer@dummy.test"), "post", `/seasons/${seasonId}/rollover`, p).expect(403);
    const r = (await send(kader, "post", `/seasons/${seasonId}/rollover`, p).expect(201)).body;
    expect(r).toMatchObject({ freed: { rsvps: 1 }, closedRequests: 1 });
    const newTeams = await db.select().from(s.teams).where(eq(s.teams.seasonId, target));
    expect(newTeams.map((t) => t.name).sort()).toEqual(["U11 A", "U13 A"]);
    const newU11 = newTeams.find((t) => t.previousTeamId === ids.u11)!;
    const newU13 = newTeams.find((t) => t.previousTeamId === ids.u13)!;
    // Trainerstab nur bei copyStaff
    expect((await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.teamId, newU11.id))).length).toBeGreaterThan(0);
    expect(await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.teamId, newU13.id))).toHaveLength(0);
    // Anna rückt auf, Paul tritt aus, alle anderen bleiben in ihrer Altersklasse
    const annaMs = await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, anna.id));
    expect(annaMs.find((m) => m.teamId === newU13.id)!.validFrom.toISOString()).toBe("2027-07-31T22:00:00.000Z");
    expect(annaMs.find((m) => m.teamId === ids.u11)!.validTo!.toISOString()).toBe("2027-07-31T22:00:00.000Z");
    expect((await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, paul.id))).every((m) => m.validTo)).toBe(true);
    expect((await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, (await player("Carla")).id))).some((m) => m.teamId === newU11.id)).toBe(true);
    // Alte Teams ab Saisonstart archiviert, keine Termine danach
    const [oldU11] = await db.select().from(s.teams).where(eq(s.teams.id, ids.u11));
    expect(oldU11!.archivedAt!.toISOString()).toBe("2027-07-31T22:00:00.000Z");
    await send(await login("admin@dummy.test"), "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: "2027-08-10T16:00:00Z", endsAt: "2027-08-10T17:00:00Z", location: "Halle" }).expect(409);
    // Termine werden nicht kopiert
    expect((await db.select().from(s.events).where(eq(s.events.teamId, newU11.id)))).toHaveLength(0);
  });

  it("zweiter Lauf: 409, nichts doppelt", async () => {
    await send(await login("kader@dummy.test"), "post", `/seasons/${seasonId}/rollover`, plan()).expect(409);
    expect(await db.select().from(s.teams).where(eq(s.teams.seasonId, target))).toHaveLength(2);
  });

  it("Zielsaison vor der laufenden und fremde Teams werden abgewiesen", async () => {
    const kader = await login("kader@dummy.test");
    await send(kader, "post", `/seasons/${target}/rollover/preview`, { ...plan(), targetSeasonId: seasonId }).expect(400);
    const p = plan();
    p.teams[0]!.fromTeamId = "00000000-0000-4000-8000-000000000000";
    await send(kader, "post", `/seasons/${seasonId}/rollover/preview`, p).expect(400);
  });
});

describe("Datenschutz", () => {
  it("Auskunft: Eltern und Admin ja, Trainer und fremde Eltern nein, keine fremden Kindernamen", async () => {
    const anna = await player("Anna");
    const ben = await player("Ben");
    // Anna und Ben fahren im selben Auto mit
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "game", startsAt: inHours(30), endsAt: inHours(32), location: "Auswärts" }).returning();
    const [driver] = await db.select().from(s.users).where(eq(s.users.email, "eltern1@dummy.test"));
    const [pool] = await db.insert(s.carpools).values({ eventId: ev!.id, driverUserId: driver!.id, seats: 3, departurePlace: "Parkplatz", departsAt: inHours(29) }).returning();
    await db.insert(s.carpoolRiders).values([{ carpoolId: pool!.id, playerId: anna.id, requestedBy: driver!.id }, { carpoolId: pool!.id, playerId: ben.id, requestedBy: driver!.id }]);

    const parent = await login("eltern@dummy.test");
    const r = await parent.get(`/players/${anna.id}/export`).expect(200);
    expect(r.headers["content-disposition"]).toMatch(/attachment/);
    expect(r.headers["cache-control"]).toBe("no-store");
    const data = JSON.parse(r.text);
    expect(data.player.firstName).toBe("Anna");
    expect(data.rides).toHaveLength(1);
    expect(r.text).not.toContain("Ben");
    expect(r.text).not.toContain("Elternteil 1");
    await (await login("admin@dummy.test")).get(`/players/${anna.id}/export`).expect(200);
    await (await login("trainer@dummy.test")).get(`/players/${anna.id}/export`).expect(404);
    await (await login("kader@dummy.test")).get(`/players/${anna.id}/export`).expect(404);
    await (await login("eltern1@dummy.test")).get(`/players/${anna.id}/export`).expect(404);
    await (await login("admin@fremd.test")).get(`/players/${anna.id}/export`).expect(404);
    // Export ist protokolliert
    expect((await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "privacy:export"), sql`${s.auditLog.subject}->>'playerId' = ${anna.id}`))).length).toBe(2);
  });

  it("Auskunft enthält Anträge auf Teamwechsel, ohne andere Namen", async () => {
    const anna = await player("Anna");
    const [coach] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    const decidedAt = new Date("2026-10-02T10:00:00Z");
    await db.insert(s.transferRequests).values({ playerId: anna.id, fromTeamId: ids.u11, toTeamId: ids.u13, requestedBy: coach!.id, status: "rejected",
      decidedBy: coach!.id, decidedAt, note: "Anna soll mit Ben zusammen wechseln" });
    for (const email of ["eltern@dummy.test", "admin@dummy.test"]) {
      const r = await (await login(email)).get(`/players/${anna.id}/export`).expect(200);
      const rows = JSON.parse(r.text).transferRequests;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ fromTeam: "U11 A", toTeam: "U13 A", status: "rejected", decidedAt: decidedAt.toISOString(), effectiveAt: null });
      expect(rows[0].note).toMatch(/^Anna soll mit .+ zusammen wechseln$/);
      expect(r.text).not.toContain("Ben");
      expect(r.text).not.toContain(coach!.name);
      expect(r.text).not.toContain(coach!.id);
    }
  });

  it("Kontoauskunft enthält eigene Daten", async () => {
    const r = await (await login("eltern@dummy.test")).get("/me/export").expect(200);
    const data = JSON.parse(r.text);
    expect(data.account.email).toBe("eltern@dummy.test");
    expect(data.children.map((c: any) => c.firstName).sort()).toEqual(["Anna", "Paul"]);
  });

  it("Löschantrag: Mail an Admins, Trainer darf nicht", async () => {
    const anna = await player("Anna");
    await send(await login("trainer@dummy.test"), "post", `/players/${anna.id}/erasure-request`).expect(404);
    await worker.runOnce(); outbox.length = 0;
    await send(await login("eltern@dummy.test"), "post", `/players/${anna.id}/erasure-request`).expect(201);
    await worker.runOnce();
    expect(outbox.find((m) => m.to === "admin@dummy.test")?.subject).toMatch(/Löschantrag/);
  });

  it("Löschantrag mehrfach: nur eine Mail an die Admins, Wiederholung steht im Audit", async () => {
    const paul = await player("Paul");
    const parent = await login("eltern@dummy.test");
    await worker.runOnce(); outbox.length = 0;
    expect((await send(parent, "post", `/players/${paul.id}/erasure-request`).expect(201)).body).toEqual({ ok: true, alreadyRequested: false });
    await Promise.all([1, 2, 3].map(() => send(parent, "post", `/players/${paul.id}/erasure-request`).expect(201)));
    expect((await send(parent, "post", `/players/${paul.id}/erasure-request`).expect(201)).body).toEqual({ ok: true, alreadyRequested: true });
    await worker.runOnce();
    expect(outbox.filter((m) => m.to === "admin@dummy.test" && /Löschantrag/.test(m.subject))).toHaveLength(1);
    const audit = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "privacy:request"), sql`${s.auditLog.subject}->>'playerId' = ${paul.id}`));
    expect(audit).toHaveLength(5);
    expect(audit.filter((x) => (x.subject as any).repeat)).toHaveLength(4);
  });

  it("Anonymisieren: nur Admin, danach in keiner Liste und ohne Empfänger", async () => {
    const ida = await player("Ida");
    await send(await login("kader@dummy.test"), "post", `/players/${ida.id}/anonymize`).expect(403);
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: inHours(40), endsAt: inHours(41), location: "Halle" }).returning();
    const [p8] = await db.select().from(s.users).where(eq(s.users.email, "eltern8@dummy.test"));
    await db.insert(s.rsvps).values({ eventId: ev!.id, playerId: ida.id, status: "yes", answeredByUserId: p8!.id });
    await db.insert(s.availabilityNotices).values({ playerId: ida.id, untilDate: "2027-01-01", createdBy: p8!.id });
    await db.insert(s.transferRequests).values({ playerId: ida.id, fromTeamId: ids.u11, toTeamId: ids.u13, requestedBy: p8!.id, status: "rejected", note: "Ida bleibt noch ein Jahr" });
    await send(await login("admin@dummy.test"), "post", `/players/${ida.id}/anonymize`).expect(201);
    expect((await db.select().from(s.transferRequests).where(eq(s.transferRequests.playerId, ida.id))).map((r) => r.note)).toEqual([null]);
    const [after] = await db.select().from(s.players).where(eq(s.players.id, ida.id));
    expect(after).toMatchObject({ firstName: "Gelöscht", lastName: "", userId: null });
    expect(after!.birthDate.endsWith("-01-01")).toBe(true);
    expect(await db.select().from(s.rsvps).where(and(eq(s.rsvps.playerId, ida.id), eq(s.rsvps.eventId, ev!.id)))).toHaveLength(0);
    expect(await db.select().from(s.availabilityNotices).where(eq(s.availabilityNotices.playerId, ida.id))).toHaveLength(0);
    const kader = await login("kader@dummy.test");
    expect((await kader.get("/players").expect(200)).body.players.some((x: any) => x.id === ida.id)).toBe(false);
    // Eltern-Verknüpfung beendet: Elternteil 8 sieht das Kind nicht mehr
    expect((await (await login("eltern8@dummy.test")).get("/me").expect(200)).body.children).toEqual([]);
    await send(await login("admin@dummy.test"), "post", `/players/${ida.id}/anonymize`).expect(404);
  });

  it("Einwilligung: Text mit Version, Eltern stimmen zu, Widerruf meldet dem Admin", async () => {
    const admin = await login("admin@dummy.test");
    await send(await login("kader@dummy.test"), "put", "/club/consent-text", { text: "Platzhalter für den geprüften Einwilligungstext." }).expect(403);
    const v = (await send(admin, "put", "/club/consent-text", { text: "Platzhalter für den geprüften Einwilligungstext." }).expect(200)).body;
    const parent = await login("eltern@dummy.test");
    const before = (await parent.get("/me/consents").expect(200)).body;
    expect(before.players.map((p: any) => p.consented)).toEqual([false, false]);
    const anna = await player("Anna");
    await send(parent, "post", `/me/consents/${anna.id}`).expect(201);
    await send(parent, "post", `/me/consents/${anna.id}`).expect(201); // idempotent
    expect((await db.select().from(s.consents).where(eq(s.consents.playerId, anna.id)))).toHaveLength(1);
    expect((await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === anna.id).consent).toBe(true);
    await send(await login("eltern1@dummy.test"), "post", `/me/consents/${anna.id}`).expect(404);
    // neuer Text: Einwilligung fehlt wieder
    const v2 = (await send(admin, "put", "/club/consent-text", { text: "Geänderter Platzhalter für den Einwilligungstext." }).expect(200)).body;
    expect(v2.version).toBe(v.version + 1);
    expect((await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === anna.id).consent).toBe(false);
    await send(parent, "post", `/me/consents/${anna.id}`).expect(201);
    // Regression: ISSUE-003 — derselbe Text noch einmal gespeichert erhöhte die Version, alle Einwilligungen fielen weg
    // Found by /qa on 2026-12-18
    // Report: openhockey/qa-18-12-design-teil3-5/QA-Design-Teil-3-5.md
    const same = (await send(admin, "put", "/club/consent-text", { text: "  Geänderter Platzhalter für den Einwilligungstext. " }).expect(200)).body;
    expect(same.version).toBe(v2.version);
    expect((await admin.get("/players").expect(200)).body.players.find((p: any) => p.id === anna.id).consent).toBe(true);
    await worker.runOnce(); outbox.length = 0;
    await send(parent, "delete", `/me/consents/${anna.id}`).expect(200);
    await worker.runOnce();
    expect(outbox.find((m) => m.to === "admin@dummy.test")?.subject).toMatch(/Einwilligung widerrufen/);
  });

  it("Konto löschen: Passwort nötig, einzige Admin-Person nicht, danach keine Anmeldung und E-Mail im Audit geschwärzt", async () => {
    const admin = await login("admin@dummy.test");
    // Falsches Passwort ist ein Eingabefehler, kein "nicht angemeldet" (401 würde die Web-App zur Anmeldung schicken).
    expect((await send(admin, "post", "/me/delete", { password: "falsch-falsch" }).expect(403)).body.message).toBe("Passwort stimmt nicht");
    await admin.get("/me").expect(200);
    await send(admin, "post", "/me/delete", { password: "dummy-passwort" }).expect(409);
    // Einladung mit E-Mail im Audit, dann löscht die Person ihr Konto
    await send(admin, "post", "/admin/users", { email: "weg@dummy.test", name: "Weg", parentOfPlayerIds: [(await player("Jonas")).id] }).expect(201);
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "weg@dummy.test"));
    await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: (await db.select().from(s.accounts).limit(1))[0]!.password });
    const weg = await login("weg@dummy.test");
    // Konto hat Fremdschlüssel (Zusage), ein echtes DELETE würde scheitern
    const [ev] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: inHours(-48), endsAt: inHours(-47), location: "Halle" }).returning();
    await db.insert(s.rsvps).values({ eventId: ev!.id, playerId: (await player("Jonas")).id, status: "yes", answeredByUserId: u!.id });
    await send(weg, "post", "/me/delete", { password: "dummy-passwort" }).expect(201);
    const [gone] = await db.select().from(s.users).where(eq(s.users.id, u!.id));
    expect(gone).toMatchObject({ name: "Gelöschtes Konto", email: `deleted+${u!.id}@invalid` });
    expect(await db.select().from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, u!.id))).toHaveLength(0);
    expect(await db.select().from(s.sessions).where(eq(s.sessions.userId, u!.id))).toHaveLength(0);
    expect(JSON.stringify(await db.select().from(s.auditLog))).not.toContain("weg@dummy.test");
    await weg.get("/me").expect(401);
    const r = await send(request.agent(app.getHttpServer()), "post", "/api/auth/sign-in/email", { email: "weg@dummy.test", password: "dummy-passwort" });
    expect(r.status).toBe(401);
  });

  it("Konto löschen: Passwortabfrage höchstens 5-mal in 15 Minuten je Konto, andere Konten nicht betroffen", async () => {
    const victim = await login("eltern2@dummy.test");
    for (let i = 0; i < 5; i++) await send(victim, "post", "/me/delete", { password: `falsch-${i}-falsch` }).expect(403);
    // Auch das richtige Passwort hilft jetzt nicht mehr: sonst wäre der sechste geratene Versuch ein Treffer.
    const r = await send(victim, "post", "/me/delete", { password: "dummy-passwort" }).expect(429);
    expect(r.body.message).toMatch(/Zu viele Versuche/);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "eltern2@dummy.test"));
    expect(u!.name).not.toBe("Gelöschtes Konto");
    // Eine zweite Sitzung desselben Kontos teilt das Limit, ein anderes Konto nicht.
    await send(await login("eltern2@dummy.test"), "post", "/me/delete", { password: "falsch-falsch" }).expect(429);
    await send(await login("eltern3@dummy.test"), "post", "/me/delete", { password: "falsch-falsch" }).expect(403);
    await victim.get("/me").expect(200);
    // Kein zweiter Weg zum Raten: Better Auths "Passwort ändern" ist abgeschaltet.
    await send(victim, "post", "/api/auth/change-password", { currentPassword: "dummy-passwort", newPassword: "neues-passwort-123" }).expect(404);
  });
});

describe("Outbox", () => {
  it("Bereinigung löscht nur alte versendete und fehlgeschlagene Zeilen, nie offene", async () => {
    await worker.runOnce();
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "admin@dummy.test"));
    const old = new Date(Date.now() - OUTBOX_RETENTION_MS - 3600_000);
    await db.insert(s.notifications).values([
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: { children: ["Anna"] }, status: "sent", createdAt: old },
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: {}, status: "failed", createdAt: old },
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: {}, status: "pending", createdAt: old, nextAttemptAt: new Date(Date.now() + 3600_000) },
      { clubId: ids.clubId, userId: u!.id, kind: "event_created", payload: {}, status: "sent" },
    ]);
    expect(await worker.purgeOld()).toBe(2);
    const left = await db.select().from(s.notifications).where(eq(s.notifications.userId, u!.id));
    expect(left.some((n) => n.status === "pending")).toBe(true);
    expect(left.some((n) => n.status === "sent" && n.createdAt < new Date(Date.now() - OUTBOX_RETENTION_MS))).toBe(false);
  });

  it("Einladungen gehen raus, auch wenn Mails abbestellt sind, und der Link entsteht erst beim Versand", async () => {
    const admin = await login("admin@dummy.test");
    await worker.runOnce(); outbox.length = 0;
    await send(admin, "post", "/admin/users", { email: "neu-m4@dummy.test", name: "Neu", clubRole: "squad_manager" }).expect(201);
    await db.update(s.users).set({ notifyEmail: false }).where(eq(s.users.email, "neu-m4@dummy.test"));
    const row = (await db.select().from(s.notifications).where(eq(s.notifications.kind, "invite_new"))).at(-1)!;
    expect(JSON.stringify(row.payload)).toBe("{}");
    await worker.runOnce();
    expect(outbox.find((m) => m.to === "neu-m4@dummy.test")?.text).toMatch(/reset-password\//);
  });

  it("erneutes Einladen eines Kontos ohne Passwort erneuert die Einladung statt eine zweite offene anzulegen (#5)", async () => {
    const admin = await login("admin@dummy.test");
    await worker.runOnce(); outbox.length = 0;
    const email = "zweimal-m4@dummy.test";
    await send(admin, "post", "/admin/users", { email, name: "Zweimal", clubRole: "squad_manager" }).expect(201);
    // Noch nicht verschickt: die zweite Einladung hängt keine zweite Mail an.
    await send(admin, "post", "/admin/users", { email, name: "Zweimal", staff: [{ teamId: ids.u11, role: "assistant_coach" }] }).expect(201);
    const [u] = await db.select().from(s.users).where(eq(s.users.email, email));
    expect(await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, u!.id))).toHaveLength(0);
    expect((await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, u!.id))).map((r) => r.role)).toEqual(["squad_manager"]);
    expect((await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.userId, u!.id))).map((r) => r.teamId)).toEqual([ids.u11]);
    const mails = () => db.select().from(s.notifications).where(and(eq(s.notifications.userId, u!.id), eq(s.notifications.kind, "invite_new")));
    expect(await mails()).toHaveLength(1);
    await worker.runOnce();
    expect(outbox.filter((m) => m.to === email)).toHaveLength(1);
    // Nach dem Versand (Link abgelaufen o. ä.) gibt es beim erneuten Einladen einen neuen Link, weiter keine offene Einladung.
    await send(admin, "post", "/admin/users", { email, name: "Zweimal", clubRole: "squad_manager" }).expect(201);
    expect(await mails()).toHaveLength(2);
    expect(await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, u!.id))).toHaveLength(0);
  });
});
