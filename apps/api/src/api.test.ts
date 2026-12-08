import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { createDb, runMigrations, seedDummy, schema as s } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, "/openhockey_api_test");
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/auth/login").send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query("drop database if exists openhockey_api_test").catch(() => {});
  await admin.pool.query("create database openhockey_api_test");
  await admin.pool.end();
  await runMigrations(URL);
  const { db } = createDb(URL);
  ids = await seedDummy(db);
  const mod = await Test.createTestingModule({ imports: [appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890" } as any))] }).compile();
  app = setupApp(mod.createNestApplication());
  await app.init();
});
afterAll(() => app.close());

describe("Konfiguration", () => {
  it("bricht ohne APP_SECRET mit klarer Meldung ab", () => {
    expect(() => loadConfig({ DATABASE_URL: URL } as any)).toThrow(/APP_SECRET/);
  });
});

describe("Anmeldung", () => {
  it("Health ohne Login", async () => { await request(app.getHttpServer()).get("/health").expect(200); });
  it("falsches Passwort und unbekannter Nutzer geben dieselbe Antwort", async () => {
    const a = await request(app.getHttpServer()).post("/auth/login").send({ email: "admin@dummy.test", password: "falsch" });
    const b = await request(app.getHttpServer()).post("/auth/login").send({ email: "niemand@dummy.test", password: "falsch" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.message).toBe(b.body.message);
  });
  it("/me ohne Login: 401", async () => { await request(app.getHttpServer()).get("/me").expect(401); });
  it("Cookie ist httpOnly", async () => {
    const r = await request(app.getHttpServer()).post("/auth/login").send({ email: "admin@dummy.test", password: "dummy-passwort" });
    expect(r.headers["set-cookie"]![0]).toMatch(/HttpOnly/);
  });
  it("Logout beendet die Sitzung", async () => {
    const agent = await login("admin@dummy.test");
    await agent.get("/me").expect(200);
    await agent.post("/auth/logout").expect(204);
    await agent.get("/me").expect(401);
  });
});

describe("Rechte über die API", () => {
  it("Elternteil sieht beide Teams, Fremdverein-Admin keins", async () => {
    const parent = await login("eltern@dummy.test");
    await parent.get(`/teams/${ids.u11}/events`).expect(200);
    await parent.get(`/teams/${ids.u13}/events`).expect(200);
    const foreign = await login("admin@fremd.test");
    await foreign.get(`/teams/${ids.u11}/events`).expect(404);
  });
  it("Elternteil eines anderen Kindes sieht fremdes Team nicht", async () => {
    const p = await login("eltern1@dummy.test"); // Kind in U11
    await p.get(`/teams/${ids.u11}/events`).expect(200);
    await p.get(`/teams/${ids.u13}/events`).expect(404);
  });
  it("/me liefert Rollen", async () => {
    const r = await (await login("kader@dummy.test")).get("/me").expect(200);
    expect(r.body.clubRoles).toEqual(["squad_manager"]);
  });
  it("OpenAPI-Dokument ist erreichbar", async () => {
    await request(app.getHttpServer()).get("/api/docs-json").expect(200);
  });
});
