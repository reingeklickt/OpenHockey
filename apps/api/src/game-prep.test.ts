import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

// Spielvorbereitung: Notizen nur für den Trainerstab, Hinweise fürs Team nach Freigabe, frühere Spiele
const DB = "openhockey_game_prep_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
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
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

const prep = (over: Record<string, unknown> = {}) => ({ opponentNotes: "Starkes Forechecking", plan: "Früh stören", teamNote: "Treffpunkt 9 Uhr", shared: false, revision: 0, ...over });

describe("Spielvorbereitung", () => {
  let eventId = ""; let gameId = "";

  it("Notizen und Plan nur für den Trainerstab, Hinweise fürs Team erst nach der Freigabe", async () => {
    const coach = await login("trainer@dummy.test");
    const parent = await login("eltern1@dummy.test");
    eventId = (await db.select().from(s.events).where(eq(s.events.teamId, ids.u11)))[0]!.id;
    gameId = (await coach.post(`/events/${eventId}/games`).send({ opponent: "ERC  Beispielstadt", home: true, competitionId: null, periods: 3, periodMinutes: 20, overtimeMinutes: null }).expect(201)).body.id;
    expect((await coach.get(`/games/${gameId}/prep`).expect(200)).body).toMatchObject({ canManage: true, revision: 0, teamNote: "", previous: [] });

    await parent.put(`/games/${gameId}/prep`).send(prep()).expect(404);
    await coach.put(`/games/${gameId}/prep`).send(prep({ teamNote: " ", shared: true })).expect(400);
    await coach.put(`/games/${gameId}/prep`).send(prep()).expect(200);
    const hidden = (await parent.get(`/games/${gameId}/prep`).expect(200)).body;
    expect(hidden).toMatchObject({ canManage: false, shared: false, teamNote: "" });
    expect((await parent.get(`/events/${eventId}/games`).expect(200)).body.games[0].teamNote).toBeNull();

    await coach.put(`/games/${gameId}/prep`).send(prep({ shared: true, revision: 1 })).expect(200);
    const shown = (await parent.get(`/games/${gameId}/prep`).expect(200)).body;
    expect(shown.teamNote).toBe("Treffpunkt 9 Uhr");
    expect(JSON.stringify(shown)).not.toMatch(/Forechecking|Früh stören|previous/);
    expect((await parent.get(`/events/${eventId}/games`).expect(200)).body.games[0].teamNote).toBe("Treffpunkt 9 Uhr");
  });

  it("Zwei Personen gleichzeitig: die zweite bekommt 409, auch beim ersten Speichern", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.put(`/games/${gameId}/prep`).send(prep({ plan: "alt" })).expect(409);
    await coach.put(`/games/${gameId}/prep`).send(prep({ plan: "alt", revision: 1 })).expect(409);
    expect((await coach.get(`/games/${gameId}/prep`)).body.plan).toBe("Früh stören");
  });

  it("Frühere Spiele gegen denselben Gegner, nur aus Teams der Person und nur vor diesem Spiel", async () => {
    const add = async (teamId: string, opponent: string, days: number, over: Partial<typeof s.games.$inferInsert> = {}) => {
      const startsAt = new Date(Date.now() + days * 86400_000);
      const [e] = await db.insert(s.events).values({ teamId, type: "game", startsAt, endsAt: new Date(startsAt.getTime() + 7200_000), location: "Halle" }).returning();
      return (await db.insert(s.games).values({ clubId: ids.clubId, eventId: e!.id, teamId, opponent, ...over }).returning())[0]!;
    };
    const old = await add(ids.u11, "erc beispielstadt ", -30, { status: "final", goalsFor: 4, goalsAgainst: 2 });
    await db.insert(s.gamePreps).values({ gameId: old.id, clubId: ids.clubId, opponentNotes: "Torwart schwach oben" });
    await add(ids.u11, "Andere", -20);
    await add(ids.u11, "ERC Beispielstadt", -10, { status: "cancelled" });
    await add(ids.u11, "ERC Beispielstadt", 60);
    await add(ids.u13, "ERC Beispielstadt", -5);
    const coach = await login("trainer@dummy.test");
    const list = (await coach.get(`/games/${gameId}/prep`).expect(200)).body.previous;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: old.id, notes: "Torwart schwach oben", score: { goalsFor: 4, goalsAgainst: 2 } });
  });

  it("Fremder Verein sieht nichts; mit dem Spiel verschwindet die Vorbereitung", async () => {
    const other = await login("admin@fremd.test");
    await other.get(`/games/${gameId}/prep`).expect(404);
    const coach = await login("trainer@dummy.test");
    await coach.delete(`/games/${gameId}`).expect((r) => { if (r.status >= 300) throw new Error(`${r.status}`); });
    expect(await db.select().from(s.gamePreps).where(eq(s.gamePreps.gameId, gameId))).toHaveLength(0);
  });
});
