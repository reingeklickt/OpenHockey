import "reflect-metadata";
import { createECDH, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as webpush from "web-push";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { createDb, encryptSecret, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { outbox } from "./mailer";
import { PUSH_RUN_BUDGET_MS, NotificationWorker } from "./notifications";
import { buildPush, createPushSender, isAllowedPushEndpoint, pushTopic, setPushTestAgent, type SendPush } from "./push";
import { PUSH_SENDER } from "./tokens";

const DB = "openhockey_push_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const SECRET = "test-secret-1234567890";
const vapid = webpush.generateVAPIDKeys();
const baseEnv = { DATABASE_URL: URL, APP_SECRET: SECRET, NODE_ENV: "test", VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: "mailto:test@example.org" };
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let worker: NotificationWorker;
let db: ReturnType<typeof createDb>["db"];

/** Fake-Sender: antwortet je Endpunkt mit dem vorgegebenen Status (Standard 201) und merkt sich die Aufrufe. */
const calls: { endpoint: string; body: string; opts: Parameters<SendPush>[2] }[] = [];
const statusFor = new Map<string, number>();
const fake: SendPush = async (to, body, opts) => { calls.push({ endpoint: to.endpoint, body, opts }); return { status: statusFor.get(to.endpoint) ?? 201 }; };

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const ev = (over: object = {}) => ({ type: "game", startsAt: inHours(48).toISOString(), endsAt: inHours(50).toISOString(), location: "Dummy-Eishalle", ...over });
const key = () => { const e = createECDH("prime256v1"); e.generateKeys(); return { p256dh: e.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") }; };
const ep = (n: string) => `https://127.0.0.1:1/push/${n}`; // Loopback ist bei NODE_ENV=test erlaubt
const sub = (n: string) => ({ endpoint: ep(n), keys: key(), deviceLabel: `Gerät ${n}` });
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const rows = (channel?: string) => db.select().from(s.notifications).then((r) => (channel ? r.filter((x) => x.channel === channel) : r));
const reset = async () => { await db.delete(s.notifications); await db.delete(s.pushSubscriptions); calls.length = 0; statusFor.clear(); outbox.length = 0; };
const addSub = async (email: string, n: string) => db.insert(s.pushSubscriptions).values({ userId: await userId(email), endpoint: ep(n), p256dh: key().p256dh, authEnc: encryptSecret(key().auth, SECRET) });

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig(baseEnv as any));
  const mod = await Test.createTestingModule({ imports: [module] }).overrideProvider(PUSH_SENDER).useValue(fake).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth);
  await app.init();
  worker = app.get(NotificationWorker);
});
afterAll(() => app.close());
beforeEach(reset);

describe("Konfiguration", () => {
  it("VAPID nur als Paar und mit gültigem Subject", () => {
    expect(() => loadConfig({ ...baseEnv, VAPID_PRIVATE_KEY: undefined } as any)).toThrow(/zusammen/);
    expect(() => loadConfig({ ...baseEnv, VAPID_SUBJECT: "admin@example.org" } as any)).toThrow(/VAPID_SUBJECT/);
    expect(() => loadConfig({ ...baseEnv, VAPID_SUBJECT: "https://example.org/kontakt" } as any)).not.toThrow();
    expect(() => loadConfig({ DATABASE_URL: URL, APP_SECRET: SECRET } as any)).not.toThrow(); // ohne Schlüssel: Push aus
  });
});

describe("Endpunkt-Allowlist (SSRF)", () => {
  const prod = { NODE_ENV: "production", PUSH_ENDPOINT_ALLOWLIST: undefined };
  it("lässt bekannte Push-Dienste zu", () => {
    for (const u of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://web.push.apple.com/abc", "https://wns2-par02p.notify.windows.com/w/?token=x"])
      expect(isAllowedPushEndpoint(u, prod)).toBe(true);
  });
  it("lehnt interne und fremde Ziele ab", () => {
    for (const u of ["http://api:3001/", "https://api:3001/", "https://evil.example/", "https://fcm.googleapis.com.evil.example/", "https://user@fcm.googleapis.com/x",
      "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://169.254.169.254/latest/meta-data", "https://127.0.0.1/x", "https://localhost/x", "https://push.apple.com/x", "nicht-eine-url", `https://fcm.googleapis.com/${"a".repeat(2100)}`])
      expect(isAllowedPushEndpoint(u, prod), u).toBe(false);
  });
  it("Loopback nur bei NODE_ENV=test, nicht in Entwicklung oder Staging", () => {
    expect(isAllowedPushEndpoint("https://127.0.0.1:9/x", { NODE_ENV: "test", PUSH_ENDPOINT_ALLOWLIST: undefined })).toBe(true);
    expect(isAllowedPushEndpoint("https://127.0.0.1:9/x", { NODE_ENV: "development", PUSH_ENDPOINT_ALLOWLIST: undefined })).toBe(false);
  });
  it("Liste ist über PUSH_ENDPOINT_ALLOWLIST erweiterbar", () => {
    const cfg = { NODE_ENV: "production", PUSH_ENDPOINT_ALLOWLIST: "push.example.org, *.neu.example.net" };
    expect(isAllowedPushEndpoint("https://push.example.org/x", cfg)).toBe(true);
    expect(isAllowedPushEndpoint("https://a.neu.example.net/x", cfg)).toBe(true);
    expect(isAllowedPushEndpoint("https://neu.example.net.evil.example/x", cfg)).toBe(false);
  });
});

describe("Abo-Verwaltung", () => {
  it("ohne Login 401, Konfiguration liefert den öffentlichen Schlüssel", async () => {
    await request(app.getHttpServer()).get("/push/config").expect(401);
    await request(app.getHttpServer()).put("/push-subscriptions").set("Origin", ORIGIN).send(sub("x")).expect(401);
    const a = await login("eltern@dummy.test");
    expect((await a.get("/push/config")).body).toEqual({ enabled: true, publicKey: vapid.publicKey });
  });

  it("lehnt ungültige Endpunkte und Schlüssel ab", async () => {
    const a = await login("eltern@dummy.test");
    for (const endpoint of ["http://api:3001/", "https://evil.example/", "https://fcm.googleapis.com.evil.example/", "https://user@fcm.googleapis.com/"])
      await send(a, "put", "/push-subscriptions", { ...sub("x"), endpoint }).expect(400);
    await send(a, "put", "/push-subscriptions", { endpoint: ep("x"), keys: { p256dh: "AAAA", auth: key().auth } }).expect(400);
    await send(a, "put", "/push-subscriptions", { endpoint: ep("x"), keys: { p256dh: key().p256dh, auth: "AAAA" } }).expect(400);
    expect(await db.select().from(s.pushSubscriptions)).toHaveLength(0);
  });

  it("speichert den auth-Schlüssel verschlüsselt und liefert ihn nie aus", async () => {
    const a = await login("eltern@dummy.test");
    const x = sub("a");
    await send(a, "put", "/push-subscriptions", x).expect(200);
    const [row] = await db.select().from(s.pushSubscriptions);
    expect(row!.authEnc).not.toContain(x.keys.auth);
    expect(row!.authEnc.startsWith("v1:")).toBe(true);
    const list = (await a.get("/push-subscriptions").expect(200)).body;
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(x.keys.auth);
    expect(JSON.stringify(list)).not.toContain("127.0.0.1");
    expect(list[0].deviceLabel).toBe("Gerät a");
  });

  it("geteiltes Handy: der zuletzt angemeldete Nutzer übernimmt den Endpunkt, Abmelden löscht nur Eigenes", async () => {
    const a = await login("eltern@dummy.test"), b = await login("eltern1@dummy.test");
    const x = sub("shared");
    await send(a, "put", "/push-subscriptions", x).expect(200);
    await send(b, "put", "/push-subscriptions", x).expect(200);
    const [row] = await db.select().from(s.pushSubscriptions);
    expect(row!.userId).toBe(await userId("eltern1@dummy.test"));
    expect((await a.get("/push-subscriptions")).body).toHaveLength(0);
    // A will den Endpunkt löschen, er gehört B: 204 ohne Wirkung und ohne Hinweis
    await send(a, "delete", "/push-subscriptions", { endpoint: x.endpoint }).expect(204);
    expect(await db.select().from(s.pushSubscriptions)).toHaveLength(1);
    await send(b, "delete", "/push-subscriptions", { endpoint: x.endpoint }).expect(204);
    expect(await db.select().from(s.pushSubscriptions)).toHaveLength(0);
  });

  it("höchstens 10 Geräte je Konto, das älteste fliegt raus", async () => {
    const a = await login("eltern@dummy.test");
    for (let i = 0; i < 11; i++) { await send(a, "put", "/push-subscriptions", sub(`d${i}`)).expect(200); await new Promise((r) => setTimeout(r, 5)); }
    const eps = (await db.select().from(s.pushSubscriptions)).map((r) => r.endpoint);
    expect(eps).toHaveLength(10);
    expect(eps).not.toContain(ep("d0"));
  });

  it("Schalter Mail und Push sind unabhängig und kommen aus /me", async () => {
    const a = await login("eltern@dummy.test");
    await send(a, "patch", "/me/settings", { notifyPush: false }).expect(200);
    let me = (await a.get("/me")).body.user;
    expect(me).toMatchObject({ notifyEmail: true, notifyPush: false });
    await send(a, "patch", "/me/settings", { notifyEmail: false }).expect(200);
    me = (await a.get("/me")).body.user;
    expect(me).toMatchObject({ notifyEmail: false, notifyPush: false });
    await send(a, "patch", "/me/settings", {}).expect(400);
    await send(a, "patch", "/me/settings", { notifyEmail: true, notifyPush: true }).expect(200);
    expect((await a.get("/me")).body.user).toMatchObject({ notifyEmail: true, notifyPush: true });
  });

  it("Mehrsprachigkeit: Sprache des Kontos ändern und aus /me lesen, nur bekannte Sprachen", async () => {
    const a = await login("eltern@dummy.test");
    expect((await a.get("/me")).body.user.locale).toBe("de");
    expect((await send(a, "patch", "/me/settings", { locale: "en" }).expect(200)).body.locale).toBe("en");
    expect((await a.get("/me")).body.user).toMatchObject({ locale: "en", notifyEmail: true });
    await send(a, "patch", "/me/settings", { locale: "fr" }).expect(400);
    await send(a, "patch", "/me/settings", { locale: "EN" }).expect(400);
    // Ein alter Wert in der Datenbank (z. B. eine später entfernte Sprache) kommt als Deutsch an, nie als Fehler.
    await db.update(s.users).set({ locale: "xx" }).where(eq(s.users.email, "eltern@dummy.test"));
    expect((await a.get("/me")).body.user.locale).toBe("de");
    await send(a, "patch", "/me/settings", { locale: "de" }).expect(200);
  });

  it("Mehrsprachigkeit: neues Konto startet in der Sprache der einladenden Person", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "patch", "/me/settings", { locale: "en" }).expect(200);
    await send(admin, "post", "/admin/users", { email: "new-en@dummy.test", name: "Nora New", clubRole: "squad_manager" }).expect(201);
    expect((await db.select({ l: s.users.locale }).from(s.users).where(eq(s.users.email, "new-en@dummy.test")))[0]?.l).toBe("en");
    await send(admin, "patch", "/me/settings", { locale: "de" }).expect(200);
    await send(admin, "post", "/admin/users", { email: "neu-de@dummy.test", name: "Nele Neu", clubRole: "squad_manager" }).expect(201);
    expect((await db.select({ l: s.users.locale }).from(s.users).where(eq(s.users.email, "neu-de@dummy.test")))[0]?.l).toBe("de");
  });
});

describe("Outbox: eine Zeile je Kanal", () => {
  it("Push-Zeile nur mit Abo und notify_push, Empfänger wie bei der Mail, Trainer nie", async () => {
    await addSub("eltern@dummy.test", "p1"); // Anna, U11
    await addSub("trainer@dummy.test", "t1");
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", `/teams/${ids.u11}/events`, ev()).expect(201);
    const email = await rows("email"), push = await rows("push");
    expect(push.map((r) => r.userId)).toEqual([await userId("eltern@dummy.test")]);
    // eltern1@ hat kein Abo: nur Mail. Mails gehen an dieselben Eltern wie zuvor.
    expect(email.map((r) => r.userId)).toContain(await userId("eltern1@dummy.test"));
    expect(email.map((r) => r.userId)).toContain(await userId("eltern@dummy.test"));
    expect(email.map((r) => r.userId)).not.toContain(await userId("trainer@dummy.test"));
  });

  it("Mail aus, Push an: nur Push. Push aus, Mail an: nur Mail", async () => {
    await addSub("eltern@dummy.test", "p1"); await addSub("eltern1@dummy.test", "p2");
    await db.update(s.users).set({ notifyEmail: false }).where(eq(s.users.email, "eltern@dummy.test"));
    await db.update(s.users).set({ notifyPush: false }).where(eq(s.users.email, "eltern1@dummy.test"));
    await send(await login("trainer@dummy.test"), "post", `/teams/${ids.u11}/events`, ev()).expect(201);
    const a = await userId("eltern@dummy.test"), b = await userId("eltern1@dummy.test");
    expect((await rows("email")).map((r) => r.userId)).not.toContain(a);
    expect((await rows("email")).map((r) => r.userId)).toContain(b);
    expect((await rows("push")).map((r) => r.userId)).toEqual([a]);
    await db.update(s.users).set({ notifyEmail: true, notifyPush: true });
  });

  it("ohne VAPID-Schlüssel entstehen keine Push-Zeilen", async () => {
    const off = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: SECRET, NODE_ENV: "test" } as any));
    const mod = await Test.createTestingModule({ imports: [off.module] }).compile();
    const app2 = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), off.auth);
    await app2.init();
    try {
      await addSub("eltern@dummy.test", "p1");
      const agent = request.agent(app2.getHttpServer());
      await send(agent, "post", "/api/auth/sign-in/email", { email: "trainer@dummy.test", password: "dummy-passwort" }).expect(200);
      await send(agent, "post", `/teams/${ids.u11}/events`, ev()).expect(201);
      expect(await rows("push")).toHaveLength(0);
      expect((await agent.get("/push/config")).body).toEqual({ enabled: false, publicKey: null });
    } finally { await app2.close(); }
  });
});

describe("Worker: Push", () => {
  const create = async (over: object = {}) => { await send(await login("trainer@dummy.test"), "post", `/teams/${ids.u11}/events`, ev(over)).expect(201); };

  it("Teilerfolg gilt als gesendet, totes Abo wird gelöscht, Text ohne Kindernamen, Topic höchstens 32 Zeichen", async () => {
    await addSub("eltern@dummy.test", "ok"); await addSub("eltern@dummy.test", "gone"); await addSub("eltern@dummy.test", "down");
    statusFor.set(ep("gone"), 410); statusFor.set(ep("down"), 503);
    await create();
    await worker.runOnce();
    const push = (await rows("push"))[0]!;
    expect(push.status).toBe("sent");
    expect(calls).toHaveLength(3);
    expect((await db.select().from(s.pushSubscriptions)).map((r) => r.endpoint).sort()).toEqual([ep("down"), ep("ok")]);
    const c = calls[0]!;
    expect(c.opts.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(c.opts).toMatchObject({ ttl: 12 * 3600, urgency: "normal" });
    const msg = JSON.parse(c.body);
    expect(msg.url).toMatch(/^\/events\/[0-9a-f-]{36}\?club=/);
    expect(JSON.stringify(msg)).not.toMatch(/Anna|Paul/);
    expect((await worker.runOnce()).sent).toBe(0); // kein Duplikat
    expect(calls).toHaveLength(3);
  });

  it("temporärer Fehler auf allen Geräten wird wiederholt, die Mail bleibt davon unberührt", async () => {
    await addSub("eltern@dummy.test", "slow");
    statusFor.set(ep("slow"), 503);
    await create();
    const res = await worker.runOnce();
    expect(res.failed).toBe(1);
    const mine = (await rows("push"))[0]!;
    expect(mine).toMatchObject({ status: "pending", attempts: 1 });
    expect((await rows("email")).every((r) => r.status === "sent")).toBe(true);
    expect(outbox.filter((m) => m.to === "eltern@dummy.test")).toHaveLength(1); // Mail genau einmal
  });

  it("Grenze je Minute: höchstens ein Viertel je Takt (15 s), Rest bleibt in der Warteschlange", async () => {
    await create();
    await create({ location: "Halle 2" });
    const before = (await rows("email")).filter((r) => r.status === "pending").length;
    expect(before).toBeGreaterThan(1);
    const slow = new NotificationWorker(db as any, { ...baseEnv, MAIL_MAX_PER_MINUTE: 4 } as any, async () => {}, fake);
    await slow.runOnce();
    const left = (await rows("email")).filter((r) => r.status === "pending").length;
    expect(before - left).toBe(1);
  });

  it("Mail-Fehler wiederholt keinen Push", async () => {
    await addSub("eltern@dummy.test", "ok");
    await create();
    const broken = new NotificationWorker(db as any, baseEnv as any, async () => { throw new Error("SMTP down"); }, fake);
    await broken.runOnce();
    expect((await rows("push"))[0]).toMatchObject({ status: "sent" });
    expect((await rows("email")).every((r) => r.status === "pending" && r.attempts === 1)).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("401/403: ein einzelnes Abo pausiert nichts und wird nach drei Fehlern in Folge verworfen", async () => {
    await addSub("eltern@dummy.test", "bad");
    statusFor.set(ep("bad"), 403);
    const w = new NotificationWorker(db as any, { ...baseEnv, WEB_URL: ORIGIN } as any, async () => {}, fake);
    for (let i = 0; i < 3; i++) {
      await create({ location: `Halle ${i}` });
      await w.runOnce();
    }
    expect(calls).toHaveLength(3); // nie pausiert
    expect((await rows("push")).filter((r) => r.status === "failed")[0]!.lastError).toContain("VAPID");
    expect((await db.select().from(s.pushSubscriptions)).map((r) => r.endpoint)).not.toContain(ep("bad"));
  });

  it("401/403: drei Meldungen im selben Lauf zählen für ein Abo nur einmal (kein Verwerfen)", async () => {
    await addSub("eltern@dummy.test", "bad");
    statusFor.set(ep("bad"), 403);
    for (let i = 0; i < 3; i++) await create({ location: `Halle ${i}` });
    const w = new NotificationWorker(db as any, { ...baseEnv, WEB_URL: ORIGIN } as any, async () => {}, fake);
    await w.runOnce();
    expect((await db.select().from(s.pushSubscriptions)).map((r) => r.endpoint)).toContain(ep("bad"));
  });

  it("falsche VAPID-Daten bei zwei Abos und drei Meldungen: Schutzschalter, kein Abo verworfen", async () => {
    await addSub("eltern@dummy.test", "bad"); await addSub("eltern1@dummy.test", "bad2");
    statusFor.set(ep("bad"), 403); statusFor.set(ep("bad2"), 401);
    for (let i = 0; i < 3; i++) await create({ location: `Halle ${i}` });
    const w = new NotificationWorker(db as any, { ...baseEnv, WEB_URL: ORIGIN } as any, async () => {}, fake);
    await w.runOnce();
    expect((await db.select().from(s.pushSubscriptions)).length).toBe(2);
  });

  it("401/403 bei zwei Abos ohne Erfolg: Schutzschalter pausiert Push", async () => {
    await addSub("eltern@dummy.test", "bad"); await addSub("eltern1@dummy.test", "bad2");
    statusFor.set(ep("bad"), 403); statusFor.set(ep("bad2"), 401);
    await create();
    const w = new NotificationWorker(db as any, { ...baseEnv, WEB_URL: ORIGIN } as any, async () => {}, fake);
    await w.runOnce();
    const n = calls.length;
    await create({ location: "Zweite Halle" });
    await w.runOnce();
    expect(calls).toHaveLength(n); // pausiert
    expect((await rows("push")).filter((r) => r.status === "pending").every((r) => r.attempts === 0)).toBe(true);
  });

  it("401/403 bei zwei Abos desselben Kontos: keine Pause (ein Konto kann den Push nicht für alle anhalten)", async () => {
    await addSub("eltern@dummy.test", "bad"); await addSub("eltern@dummy.test", "bad2");
    statusFor.set(ep("bad"), 403); statusFor.set(ep("bad2"), 401);
    await create();
    const w = new NotificationWorker(db as any, { ...baseEnv, WEB_URL: ORIGIN } as any, async () => {}, fake);
    await w.runOnce();
    const n = calls.length;
    await create({ location: "Zweite Halle" });
    await w.runOnce();
    expect(calls.length).toBeGreaterThan(n); // nicht pausiert
  });

  it("400 gilt als ungültiges Abo und wird gelöscht", async () => {
    await addSub("eltern@dummy.test", "garbage");
    statusFor.set(ep("garbage"), 400);
    await create();
    await worker.runOnce();
    expect((await db.select().from(s.pushSubscriptions)).map((r) => r.endpoint)).not.toContain(ep("garbage"));
  });

  it("zum Sendezeitpunkt abgeschaltet oder ohne Abo: erledigt, nichts gesendet", async () => {
    await addSub("eltern@dummy.test", "ok"); await addSub("eltern1@dummy.test", "ok2");
    await create();
    await db.update(s.users).set({ notifyPush: false }).where(eq(s.users.email, "eltern@dummy.test"));
    await db.delete(s.pushSubscriptions).where(eq(s.pushSubscriptions.endpoint, ep("ok2")));
    await worker.runOnce();
    expect((await rows("push")).every((r) => r.status === "sent")).toBe(true);
    expect(calls).toHaveLength(0);
    await db.update(s.users).set({ notifyPush: true });
  });

  it("Gesamtfrist: nicht begonnene Zeilen gehen ohne Versuch zurück, Mails laufen trotzdem", async () => {
    await addSub("eltern@dummy.test", "slow1"); await addSub("eltern1@dummy.test", "slow2");
    await create();
    const w = new NotificationWorker(db as any, baseEnv as any, async () => {}, fake);
    w.pushBudgetMs = 0; // Frist ist abgelaufen, bevor die erste Zeile beginnt
    await (w as any).runPush(50);
    expect(calls).toHaveLength(0);
    expect((await rows("push")).every((r) => r.status === "pending" && r.attempts === 0)).toBe(true);
    w.pushBudgetMs = 120_000;
    await w.runOnce();
    expect((await rows("push")).every((r) => r.status === "sent")).toBe(true);
  });

  it("Teamwechsel und Absage: neutrale Texte, kein Topic beim Teamwechsel", () => {
    const p = { teamName: "U11", type: "game" as const, startsAt: "2026-12-20T09:00:00Z", location: "Eishalle", timezone: "Europe/Berlin", toTeamName: "U13", eventId: "0b1c2d3e-0000-4000-8000-000000000000" };
    const t = buildPush("player_transferred", { ...p, children: ["Anna"] } as any, "club1");
    expect(t).toMatchObject({ title: "Teamwechsel", body: "Teamwechsel, Details in der App", url: "/me?club=club1" });
    expect(t.topic).toBeUndefined();
    const c = buildPush("event_cancelled", { ...p, children: ["Anna"] } as any, "club1");
    expect(c.ttl).toBe(24 * 3600);
    expect(JSON.stringify(c)).not.toContain("Anna");
    expect(pushTopic(p.eventId)).toHaveLength(32);
  });
});

describe("Integration: echtes web-push gegen Pseudo-Push-Dienst", () => {
  it("sendet verschlüsselt (aes128gcm) mit VAPID, TTL und gültigem Topic", async () => {
    const seen: { headers: Record<string, any>; size: number }[] = [];
    const server = https.createServer({ key: readFileSync(new globalThis.URL("../test-fixtures/loopback-key.pem", import.meta.url)), cert: readFileSync(new globalThis.URL("../test-fixtures/loopback-cert.pem", import.meta.url)) }, (req, res) => {
      let n = 0; req.on("data", (d) => (n += d.length)); req.on("end", () => { seen.push({ headers: req.headers, size: n }); res.statusCode = 201; res.end(); });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    setPushTestAgent(new https.Agent({ rejectUnauthorized: false }));
    try {
      const port = (server.address() as AddressInfo).port;
      const k = key();
      const sender = createPushSender(loadConfig(baseEnv as any));
      const topic = pushTopic("0b1c2d3e-0000-4000-8000-000000000000");
      const r = await sender({ endpoint: `https://127.0.0.1:${port}/push/abc`, p256dh: k.p256dh, auth: k.auth }, JSON.stringify({ title: "x" }), { ttl: 3600, topic, urgency: "normal" });
      expect(r.status).toBe(201);
      const h = seen[0]!.headers;
      expect(h["content-encoding"]).toBe("aes128gcm");
      expect(h.authorization).toMatch(/^vapid t=.+, k=.+/);
      expect(h.ttl).toBe("3600");
      expect(h.topic).toBe(topic);
      expect(h.topic.length).toBeLessThanOrEqual(32);
      expect(seen[0]!.size).toBeGreaterThan(40); // verschlüsselt, nicht der Klartext
      // Verbindungsfehler wird als Status 0 gemeldet, nicht als Absturz
      expect((await sender({ endpoint: "https://127.0.0.1:1/x", p256dh: k.p256dh, auth: k.auth }, "{}", { ttl: 60, urgency: "normal" })).status).toBe(0);
    } finally { setPushTestAgent(undefined); await new Promise((r) => server.close(r)); }
  });
});
