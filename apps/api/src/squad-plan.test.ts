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

// #94: Kaderplanung für die nächste Saison (Entwurf des Saisonwechsels über Wochen)
const DB = "openhockey_squad_plan_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let seasonId = "", target = "";
const player = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!;
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  seasonId = (await db.select().from(s.seasons).where(eq(s.seasons.clubId, ids.clubId)))[0]!.id;
  target = (await db.insert(s.seasons).values({ clubId: ids.clubId, name: "2027/28", startDate: "2027-08-01", endDate: "2028-07-31" }).returning())[0]!.id;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("#94 Kaderplanung", () => {
  const base = () => ({
    targetSeasonId: target,
    teams: [
      { fromTeamId: ids.u11, name: "U11 A", ageGroup: "U11", copyStaff: true },
      { fromTeamId: ids.u13, name: "U13 A", ageGroup: "U13", copyStaff: false },
    ],
    moves: [] as { playerId: string; fromTeamId: string; toFromTeamId: string | null }[],
    staffDrop: [] as { fromTeamId: string; userId: string; role: string }[],
    staffAdd: [] as { fromTeamId: string; userId: string; role: string; title?: string }[],
  });

  it("Entwurf speichern, laden und überschreiben; Trainer darf nicht, Kader ohne neue Trainer", async () => {
    const kader = await login("kader@dummy.test");
    expect((await kader.get(`/seasons/${seasonId}/rollover/plan?targetSeasonId=${target}`).expect(200)).body).toEqual({ plan: null });
    const anna = await player("Anna");
    const p = base();
    p.moves = [{ playerId: anna.id, fromTeamId: ids.u11, toFromTeamId: ids.u13 }];
    await kader.put(`/seasons/${seasonId}/rollover/plan`).send(p).expect(200);
    const coach = await login("trainer@dummy.test");
    await coach.get(`/seasons/${seasonId}/rollover/plan?targetSeasonId=${target}`).expect(403);
    await coach.put(`/seasons/${seasonId}/rollover/plan`).send(p).expect(403);
    // Neue Personen im Trainerstab plant nur, wer Teams pflegt (Admin).
    const coachId = await userId("trainer@dummy.test");
    await kader.put(`/seasons/${seasonId}/rollover/plan`).send({ ...p, staffAdd: [{ fromTeamId: ids.u13, userId: coachId, role: "assistant_coach" }] }).expect(403);
    const r = (await kader.get(`/seasons/${seasonId}/rollover/plan?targetSeasonId=${target}`).expect(200)).body.plan;
    expect(r.data.moves).toEqual(p.moves);
    expect(r.updatedByName).toBe("Sabine Kader");
    expect(r.dropped).toEqual({ teams: 0, moves: 0, staff: 0 });
    // Falsche Reihenfolge der Saisons geht nicht.
    await kader.put(`/seasons/${target}/rollover/plan`).send({ ...p, targetSeasonId: seasonId }).expect(400);
  });

  it("Veraltetes fällt beim Laden heraus (Spieler nicht mehr im Team)", async () => {
    const adm = await login("admin@dummy.test");
    const ben = await player("Ben");
    const p = base();
    p.moves = [{ playerId: ben.id, fromTeamId: ids.u11, toFromTeamId: null }, { playerId: ben.id, fromTeamId: ids.u13, toFromTeamId: null }];
    await adm.put(`/seasons/${seasonId}/rollover/plan`).send(p).expect(200);
    const r = (await adm.get(`/seasons/${seasonId}/rollover/plan?targetSeasonId=${target}`).expect(200)).body.plan;
    expect(r.data.moves).toEqual([p.moves[0]]);
    expect(r.dropped.moves).toBe(1);
  });

  it("Trainerstab planen: einer bleibt zurück, einer kommt neu; Vorschau zeigt es, Ausführen setzt den Entwurf auf umgesetzt", async () => {
    const adm = await login("admin@dummy.test");
    const coachId = await userId("trainer@dummy.test");
    const managerId = await userId("manager@dummy.test");
    const p = base();
    p.staffDrop = [{ fromTeamId: ids.u11, userId: managerId, role: "team_manager" }];
    p.staffAdd = [{ fromTeamId: ids.u13, userId: coachId, role: "assistant_coach", title: "Torwarttraining" }];
    await adm.put(`/seasons/${seasonId}/rollover/plan`).send(p).expect(200);
    const pv = (await adm.post(`/seasons/${seasonId}/rollover/preview`).send(p).expect(201)).body;
    expect(pv.staff.map((x: any) => [x.fromTeamId === ids.u11 ? "U11" : "U13", x.name, x.role]).sort()).toEqual([
      ["U11", "Tom Trainer", "head_coach"], ["U13", "Tom Trainer", "assistant_coach"],
    ]);
    // Person aus einem fremden Verein lässt sich nicht einplanen.
    const fremd = await userId("admin@fremd.test");
    await adm.post(`/seasons/${seasonId}/rollover/preview`).send({ ...p, staffAdd: [{ fromTeamId: ids.u13, userId: fremd, role: "head_coach" }] }).expect(400);
    await adm.post(`/seasons/${seasonId}/rollover`).send(p).expect(201);
    const [plan] = await db.select().from(s.squadPlans);
    expect(plan!.appliedAt).not.toBeNull();
    const newU13 = (await db.select().from(s.teams).where(and(eq(s.teams.seasonId, target), eq(s.teams.previousTeamId, ids.u13))))[0]!;
    const st = await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.teamId, newU13.id));
    expect(st.map((x) => [x.role, x.title])).toEqual([["assistant_coach", "Torwarttraining"]]);
    // Entwurf löschen.
    await adm.delete(`/seasons/${seasonId}/rollover/plan?targetSeasonId=${target}`).expect(200);
    expect(await db.select().from(s.squadPlans)).toEqual([]);
  });
});
