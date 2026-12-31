import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createDb, runMigrations, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { allowedOrigins, loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";

const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, "/openhockey_api_test");
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;

const post = (agent: any, path: string, body: object) => agent.post(path).set("Origin", ORIGIN).send(body);
const anon = () => request(app.getHttpServer());

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await post(agent, "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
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
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, true, allowedOrigins(ORIGIN));
  await app.init();
});
afterAll(() => app?.close());

describe("Konfiguration", () => {
  it("bricht ohne APP_SECRET mit klarer Meldung ab", () => {
    expect(() => loadConfig({ DATABASE_URL: URL } as any)).toThrow(/APP_SECRET/);
  });
  it("Produktion ohne SMTP_URL bricht ab", () => {
    expect(() => loadConfig({ DATABASE_URL: URL, APP_SECRET: "x".repeat(20), NODE_ENV: "production" } as any)).toThrow(/SMTP_URL/);
  });
});

describe("Konfiguration: WEB_URL", () => {
  const base = { DATABASE_URL: URL, APP_SECRET: "x".repeat(20), NODE_ENV: "production", SMTP_URL: "smtp://m:25" };
  it("Produktion erlaubt https und http-Loopback", () => {
    for (const w of ["https://verein.example", "http://localhost:3000", "http://127.0.0.1:3000"]) {
      expect(() => loadConfig({ ...base, WEB_URL: w } as any)).not.toThrow();
    }
  });
  it("Produktion lehnt andere http-Adressen ab, auch täuschend ähnliche", () => {
    for (const w of ["http://verein.example", "http://localhost.evil.com", "http://127.0.0.1.evil.com", "http://evil.com/localhost"]) {
      expect(() => loadConfig({ ...base, WEB_URL: w } as any)).toThrow(/WEB_URL/);
    }
  });
  it("Loopback erlaubt beide Schreibweisen als Herkunft, sonst nur die eine", () => {
    expect(allowedOrigins("http://localhost:3000").sort()).toEqual(["http://127.0.0.1:3000", "http://localhost:3000"]);
    expect(allowedOrigins("https://verein.example")).toEqual(["https://verein.example"]);
  });
});

describe("Anmeldung (Better Auth)", () => {
  it("Health ohne Login", async () => { await anon().get("/health").expect(200); });
  it("falsches Passwort und unbekannter Nutzer geben dieselbe Antwort", async () => {
    const a = await post(anon(), "/api/auth/sign-in/email", { email: "admin@dummy.test", password: "falsch-falsch" });
    const b = await post(anon(), "/api/auth/sign-in/email", { email: "niemand@dummy.test", password: "falsch-falsch" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.message).toBe(b.body.message);
  });
  it("/me ohne Login: 401", async () => { await anon().get("/me").expect(401); });
  it("Antworten dürfen nicht zwischengespeichert werden", async () => {
    expect((await anon().get("/me")).headers["cache-control"]).toBe("no-store");
    expect((await (await login("eltern1@dummy.test")).get("/me").expect(200)).headers["cache-control"]).toBe("no-store");
    expect((await anon().get("/api/auth/get-session")).headers["cache-control"]).toMatch(/no-store/);
  });
  it("Cookie ist httpOnly", async () => {
    const r = await post(anon(), "/api/auth/sign-in/email", { email: "admin@dummy.test", password: "dummy-passwort" });
    expect(String(r.headers["set-cookie"])).toMatch(/HttpOnly/i);
  });
  it("Logout beendet die Sitzung", async () => {
    const agent = await login("admin@dummy.test");
    await agent.get("/me").expect(200);
    await post(agent, "/api/auth/sign-out", {}).expect(200);
    await agent.get("/me").expect(401);
  });
  it("Registrierung ist gesperrt", async () => {
    const r = await post(anon(), "/api/auth/sign-up/email", { email: "neu@x.test", name: "Neu", password: "langes-passwort-1" });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
  it("Anmeldung von fremder Herkunft wird abgelehnt", async () => {
    const r = await anon().post("/api/auth/sign-in/email").set("Origin", "https://boese.example").set("Cookie", "x=1").send({ email: "admin@dummy.test", password: "dummy-passwort" });
    expect(r.status).toBe(403);
  });
  it("Passwort vergessen: Mail mit Link, neues Passwort gilt, altes nicht mehr", async () => {
    outbox.length = 0;
    await post(anon(), "/api/auth/request-password-reset", { email: "manager@dummy.test", redirectTo: `${ORIGIN}/reset` }).expect(200);
    await vi.waitFor(() => expect(outbox.length).toBe(1));
    const token = outbox[0]!.text.match(/reset-password\/([^?\s]+)/)![1]!;
    await post(anon(), "/api/auth/reset-password", { token, newPassword: "ein-neues-passwort-1" }).expect(200);
    await post(anon(), "/api/auth/sign-in/email", { email: "manager@dummy.test", password: "ein-neues-passwort-1" }).expect(200);
    const old = await post(anon(), "/api/auth/sign-in/email", { email: "manager@dummy.test", password: "dummy-passwort" });
    expect(old.status).toBe(401);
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
    await anon().get("/api/docs-json").expect(200);
  });
});

describe("Origin-Prüfung bei schreibenden Aufrufen", () => {
  it("fremde Herkunft wird mit 403 abgelehnt, auch mit gültiger Sitzung", async () => {
    const agent = await login("admin@dummy.test");
    const r = await agent.post("/events/00000000-0000-4000-8000-000000000000/cancel").set("Origin", "http://evil.test").send({});
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/fremder Herkunft/);
  });
  it("gilt auch für die Anmelde-Routen", async () => {
    const r = await request(app.getHttpServer()).post("/api/auth/sign-out").set("Origin", "http://evil.test").send({});
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/fremder Herkunft/);
  });
  it("eigene Herkunft und fehlender Origin kommen durch, Lesen ist immer erlaubt", async () => {
    const agent = await login("admin@dummy.test");
    const ok = await agent.post("/events/00000000-0000-4000-8000-000000000000/cancel").set("Origin", ORIGIN).send({});
    expect(ok.status).toBe(404);
    const none = await agent.post("/events/00000000-0000-4000-8000-000000000000/cancel").send({});
    expect(none.status).toBe(404);
    const get = await agent.get("/me").set("Origin", "http://evil.test");
    expect(get.status).toBe(200);
  });
});

describe("v0.9.0 Teil C: Fehlertexte in der Sprache der Anfrage", () => {
  it("übersetzt Meldung und Details bei englischer Browsersprache, Feldnamen bleiben", async () => {
    const agent = await login("admin@dummy.test");
    const r = await agent.post("/events/not-a-uuid/cancel").set("Origin", ORIGIN).set("Accept-Language", "en-GB,en;q=0.9").send({});
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Please check your input.");
    expect(r.body.details).toEqual(["Invalid ID"]);
  });
  it("gewählte Sprache (Cookie) geht vor der Browsersprache", async () => {
    const agent = await login("admin@dummy.test");
    const r = await agent.post("/events/not-a-uuid/cancel").set("Origin", ORIGIN).set("Accept-Language", "en").set("Cookie", "oh-locale=de").send({});
    expect(r.body.message).toBe("Bitte Eingaben prüfen.");
  });
  it("gilt auch für Meldungen vor Nest (fremde Herkunft, kaputtes JSON)", async () => {
    const o = await request(app.getHttpServer()).post("/api/auth/sign-out").set("Origin", "http://evil.test").set("Accept-Language", "en").send({});
    expect(o.body.message).toBe("Request from a foreign origin rejected.");
    const j = await request(app.getHttpServer()).post("/events").set("Accept-Language", "en").set("content-type", "application/json").send("{kaputt");
    expect(j.status).toBe(400);
    expect(j.body.details).toEqual(["Not valid JSON"]);
  });
  it("ohne Sprachangabe bleibt alles deutsch", async () => {
    const agent = await login("admin@dummy.test");
    const r = await agent.post("/events/not-a-uuid/cancel").set("Origin", ORIGIN).send({});
    expect(r.body.message).toBe("Bitte Eingaben prüfen.");
    expect(r.body.details).toEqual(["Ungültige ID"]);
  });
});
