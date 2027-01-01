import "reflect-metadata";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, like, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { isoMinutes, polarCloud } from "./adapters/fitness-polar";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { FITNESS_DISCONNECT_GIVE_UP_DAYS, FitnessSync } from "./fitness-sync";
import { anonymizePlayer } from "./privacy.controller";
import { setupApp } from "./setup";
import { FITNESS_SYNC } from "./tokens";

const DB = "openhockey_fitness_cloud_test";
const URL_ = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const PURPOSE = encodeURIComponent("fitness:polar");
const HOUR = 3600_000, DAY = 24 * HOUR;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

/** Nachbau des Anbieters: Antworten nach der veröffentlichten Schnittstellenbeschreibung. */
const remote = {
  user: 4711 as number, down: false, revoked: false, registerStatus: 200, calls: [] as string[], auth: "", memberId: "",
  exercises: [] as unknown[], nights: [] as unknown[],
  reset() { Object.assign(this, { user: 4711, down: false, revoked: false, registerStatus: 200, calls: [], auth: "", memberId: "",
    exercises: [
      { id: "aQlC83", start_time: `${day(-3)}T18:30:00`, duration: "PT1H30M", heart_rate: { average: 140 }, training_load_pro: { "user-rpe": "RPE_MODERATE" } },
      { id: "bXyZ00", start_time: `${day(-2)}T07:00:00`, duration: "PT45M10.5S", training_load_pro: { "user-rpe": "UNKNOWN" } },
      { id: "kurz", start_time: `${day(-2)}T07:00:00`, duration: "PT10S" },
    ],
    nights: [{ date: day(-1), light_sleep: 14400, deep_sleep: 7200, rem_sleep: 5400, unrecognized_sleep_stage: 0, sleep_score: 80 }] }); },
};
const bodyOf = async (req: IncomingMessage) => { let b = ""; for await (const c of req) b += c; return b; };
let provider: Server, base: string;
let app: INestApplication, sync: FitnessSync;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let ben: string;

type Agent = ReturnType<typeof request.agent>;
type Adapter = { id: string; cloud: object };
const send = (agent: Agent, method: "post" | "put" | "delete", path: string, body?: object) => { const r = agent[method](path).set("Origin", ORIGIN); return body ? r.send(body) : r; };
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const playerId = async (firstName: string) => (await db.select().from(s.players).where(and(eq(s.players.firstName, firstName), eq(s.players.clubId, ids.clubId))))[0]!.id;
const connections = () => db.select().from(s.fitnessConnections);
const values = async () => (await db.select({ key: s.metricDefinitions.templateKey, value: s.measurements.value, ext: s.measurements.externalId }).from(s.measurements)
  .innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId)).where(eq(s.measurements.source, "adapter:polar")))
  .map((r) => `${r.ext} ${r.key} ${Number(r.value)}`).sort();

beforeAll(async () => {
  provider = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://x").pathname, body = await bodyOf(req);
    remote.calls.push(`${req.method} ${path}`);
    const json = (status: number, v?: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(v === undefined ? undefined : JSON.stringify(v)); };
    if (remote.down) return json(503, {});
    if (path === "/v2/oauth2/token") {
      remote.auth = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString();
      const f = new URLSearchParams(body);
      if (f.get("code") !== "gut" || f.get("grant_type") !== "authorization_code" || f.get("redirect_uri") !== `${ORIGIN}/konto/verbinden`) return json(400, { error: "invalid_grant" });
      return json(200, { access_token: "geheim-token", token_type: "bearer", expires_in: 473039999, x_user_id: remote.user });
    }
    if (req.headers.authorization !== "Bearer geheim-token" || remote.revoked) return json(401, {});
    if (path === "/v3/users" && req.method === "POST") { remote.memberId = JSON.parse(body)["member-id"]; return json(remote.registerStatus, {}); }
    if (req.method === "DELETE") { res.writeHead(204).end(); return; }
    if (path === "/v3/exercises") return json(200, remote.exercises);
    if (path === "/v3/users/sleep") { if (remote.nights.length) return json(200, { nights: remote.nights }); res.writeHead(204).end(); return; }
    json(404, {});
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const admin = createDb(URL_.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL_);
  db = createDb(URL_).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", FITNESS_TEST_CLOUD_URL: base }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  sync = app.get(FITNESS_SYNC);
  ben = await playerId("Ben");
  const a = await login("admin@dummy.test");
  for (const m of ["wellness", "load", "fitness"]) await send(a, "put", `/club/modules/${m}`, { enabled: true }).expect(200);
  await send(a, "put", "/club/wellness-settings", { minors: true }).expect(200);
});
afterAll(async () => { await app?.close(); provider?.close(); });
beforeEach(() => remote.reset());
afterEach(async () => {
  await db.delete(s.fitnessConnections); await db.delete(s.fitnessOauthStates); await db.delete(s.fitnessProviders);
  await db.delete(s.measurements).where(like(s.measurements.source, "adapter:%"));
  await db.delete(s.consents).where(like(s.consents.purpose, "fitness:%"));
});

async function setProvider() {
  const a = await login("admin@dummy.test");
  await send(a, "put", "/club/fitness-providers/polar", { clientId: "verein-id", clientSecret: "verein:geheim" }).expect(200);
  return a;
}
async function consented() {
  await setProvider();
  const p1 = await login("eltern1@dummy.test");
  await send(p1, "put", `/me/wellness-consents/${ben}/${PURPOSE}`, { textVersion: 1 }).expect(200);
  return p1;
}
const begin = async (agent: Agent, id = ben) => new URL((await send(agent, "post", `/players/${id}/fitness/polar/connect`).expect(200)).body.url);
const finish = (agent: Agent, url: URL, code = "gut") => send(agent, "post", "/fitness/connect/complete", { code, state: url.searchParams.get("state")! });
async function connected() { const p1 = await consented(); await finish(p1, await begin(p1)).expect(200); return p1; }

describe("#171: Fitnessdaten vom Konto beim Anbieter", () => {
  it("Zugangsdaten: nur Admins, Geheimnis verschlüsselt und nie in der Antwort", async () => {
    const p1 = await login("eltern1@dummy.test");
    await p1.get("/club/fitness-providers").expect(403);
    await send(p1, "put", "/club/fitness-providers/polar", { clientId: "a", clientSecret: "b" }).expect(403);
    await send(p1, "delete", "/club/fitness-providers/polar").expect(403);
    const a = await setProvider();
    const r = await a.get("/club/fitness-providers").expect(200);
    expect(r.body).toEqual({ redirectUri: `${ORIGIN}/konto/verbinden`, providers: [expect.objectContaining({ id: "polar", clientId: "verein-id" })] });
    expect(JSON.stringify(r.body)).not.toContain("geheim");
    expect((await db.select().from(s.fitnessProviders))[0]!.clientSecretEnc).not.toContain("geheim");
    await send(a, "put", "/club/fitness-providers/fremd", { clientId: "a", clientSecret: "b" }).expect(400);
  });

  it("ohne Zugangsdaten kein Anbieter: nicht in der Liste, keine Einwilligung, kein Verbinden", async () => {
    const p1 = await login("eltern1@dummy.test");
    expect((await p1.get("/me/wellness-consents").expect(200)).body.purposes).toEqual(["wellness", "load", "fitness:csv"]);
    await send(p1, "put", `/me/wellness-consents/${ben}/${PURPOSE}`, { textVersion: 1 }).expect(409);
    await send(p1, "post", `/players/${ben}/fitness/polar/connect`).expect(403);
  });

  it("verbinden: Adresse, Austausch, erste Werte; danach nur Änderungen", async () => {
    const p1 = await consented();
    const url = await begin(p1);
    expect(Object.fromEntries(url.searchParams)).toEqual({ response_type: "code", client_id: "verein-id", redirect_uri: `${ORIGIN}/konto/verbinden`, scope: "accesslink.read_all", state: expect.stringMatching(/^[\w-]{43}$/) });
    expect((await finish(p1, url).expect(200)).body).toEqual({ playerId: ben, name: "Polar Flow", values: 5 });
    expect(remote.auth).toBe("verein-id:verein:geheim"); // unkodiert, wie vom Anbieter beschrieben
    expect(remote.memberId).not.toBe(ben); // keine Kennung aus OpenHockey an den Anbieter
    expect(await values()).toEqual(["exercise:aQlC83 load_minutes 90", "exercise:aQlC83 load_rpe 6", "exercise:aQlC83 load_session 540", "exercise:bXyZ00 load_minutes 45", `sleep:${day(-1)} wellness_sleep_hours 7.5`]);
    expect((await connections())[0]!.accessTokenEnc).not.toContain("geheim-token");
    const st = (await p1.get(`/players/${ben}/fitness`).expect(200)).body.adapters.find((x: Adapter) => x.id === "polar");
    expect(st).toMatchObject({ state: "ok", values: 5, cloud: { name: "Polar Flow", error: null, connectedAt: expect.any(String), lastSyncAt: expect.any(String) } });
    // Abends bewertet: Der Anbieter ändert den alten Eintrag, der neue Wert ersetzt den alten.
    (remote.exercises[0] as { training_load_pro: Record<string, string> }).training_load_pro["user-rpe"] = "RPE_HARD";
    expect(await sync.sweep(new Date(Date.now() + HOUR))).toEqual({ synced: 0, ended: 0 });
    expect(await sync.sweep(new Date(Date.now() + 7 * HOUR))).toEqual({ synced: 1, ended: 0 });
    expect(await values()).toHaveLength(5);
    expect(await values()).toContain("exercise:aQlC83 load_session 720");
  });

  it("der state gilt einmal, nur für dieselbe Person und nur 10 Minuten; abgelehnter Code verbindet nichts", async () => {
    const p1 = await consented();
    const url = await begin(p1);
    await finish(await login("eltern2@dummy.test"), url).expect(400);
    await finish(p1, url, "falsch").expect(400);
    await finish(p1, url).expect(400); // verbraucht
    const late = await begin(p1);
    await db.update(s.fitnessOauthStates).set({ expiresAt: new Date(Date.now() - 1000) });
    await finish(p1, late).expect(400);
    await send(p1, "post", "/fitness/connect/complete", { code: "gut", state: "kurz" }).expect(400);
    expect(await connections()).toEqual([]);
  });

  it("verbinden dürfen nur Spieler und Eltern; ohne Einwilligung niemand", async () => {
    await consented();
    await send(await login("trainer@dummy.test"), "post", `/players/${ben}/fitness/polar/connect`).expect(404);
    await send(await login("admin@dummy.test"), "post", `/players/${ben}/fitness/polar/connect`).expect(404);
    await db.delete(s.consents).where(like(s.consents.purpose, "fitness:%"));
    await send(await login("eltern1@dummy.test"), "post", `/players/${ben}/fitness/polar/connect`).expect(403);
  });

  it("Widerruf löscht Werte sofort, trennt die Verbindung und meldet beim Anbieter ab", async () => {
    const p1 = await connected();
    expect((await send(p1, "delete", `/me/wellness-consents/${ben}/${PURPOSE}`).expect(200)).body).toEqual({ deleted: 5 });
    expect(await values()).toEqual([]);
    expect(await connections()).toEqual([expect.objectContaining({ playerId: null, connectedBy: null, endedAt: expect.any(Date) })]);
    remote.down = true;
    expect(await sync.sweep(new Date(Date.now() + 1000))).toEqual({ synced: 0, ended: 0 });
    expect(await connections()).toHaveLength(1);
    remote.down = false;
    expect(await sync.sweep(new Date(Date.now() + 2 * HOUR))).toEqual({ synced: 0, ended: 1 });
    expect(remote.calls.at(-1)).toBe("DELETE /v3/users/4711");
    expect(await connections()).toEqual([]);
  });

  it("lässt sich beim Anbieter dauerhaft nicht abmelden: Zugang nach 30 Tagen trotzdem weg", async () => {
    const p1 = await connected();
    await send(p1, "delete", `/me/wellness-consents/${ben}/${PURPOSE}`).expect(200);
    remote.down = true;
    expect(await sync.sweep(new Date(Date.now() + (FITNESS_DISCONNECT_GIVE_UP_DAYS + 1) * DAY))).toEqual({ synced: 0, ended: 1 });
    expect(await connections()).toEqual([]);
  });

  it("während der Anmeldung widerrufen: nichts verbunden, Freigabe wird wieder gelöscht", async () => {
    const p1 = await consented();
    const url = await begin(p1);
    // Der Widerruf trifft genau zwischen Prüfung und Speichern ein: der Nachbau löst ihn beim Austausch aus.
    const original = provider.listeners("request")[0] as RequestListener;
    provider.removeAllListeners("request");
    provider.on("request", async (req, res) => { if (req.url === "/v3/users") await db.delete(s.consents).where(like(s.consents.purpose, "fitness:%")); original(req, res); });
    try { await finish(p1, url).expect(403); } finally { provider.removeAllListeners("request"); provider.on("request", original); }
    expect(await connections()).toEqual([expect.objectContaining({ playerId: null, endedAt: expect.any(Date) })]);
    expect(await values()).toEqual([]);
    expect(await sync.sweep(new Date(Date.now() + 1000))).toEqual({ synced: 0, ended: 1 });
  });

  it("Widerruf während des Speicherns wartet und trennt die neue Verbindung", async () => {
    const p1 = await consented();
    const url = await begin(p1);
    // Hält das Speichern an, während es den Spieler schon gesperrt hat: Die Tabelle der Verbindungen ist ab dem Austausch belegt.
    const { pool } = createDb(URL_), hold = await pool.connect();
    const original = provider.listeners("request")[0] as RequestListener;
    provider.removeAllListeners("request");
    provider.on("request", async (req, res) => {
      if (req.url === "/v3/users") { await hold.query("begin"); await hold.query("lock table fitness_connections in share row exclusive mode"); }
      original(req, res);
    });
    try {
      const done = finish(p1, url).then((r) => r);
      const waiting = async (n: number) => vi.waitFor(async () => expect((await db.execute(sql`select 1 from pg_stat_activity where datname = ${DB} and wait_event_type = 'Lock'`)).rows).toHaveLength(n), 5000);
      await waiting(1);
      const revoked = send(p1, "delete", `/me/wellness-consents/${ben}/${PURPOSE}`).then((r) => r);
      await waiting(2);
      await hold.query("rollback");
      expect((await done).status).toBeLessThan(500);
      expect((await revoked).status).toBe(200);
    } finally { provider.removeAllListeners("request"); provider.on("request", original); hold.release(); await pool.end(); }
    expect(await connections()).toEqual([expect.objectContaining({ playerId: null, endedAt: expect.any(Date) })]);
    expect(await values()).toEqual([]);
  });

  it("neu verbinden mit demselben Konto: das ausstehende Abmelden trifft die neue Freigabe nicht", async () => {
    const p1 = await connected();
    await send(p1, "delete", `/me/wellness-consents/${ben}/${PURPOSE}`).expect(200);
    await send(p1, "put", `/me/wellness-consents/${ben}/${PURPOSE}`, { textVersion: 1 }).expect(200);
    const url = await begin(p1);
    remote.calls = [];
    const original = provider.listeners("request")[0] as RequestListener;
    provider.removeAllListeners("request");
    // Der Lauf kommt genau zwischen Anmeldung beim Anbieter und Speichern.
    provider.on("request", async (req, res) => { if (req.url === "/v3/users" && req.method === "POST") await sync.sweep(new Date(Date.now() + 1000)); original(req, res); });
    try { await finish(p1, url).expect(200); } finally { provider.removeAllListeners("request"); provider.on("request", original); }
    expect(remote.calls.filter((c) => c.startsWith("DELETE"))).toEqual([]);
    expect(await connections()).toEqual([expect.objectContaining({ playerId: ben, endedAt: null })]);
  });

  it("erloschene Freigabe: Hinweis, neu verbinden heilt; „Jetzt abrufen“ ist gebremst", async () => {
    const p1 = await connected();
    await send(p1, "post", `/players/${ben}/fitness/polar/sync`).expect(409);
    await db.update(s.fitnessConnections).set({ nextSyncAt: new Date(Date.now() + 5 * HOUR) });
    expect((await send(p1, "post", `/players/${ben}/fitness/polar/sync`).expect(200)).body).toEqual({ values: 0 });
    remote.revoked = true;
    await sync.sweep(new Date(Date.now() + 7 * HOUR));
    const cloud = async () => (await p1.get(`/players/${ben}/fitness`).expect(200)).body.adapters.find((x: Adapter) => x.id === "polar").cloud;
    expect(await cloud()).toMatchObject({ error: "reauth" });
    expect(await values()).toHaveLength(5);
    await send(p1, "post", `/players/${ben}/fitness/polar/sync`).expect(409);
    remote.revoked = false; remote.registerStatus = 409; // dort schon angemeldet
    await finish(p1, await begin(p1)).expect(200);
    expect(await cloud()).toMatchObject({ error: null });
    expect(await connections()).toHaveLength(1);
  });

  // Regression: QA ISSUE-002 — Fiel die Freigabe erst bei „Jetzt abrufen“ auf, hieß es „nicht erreichbar, später erneut versuchen“,
  // obwohl nur neu verbinden hilft. Found by /qa on 2026-12-26, Report: openhockey/qa-26-12-pr277/QA-Bericht.md (Projektdateien)
  it("„Jetzt abrufen“ nennt den Grund: Freigabe erloschen oder Anbieter nicht erreichbar", async () => {
    const p1 = await connected();
    const syncNow = async () => { await db.update(s.fitnessConnections).set({ nextSyncAt: new Date(Date.now() + 5 * HOUR), lastError: null }); return send(p1, "post", `/players/${ben}/fitness/polar/sync`); };
    remote.revoked = true;
    expect(await syncNow()).toMatchObject({ status: 409, body: { message: "Die Freigabe beim Anbieter gilt nicht mehr. Bitte neu verbinden." } });
    remote.revoked = false; remote.down = true;
    expect(await syncNow()).toMatchObject({ status: 424, body: { message: expect.stringMatching(/nicht erreichbar/) } });
  });

  it("anderes Konto ersetzt das alte; dasselbe Konto geht nur für einen Spieler", async () => {
    const p1 = await connected();
    remote.user = 99;
    await finish(p1, await begin(p1)).expect(200);
    expect((await connections()).map((c) => [c.remoteUserId, c.playerId]).sort()).toEqual([["4711", null], ["99", ben]]);
    const mia = (await db.select().from(s.players).where(and(eq(s.players.clubId, ids.clubId)))).find((p) => p.id !== ben)!;
    await db.update(s.fitnessConnections).set({ playerId: mia.id }).where(eq(s.fitnessConnections.remoteUserId, "99"));
    expect((await finish(p1, await begin(p1)).expect(409)).body.message).toMatch(/schon mit einem anderen Athleten/);
  });

  it("geholt wird nur, solange Einwilligung, Bereich und Team passen", async () => {
    await connected();
    const at = (h: number) => new Date(Date.now() + h * HOUR);
    const a = await login("admin@dummy.test");
    remote.calls = [];
    await send(a, "put", "/club/modules/fitness", { enabled: false }).expect(200);
    expect((await sync.sweep(at(7))).synced).toBe(0);
    await send(a, "put", "/club/modules/fitness", { enabled: true }).expect(200);
    await db.update(s.consents).set({ revokedAt: new Date() }).where(like(s.consents.purpose, "fitness:%"));
    expect((await sync.sweep(at(14))).synced).toBe(0);
    await db.update(s.consents).set({ revokedAt: null }).where(like(s.consents.purpose, "fitness:%"));
    await db.update(s.teamMemberships).set({ validTo: at(15) }).where(eq(s.teamMemberships.playerId, ben));
    expect((await sync.sweep(at(21))).synced).toBe(0);
    await db.update(s.teamMemberships).set({ validTo: null }).where(eq(s.teamMemberships.playerId, ben));
    expect(remote.calls).toEqual([]);
    // Nur Wellness an: Schlaf ja, Training nein.
    await db.delete(s.measurements).where(eq(s.measurements.source, "adapter:polar"));
    await send(a, "put", "/club/modules/load", { enabled: false }).expect(200);
    expect((await sync.sweep(at(28))).synced).toBe(1);
    await send(a, "put", "/club/modules/load", { enabled: true }).expect(200);
    expect(await values()).toEqual([`sleep:${day(-1)} wellness_sleep_hours 7.5`]);
  });

  it("Auskunft nennt die Verbindung ohne Schlüssel; Anonymisieren beendet sie", async () => {
    const p1 = await connected();
    const out = (await p1.get(`/players/${ben}/export`).expect(200));
    const data = JSON.parse(out.text ?? out.body.toString());
    expect(data.fitnessConnections).toEqual([{ provider: "polar", accountId: "4711", connectedAt: expect.any(String), lastSyncAt: expect.any(String) }]);
    expect(out.text).not.toMatch(/accessToken|geheim-token/);
    await db.transaction(async (tx) => {
      await anonymizePlayer(tx, ben, null);
      expect(await tx.select().from(s.fitnessConnections)).toEqual([expect.objectContaining({ playerId: null })]);
      tx.rollback();
    }).catch((e) => { if (e.constructor.name !== "TransactionRollbackError") throw e; });
  });

  it("Anbieter entfernen: Verbindungen, Einwilligungen und Werte weg", async () => {
    await connected();
    const a = await login("admin@dummy.test");
    expect((await send(a, "delete", "/club/fitness-providers/polar").expect(200)).body.providers).toEqual([expect.objectContaining({ clientId: null })]);
    expect(await values()).toEqual([]);
    expect(await connections()).toEqual([expect.objectContaining({ playerId: null })]);
    expect((await db.select().from(s.consents).where(eq(s.consents.purpose, "fitness:polar"))).every((c) => c.revokedAt)).toBe(true);
    await send(a, "delete", "/club/fitness-providers/polar").expect(404);
  });
});

describe("Adapter", () => {
  it("Dauer nach ISO 8601", () => {
    expect([isoMinutes("PT2H44M"), isoMinutes("PT90S"), isoMinutes("P1DT1H"), isoMinutes("PT0.5H"), isoMinutes("quatsch")]).toEqual([164, 1.5, 1500, 30, null]);
  });
  it("ohne Testadresse feste Adressen des Anbieters mit https", () => {
    expect(polarCloud().authorizeUrl({ id: "x", secret: "y" }, "https://v.example/konto/verbinden", "s")).toMatch(/^https:\/\/flow\.polar\.com\/oauth2\/authorization\?/);
  });
  it("unerwartete Antwort: Fehler ohne Inhalt", async () => {
    remote.exercises = [{ id: 1, start_time: 5, duration: "geheimer Wert" }];
    const e: Error = await polarCloud(base).fetch("geheim-token").then(() => { throw new Error("kein Fehler"); }, (x) => x);
    expect(e.constructor.name).toBe("CloudUnavailableError");
    expect(e.message).not.toContain("geheimer Wert");
  });
  it("Testadresse ist in Produktion verboten", () => {
    expect(() => loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "production", WEB_URL: "https://v.example", SMTP_URL: "smtps://m.example", FITNESS_TEST_CLOUD_URL: base })).toThrow(/FITNESS_TEST_CLOUD_URL/);
  });
});
