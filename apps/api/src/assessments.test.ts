import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray, TransactionRollbackError } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { anonymizePlayer } from "./privacy.controller";
import { runRetention } from "./retention";
import { setupApp } from "./setup";

// Einschätzungen: eigene Kriterien, Freigabe für die Familie, Auskunft, Löschfrist
const DB = "openhockey_assessments_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
const player = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!;
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const body = (over: Record<string, unknown> = {}) => ({ heldOn: day(-1), scores: [], strengths: "Läuft viel", goals: "Passspiel", staffNote: "intern", shared: false, ...over });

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

describe("Einschätzungen", () => {
  let criterion = "";
  let assessment = "";

  it("Standard aus: 404, nach dem Einschalten nur für den Trainerstab des Teams", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/assessments`).expect(404);
    await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "assessments", enabled: true });
    const r = (await coach.get(`/teams/${ids.u11}/assessments`).expect(200)).body;
    expect(r.players.length).toBeGreaterThan(5);
    expect(JSON.stringify(r)).not.toMatch(/scores|value/);
    const me = (await coach.get("/me").expect(200)).body;
    expect(me.teams.find((t: any) => t.id === ids.u11).canManageAssessments).toBe(true);
    const parent = await login("eltern1@dummy.test");
    await parent.get(`/teams/${ids.u11}/assessments`).expect(403);
    await parent.get("/assessment-criteria").expect(403);
  });

  it("Kriterien: Vorschläge einmal, eigener Name nur einmal, ordnen, archivieren", async () => {
    const coach = await login("trainer@dummy.test");
    const added = (await coach.post("/assessment-criteria/suggested").expect(200)).body.added;
    expect(added).toBe(8);
    expect((await coach.post("/assessment-criteria/suggested").expect(200)).body.added).toBe(0);
    await coach.post("/assessment-criteria").send({ name: "schuss" }).expect(409);
    criterion = (await coach.post("/assessment-criteria").send({ name: "Bully", scaleMax: 10 }).expect(201)).body.id;
    await coach.post("/assessment-criteria").send({ name: "Zu groß", scaleMax: 11 }).expect(400);
    const list = (await coach.get("/assessment-criteria").expect(200)).body.criteria.map((c: any) => c.id);
    expect(list.at(-1)).toBe(criterion);
    await coach.put("/assessment-criteria/order").send({ ids: list.slice(1) }).expect(409);
    await coach.put("/assessment-criteria/order").send({ ids: [criterion, ...list.slice(0, -1)] }).expect(200);
    expect((await coach.get("/assessment-criteria").expect(200)).body.criteria[0].id).toBe(criterion);
  });

  it("Trainer schreibt; Eltern sehen erst nach der Freigabe etwas, nie die Notiz; Admin nicht automatisch", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await player("Ben");
    await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body({ strengths: "", goals: "", staffNote: "" }) }).expect(400);
    await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body({ scores: [{ criterionId: criterion, value: 11 }] }) }).expect(400);
    await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u13, ...body() }).expect(400);
    assessment = (await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body({ scores: [{ criterionId: criterion, value: 7 }] }) }).expect(201)).body.id;

    const parent = await login("eltern1@dummy.test");
    expect((await parent.get(`/players/${ben.id}/assessments`).expect(200)).body.items).toEqual([]);
    await parent.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body() }).expect(404);
    await parent.put(`/assessments/${assessment}`).send({ ...body(), revision: 1 }).expect(404);
    await parent.delete(`/assessments/${assessment}`).expect(404);

    await coach.put(`/assessments/${assessment}`).send({ ...body({ shared: true, scores: [{ criterionId: criterion, value: 8 }] }), revision: 1 }).expect(200);
    await coach.put(`/assessments/${assessment}`).send({ ...body(), revision: 1 }).expect(409);
    const seen = (await parent.get(`/players/${ben.id}/assessments`).expect(200)).body;
    expect(seen).toMatchObject({ canManage: false, criteria: [], items: [{ strengths: "Läuft viel", goals: "Passspiel", scores: [{ name: "Bully", value: 8, scaleMax: 10 }] }] });
    expect(JSON.stringify(seen)).not.toContain("intern");

    const adm = await login("admin@dummy.test");
    await adm.get(`/teams/${ids.u11}/assessments`).expect(403);
    const other = (await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId))).find((p) => p.id !== ben.id && p.firstName !== "Ben")!;
    await parent.get(`/players/${other.id}/assessments`).expect(404);
  });

  it("Skala bleibt, sobald es Punkte gibt; archivierte Kriterien bleiben an alten Einschätzungen", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await player("Ben");
    await coach.patch(`/assessment-criteria/${criterion}`).send({ scaleMax: 5 }).expect(409);
    await coach.patch(`/assessment-criteria/${criterion}`).send({ archived: true }).expect(200);
    const d = (await coach.get(`/players/${ben.id}/assessments`).expect(200)).body;
    expect(d.criteria.some((c: any) => c.id === criterion)).toBe(false);
    expect(d.items[0].scores[0].name).toBe("Bully");
    await coach.put(`/assessments/${assessment}`).send({ ...body({ shared: true, scores: [{ criterionId: criterion, value: 9 }] }), revision: 2 }).expect(200);
    await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body({ scores: [{ criterionId: criterion, value: 1 }] }) }).expect(400);
  });

  it("Auskunft enthält alles samt Notiz; das Protokoll weder Punkte noch Texte", async () => {
    const adm = await login("admin@dummy.test");
    const ben = await player("Ben");
    const data = (await adm.get(`/players/${ben.id}/export`).expect(200)).text;
    expect(data).toContain("Läuft viel");
    expect(data).toContain("intern");
    const log = (await db.select().from(s.auditLog).where(eq(s.auditLog.action, "assessment:manage"))).map((x) => JSON.stringify(x.subject)).join();
    expect(log).toContain(assessment);
    expect(log).not.toMatch(/Läuft viel|Passspiel|intern/);
  });

  it("Auskunft für die Familie: Namen von Mitspielern in den Texten sind geschwärzt, der eigene bleibt", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await player("Ben");
    const mate = await player("Anna");
    const full = `${mate.firstName} ${mate.lastName}`;
    const own = `${ben.firstName} ${ben.lastName}`;
    await coach.put(`/assessments/${assessment}`).send({ ...body({ strengths: `Spielt gut mit ${full}`, goals: `Mehr reden mit ${full}`, staffNote: `${own} hatte Streit mit ${full}` }), revision: 3 }).expect(200);
    const parent = await login("eltern1@dummy.test");
    const res = await parent.get(`/players/${ben.id}/export`).expect(200);
    const [x] = JSON.parse(res.text).assessments;
    expect(x).toMatchObject({ strengths: "Spielt gut mit [entfernt]", goals: "Mehr reden mit [entfernt]", staffNote: `${own} hatte Streit mit [entfernt]` });
    // Der Trainerstab sieht weiter den ganzen Text.
    expect((await coach.get(`/players/${ben.id}/assessments`).expect(200)).body.items[0].strengths).toBe(`Spielt gut mit ${full}`);
  });

  it("Anonymisieren entfernt den Namen auch bei Mitspielern und in der Spielvorbereitung", async () => {
    const ben = await player("Ben");
    const mate = await player("Anna");
    const full = `${mate.firstName} ${mate.lastName}`;
    const [event] = await db.select().from(s.events).where(eq(s.events.teamId, ids.u11));
    const [game] = await db.insert(s.games).values({ clubId: ids.clubId, eventId: event!.id, teamId: ids.u11, opponent: "Gast" }).returning();
    await db.insert(s.gamePreps).values({ gameId: game!.id, clubId: ids.clubId, plan: `${full} spielt Mitte`, teamNote: "Treffpunkt 9 Uhr" });
    await db.transaction(async (tx) => {
      await anonymizePlayer(tx, mate.id, null);
      const [x] = await tx.select().from(s.assessments).where(eq(s.assessments.id, assessment));
      expect(x).toMatchObject({ strengths: "Spielt gut mit [entfernt]", goals: "Mehr reden mit [entfernt]", revision: 5 });
      expect(x!.staffNote).toBe(`${ben.firstName} ${ben.lastName} hatte Streit mit [entfernt]`);
      const [g] = await tx.select().from(s.gamePreps).where(eq(s.gamePreps.gameId, game!.id));
      expect(g).toMatchObject({ plan: "[entfernt] spielt Mitte", teamNote: "Treffpunkt 9 Uhr", revision: 2 });
      tx.rollback();
    }).catch((e) => { if (!(e instanceof TransactionRollbackError)) throw e; });
    await db.delete(s.games).where(eq(s.games.id, game!.id));
  });

  it("Zwei gleichzeitige Anonymisierungen im selben Verein blockieren sich nicht gegenseitig", async () => {
    const pair = (await db.select().from(s.players).where(eq(s.players.clubId, ids.clubId))).filter((p) => p.firstName !== "Ben" && p.firstName !== "Anna").slice(0, 2);
    expect(pair).toHaveLength(2);
    const undo = (id: string) => db.transaction(async (tx) => { await anonymizePlayer(tx, id, null); tx.rollback(); }).catch((e) => { if (!(e instanceof TransactionRollbackError)) throw e; });
    const own = await db.insert(s.assessments).values(pair.map((p) => ({ clubId: ids.clubId, playerId: p.id, teamId: ids.u11, heldOn: day(-1), goals: "Schuss" }))).returning();
    for (let i = 0; i < 5; i++) await Promise.all(pair.map((p) => undo(p.id)));
    await db.delete(s.assessments).where(inArray(s.assessments.id, own.map((x) => x.id)));
  });

  it("Kriterien ändern blockiert sich nicht mit einer Einschätzung, die gerade gespeichert wird", async () => {
    const coach = await login("trainer@dummy.test");
    const [c] = await db.select().from(s.assessmentCriteria).where(eq(s.assessmentCriteria.id, criterion));
    let patch: Promise<request.Response> | undefined;
    // Wie beim Speichern: erst das Kriterium, dann (über den Fremdschlüssel) der Verein.
    await db.transaction(async (tx) => {
      await tx.select().from(s.assessmentCriteria).where(eq(s.assessmentCriteria.id, criterion)).for("share");
      patch = coach.patch(`/assessment-criteria/${criterion}`).send({ hint: "Neu" }).then((r) => r);
      await new Promise((r) => setTimeout(r, 300));
      await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, ids.clubId)).for("key share");
    });
    expect((await patch!).status).toBe(200);
    await db.update(s.assessmentCriteria).set({ hint: c!.hint }).where(eq(s.assessmentCriteria.id, criterion));
  });

  it("Datum: nicht älter als die Löschfrist und nicht in der Zukunft, auch beim Ändern", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await player("Ben");
    for (const heldOn of [day(-740), day(3)]) {
      await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body({ heldOn }) }).expect(400);
      await coach.put(`/assessments/${assessment}`).send({ ...body({ heldOn }), revision: 3 }).expect(400);
    }
    expect(await db.select().from(s.assessments)).toHaveLength(1);
  });

  it("wartet auf ein laufendes Anonymisieren und legt danach nichts mehr an", async () => {
    const coach = await login("trainer@dummy.test");
    const anna = await player("Anna");
    let late: Promise<request.Response> | undefined;
    await db.transaction(async (tx) => {
      await tx.select().from(s.players).where(eq(s.players.id, anna.id)).for("update");
      late = coach.post(`/players/${anna.id}/assessments`).send({ teamId: ids.u11, ...body() }).then((r) => r);
      await new Promise((r) => setTimeout(r, 300));
      await tx.update(s.players).set({ anonymizedAt: new Date() }).where(eq(s.players.id, anna.id));
    });
    expect((await late!).status).toBe(404);
    expect(await db.select().from(s.assessments).where(eq(s.assessments.playerId, anna.id))).toEqual([]);
  });

  it("Löschfrist 24 Monate und Anonymisieren", async () => {
    const coach = await login("trainer@dummy.test");
    const ben = await player("Ben");
    const { id } = (await coach.post(`/players/${ben.id}/assessments`).send({ teamId: ids.u11, ...body() }).expect(201)).body;
    await db.update(s.assessments).set({ heldOn: day(-740) }).where(eq(s.assessments.id, id));
    expect((await runRetention(db)).assessments).toBe(1);
    expect(await db.select().from(s.assessments)).toHaveLength(1);
    const adm = await login("admin@dummy.test");
    await adm.post(`/players/${ben.id}/anonymize`).expect(201);
    expect(await db.select().from(s.assessments)).toHaveLength(0);
    expect(await db.select().from(s.assessmentScores)).toHaveLength(0);
  });
});
