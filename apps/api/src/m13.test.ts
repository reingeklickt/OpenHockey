import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import sharp from "sharp";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, runMigrations, schema as s, seedDummy, writeWithAudit } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { runRetention, ATTENDANCE_RETENTION_DAYS } from "./retention";
import { anonymizePlayer } from "./privacy.controller";

const DB = "openhockey_m13_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
async function event(teamId: string, startsAt: Date, type: "training" | "game" = "training") {
  const [e] = await db.insert(s.events).values({ teamId, type, startsAt, endsAt: new Date(startsAt.getTime() + 90 * 60_000), location: "Halle" }).returning();
  return e!.id;
}
const ex = (extra: object = {}) => ({ title: "Zwei-gegen-eins", description: "Überzahl am Bullykreis", durationMin: 15, tags: [" Überzahl ", "überzahl", "Pass"], ...extra });

/** JPG mit EXIF (GPS-Kennung im Kommentar genügt als Metadatum), groß genug zum Verkleinern. */
async function jpeg(width = 2400, height = 1200) {
  return sharp({ create: { width, height, channels: 3, background: { r: 10, g: 80, b: 160 } } })
    .withMetadata({ exif: { IFD0: { Copyright: "GPS 52.5,13.4" } } }).jpeg().toBuffer();
}

let caretaker: string;

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const [u] = await db.insert(s.users).values({ name: "Bea Betreuer", email: "betreuer@dummy.test", emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  await db.insert(s.staffAssignments).values({ userId: u!.id, teamId: ids.u11, role: "caretaker" });
  caretaker = u!.id;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("M13 Teil A: Übungskatalog", () => {
  it("Trainer legt an, Schlagworte normalisiert; Eltern und Betreuer haben keinen Katalog", async () => {
    const coach = await login("trainer@dummy.test");
    const { id } = (await send(coach, "post", "/exercises", ex()).expect(201)).body;
    const d = (await coach.get(`/exercises/${id}`).expect(200)).body;
    expect(d.tags).toEqual(["überzahl", "pass"]);
    expect(d.canEdit).toBe(true);
    await send(coach, "post", "/exercises", ex({ title: "Zwei\nZeilen" })).expect(400);
    await send(coach, "post", "/exercises", ex({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })).expect(400);
    const parent = await login("eltern@dummy.test");
    await parent.get("/exercises").expect(403);
    await parent.get(`/exercises/${id}`).expect(403);
    const care = await login("betreuer@dummy.test");
    await care.get("/exercises").expect(403);
  });

  it("privat nur für mich, Verein für alle Planenden; ändern nur Autor oder Admin; fremder Verein 404", async () => {
    const coach = await login("trainer@dummy.test");
    const manager = await login("manager@dummy.test");
    const adminA = await login("admin@dummy.test");
    const priv = (await send(coach, "post", "/exercises", ex({ title: "Geheimtipp", visibility: "private" })).expect(201)).body.id;
    const pub = (await send(coach, "post", "/exercises", ex({ title: "Kreisel" })).expect(201)).body.id;
    await manager.get(`/exercises/${priv}`).expect(404);
    expect((await manager.get(`/exercises/${pub}`).expect(200)).body.canEdit).toBe(false);
    await send(manager, "put", `/exercises/${pub}`, ex({ title: "Umbenannt" })).expect(403);
    await send(adminA, "put", `/exercises/${pub}`, ex({ title: "Kreisel neu" })).expect(200);
    await adminA.get(`/exercises/${priv}`).expect(404);
    const fremd = await login("admin@fremd.test");
    await fremd.get(`/exercises/${pub}`).expect(404);
    expect((await fremd.get("/exercises").expect(200)).body.items).toEqual([]);
  });

  it("Suche nach Text und Schlagwort, Archiv getrennt, Suchfeld findet Übungen", async () => {
    const coach = await login("trainer@dummy.test");
    const id = (await send(coach, "post", "/exercises", ex({ title: "Schlagschuss aus der Bewegung", tags: ["Torschuss"] })).expect(201)).body.id;
    expect((await coach.get("/exercises?q=schlagschuss").expect(200)).body.items.map((x: any) => x.id)).toContain(id);
    const byTag = (await coach.get("/exercises?tag=Torschuss").expect(200)).body;
    expect(byTag.items.map((x: any) => x.id)).toEqual([id]);
    expect(byTag.tags.find((t: any) => t.tag === "torschuss").n).toBe(1);
    expect((await coach.get("/search?q=torsch").expect(200)).body.exercises.map((x: any) => x.id)).toContain(id);
    expect((await (await login("eltern@dummy.test")).get("/search?q=schlagschuss").expect(200)).body.exercises).toEqual([]);
    await send(coach, "post", `/exercises/${id}/archive`, { archived: true }).expect(200);
    expect((await coach.get("/exercises?q=schlagschuss").expect(200)).body.items).toEqual([]);
    expect((await coach.get("/exercises?archived=1").expect(200)).body.items.map((x: any) => x.id)).toContain(id);
  });

  it("Schlagwörter und Anzahl gehören zum gewählten Bestand (#373)", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", "/exercises", ex({ title: "Aktiv", tags: ["aufbau-373"] })).expect(201);
    for (const title of ["Alt 1", "Alt 2"]) {
      const { id } = (await send(coach, "post", "/exercises", ex({ title, tags: ["technik-373"] })).expect(201)).body;
      await send(coach, "post", `/exercises/${id}/archive`, { archived: true }).expect(200);
    }
    const tags = async (q: string) => (await coach.get(`/exercises${q}`).expect(200)).body.tags.filter((x: { tag: string }) => x.tag.endsWith("-373"));
    expect(await tags("")).toEqual([{ tag: "aufbau-373", n: 1 }]);
    expect(await tags("?archived=1")).toEqual([{ tag: "technik-373", n: 2 }]);
    expect((await coach.get("/exercises?archived=1&tag=technik-373").expect(200)).body).toMatchObject({ total: 2 });
  });

  it("Übung 201 ist über die Fortsetzung erreichbar, auch bei gleichem Titel (#374)", async () => {
    const coach = await login("trainer@dummy.test");
    await db.insert(s.exercises).values(Array.from({ length: 201 }, () => ({ clubId: ids.clubId, title: "Seite 374", description: "", tags: [], visibility: "club" as const })));
    const first = (await coach.get("/exercises?q=seite%20374").expect(200)).body;
    expect([first.items.length, first.total]).toEqual([200, 201]);
    const rest = (await coach.get("/exercises?q=seite%20374&offset=200").expect(200)).body;
    expect(rest.items).toHaveLength(1);
    expect(new Set([...first.items, ...rest.items].map((x: { id: string }) => x.id)).size).toBe(201);
    await coach.get("/exercises?offset=-1").expect(400);
    await db.delete(s.exercises).where(eq(s.exercises.title, "Seite 374"));
  });

  it("Bild: JPG wird WebP, verkleinert, ohne Metadaten; zu groß 413; kein Bild 400; Rechte wie die Übung", async () => {
    const coach = await login("trainer@dummy.test");
    const id = (await send(coach, "post", "/exercises", ex({ title: "Mit Skizze" })).expect(201)).body.id;
    const up = (await coach.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/jpeg").send(await jpeg()).expect(200)).body;
    expect(up).toMatchObject({ width: 1600, height: 800 });
    const res = await coach.get(`/exercises/${id}/image`).buffer(true).parse((r: any, cb: any) => { const c: Buffer[] = []; r.on("data", (d: Buffer) => c.push(d)); r.on("end", () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(res.headers["content-type"]).toBe("image/webp");
    expect(res.headers["cache-control"]).toContain("private");
    const meta = await sharp(res.body).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    expect((await coach.get(`/exercises/${id}`).expect(200)).body.hasImage).toBe(true);
    await coach.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/jpeg").send(Buffer.from("<svg onload=alert(1)>")).expect(400);
    await coach.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/jpeg").send(Buffer.alloc(5 * 1024 * 1024 + 10, 1)).expect(413);
    const manager = await login("manager@dummy.test");
    await manager.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/jpeg").send(await jpeg(100, 100)).expect(403);
    await manager.get(`/exercises/${id}/image`).expect(200);
    await (await login("eltern@dummy.test")).get(`/exercises/${id}/image`).expect(404);
    await send(coach, "delete", `/exercises/${id}/image`).expect(200);
    await coach.get(`/exercises/${id}/image`).expect(404);
  });
});

describe("M13 Teil B: Trainingspläne", () => {
  it("Plan für ein Training, Vorlage kopieren; falsches Team 409; Spieler außerhalb des Kaders 400; Titel bleibt als Kopie", async () => {
    const coach = await login("trainer@dummy.test");
    const exId = (await send(coach, "post", "/exercises", ex({ title: "Aufbau 3-2", durationMin: 20 })).expect(201)).body.id;
    const tpl = (await send(coach, "post", "/training-plans", {
      teamId: ids.u11, title: "Dienstag Standard", isTemplate: true,
      items: [{ title: "Aufwärmen", durationMin: 10 }, { exerciseId: exId }, { exerciseId: exId, durationMin: 5, note: "kurz" }],
    }).expect(201)).body.id;
    const ev = await event(ids.u11, new Date(Date.now() + 3 * DAY));
    const copy = (await send(coach, "post", `/training-plans/${tpl}/copy`, { eventId: ev }).expect(201)).body.id;
    const d = (await coach.get(`/training-plans/${copy}`).expect(200)).body;
    expect(d.isTemplate).toBe(false);
    expect(d.event.id).toBe(ev);
    expect(d.items.map((i: any) => [i.title, i.durationMin])).toEqual([["Aufwärmen", 10], ["Aufbau 3-2", 20], ["Aufbau 3-2", 5]]);
    expect(d.totalMinutes).toBe(35);
    await send(coach, "put", `/exercises/${exId}`, ex({ title: "Ganz anders", durationMin: 20 })).expect(200);
    expect((await coach.get(`/training-plans/${copy}`).expect(200)).body.items[1].title).toBe("Aufbau 3-2");
    const u13ev = await event(ids.u13, new Date(Date.now() + 3 * DAY));
    await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Falsch", eventId: u13ev }).expect(409);
    await send(coach, "post", "/training-plans", { teamId: ids.u13, title: "Fremdes Team" }).expect(403);
    await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "U13-Athleten", playerIds: [await playerId("Paul")] }).expect(400);
    await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Vorlage mit Termin", isTemplate: true, eventId: ev }).expect(400);
    const list = (await coach.get(`/teams/${ids.u11}/training-plans`).expect(200)).body;
    expect(list.plans.map((p: any) => p.id)).toEqual(expect.arrayContaining([tpl, copy]));
    expect(list.players).toHaveLength(10);
    await (await login("kader@dummy.test")).get(`/teams/${ids.u11}/training-plans`).expect(403);
  });

  it("200 Vorlagen verdrängen keinen Plan, beide Listen gehen für sich weiter (#375)", async () => {
    const coach = await login("trainer@dummy.test");
    const before = (await coach.get(`/teams/${ids.u11}/training-plans`).expect(200)).body.total;
    const plan = (await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Plan 375" }).expect(201)).body.id;
    await db.insert(s.trainingPlans).values(Array.from({ length: 201 }, () => ({ clubId: ids.clubId, teamId: ids.u11, title: "Vorlage 375", isTemplate: true })));
    const r = (await coach.get(`/teams/${ids.u11}/training-plans`).expect(200)).body;
    expect(r.total).toEqual({ templates: before.templates + 201, plans: before.plans + 1 });
    expect(r.plans.filter((p: { isTemplate: boolean }) => p.isTemplate)).toHaveLength(200);
    expect(r.plans.map((p: { id: string }) => p.id)).toContain(plan);
    const rest = (await coach.get(`/teams/${ids.u11}/training-plans?kind=templates&offset=200`).expect(200)).body.plans;
    expect(rest).toHaveLength(r.total.templates - 200);
    expect(rest.every((p: { id: string; isTemplate: boolean }) => p.isTemplate && !r.plans.some((x: { id: string }) => x.id === p.id))).toBe(true);
    await coach.get(`/teams/${ids.u11}/training-plans?kind=alles`).expect(400);
    await db.delete(s.trainingPlans).where(eq(s.trainingPlans.title, "Vorlage 375"));
  });

  it("Wiederholtes Speichern desselben Entwurfs legt keinen zweiten Plan an (#376); Dauer der Übung kommt mit (#370)", async () => {
    const coach = await login("trainer@dummy.test");
    const exId = (await send(coach, "post", "/exercises", ex({ title: "Dauer 20", durationMin: 20 })).expect(201)).body.id;
    const id = "7d9f3c1e-4b7a-4c57-9a54-1f0f3b1f9376";
    const body = { id, teamId: ids.u11, title: "Entwurf 376", items: [{ title: "Frei", durationMin: 10 }, { exerciseId: exId, durationMin: null }] };
    expect((await send(coach, "post", "/training-plans", body).expect(201)).body.id).toBe(id);
    expect((await send(coach, "post", "/training-plans", { ...body, note: "zweiter Versuch" }).expect(201)).body.id).toBe(id);
    expect(await db.select().from(s.trainingPlans).where(eq(s.trainingPlans.title, "Entwurf 376"))).toHaveLength(1);
    const d = (await coach.get(`/training-plans/${id}`).expect(200)).body;
    expect(d).toMatchObject({ note: "zweiter Versuch", totalMinutes: 30 });
    expect(d.items.map((i: { exerciseDurationMin: number | null }) => i.exerciseDurationMin)).toEqual([null, 20]);
    // Die ID eines fremden Plans führt nicht zu dessen Änderung.
    await send(await login("manager@dummy.test"), "post", "/training-plans", { ...body, title: "Fremd" }).expect(409);
    expect((await coach.get(`/training-plans/${id}`).expect(200)).body.title).toBe("Entwurf 376");
    // Zwischen den Versuchen auf „für alle Teams“ umgeschaltet: derselbe Plan zieht um, ein normales Ändern darf das nicht.
    const all = { title: "Entwurf 376", isTemplate: true, items: [], teamId: null };
    await send(coach, "put", `/training-plans/${id}`, all).expect(400);
    expect((await send(coach, "post", "/training-plans", { ...all, id }).expect(201)).body.id).toBe(id);
    expect(await db.select({ teamId: s.trainingPlans.teamId }).from(s.trainingPlans).where(eq(s.trainingPlans.title, "Entwurf 376"))).toEqual([{ teamId: null }]);
  });

  it("Sicht für Spieler und Eltern: nur mit Schalter, nur am Termin, bei Teilgruppe nur die Zugeordneten", async () => {
    const coach = await login("trainer@dummy.test");
    const ev = await event(ids.u11, new Date(Date.now() + 2 * DAY));
    const hidden = (await send(coach, "post", "/training-plans", { teamId: ids.u11, eventId: ev, title: "Intern" }).expect(201)).body.id;
    const team = (await send(coach, "post", "/training-plans", { teamId: ids.u11, eventId: ev, title: "Für alle", visibleToPlayers: true }).expect(201)).body.id;
    const goalies = (await send(coach, "post", "/training-plans", {
      teamId: ids.u11, eventId: ev, title: "Nur Ben", visibleToPlayers: true, playerIds: [await playerId("Ben")],
    }).expect(201)).body.id;
    const anna = await login("eltern@dummy.test"); // Anna (U11), Paul (U13)
    const ben = await login("eltern1@dummy.test"); // Ben (U11)
    const seen = async (agent: any) => (await agent.get(`/events/${ev}/training-plans`).expect(200)).body.plans.map((p: any) => p.id);
    expect(await seen(anna)).toEqual([team]);
    expect(await seen(ben)).toEqual([team, goalies]);
    expect((await seen(coach)).sort()).toEqual([hidden, team, goalies].sort());
    await anna.get(`/training-plans/${hidden}`).expect(404);
    await anna.get(`/training-plans/${goalies}`).expect(404);
    const forBen = (await ben.get(`/training-plans/${goalies}`).expect(200)).body;
    expect(forBen.players).toEqual([]); // Eltern sehen nicht, wem der Plan sonst gilt
    expect(forBen.canEdit).toBe(false);
    await send(ben, "put", `/training-plans/${goalies}`, { teamId: ids.u11, title: "x" }).expect(403);
    const u13Parent = await login("admin@fremd.test");
    await u13Parent.get(`/training-plans/${team}`).expect(404);
  });
});

describe("M13 Teil C: Anwesenheit", () => {
  it("vor Beginn und bei Absage 409; Vorbelegung aus Zusagen und Ausfallmeldung; Kader vollständig; Zahlen am Termin", async () => {
    const coach = await login("trainer@dummy.test");
    const future = await event(ids.u11, new Date(Date.now() + DAY));
    await send(coach, "put", `/events/${future}/attendance`, { entries: [] }).expect(409);
    const start = new Date(Date.now() - 2 * 3600_000);
    const ev = await event(ids.u11, start);
    const [anna, ben, carla, david] = [await playerId("Anna"), await playerId("Ben"), await playerId("Carla"), await playerId("David")];
    const parent = await userId("eltern@dummy.test");
    await db.insert(s.rsvps).values([
      { eventId: ev, playerId: anna, status: "yes", answeredByUserId: parent },
      { eventId: ev, playerId: ben, status: "no", answeredByUserId: parent },
      { eventId: ev, playerId: carla, status: "maybe", answeredByUserId: parent },
    ]);
    await db.insert(s.availabilityNotices).values({ playerId: david, untilDate: new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10), createdBy: parent, createdAt: new Date(start.getTime() - DAY) });
    const g = (await coach.get(`/events/${ev}/attendance`).expect(200)).body;
    const pre = Object.fromEntries(g.players.map((p: any) => [p.playerId, p.prefill]));
    expect([pre[anna], pre[ben], pre[carla], pre[david]]).toEqual(["present", "excused", null, "excused"]);
    expect(g).toMatchObject({ started: true, canRecord: true, recorded: false });

    const entries = g.players.map((p: any) => ({ playerId: p.playerId, status: p.prefill ?? "unexcused" }));
    await send(coach, "put", `/events/${ev}/attendance`, { entries: entries.slice(1) }).expect(400);
    const paul = await playerId("Paul");
    const r = (await send(coach, "put", `/events/${ev}/attendance`, { entries: [...entries, { playerId: paul, status: "present" }] }).expect(200)).body;
    expect(r).toEqual({ present: 1, total: 10, guests: 1 });
    const [row] = await db.select().from(s.events).where(eq(s.events.id, ev));
    expect([row!.attendancePresent, row!.attendanceTotal]).toEqual([1, 10]);
    const after = (await coach.get(`/events/${ev}/attendance`).expect(200)).body;
    expect(after.recorded).toBe(true);
    expect(after.players.at(-1)).toMatchObject({ playerId: paul, guest: true, status: "present" });

    const [other] = await db.select().from(s.players).where(eq(s.players.clubId, ids.otherClubId));
    if (other) await send(coach, "put", `/events/${ev}/attendance`, { entries: [...entries, { playerId: other.id, status: "present" }] }).expect(404);
    await db.update(s.events).set({ status: "cancelled" }).where(eq(s.events.id, ev));
    await send(coach, "put", `/events/${ev}/attendance`, { entries }).expect(409);
    await db.update(s.events).set({ status: "planned" }).where(eq(s.events.id, ev));
  });

  it("Betreuer bestätigt, Kaderverantwortliche sehen nur, Eltern nie", async () => {
    const ev = await event(ids.u11, new Date(Date.now() - 3600_000));
    const care = await login("betreuer@dummy.test");
    const g = (await care.get(`/events/${ev}/attendance`).expect(200)).body;
    await send(care, "put", `/events/${ev}/attendance`, { entries: g.players.map((p: any) => ({ playerId: p.playerId, status: "present" })) }).expect(200);
    const squad = await login("kader@dummy.test");
    expect((await squad.get(`/events/${ev}/attendance`).expect(200)).body.canRecord).toBe(false);
    await send(squad, "put", `/events/${ev}/attendance`, { entries: [] }).expect(403);
    const parent = await login("eltern@dummy.test");
    await parent.get(`/events/${ev}/attendance`).expect(403);
    const [audit] = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "attendance:record"), eq(s.auditLog.actorId, caretaker)));
    expect(audit).toBeTruthy();
  });
});

describe("M13 Teil D: Bericht und Datenschutz", () => {
  it("Bericht zählt Trainings, Minuten (längster Plan), je Spieler; Abgesagte zählen nicht; Zeitraum begrenzt", async () => {
    const coach = await login("trainer@dummy.test");
    const base = new Date("2026-10-05T16:00:00Z");
    const e1 = await event(ids.u11, base);
    const e2 = await event(ids.u11, new Date(base.getTime() + 2 * DAY));
    const e3 = await event(ids.u11, new Date(base.getTime() + 4 * DAY));
    await event(ids.u11, new Date(base.getTime() + 5 * DAY), "game");
    await db.update(s.events).set({ status: "cancelled" }).where(eq(s.events.id, e3));
    await send(coach, "post", "/training-plans", { teamId: ids.u11, eventId: e1, title: "A", items: [{ title: "x", durationMin: 60 }] }).expect(201);
    await send(coach, "post", "/training-plans", { teamId: ids.u11, eventId: e1, title: "Torhüter", items: [{ title: "y", durationMin: 30 }] }).expect(201);
    const roster = (await coach.get(`/events/${e1}/attendance`).expect(200)).body.players.map((p: any) => p.playerId) as string[];
    const anna = await playerId("Anna");
    await send(coach, "put", `/events/${e1}/attendance`, { entries: roster.map((p) => ({ playerId: p, status: "present" })) }).expect(200);
    await send(coach, "put", `/events/${e2}/attendance`, { entries: roster.map((p) => ({ playerId: p, status: p === anna ? "excused" : "present" })) }).expect(200);
    const r = (await coach.get(`/teams/${ids.u11}/training-report?from=2026-10-01&to=2026-10-31`).expect(200)).body;
    expect(r.summary).toMatchObject({ trainings: 2, recorded: 2, plannedMinutes: 60, cancelled: 1 });
    expect(r.events).toHaveLength(4);
    expect(r.players.find((p: any) => p.playerId === anna)).toMatchObject({ present: 1, excused: 1, unexcused: 0, notRecorded: 1, rate: 50 }); // Spiel ohne Anwesenheit = nicht erfasst
    // #381: Ein erfasstes Spiel zählt mit, die Quote gilt für alle Terminarten (2 von 3).
    const game = r.events.find((e: { type: string }) => e.type === "game").id;
    await send(coach, "put", `/events/${game}/attendance`, { entries: roster.map((p) => ({ playerId: p, status: "present" })) }).expect(200);
    const again = (await coach.get(`/teams/${ids.u11}/training-report?from=2026-10-01&to=2026-10-31`).expect(200)).body;
    expect(again.players.find((p: { playerId: string }) => p.playerId === anna)).toMatchObject({ present: 2, excused: 1, rate: 67 });
    expect(again.summary).toMatchObject({ trainings: 2, plannedMinutes: 60 });
    await coach.get(`/teams/${ids.u11}/training-report?from=2026-01-01&to=2027-12-31`).expect(400);
    await coach.get(`/teams/${ids.u13}/training-report?from=2026-10-01&to=2026-10-31`).expect(403);
    await (await login("eltern@dummy.test")).get(`/teams/${ids.u11}/training-report?from=2026-10-01&to=2026-10-31`).expect(403);
    expect((await (await login("kader@dummy.test")).get(`/teams/${ids.u11}/training-report?from=2026-10-01&to=2026-10-31`).expect(200)).body.summary.trainings).toBe(2);
  });

  it("Löschlauf: Namen nach 24 Monaten weg, Zahlen bleiben; Anonymisieren löscht Anwesenheit und Plan-Zuordnung; Auskunft nennt sie", async () => {
    const coach = await login("trainer@dummy.test");
    // Vor dem Saisonstart gab es keinen Kader: Zeilen direkt anlegen, wie sie die API damals geschrieben hätte.
    const old = await event(ids.u11, new Date(Date.now() - (ATTENDANCE_RETENTION_DAYS + 3) * DAY));
    const keep = await event(ids.u11, new Date(Date.now() - (ATTENDANCE_RETENTION_DAYS - 3) * DAY));
    const [anna, ben] = [await playerId("Anna"), await playerId("Ben")];
    for (const e of [old, keep]) {
      await db.insert(s.attendance).values([{ eventId: e, playerId: anna, status: "present" }, { eventId: e, playerId: ben, status: "excused" }]);
      await db.update(s.events).set({ attendancePresent: 1, attendanceTotal: 2 }).where(eq(s.events.id, e));
    }
    const res = await runRetention(db);
    expect(res.attendance).toBe(2);
    expect(await db.select().from(s.attendance).where(eq(s.attendance.eventId, old))).toEqual([]);
    expect(await db.select().from(s.attendance).where(eq(s.attendance.eventId, keep))).toHaveLength(2);
    const [row] = await db.select().from(s.events).where(eq(s.events.id, old));
    expect([row!.attendancePresent, row!.attendanceTotal]).toEqual([1, 2]);

    const ida = await playerId("Ida");
    const recent = await event(ids.u11, new Date(Date.now() - 3600_000));
    const roster = (await coach.get(`/events/${recent}/attendance`).expect(200)).body.players.map((p: any) => p.playerId) as string[];
    await send(coach, "put", `/events/${recent}/attendance`, { entries: roster.map((p) => ({ playerId: p, status: "present" })) }).expect(200);
    await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Ida extra", playerIds: [ida] }).expect(201);
    const adminA = await login("admin@dummy.test");
    const exp = JSON.parse((await adminA.get(`/players/${ida}/export`).expect(200)).text);
    expect(exp.attendance.length).toBeGreaterThan(0);
    expect(exp.trainingPlans.map((p: any) => p.title)).toContain("Ida extra");
    const actor = await userId("admin@dummy.test");
    await writeWithAudit(db, { userId: actor, clubId: ids.clubId }, "privacy:erase", { playerId: ida }, (tx) => anonymizePlayer(tx, ida, actor));
    expect(await db.select().from(s.attendance).where(eq(s.attendance.playerId, ida))).toEqual([]);
    expect(await db.select().from(s.trainingPlanPlayers).where(eq(s.trainingPlanPlayers.playerId, ida))).toEqual([]);
    const me = JSON.parse((await coach.get("/me/export").expect(200)).text);
    expect(me.exercisesAuthored.length).toBeGreaterThan(0);
    expect(me.attendanceRecorded).toBeGreaterThan(0);
  });

  it("Modul aus: alle Endpunkte 404", async () => {
    const adminA = await login("admin@dummy.test");
    await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "training", enabled: false })
      .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled: false } });
    await adminA.get("/exercises").expect(404);
    await adminA.get(`/teams/${ids.u11}/training-report?from=2026-10-01&to=2026-10-31`).expect(404);
    expect((await adminA.get("/search?q=kreisel").expect(200)).body.exercises).toEqual([]);
    await db.update(s.clubModules).set({ enabled: true }).where(and(eq(s.clubModules.clubId, ids.clubId), eq(s.clubModules.moduleId, "training")));
  });
});

describe("M13 nach /review und /security-review", () => {
  it("Gruppe mit nur rsvp:view_names sieht keine Anwesenheit und keinen Bericht (eigenes Recht attendance:view)", async () => {
    const e2 = await userId("eltern2@dummy.test");
    const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u11, name: "Elternrat U11" }).returning();
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: e2 });
    await db.insert(s.groupGrants).values({ groupId: g!.id, functionId: null, action: "rsvp:view_names" });
    const ev = await event(ids.u11, new Date(Date.now() - 2 * 3600_000));
    const rat = await login("eltern2@dummy.test");
    await rat.get(`/events/${ev}/attendance`).expect(403);
    await rat.get(`/teams/${ids.u11}/training-report?from=2026-10-01&to=2026-10-31`).expect(403);
    // Ausdrücklich vergeben: dann ja
    await db.insert(s.groupGrants).values({ groupId: g!.id, functionId: null, action: "attendance:view" });
    await rat.get(`/events/${ev}/attendance`).expect(200);
    await db.delete(s.groups).where(eq(s.groups.id, g!.id));
  });

  it("Anwesenheit nach Ablauf der 24 Monate nicht mehr änderbar (409)", async () => {
    const coach = await login("trainer@dummy.test");
    const old = await event(ids.u11, new Date(Date.now() - (ATTENDANCE_RETENTION_DAYS + 1) * DAY));
    const a = (await coach.get(`/events/${old}/attendance`).expect(200)).body;
    expect(a.canRecord).toBe(false);
    await send(coach, "put", `/events/${old}/attendance`, { entries: [] }).expect(409);
  });

  it("Bild: SVG und GIF 400, falscher Content-Type 400, Bild über der Pixelgrenze 400", async () => {
    const coach = await login("trainer@dummy.test");
    const id = (await send(coach, "post", "/exercises", ex({ title: "Formate" })).expect(201)).body.id;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    await coach.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/svg+xml").send(svg).expect(400);
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).gif().toBuffer();
    await coach.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/gif").send(gif).expect(400);
    await send(coach, "put", `/exercises/${id}/image`, { not: "an image" }).expect(400);
    const huge = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: "white" } }).png({ compressionLevel: 9 }).toBuffer();
    await coach.put(`/exercises/${id}/image`).set("Origin", ORIGIN).set("Content-Type", "image/png").send(huge).expect(400);
    expect((await coach.get(`/exercises/${id}`).expect(200)).body.hasImage).toBe(false);
  });

  it("Private Übung eines anderen Trainers erscheint nicht in der Suche", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", "/exercises", ex({ title: "Zebrastreifen-Drill", visibility: "private" })).expect(201);
    expect((await coach.get("/search?q=zebrastreifen").expect(200)).body.exercises).toHaveLength(1);
    expect((await (await login("manager@dummy.test")).get("/search?q=zebrastreifen").expect(200)).body.exercises).toEqual([]);
  });

  it("Vereinsvorlage ohne Team: alle Planenden lesen und kopieren, ändern nur Ersteller oder Admin; Kopie landet im Team des Termins", async () => {
    const [u] = await db.insert(s.users).values({ name: "Tim Trainer U13", email: "trainer13@dummy.test", emailVerified: true }).returning();
    await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
    await db.insert(s.staffAssignments).values({ userId: u!.id, teamId: ids.u13, role: "head_coach" });
    const coach = await login("trainer@dummy.test");
    const coach13 = await login("trainer13@dummy.test");
    const tpl = (await send(coach, "post", "/training-plans", { teamId: null, title: "Vereinsstandard", isTemplate: true, items: [{ title: "Aufwärmen", durationMin: 15 }] }).expect(201)).body.id;
    await send(coach, "post", "/training-plans", { teamId: null, title: "Ohne Vorlage" }).expect(400);
    await send(coach, "post", "/training-plans", { teamId: null, title: "Mit Athleten", isTemplate: true, playerIds: [await playerId("Ben")] }).expect(400);
    expect((await coach13.get(`/teams/${ids.u13}/training-plans`).expect(200)).body.plans.find((p: any) => p.id === tpl)).toMatchObject({ clubTemplate: true });
    const seen = (await coach13.get(`/training-plans/${tpl}`).expect(200)).body;
    expect(seen).toMatchObject({ teamId: null, canEdit: false, canCopy: true });
    await send(coach13, "put", `/training-plans/${tpl}`, { teamId: null, title: "Gekapert", isTemplate: true }).expect(403);
    await send(coach13, "delete", `/training-plans/${tpl}`).expect(403);
    const ev13 = await event(ids.u13, new Date(Date.now() + 4 * DAY));
    const copy = (await send(coach13, "post", `/training-plans/${tpl}/copy`, { eventId: ev13 }).expect(201)).body.id;
    expect((await coach13.get(`/training-plans/${copy}`).expect(200)).body).toMatchObject({ teamId: ids.u13, isTemplate: false, totalMinutes: 15 });
    expect((await coach13.get(`/training-plans/${tpl}`).expect(200)).body.event).toBeNull();
    // Trainer U11 darf nicht in einen U13-Termin kopieren; Eltern sehen Vereinsvorlagen nie
    await send(coach, "post", `/training-plans/${tpl}/copy`, { eventId: ev13 }).expect(403);
    await (await login("eltern@dummy.test")).get(`/training-plans/${tpl}`).expect(404);
    await send(await login("admin@dummy.test"), "put", `/training-plans/${tpl}`, { teamId: null, title: "Vereinsstandard neu", isTemplate: true }).expect(200);
  });
});

describe("M13 /review PR 85", () => {
  it("Co-Trainer kann einen Plan mit privater Übung des Trainers speichern, aber keine fremde private Übung neu einfügen", async () => {
    const coach = await login("trainer@dummy.test");
    const manager = await login("manager@dummy.test"); // Teammanager U11
    const priv = (await send(coach, "post", "/exercises", ex({ title: "Privatsache", visibility: "private" })).expect(201)).body.id;
    const plan = (await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Mit Privatem", items: [{ exerciseId: priv }] }).expect(201)).body.id;
    await send(manager, "put", `/training-plans/${plan}`, { teamId: ids.u11, title: "Umbenannt", items: [{ exerciseId: priv }, { title: "Auslaufen" }] }).expect(200);
    await send(manager, "post", "/training-plans", { teamId: ids.u11, title: "Neu", items: [{ exerciseId: priv }] }).expect(400);
  });
});

describe("M13 Ausbaufähigkeit", () => {
  it("Planpunkte behalten beim Ändern ihre ID; Anwesenheit wird geändert statt neu geschrieben", async () => {
    const coach = await login("trainer@dummy.test");
    const plan = (await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Stabil", items: [{ title: "A" }, { title: "B" }] }).expect(201)).body.id;
    const [a, b] = (await coach.get(`/training-plans/${plan}`).expect(200)).body.items;
    await send(coach, "put", `/training-plans/${plan}`, { teamId: ids.u11, title: "Stabil", items: [{ id: b.id, title: "B neu" }, { title: "C" }] }).expect(200);
    const after = (await coach.get(`/training-plans/${plan}`).expect(200)).body.items;
    expect(after.map((i: any) => i.title)).toEqual(["B neu", "C"]);
    expect(after[0].id).toBe(b.id);
    expect(after.map((i: any) => i.id)).not.toContain(a.id);
    // Fremde ID wird nicht übernommen
    await send(coach, "put", `/training-plans/${plan}`, { teamId: ids.u11, title: "Stabil", items: [{ id: a.id, title: "X" }] }).expect(200);
    expect((await coach.get(`/training-plans/${plan}`).expect(200)).body.items[0].id).not.toBe(a.id);

    const ev = await event(ids.u11, new Date(Date.now() - 3600_000));
    const roster = (await coach.get(`/events/${ev}/attendance`).expect(200)).body.players.map((p: any) => p.playerId) as string[];
    await send(coach, "put", `/events/${ev}/attendance`, { entries: roster.map((p) => ({ playerId: p, status: "present" })) }).expect(200);
    const [first] = await db.select().from(s.attendance).where(and(eq(s.attendance.eventId, ev), eq(s.attendance.playerId, roster[0]!)));
    await send(coach, "put", `/events/${ev}/attendance`, { entries: roster.map((p, i) => ({ playerId: p, status: i === 0 ? "excused" : "present" })) }).expect(200);
    const rows = await db.select().from(s.attendance).where(eq(s.attendance.eventId, ev));
    expect(rows).toHaveLength(roster.length);
    expect(rows.find((r) => r.playerId === roster[0])!.status).toBe("excused");
    expect(first).toBeDefined();
  });
});

describe("M13 /qa", () => {
  it("Bericht: Tag, den es nicht gibt, ist 400 statt 500; Gast nur mit Fehlen erscheint nicht als Zeile mit lauter Nullen; doppelte Planpunkt-ID 400", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/training-report?from=2026-02-30&to=2026-03-01`).expect(400);
    const ev = await event(ids.u11, new Date("2026-11-10T16:00:00Z"));
    const roster = (await coach.get(`/events/${ev}/attendance`).expect(200)).body.players.map((p: any) => p.playerId) as string[];
    const guests = (await coach.get(`/events/${ev}/attendance/guests`).expect(200)).body as { id: string }[];
    const absent = guests[0]!.id;
    const present = guests[1]!.id;
    await send(coach, "put", `/events/${ev}/attendance`, { entries: [...roster.map((p) => ({ playerId: p, status: "present" })),
      { playerId: absent, status: "unexcused" }, { playerId: present, status: "present" }] }).expect(200);
    const r = (await coach.get(`/teams/${ids.u11}/training-report?from=2026-11-10&to=2026-11-10`).expect(200)).body;
    expect(r.players.map((p: any) => p.playerId)).not.toContain(absent);
    expect(r.players.find((p: any) => p.playerId === present)).toMatchObject({ present: 0, asGuest: 1 });
    expect(r.players).toHaveLength(roster.length + 1);
    const plan = (await send(coach, "post", "/training-plans", { teamId: ids.u11, title: "Dup", items: [{ title: "A" }] }).expect(201)).body.id;
    const [a] = (await coach.get(`/training-plans/${plan}`).expect(200)).body.items;
    await send(coach, "put", `/training-plans/${plan}`, { teamId: ids.u11, title: "Dup", items: [{ id: a.id, title: "A" }, { id: a.id, title: "B" }] }).expect(400);
  });
});

// Regression: ISSUE-002 — Gruppe mit nur „Anwesenheit bestätigen“ konnte die Liste nicht laden und so nichts bestätigen
// Found by /qa on 2026-12-17
// Report: openhockey/qa-17-12-v060/QA-v0.6.0.md (Projektdateien)
describe("M13 /qa 17.12.", () => {
  it("Gruppe mit nur attendance:record lädt die Liste des Termins und bestätigt, sieht aber keinen Bericht", async () => {
    const e3 = await userId("eltern3@dummy.test");
    const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u11, name: "Anwesenheit U11" }).returning();
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: e3 });
    await db.insert(s.groupGrants).values({ groupId: g!.id, functionId: null, action: "attendance:record" });
    const ev = await event(ids.u11, new Date(Date.now() - 3600_000));
    const helper = await login("eltern3@dummy.test");
    const list = (await helper.get(`/events/${ev}/attendance`).expect(200)).body;
    expect(list.canRecord).toBe(true);
    await send(helper, "put", `/events/${ev}/attendance`, { entries: list.players.map((p: any) => ({ playerId: p.playerId, status: "present" })) }).expect(200);
    await helper.get(`/teams/${ids.u11}/training-report?from=2026-12-01&to=2026-12-31`).expect(403);
    // Ohne eines der beiden Rechte bleibt die Liste zu (Eltern)
    await (await login("eltern4@dummy.test")).get(`/events/${ev}/attendance`).expect(403);
    await db.delete(s.groups).where(eq(s.groups.id, g!.id));
  });
});
