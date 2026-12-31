import "reflect-metadata";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Webhook } from "standardwebhooks";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { extensionManifestSchema } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { EXTENSION_EVENT_RETENTION_DAYS, ExtensionEvents, loadExtensions } from "./extensions";
import { anonymizeAccount, anonymizePlayer } from "./privacy.controller";
import { setupApp } from "./setup";
import { EXTENSION_EVENTS } from "./tokens";

const DB = "openhockey_extensions_test";
const URL_ = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 24 * 3600_000;
const SECRET = "a".repeat(40), OTHER = "b".repeat(40);
type Agent = ReturnType<typeof request.agent>;

let service: Server, down = false;
let received: { type: string; clubId: string; data: Record<string, unknown> }[] = [];
let app: INestApplication, sweeper: ExtensionEvents, dir: string;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let otherClub: string;

const example = JSON.parse(readFileSync(new URL("../../../examples/extension/example/extension.json", import.meta.url), "utf8"));
const manifest = (over: object) => ({ ...example, ...over });
function install(key: string, m: object, secret: string | null) {
  mkdirSync(join(dir, key));
  writeFileSync(join(dir, key, "extension.json"), JSON.stringify(m));
  if (secret) writeFileSync(join(dir, key, "secret"), `${secret}\n`);
}
const send = (agent: Agent, method: "post" | "put", path: string, body?: object) => { const r = agent[method](path).set("Origin", ORIGIN); return body ? r.send(body) : r; };
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const ext = (path: string, clubId = ids.clubId, secret = SECRET) => request(app.getHttpServer()).get(`/ext/v1/${path}`).set("authorization", `Bearer ${secret}`).set("x-club-id", clubId);
const enable = async (scopes = ["teams:read", "events:read", "players:read"]) => send(await login("admin@dummy.test"), "put", "/club/extensions/board", { enabled: true, scopes });

beforeAll(async () => {
  service = createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    if (down) return void res.writeHead(500).end();
    received.push(new Webhook(SECRET, { format: "raw" }).verify(body, req.headers as Record<string, string>) as (typeof received)[number]);
    res.writeHead(204).end();
  });
  await new Promise<void>((r) => service.listen(0, "127.0.0.1", r));
  dir = mkdtempSync(join(tmpdir(), "oh-ext-"));
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  install("board", manifest({ key: "board", service: url, page: { url: "https://board.example/x?a=1", audience: "staff" }, scopes: ["teams:read", "events:read", "players:read"] }), SECRET);
  install("silent", manifest({ key: "silent", service: url, page: undefined, scopes: [] }), OTHER);
  const admin = createDb(URL_.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL_);
  db = createDb(URL_).db;
  ids = await seedDummy(db);
  otherClub = (await db.insert(s.clubs).values({ name: "Anderer Verein" }).returning())[0]!.id;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", EXTENSIONS_DIR: dir }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  sweeper = app.get(EXTENSION_EVENTS);
});
afterAll(async () => { await app?.close(); service?.close(); });
afterEach(async () => { await db.delete(s.clubExtensions); await db.delete(s.extensionEvents); await db.delete(s.extensionLaunches); received = []; down = false; });

describe("#56 Beschreibung und Laden", () => {
  it.each([
    ["Lizenz nicht frei", { license: "BUSL-1.1" }], ["unbekannte Daten", { scopes: ["health:read"] }], ["Dienst unverschlüsselt im Netz", { service: "http://dienst.example" }],
    ["Seite unverschlüsselt", { page: { url: "http://dienst.example/", audience: "members" } }], ["Seite als Skript", { page: { url: "javascript:alert(1)", audience: "members" } }],
    ["ohne Angaben zur Löschung", { privacy: undefined }], ["andere Fassung", { openhockey: 2 }], ["unbekanntes Feld", { rechte: "alle" }],
  ])("abgelehnt: %s", (_n, over) => expect(extensionManifestSchema.safeParse(manifest(over)).success).toBe(false));
  it("Beispiel ist gültig, auch mit Dienstnamen im Compose-Netz", () => {
    expect(extensionManifestSchema.safeParse(example).success).toBe(true);
    expect(extensionManifestSchema.safeParse(manifest({ service: "http://beispiel:8090" })).success).toBe(true);
  });
  it("Fehlerhafte werden übersprungen, der Rest lädt", () => {
    const keep = dir; dir = mkdtempSync(join(tmpdir(), "oh-ext-bad-"));
    install("gut", manifest({ key: "gut" }), SECRET);
    install("kurz", manifest({ key: "kurz" }), "zu-kurz");
    install("ohne", manifest({ key: "ohne" }), null);
    install("name", manifest({ key: "anders" }), OTHER);
    install("zwei", manifest({ key: "zwei" }), SECRET);
    const warn = vi.fn();
    expect([...loadExtensions(dir, { warn, log: vi.fn() }).keys()]).toEqual(["gut"]);
    expect(warn).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
    expect(loadExtensions(undefined).size).toBe(0);
    dir = keep;
  });
});

describe("#56 Verein und Schnittstelle", () => {
  it("nur Admins schalten ein und bestätigen genau die verlangten Daten", async () => {
    const p = await login("eltern1@dummy.test");
    await p.get("/club/extensions").expect(403);
    await send(p, "put", "/club/extensions/board", { enabled: true, scopes: [] }).expect(403);
    expect((await enable(["teams:read"])).status).toBe(409);
    const r = await enable();
    expect(r.status).toBe(200);
    expect(r.body.extensions.map((e: { key: string; enabledAt: string | null }) => [e.key, !!e.enabledAt])).toEqual([["board", true], ["silent", false]]);
    expect(JSON.stringify(r.body)).not.toContain(SECRET);
  });

  it("ohne Geheimnis 401, eine Sitzung zählt nicht; nicht eingeschalteter Verein 404", async () => {
    await request(app.getHttpServer()).get("/ext/v1/clubs").expect(401);
    await (await login("admin@dummy.test")).get("/ext/v1/clubs").expect(401);
    await ext("teams", ids.clubId, "c".repeat(40)).expect(401);
    await ext("teams").expect(404);
    await enable();
    await ext("teams").expect(200);
    await ext("teams", otherClub).expect(404);
    await ext("teams", ids.clubId, OTHER).expect(404); // andere Erweiterung
    await ext("teams", "quatsch").expect(400);
    expect((await ext("clubs").expect(200)).body.clubs.map((c: { id: string }) => c.id)).toEqual([ids.clubId]);
  });

  it("liefert nur erlaubte Felder", async () => {
    await enable();
    const teams = (await ext("teams").expect(200)).body.teams;
    expect(Object.keys(teams[0]).sort()).toEqual(["ageGroup", "id", "name", "season"]);
    const q = `events?from=${new Date(Date.now() - 100 * DAY).toISOString()}&to=${new Date(Date.now() + 200 * DAY).toISOString()}`;
    const events = (await ext(q).expect(200)).body.events;
    expect(events.length).toBeGreaterThan(0);
    expect(Object.keys(events[0]).sort()).toEqual(["endsAt", "id", "location", "startsAt", "status", "teamId", "type"]);
    await ext("events").expect(400);
    await ext(`events?from=2020-01-01T00:00:00Z&to=2026-01-01T00:00:00Z`).expect(400);
    const players = (await ext("players").expect(200)).body.players;
    expect(players.length).toBeGreaterThan(0);
    expect(Object.keys(players[0]).sort()).toEqual(["firstName", "id", "lastName", "position", "teams"]);
  });

  it("nur bestätigte Daten, auch wenn die Beschreibung später mehr verlangt", async () => {
    await enable();
    await db.update(s.clubExtensions).set({ scopes: ["teams:read"] });
    await ext("players").expect(403);
    const list = (await (await login("admin@dummy.test")).get("/club/extensions").expect(200)).body.extensions;
    expect(list[0].newScopes).toEqual(["events:read", "players:read"]);
  });

  it("öffnen: nur die Zielgruppe, Schlüssel einmal gültig, ohne Name und E-Mail", async () => {
    await enable();
    const parent = await login("eltern1@dummy.test"), coach = await login("trainer@dummy.test");
    expect((await parent.get("/extensions").expect(200)).body.extensions).toEqual([]);
    expect((await parent.get("/me").expect(200)).body.hasExtensions).toBe(false);
    await send(parent, "post", "/extensions/board/open").expect(404);
    await send(coach, "post", "/extensions/silent/open").expect(404);
    expect((await coach.get("/me").expect(200)).body.hasExtensions).toBe(true);
    const url = new URL((await send(coach, "post", "/extensions/board/open").expect(200)).body.url);
    expect(url.origin + url.pathname + url.searchParams.get("a")).toBe("https://board.example/x1");
    const token = url.searchParams.get("token")!;
    const swap = (secret: string, t = token) => request(app.getHttpServer()).post("/ext/v1/session").set("authorization", `Bearer ${secret}`).send({ token: t });
    await swap(OTHER).expect(404); // fremde Erweiterung verbraucht ihn auch nicht
    const who = (await swap(SECRET).expect(200)).body;
    expect(who).toEqual({ clubId: ids.clubId, person: expect.stringMatching(/^[\w-]{43}$/), role: "staff", staffTeamIds: expect.any(Array), locale: "de" });
    await swap(SECRET).expect(404);
    const late = new URL((await send(coach, "post", "/extensions/board/open").expect(200)).body.url).searchParams.get("token")!;
    await db.update(s.extensionLaunches).set({ expiresAt: new Date(Date.now() - 1) });
    await swap(SECRET, late).expect(404);
  });
});

describe("#56 Meldungen", () => {
  it("signiert, in Reihenfolge, mit Wiederholung; Ausschalten entzieht sofort den Zugriff", async () => {
    down = true;
    await enable();
    expect(await sweeper.sweep()).toBe(0);
    const admin = await login("admin@dummy.test");
    expect((await admin.get("/club/extensions")).body.extensions[0].undelivered).toBe(1);
    await send(admin, "put", "/club/extensions/board", { enabled: false }).expect(200);
    await ext("teams").expect(404);
    down = false;
    expect(await sweeper.sweep()).toBe(0); // wartet, die spätere überholt nicht
    // Der Stempel ist die Zeit des Versands, nicht die des Laufs: Der Dienst lehnt mehr als fünf Minuten Abweichung ab.
    expect(await sweeper.sweep(new Date(Date.now() + 10 * 60_000))).toBe(2);
    expect(received.map((e) => e.type)).toEqual(["club.enabled", "club.disabled"]);
    await send(admin, "put", "/club/extensions/board", { enabled: false }).expect(404);
  });

  it("Löschen von Spieler und Konto kommt an, die Person nur unter ihrer dortigen Kennung", async () => {
    await enable();
    const coach = await login("trainer@dummy.test");
    const token = new URL((await send(coach, "post", "/extensions/board/open").expect(200)).body.url).searchParams.get("token");
    const { person } = (await request(app.getHttpServer()).post("/ext/v1/session").set("authorization", `Bearer ${SECRET}`).send({ token }).expect(200)).body;
    const [player] = await db.select().from(s.players).where(and(eq(s.players.clubId, ids.clubId), eq(s.players.firstName, "Ben")));
    const [user] = await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test"));
    await db.transaction((tx) => anonymizePlayer(tx, player!.id, null));
    await db.transaction((tx) => anonymizeAccount(tx, user!.id, new Date()));
    expect(await sweeper.sweep()).toBe(3);
    expect(received.map((e) => [e.type, e.data])).toEqual([["club.enabled", expect.anything()], ["player.erased", { playerId: player!.id }], ["person.erased", { person }]]);
    expect(JSON.stringify(received)).not.toContain(user!.id);
  });

  it("Rückstau einer entfernten Erweiterung hält andere nicht auf", async () => {
    const early = new Date(Date.now() - DAY);
    await db.insert(s.extensionEvents).values(Array.from({ length: 250 }, () => ({ clubId: ids.clubId, key: "weg", type: "player.erased", data: { playerId: "x" }, createdAt: early })));
    await enable();
    expect(await sweeper.sweep()).toBe(1);
    await db.delete(s.extensionEvents);
  });

  it("nach 30 Tagen fallen Meldungen weg, auch für entfernte Erweiterungen", async () => {
    await db.insert(s.extensionEvents).values({ clubId: ids.clubId, key: "weg", type: "player.erased", data: { playerId: "x" }, createdAt: new Date(Date.now() - (EXTENSION_EVENT_RETENTION_DAYS + 1) * DAY) });
    await new ExtensionEvents(db, new Map()).sweep();
    expect(await db.select().from(s.extensionEvents)).toEqual([]);
  });

  it("vom Betreiber entfernt: bleibt sichtbar und lässt sich ausschalten", async () => {
    await db.insert(s.clubExtensions).values({ clubId: ids.clubId, key: "weg", scopes: [] });
    const admin = await login("admin@dummy.test");
    expect((await admin.get("/club/extensions").expect(200)).body.extensions.at(-1)).toEqual({ key: "weg", installed: false, enabledAt: expect.any(String) });
    await send(admin, "put", "/club/extensions/weg", { enabled: true, scopes: [] }).expect(404);
    await send(admin, "put", "/club/extensions/weg", { enabled: false }).expect(200);
  });
});
