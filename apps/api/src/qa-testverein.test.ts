import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, isNull } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedTestverein } from "@openhockey/db";
import { ageOn } from "@openhockey/shared";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

/** QA 20.12. mit dem großen Testverein: wer für wen zusagen kann und die Kinder-Auswahl beim Einladen. */
const DB = "openhockey_qa_testverein_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let clubId: string;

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
  clubId = (await seedTestverein(db)).clubId;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
}, 120_000);
afterAll(() => app?.close());

describe("QA 20.12. Testverein", () => {
  it("ISSUE-001: jeder Spieler hat jemanden, der zusagen kann (eigenes Konto ab 16, sonst Eltern)", async () => {
    const players = await db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.players).where(and(eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt)));
    const links = await db.select({ playerId: s.parentPlayerLinks.playerId }).from(s.parentPlayerLinks);
    const linked = new Set(links.map((l) => l.playerId));
    const now = new Date();
    const nobody = players.filter((p) => !p.userId && !(linked.has(p.id) && ageOn(new Date(`${p.birthDate}T00:00:00Z`), now) < 16));
    expect(nobody).toEqual([]);
  });

  it("ISSUE-001: eltern@ sieht zwei Kinder mit verschiedenen Vornamen", async () => {
    const me = (await (await login("eltern@testverein.test")).get("/me").expect(200)).body;
    expect(me.kids).toHaveLength(2);
    expect(new Set(me.kids.map((k: any) => k.firstName)).size).toBe(2);
  });

  it("ISSUE-002: Kinder-Auswahl beim Einladen ist sortiert und nennt Team und Jahrgang", async () => {
    const ov = (await (await login("admin@testverein.test")).get("/admin/overview").expect(200)).body;
    expect(ov.players.length).toBeGreaterThan(200);
    const c = new Intl.Collator("de");
    const sorted = [...ov.players].sort((x: any, y: any) => c.compare(x.lastName, y.lastName) || c.compare(x.firstName, y.firstName));
    expect(ov.players.map((p: any) => p.lastName)).toEqual(sorted.map((p: any) => p.lastName));
    expect(ov.players.every((p: any) => p.teamNames.length > 0 && typeof p.birthYear === "number")).toBe(true);
  });
});
