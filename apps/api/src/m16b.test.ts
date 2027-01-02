import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_m16b_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "patch" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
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

type Agent = Awaited<ReturnType<typeof login>>;
const DAY = "2026-11-20";
const newDay = (agent: any, body: object = {}) =>
  send(agent, "post", "/test-days", { teamId: ids.u11, heldOn: DAY, name: "Herbsttest", metricKeys: ["test_sprint_30", "test_broad_jump"], ...body });
const result = (dayId: string, player: string, key: string, attempt: number) => `/test-days/${dayId}/results/${player}/${key}/${attempt}`;

describe("M16 Teil B: Testtage", () => {
  it("anlegen nur mit test:manage im Team, sehen nur Trainerstab; fremd 404", async () => {
    const coach = await login("trainer@dummy.test");
    const manager = await login("manager@dummy.test");
    const parent = await login("eltern@dummy.test");
    const squad = await login("kader@dummy.test");
    const foreign = await login("admin@fremd.test");
    await newDay(parent).expect(404);
    await newDay(squad).expect(403); // sieht das Team (test:view), pflegt aber keine Testtage
    await newDay(coach, { teamId: ids.u13 }).expect(404);
    await newDay(coach, { metricKeys: ["goals"] }).expect(400);
    await newDay(coach, { metricKeys: ["test_sprint_30", "test_sprint_30"] }).expect(400);
    const { id } = (await newDay(manager).expect(201)).body;
    const r = (await coach.get(`/test-days/${id}`).expect(200)).body;
    expect(r.day).toMatchObject({ name: "Herbsttest", heldOn: DAY, closed: false, teamName: "U11 A" });
    expect(r.tests.map((t: any) => [t.key, t.attempts])).toEqual([["test_sprint_30", 2], ["test_broad_jump", 3]]);
    expect(r.players).toHaveLength(10);
    expect(r.canManage && r.canRecord).toBe(true);
    expect((await squad.get(`/test-days/${id}`).expect(200)).body.canRecord).toBe(false);
    await parent.get(`/test-days/${id}`).expect(404);
    await foreign.get(`/test-days/${id}`).expect(404);
    const list = (await coach.get(`/teams/${ids.u11}/test-days`).expect(200)).body;
    expect(list.days.find((d: any) => d.id === id)).toMatchObject({ tests: 2, values: 0 });
    await parent.get(`/teams/${ids.u11}/test-days`).expect(404);
  });

  it("Teilgruppe und Termin müssen zum Team gehören", async () => {
    const coach = await login("trainer@dummy.test");
    const [sg] = await db.insert(s.teamSubgroups).values({ teamId: ids.u13, clubId: ids.clubId, name: "Fremde Gruppe" }).returning();
    await newDay(coach, { subgroupId: sg!.id }).expect(400);
    const [own] = await db.insert(s.teamSubgroups).values({ teamId: ids.u11, clubId: ids.clubId, name: "Torhüter" }).returning();
    await db.insert(s.teamSubgroupMembers).values({ subgroupId: own!.id, playerId: await playerId("Anna") });
    const { id } = (await newDay(coach, { subgroupId: own!.id, name: "Torhütertest" }).expect(201)).body;
    expect((await coach.get(`/test-days/${id}`).expect(200)).body.players.map((p: any) => p.firstName)).toEqual(["Anna"]);
  });

  it("#497: Teilnehmer sind alle, die an diesem Kalendertag in Vereinszeit im Team sind, unabhängig von der Uhrzeit", async () => {
    const coach = await login("trainer@dummy.test");
    const { id } = (await newDay(coach).expect(201)).body;
    const [guest] = await db.insert(s.players).values({ clubId: ids.clubId, firstName: "Gast", lastName: "Mittag", birthDate: "2016-05-01" }).returning();
    const there = async () => ((await coach.get(`/test-days/${id}`).expect(200)).body.players as { id: string }[]).filter((p) => p.id === guest!.id).length;
    const member = async (...spans: [string, string | null][]) => {
      await db.delete(s.teamMemberships).where(eq(s.teamMemberships.playerId, guest!.id));
      for (const [from, to] of spans) await db.insert(s.teamMemberships).values({ playerId: guest!.id, teamId: ids.u11, kind: "secondary", validFrom: new Date(from), validTo: to ? new Date(to) : null });
      return there();
    };
    // Der 20.11. in Berlin reicht von 19.11. 23:00 bis 20.11. 23:00 UTC.
    expect(await member(["2026-11-20T15:30:00Z", null])).toBe(1); // nachmittags aufgenommen
    await send(coach, "put", result(id, guest!.id, "test_sprint_30", 1), { value: 4.9 }).expect(200);
    await db.delete(s.measurements).where(eq(s.measurements.playerId, guest!.id));
    expect(await member(["2026-09-01T00:00:00Z", "2026-11-20T08:00:00Z"])).toBe(1); // vormittags gegangen
    expect(await member(["2026-09-01T00:00:00Z", "2026-11-20T08:00:00Z"], ["2026-11-20T15:00:00Z", null])).toBe(1); // am selben Tag zurück: einmal
    expect(await member(["2026-09-01T00:00:00Z", "2026-11-19T23:00:00Z"])).toBe(0); // am Vortag gegangen
    expect(await member(["2026-11-20T23:00:00Z", null])).toBe(0); // erst am nächsten Tag
    await member(); // aufräumen
    await db.delete(s.players).where(eq(s.players.id, guest!.id));
  });

  it("Versuch: idempotent, baseRevision gegen altes Handy, Plausibilität, Teilnehmer, Leeren", async () => {
    const coach = await login("trainer@dummy.test");
    const manager = await login("manager@dummy.test");
    const { id } = (await newDay(coach).expect(201)).body;
    const ben = await playerId("Ben");
    const p = result(id, ben, "test_sprint_30", 1);
    expect((await send(coach, "put", p, { value: 4.85 }).expect(200)).body).toMatchObject({ revision: 1, created: true });
    expect((await send(coach, "put", p, { value: 4.85 }).expect(200)).body).toMatchObject({ revision: 1, created: false });
    // Dasselbe Gerät ändert seinen ersten Wert, bevor es die Antwort kannte: erlaubt (eigene Zeile, Stand 1).
    expect((await send(coach, "put", p, { value: 4.86 }).expect(200)).body.revision).toBe(2);
    expect((await send(coach, "put", p, { value: 4.85, baseRevision: 2 }).expect(200)).body.revision).toBe(3);
    // Zweites Gerät ohne Stand: Konflikt mit aktuellem Wert.
    const c = (await send(manager, "put", p, { value: 4.9 }).expect(409)).body;
    expect(c).toMatchObject({ code: "changed", value: 4.85, revision: 3, own: false });
    expect((await send(manager, "put", p, { value: 4.9, baseRevision: 3 }).expect(200)).body.revision).toBe(4);
    // Altes Handy mit Stand 3 überschreibt die Korrektur nicht, auch nicht ohne Stand (fremde Zeile).
    await send(coach, "put", p, { value: 4.7, baseRevision: 3 }).expect(409);
    await send(coach, "put", p, { value: 4.7 }).expect(409);
    await send(coach, "delete", p).expect(409);
    // Stand 0: Das Feld war leer. Ein leeres Feld nimmt den Wert an, die eigene erste Zeile ersetzt er nicht unbemerkt (#431).
    const q = result(id, ben, "test_sprint_30", 2);
    expect((await send(coach, "put", q, { value: 4.8, baseRevision: 0 }).expect(200)).body).toMatchObject({ revision: 1, created: true });
    await send(coach, "put", q, { value: 4.81, baseRevision: 0 }).expect(409);
    await send(coach, "delete", `${q}?revision=0`).expect(409);
    await send(coach, "delete", `${q}?revision=1`).expect(200);
    await send(coach, "put", p, { value: 48.5 }).expect(400); // Tippfehler über max
    await send(coach, "put", p, { value: 4.855 }).expect(400); // zu viele Nachkommastellen
    await send(coach, "put", result(id, ben, "test_sprint_30", 3), { value: 4.8 }).expect(400); // nur 2 Versuche
    await send(coach, "put", result(id, ben, "test_pushups", 1), { value: 20 }).expect(404); // nicht am Testtag
    await send(coach, "put", result(id, await playerId("Paul"), "test_sprint_30", 1), { value: 4.8 }).expect(400); // U13
    const [m] = await db.select().from(s.measurements).where(and(eq(s.measurements.testDayId, id), eq(s.measurements.playerId, ben)));
    expect(m).toMatchObject({ attempt: 1, revision: 4, value: "4.9" });
    expect(m!.measuredAt.toISOString()).toBe(`${DAY}T12:00:00.000Z`);
    await send(coach, "delete", `${p}?revision=1`).expect(409);
    await send(coach, "delete", `${p}?revision=4`).expect(200);
    await send(coach, "delete", p).expect(404);
    const parent = await login("eltern@dummy.test");
    await send(parent, "put", result(id, await playerId("Anna"), "test_sprint_30", 1), { value: 4.8 }).expect(404);
  });

  describe("#382: Testtag zu einem Termin", () => {
    const eventAt = async (startsAt: string, more: object = {}) => {
      const start = new Date(startsAt);
      const [e] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: start, endsAt: new Date(start.getTime() + 3600_000), location: "Testhalle", ...more }).returning();
      return e!.id;
    };
    const move = (agent: Agent, id: string, startsAt: string) => send(agent, "patch", `/events/${id}`, { startsAt, endsAt: new Date(Date.parse(startsAt) + 3600_000).toISOString() });
    const dayOf = async (agent: Agent, id: string) => (await agent.get(`/test-days/${id}`).expect(200)).body.day as { heldOn: string; eventDay: string | null };

    it("gilt am Kalendertag des Termins in Vereinszeit, auch beim Ändern; ohne Termin bleibt das Datum frei", async () => {
      const coach = await login("trainer@dummy.test");
      // 23:15 UTC im Winter und 22:15 UTC im Sommer sind in Berlin schon der nächste Tag.
      for (const [at, local, utc] of [["2027-01-01T23:15:00Z", "2027-01-02", "2027-01-01"], ["2027-07-01T22:15:00Z", "2027-07-02", "2027-07-01"]] as const) {
        const eventId = await eventAt(at);
        expect((await newDay(coach, { eventId, heldOn: utc }).expect(400)).body.details[0]).toContain("Datum des Termins");
        const { id } = (await newDay(coach, { eventId, heldOn: local }).expect(201)).body;
        expect(await dayOf(coach, id)).toMatchObject({ heldOn: local, eventDay: local });
        await send(coach, "patch", `/test-days/${id}`, { heldOn: utc }).expect(400);
        await send(coach, "patch", `/test-days/${id}`, { heldOn: local, name: "Umbenannt" }).expect(200);
        // Der Nachtest an einem anderen Tag ist ein eigener Testtag ohne Termin.
        const retest = (await newDay(coach, { heldOn: utc }).expect(201)).body.id;
        await send(coach, "patch", `/test-days/${retest}`, { heldOn: local }).expect(200);
        expect(await dayOf(coach, retest)).toMatchObject({ heldOn: local, eventDay: null });
      }
      const cancelled = await eventAt("2027-01-05T17:00:00Z", { status: "cancelled" });
      await newDay(coach, { eventId: cancelled, heldOn: "2027-01-05" }).expect(409);
    });

    it("hat genau eine Quelle: Kader, Teilgruppe oder Eingeladene des Termins", async () => {
      const coach = await login("trainer@dummy.test");
      const [ben, anna] = [await playerId("Ben"), await playerId("Anna")];
      const [g] = await db.insert(s.teamSubgroups).values({ teamId: ids.u11, clubId: ids.clubId, name: "Nachtest" }).returning();
      await db.insert(s.teamSubgroupMembers).values([ben, anna].map((p) => ({ subgroupId: g!.id, playerId: p })));
      const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const eventId = await eventAt(at, { nominatedOnly: true });
      await db.insert(s.eventNominations).values({ eventId, playerId: ben });
      const list = (await coach.get(`/teams/${ids.u11}/test-days`).expect(200)).body;
      expect(list.sources.subgroups).toContainEqual({ id: g!.id, name: "Nachtest" });
      const offered = list.sources.events.find((e: { id: string }) => e.id === eventId);
      expect(offered).toMatchObject({ type: "training", subgroupName: null });
      const count = async (body: object) => (await coach.get(`/test-days/${(await newDay(coach, { heldOn: offered.day, ...body }).expect(201)).body.id}`).expect(200)).body.players.length;
      expect([await count({}), await count({ subgroupId: g!.id }), await count({ eventId })]).toEqual([10, 2, 1]);
      await newDay(coach, { heldOn: offered.day, subgroupId: g!.id, eventId }).expect(400);
      // Wer nur sieht, bekommt keine Auswahl.
      expect((await (await login("kader@dummy.test")).get(`/teams/${ids.u11}/test-days`).expect(200)).body.sources).toEqual({ subgroups: [], events: [] });
    });

    it("wandert mit dem Termin nur offen und ohne Werte; sonst bleibt das Datum und die Abweichung ist sichtbar", async () => {
      const coach = await login("trainer@dummy.test");
      const ben = await playerId("Ben");
      const eventId = await eventAt("2027-02-10T17:00:00Z");
      const make = async () => (await newDay(coach, { eventId, heldOn: "2027-02-10" }).expect(201)).body.id as string;
      const [empty, valued, closed] = [await make(), await make(), await make()];
      await send(coach, "put", result(valued, ben, "test_sprint_30", 1), { value: 4.8 }).expect(200);
      await send(coach, "patch", `/test-days/${closed}`, { closed: true }).expect(200);
      const all = async () => Promise.all([empty, valued, closed].map(async (id) => { const d = await dayOf(coach, id); return [d.heldOn, d.eventDay]; }));

      // Nur die Uhrzeit: kein Unterschied.
      await move(coach, eventId, "2027-02-10T18:30:00Z").expect(200);
      expect(await all()).toEqual(Array(3).fill(["2027-02-10", "2027-02-10"]));
      await move(coach, eventId, "2027-02-12T17:00:00Z").expect(200);
      expect(await all()).toEqual([["2027-02-12", "2027-02-12"], ["2027-02-10", "2027-02-12"], ["2027-02-10", "2027-02-12"]]);
      const [m] = await db.select().from(s.measurements).where(eq(s.measurements.testDayId, valued));
      expect(m!.measuredAt.toISOString()).toBe("2027-02-10T12:00:00.000Z");
      // Auch von Hand wird ein erfasster Wert nicht auf den neuen Termintag gezogen.
      await send(coach, "patch", `/test-days/${valued}`, { heldOn: "2027-02-12" }).expect(400);
      // Zurück am alten Tag: keine Abweichung mehr.
      await move(coach, eventId, "2027-02-10T17:00:00Z").expect(200);
      expect(await all()).toEqual(Array(3).fill(["2027-02-10", "2027-02-10"]));
    });

    it("datiert einen Wert nicht um, der gleichzeitig mit der Terminverschiebung ankommt", async () => {
      const coach = await login("trainer@dummy.test");
      const ben = await playerId("Ben");
      const eventId = await eventAt("2027-03-10T17:00:00Z");
      const { id } = (await newDay(coach, { eventId, heldOn: "2027-03-10" }).expect(201)).body;
      // Ein Wert ist geschrieben, aber noch nicht abgeschlossen: Die Verschiebung muss auf ihn warten und ihn dann sehen.
      const [metric] = await db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, ids.clubId), eq(s.metricDefinitions.key, "test_sprint_30")));
      let moved!: Promise<unknown>;
      await db.transaction(async (tx) => {
        await tx.select().from(s.testDays).where(eq(s.testDays.id, id)).for("update");
        await tx.insert(s.measurements).values({ clubId: ids.clubId, playerId: ben, metricId: metric!.id, testDayId: id, attempt: 1, value: "4.8", source: "manual", measuredAt: new Date("2027-03-10T12:00:00Z") });
        moved = move(coach, eventId, "2027-03-12T17:00:00Z").expect(200).then((r: unknown) => r);
        await new Promise((r) => setTimeout(r, 400));
      });
      await moved;
      expect(await dayOf(coach, id)).toMatchObject({ heldOn: "2027-03-10", eventDay: "2027-03-12" });
    });

    it("nimmt einen Wert nicht still am neuen Tag an, der während der Verschiebung auf dem Gerät wartete", async () => {
      const coach = await login("trainer@dummy.test");
      const ben = await playerId("Ben");
      const eventId = await eventAt("2027-04-10T17:00:00Z");
      const { id } = (await newDay(coach, { eventId, heldOn: "2027-04-10" }).expect(201)).body;
      await move(coach, eventId, "2027-04-12T17:00:00Z").expect(200);
      const p = result(id, ben, "test_sprint_30", 1);
      const r = (await send(coach, "put", p, { value: 4.8, baseRevision: 0, heldOn: "2027-04-10" }).expect(409)).body;
      expect(r).toMatchObject({ code: "day_moved", message: "Der Wert 4,8 gehört zum 10.04.2027, der Testtag ist inzwischen am 12.04.2027." });
      await send(coach, "put", p, { value: 4.8, baseRevision: 0, heldOn: "2027-04-12" }).expect(200);
      // CSV genauso: Wer den alten Tag vor sich hat, übernimmt erst nach dem Hinweis.
      const other = (await newDay(coach, { eventId, heldOn: "2027-04-12" }).expect(201)).body.id;
      const csv = `spieler_id;test_sprint_30_1\n${ben};4,6\n`;
      const { hash } = (await send(coach, "post", `/test-days/${other}/import/preview`, { csv }).expect(201)).body;
      const late = (await send(coach, "post", `/test-days/${other}/import`, { csv, hash, heldOn: "2027-04-10" }).expect(409)).body;
      expect(late).toMatchObject({ code: "day_moved", message: expect.stringContaining("inzwischen am 12.04.2027") });
      await send(coach, "post", `/test-days/${other}/import`, { csv, hash, heldOn: "2027-04-12" }).expect(201);
      // Ohne Termin bleibt es wie bisher: Ein korrigiertes Datum nimmt wartende Werte mit.
      const free = (await newDay(coach, { heldOn: "2027-04-10" }).expect(201)).body.id;
      await send(coach, "patch", `/test-days/${free}`, { heldOn: "2027-04-11" }).expect(200);
      await send(coach, "put", result(free, ben, "test_sprint_30", 1), { value: 4.8, baseRevision: 0, heldOn: "2027-04-10" }).expect(200);
    });
  });

  it("#454: Eine alte Eingabe ersetzt nach dem Leeren nichts und holt nichts zurück; bewusst neu eingeben geht", async () => {
    const [a, b] = [await login("trainer@dummy.test"), await login("manager@dummy.test")];
    const { id } = (await newDay(a).expect(201)).body;
    const ben = await playerId("Ben");
    const day = async () => (await a.get(`/test-days/${id}`).expect(200)).body as { results: { key: string; attempt: number }[]; cleared: object[] };
    const put = (who: typeof a, p: string, value: number, baseRevision?: number) => send(who, "put", p, { value, ...(baseRevision === undefined ? {} : { baseRevision }) });
    // Jeder Fall in einem eigenen Feld: A und B sehen 4,8 im Stand 1, A sendet erst nach B.
    const start = async (key: string, attempt: number) => { const p = result(id, ben, key, attempt); await put(a, p, key === "test_sprint_30" ? 4.8 : 150, 0).expect(200); return p; };

    const changed = await start("test_sprint_30", 1);
    await put(b, changed, 4.9, 1).expect(200);
    await put(a, changed, 4.7, 1).expect(409);

    const emptied = await start("test_sprint_30", 2);
    expect((await send(b, "delete", `${emptied}?revision=1`).expect(200)).body).toMatchObject({ revision: 2 });
    for (const base of [1, 0, undefined]) expect((await put(a, emptied, 4.7, base).expect(409)).body).toMatchObject({ code: "changed", value: null, revision: 2, message: "Inzwischen wurde dieser Versuch geleert." });
    expect((await send(a, "delete", `${emptied}?revision=1`).expect(404)).body.revision).toBe(2); // Wiederholung nach verlorener Antwort
    expect(await day()).toMatchObject({ results: [{ value: 4.9, revision: 2 }], cleared: [{ playerId: ben, key: "test_sprint_30", attempt: 2, revision: 2 }] });
    const stored = await db.execute(sql`select * from test_attempt_clears where test_day_id = ${id}`);
    expect(Object.keys(stored.rows[0]!).sort()).toEqual(["attempt", "club_id", "metric_id", "player_id", "revision", "test_day_id"]);

    const again = await start("test_broad_jump", 1);
    await send(b, "delete", `${again}?revision=1`).expect(200);
    expect((await put(b, again, 160, 2).expect(200)).body).toMatchObject({ revision: 3, created: true });
    expect((await put(a, again, 155, 1).expect(409)).body).toMatchObject({ value: 160, revision: 3 });
    await send(a, "delete", `${again}?revision=1`).expect(409);
    expect((await put(b, again, 160, 2).expect(200)).body).toMatchObject({ revision: 3, created: false }); // Antwort verloren, noch einmal
    expect((await put(a, again, 155, 3).expect(200)).body.revision).toBe(4); // bewusst übernommen
    expect((await day()).cleared).toHaveLength(1);

    // CSV übernimmt geleerte Felder und zählt weiter.
    const csv = `spieler_id;test_sprint_30_2\n${ben};4,6\n`;
    const { hash } = (await send(a, "post", `/test-days/${id}/import/preview`, { csv }).expect(201)).body;
    await send(a, "post", `/test-days/${id}/import`, { csv, hash }).expect(201);
    expect((await day()).results.find((r) => r.key === "test_sprint_30" && r.attempt === 2)).toMatchObject({ value: 4.6, revision: 3 });
    expect((await day()).cleared).toEqual([]);
    // Stand 1 aus der Zeit vor dem Update, als das Leeren nichts hinterließ: auch ohne Merker kein neuer Wert.
    await db.delete(s.measurements).where(and(eq(s.measurements.testDayId, id), eq(s.measurements.attempt, 1)));
    expect((await put(a, again, 155, 1).expect(409)).body).toMatchObject({ value: null, revision: 0 });
    await send(a, "delete", again).expect(404);
    // Rückweg auf eine ältere Version: Sie trägt neben dem Merker einen Wert mit Stand 1 ein. Er ist sichtbar, lässt sich leeren, der Stand zählt weiter.
    await put(a, again, 155, 0).expect(200);
    await send(a, "delete", `${again}?revision=1`).expect(200);
    const [slot] = (await db.execute(sql`select * from test_attempt_clears where test_day_id = ${id}`)).rows as { metric_id: string }[];
    await db.insert(s.measurements).values({ clubId: ids.clubId, testDayId: id, playerId: ben, metricId: slot!.metric_id, attempt: 1, value: "158", measuredAt: new Date() });
    expect((await day()).cleared).toEqual([]);
    expect((await send(a, "delete", `${again}?revision=1`).expect(200)).body.revision).toBe(3);
    await send(a, "delete", `${emptied}?revision=3`).expect(200);
    await send(a, "delete", `/test-days/${id}`).expect(200);
    expect((await db.execute(sql`select 1 from test_attempt_clears where test_day_id = ${id}`)).rows).toEqual([]);
  });

  it("abschließen sperrt Eingaben, wieder öffnen; Tests mit Werten nicht entfernen; Datum verschiebt Versuche; Löschen", async () => {
    const coach = await login("trainer@dummy.test");
    const { id } = (await newDay(coach).expect(201)).body;
    const carla = await playerId("Carla");
    await send(coach, "put", result(id, carla, "test_broad_jump", 2), { value: 182 }).expect(200);
    // QA 25.12.: Die Liste nannte immer „0 Werte“.
    expect((await coach.get(`/teams/${ids.u11}/test-days`).expect(200)).body.days.find((d: any) => d.id === id)).toMatchObject({ tests: 2, values: 1 });
    await send(coach, "patch", `/test-days/${id}`, { metricKeys: ["test_sprint_30"] }).expect(400);
    await send(coach, "patch", `/test-days/${id}`, { metricKeys: ["test_broad_jump", "test_pushups"] }).expect(200);
    await send(coach, "patch", `/test-days/${id}`, { heldOn: "2026-11-21" }).expect(200);
    const [m] = await db.select().from(s.measurements).where(eq(s.measurements.testDayId, id));
    expect(m!.measuredAt.toISOString()).toBe("2026-11-21T12:00:00.000Z");
    await send(coach, "patch", `/test-days/${id}`, { closed: true }).expect(200);
    expect((await send(coach, "put", result(id, carla, "test_pushups", 1), { value: 20 }).expect(409)).body.code).toBe("closed");
    await send(coach, "patch", `/test-days/${id}`, { metricKeys: ["test_broad_jump"] }).expect(409);
    await send(coach, "patch", `/test-days/${id}`, { closed: false }).expect(200);
    await send(coach, "put", result(id, carla, "test_pushups", 1), { value: 20 }).expect(200);
    await send(coach, "delete", `/test-days/${id}`).expect(200);
    expect(await db.select().from(s.measurements).where(eq(s.measurements.testDayId, id))).toHaveLength(0);
  });

  it("CSV: Vorlage, Vorschau mit Fehlern je Zeile, Übernehmen nur mit Hash, Überschreiben nur mit Haken", async () => {
    const coach = await login("trainer@dummy.test");
    const { id } = (await newDay(coach).expect(201)).body;
    const anna = await playerId("Anna"), ben = await playerId("Ben");
    await db.insert(s.playerNumbers).values([{ teamId: ids.u11, playerId: anna, number: 7 }]).onConflictDoNothing();
    await send(coach, "put", result(id, ben, "test_broad_jump", 1), { value: 150 }).expect(200);
    const tpl = (await coach.get(`/test-days/${id}/template`).expect(200)).body;
    const lines = tpl.csv.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("spieler_id;nummer;vorname;nachname;test_sprint_30_1;test_sprint_30_2;test_broad_jump_1;test_broad_jump_2;test_broad_jump_3");
    expect(lines).toHaveLength(11);
    expect(lines.find((l: string) => l.startsWith(ben))).toContain(";150;");
    const head = lines[0];
    const bad = `${head}\n;7;Anna;Muster;4,85;4,7;;;\n${ben};;Ben;;5;;160;;\n;99;X;Y;5;;;;\n${anna};;;;30;;;;`;
    const pv = (await send(coach, "post", `/test-days/${id}/import/preview`, { csv: bad }).expect(201)).body;
    expect(pv.ok).toBe(false);
    expect(pv.errors.map((e: any) => e.line)).toEqual([4, 5]);
    expect(pv.counts).toMatchObject({ new: 3, skip: 1 });
    await send(coach, "post", `/test-days/${id}/import`, { csv: bad, hash: pv.hash }).expect(400);
    const good = `${head}\n;7;Anna;Muster;4,85;4,7;;;\n${ben};;Ben;;5;;160;;`;
    const pv2 = (await send(coach, "post", `/test-days/${id}/import/preview`, { csv: good }).expect(201)).body;
    expect(pv2.ok).toBe(true);
    await send(coach, "post", `/test-days/${id}/import`, { csv: good, hash: "0".repeat(64) }).expect(409);
    expect((await send(coach, "post", `/test-days/${id}/import`, { csv: good, hash: pv2.hash }).expect(201)).body).toMatchObject({ written: 3, skipped: 1 });
    const pv3 = (await send(coach, "post", `/test-days/${id}/import/preview`, { csv: good, overwrite: true }).expect(201)).body;
    expect(pv3.counts).toMatchObject({ overwrite: 1, same: 3 });
    await send(coach, "post", `/test-days/${id}/import`, { csv: good, overwrite: true, hash: pv3.hash }).expect(201);
    const r = (await coach.get(`/test-days/${id}`).expect(200)).body.results;
    expect(r.find((x: any) => x.playerId === ben && x.key === "test_broad_jump")).toMatchObject({ value: 160, revision: 2 });
    expect(r.filter((x: any) => x.playerId === anna).map((x: any) => x.value).sort()).toEqual([4.7, 4.85]);
    // Formelzeichen werden abgelehnt.
    const evil = `${head}\n${anna};;=HYPERLINK("x");;4;;;;`;
    expect((await send(coach, "post", `/test-days/${id}/import/preview`, { csv: evil }).expect(201)).body.errors[0].message).toMatch(/nicht erlaubt/);
    // QA 20.12.: Die Web-App lässt Dateien bis 1 MB zu, also darf der Server nicht schon bei 100 kB (Standard von express.json) abbrechen.
    const big = `${head}\n${`${ben};;Ben;;5;;160;;\n`.repeat(5000)}`;
    expect(big.length).toBeGreaterThan(150_000);
    expect((await send(coach, "post", `/test-days/${id}/import/preview`, { csv: big }).expect(201)).body.ok).toBe(false);
  });

  it("Modul aus: 404", async () => {
    const admin = await login("admin@dummy.test");
    const coach = await login("trainer@dummy.test");
    const { id } = (await newDay(coach).expect(201)).body;
    await send(admin, "put", "/club/modules/tests", { enabled: false }).expect(200);
    await coach.get(`/test-days/${id}`).expect(404);
    await send(admin, "put", "/club/modules/tests", { enabled: true }).expect(200);
    await coach.get(`/test-days/${id}`).expect(200);
  });
});
