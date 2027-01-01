import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { DOWNLOAD_LIMIT } from "./costly";
import { outbox } from "./mailer";
import { setupApp } from "./setup";
import { SIGN_IN_ATTEMPTS, SIGN_IN_WINDOW_S } from "./sign-in-attempts";

const DB = "openhockey_haertung_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const PW = "dummy-passwort";
const base: NodeJS.ProcessEnv = { DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" };
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];

const post = (path: string, body: object, ip: string, agent: Pick<ReturnType<typeof request.agent>, "post"> = request(app.getHttpServer())) =>
  agent.post(path).set("Origin", ORIGIN).set("X-Forwarded-For", `${ip}, 127.0.0.1`).send(body);
const signIn = (email: string, password: string, ip: string) => post("/api/auth/sign-in/email", { email, password }, ip);
/** Falsche Versuche, jeder von einer anderen Adresse. */
async function guess(email: string, n: number, net: number) {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await signIn(email, "falsch-falsch", `198.51.${net}.${i + 1}`)).status);
  return out;
}

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`);
  await pg.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ ...base, TRUSTED_PROXIES: "127.0.0.1,::1" }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("Anmeldung je Konto (#476)", () => {
  it("bremst nach zehn Fehlversuchen von verschiedenen Adressen, auch das richtige Passwort; danach geht es wieder", async () => {
    expect(await guess("trainer@dummy.test", SIGN_IN_ATTEMPTS + 2, 100)).toEqual([...Array(SIGN_IN_ATTEMPTS).fill(401), 429, 429]);
    const r = await signIn("Trainer@dummy.test", PW, "203.0.113.5");
    expect(r.status).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(r.headers["retry-after"])).toBeLessThanOrEqual(SIGN_IN_WINDOW_S);
    await signIn("manager@dummy.test", PW, "203.0.113.5").expect(200); // andere Konten merken nichts
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + (SIGN_IN_WINDOW_S + 1) * 1000 });
    try { await signIn("trainer@dummy.test", PW, "203.0.113.5").expect(200); } finally { vi.useRealTimers(); }
  });
  it("gleichzeitige Versuche rutschen nicht durch", async () => {
    const got = await Promise.all(Array.from({ length: 25 }, (_, i) => signIn("kader@dummy.test", "falsch-falsch", `198.51.101.${i + 1}`)));
    expect(got.filter((r) => r.status !== 429)).toHaveLength(SIGN_IN_ATTEMPTS);
  });
  it("unbekannte Adressen verhalten sich genauso", async () => {
    expect(await guess("niemand@dummy.test", SIGN_IN_ATTEMPTS + 1, 102)).toEqual([...Array(SIGN_IN_ATTEMPTS).fill(401), 429]);
  });
  it("eine richtige Anmeldung setzt zurück", async () => {
    for (let i = 0; i < 2; i++) {
      expect(await guess("eltern1@dummy.test", SIGN_IN_ATTEMPTS - 1, 103)).not.toContain(429);
      await signIn("eltern1@dummy.test", PW, "203.0.113.6").expect(200);
    }
  });
  it("Fremde sperren niemanden aus: bekannte Adresse geht weiter, dort zählt ein eigener Zähler", async () => {
    await signIn("eltern2@dummy.test", PW, "203.0.113.7").expect(200);
    expect(await guess("eltern2@dummy.test", SIGN_IN_ATTEMPTS + 1, 104)).toContain(429);
    await signIn("eltern2@dummy.test", PW, "203.0.113.7").expect(200);
    await signIn("eltern2@dummy.test", PW, "203.0.113.8").expect(429); // die Bremse gegen Fremde bleibt an
    const own: number[] = [];
    for (let i = 0; i < SIGN_IN_ATTEMPTS + 1; i++) own.push((await signIn("eltern2@dummy.test", "falsch-falsch", "203.0.113.7")).status);
    expect(own.at(-1)).toBe(429);
  });
});

describe("Code zum Zurücksetzen (#478)", () => {
  it("steht nicht lesbar in der Datenbank, gilt, hebt die Bremse auf und macht ältere Links ungültig", async () => {
    const email = "admin@dummy.test", ip = "203.0.113.9";
    await guess(email, SIGN_IN_ATTEMPTS + 1, 105);
    outbox.length = 0;
    for (let i = 0; i < 2; i++) await post("/api/auth/request-password-reset", { email, redirectTo: `${ORIGIN}/reset` }, ip).expect(200);
    await vi.waitFor(() => expect(outbox).toHaveLength(2));
    const [older, newer] = outbox.map((m) => /reset-password\/([^?\s]+)/.exec(m.text)![1]!);
    const [user] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email));
    const rows = await db.select().from(s.verifications).where(eq(s.verifications.value, user!.id));
    expect(rows).toHaveLength(2);
    for (const t of [older!, newer!]) expect(JSON.stringify(rows)).not.toContain(t);
    // Was in der Datenbank steht, taugt selbst nicht als Code.
    await post("/api/auth/reset-password", { token: rows[0]!.identifier, newPassword: "neues-passwort-1" }, ip).expect(400);
    await post("/api/auth/reset-password", { token: newer, newPassword: "neues-passwort-1" }, ip).expect(200);
    await post("/api/auth/reset-password", { token: older, newPassword: "neues-passwort-2" }, ip).expect(400);
    await signIn(email, "neues-passwort-1", ip).expect(200);
  });
});

describe("Aufwendige Abrufe (#481)", () => {
  it("Auskunft zum Konto: Grenze je Konto, andere Konten und Seiten gehen weiter", async () => {
    const agent = async (email: string) => { const x = request.agent(app.getHttpServer()); await post("/api/auth/sign-in/email", { email, password: PW }, "203.0.113.10", x).expect(200); return x; };
    const a = await agent("manager@dummy.test"), b = await agent("eltern1@dummy.test");
    for (let i = 0; i < DOWNLOAD_LIMIT; i++) await a.get("/me/export").expect(200);
    const r = await a.get("/me/export").expect(429);
    expect(r.body.message).toMatch(/Zu viele Versuche/);
    await a.get("/me").expect(200);
    await b.get("/me/export").expect(200);
  });
});

describe("Konfiguration im Betrieb", () => {
  const prod: NodeJS.ProcessEnv = { ...base, NODE_ENV: "production", SMTP_URL: "smtp://m:25", WEB_URL: "https://verein.example", APP_SECRET: "x".repeat(32) };
  it("Rollenwechsel nur zusammen mit TEST_SYSTEM (#477)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(loadConfig({ ...prod, TEST_ROLE_SWITCH: "1" }).TEST_ROLE_SWITCH).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("TEST_SYSTEM=1"));
    warn.mockRestore();
    expect(loadConfig({ ...prod, TEST_ROLE_SWITCH: "1", TEST_SYSTEM: "1" }).TEST_ROLE_SWITCH).toBe(true);
    expect(loadConfig({ ...prod, TEST_SYSTEM: "1" }).TEST_ROLE_SWITCH).toBe(false);
    expect(loadConfig({ ...base, TEST_ROLE_SWITCH: "1" }).TEST_ROLE_SWITCH).toBe(true);
  });
  it("APP_SECRET ab 32 Zeichen (#479)", () => {
    expect(() => loadConfig({ ...prod, APP_SECRET: "x".repeat(31) })).toThrow(/APP_SECRET.*32/);
    expect(() => loadConfig(prod)).not.toThrow();
  });
});
