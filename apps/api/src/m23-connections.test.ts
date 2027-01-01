import "reflect-metadata";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import type { RemoteGame } from "@openhockey/shared";
import { getJson } from "./adapters/connections/provider";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { CONNECTION_NOTIFY_AFTER_MS, type ConnectionSync } from "./connection-sync";
import { renderMail, type MailPayload } from "./mail-texts";
import { setupApp } from "./setup";
import { CONNECTION_SYNC } from "./tokens";

const DB = "openhockey_m23_connections_test";
const URL_ = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const KEY = "geheimer-schluessel-1";
const HOUR = 3600_000, DAY = 24 * HOUR;
/** Fester Tagesabstand, 16 Uhr UTC: weit genug von Mitternacht und Zeitumstellung. */
const at = (days: number, hour = 16) => { const d = new Date(Date.now() + days * DAY); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };

const remote = {
  status: 200, headers: {} as Record<string, string>, raw: null as string | null, calls: [] as string[], games: {} as Record<string, RemoteGame[]>,
  onCall: null as (() => void) | null, hold: null as Promise<void> | null,
  reset() { Object.assign(this, { onCall: null, hold: null, status: 200, headers: {}, raw: null, calls: [], games: {} }); },
};
const rg = (id: string, x: Partial<RemoteGame> = {}): RemoteGame => ({ id, startsAt: at(30), timeConfirmed: true, opponent: "EV Nordstadt", home: true, location: "Eishalle", competition: "Landesliga", status: "planned", score: null, ...x });

let provider: Server, base: string, app: INestApplication, sync: ConnectionSync;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
type Agent = ReturnType<typeof request.agent>;
let admin: Agent, coach: Agent, parent: Agent, foreign: Agent;
const send = (agent: Agent, method: "post" | "put" | "patch" | "delete", path: string, body?: object) => { const r = agent[method](path).set("Origin", ORIGIN); return body ? r.send(body) : r; };
async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password: "dummy-passwort" }).expect(200);
  return agent;
}

beforeAll(async () => {
  provider = createServer(async (req, res) => {
    const u = new URL(req.url!, "http://x");
    remote.calls.push(`${u.pathname}?${u.searchParams}`);
    if (u.pathname === "/umleitung") { res.writeHead(302, { location: "/games" }).end(); return; }
    if (u.pathname === "/gross") { res.writeHead(200); for (let i = 0; i < 6; i++) res.write("x".repeat(1024 * 1024)); res.end(); return; }
    if (req.headers["x-api-key"] !== KEY) { res.writeHead(401).end("falscher Schlüssel"); return; }
    remote.onCall?.();
    await remote.hold;
    if (remote.status !== 200) { res.writeHead(remote.status, remote.headers).end("Störung"); return; }
    const body = u.pathname === "/teams" ? [{ id: "t1", name: "Dummy U11" }, { id: "t2", name: "Andere" }] : remote.games[u.searchParams.get("team")!] ?? [];
    res.writeHead(200, { "content-type": "application/json" }).end(remote.raw ?? JSON.stringify(body));
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const root = createDb(URL_.replace(/\/[^/]+$/, "/postgres"));
  await root.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await root.pool.query(`create database ${DB}`);
  await root.pool.end();
  await runMigrations(URL_);
  db = createDb(URL_).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", CONNECTION_TEST_URL: base }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  sync = app.get(CONNECTION_SYNC);
  [admin, coach, parent, foreign] = await Promise.all([login("admin@dummy.test"), login("trainer@dummy.test"), login("eltern1@dummy.test"), login("admin@fremd.test")]) as [Agent, Agent, Agent, Agent];
  await admin.get("/club/connections").expect(404); // Bereich aus
  await send(admin, "put", "/club/modules/games", { enabled: true }).expect(200);
  await send(admin, "put", "/club/modules/connections", { enabled: true }).expect(200);
}, 120_000);
afterAll(async () => { await app?.close(); provider?.close(); });
beforeEach(async () => {
  remote.reset();
  await db.delete(s.connections);
  await db.delete(s.events).where(inArray(s.events.id, db.select({ id: s.games.eventId }).from(s.games).where(eq(s.games.teamId, ids.u11))));
  await db.delete(s.notifications);
});

type Proposal = { id: string; state: string; kind: string; changes: { field: string; manual: boolean }[]; candidates: { gameId: string }[]; remote: RemoteGame | null; game: { gameId: string; eventId: string } | null };
const link = (teamId: string, remoteTeamId = "t1", competitionId = "liga") => ({ teamId, competitionId, remoteTeamId, label: "Dummy U11" });
async function connect(links = [link(ids.u11)], name = "Verband") {
  const { id } = (await send(admin, "post", "/club/connections", { provider: "test", name, credentials: { apiKey: KEY }, approvedOn: "2026-08-01", enabled: true }).expect(201)).body;
  await send(admin, "put", `/club/connections/${id}/team-links`, { links }).expect(200);
  return id as string;
}
/** Nächster Abruf, ohne auf den Takt zu warten. */
async function pull(id: string, now = new Date()) {
  await db.update(s.connections).set({ nextSyncAt: now, lastTryAt: null }).where(eq(s.connections.id, id));
  expect(await sync.sync(id, now)).toBe(true);
}
const proposals = async (agent = coach) => (await agent.get(`/teams/${ids.u11}/game-proposals`).expect(200)).body.proposals as Proposal[];
const ref = (p: Proposal) => ({ id: p.id, state: p.state });
const apply = (items: object[], extra = {}) => send(coach, "post", "/game-proposals/apply", { items, ...extra });
const games = async () => (await coach.get(`/teams/${ids.u11}/games`).expect(200)).body.games as { id: string; eventId: string; opponent: string; location: string; startsAt: string; status: string; eventCancelled: boolean; competition: { name: string }; score: { goalsFor: number } | null }[];
const row = async (id: string) => (await db.select().from(s.connections).where(eq(s.connections.id, id)))[0]!;
/** Ein Spiel übernehmen und verknüpft zurückgeben. */
async function taken(g = rg("a")) {
  const id = await connect();
  remote.games.t1 = [g];
  await pull(id);
  const [p] = await proposals();
  await apply([{ ...ref(p!), action: "create" }]).expect(200);
  return { id, game: (await games())[0]! };
}

describe("Einrichten", () => {
  it("nur Admins, Schlüssel nie in Antwort, Protokoll oder Klartext", async () => {
    await coach.get("/club/connections").expect(403);
    const id = await connect();
    const list = await admin.get("/club/connections").expect(200);
    expect(list.body.connections[0]).toMatchObject({ id, name: "Verband", providerName: "Testverband", enabled: true, teams: [{ teamId: ids.u11, remoteTeamId: "t1" }] });
    expect(JSON.stringify(list.body)).not.toContain(KEY);
    expect((await row(id)).credentialsEnc).not.toContain(KEY);
    expect(JSON.stringify(await db.select().from(s.auditLog))).not.toContain(KEY);
    await send(foreign, "patch", `/club/connections/${id}`, { name: "x" }).expect(404); // Bereich dort aus
  });
  it("ohne schriftliche Bestätigung weder einschalten noch Teams abfragen", async () => {
    const b = { provider: "test", name: "V", credentials: { apiKey: KEY } };
    await send(admin, "post", "/club/connections", { ...b, enabled: true }).expect(409);
    await send(admin, "post", "/club/connections", { ...b, credentials: {} }).expect(400);
    await send(admin, "post", "/club/connections", { ...b, provider: "gibtsnicht" }).expect(400);
    const { id } = (await send(admin, "post", "/club/connections", b).expect(201)).body;
    await admin.get(`/club/connections/${id}/teams?competition=liga`).expect(409);
    await send(admin, "patch", `/club/connections/${id}`, { enabled: true }).expect(409);
    expect(await sync.sync(id)).toBe(false);
    expect(remote.calls).toEqual([]);
    // /qa 31.12.: Eine Bestätigung von morgen oder später liegt noch nicht vor.
    await send(admin, "patch", `/club/connections/${id}`, { approvedOn: "2999-01-01", enabled: true }).expect(409);
    await send(admin, "patch", `/club/connections/${id}`, { approvedOn: "2026-08-01", enabled: true }).expect(200);
    expect((await admin.get(`/club/connections/${id}/teams?competition=liga`).expect(200)).body.teams).toHaveLength(2);
    await send(admin, "patch", `/club/connections/${id}`, { approvedOn: null }).expect(409);
  });
  it("falscher Schlüssel, Team eines anderen Vereins, Entfernen", async () => {
    const { game, id } = await taken();
    await send(admin, "patch", `/club/connections/${id}`, { credentials: { apiKey: "falsch" } }).expect(200);
    await admin.get(`/club/connections/${id}/teams?competition=liga`).expect(409);
    const [other] = await db.select({ id: s.teams.id }).from(s.teams).innerJoin(s.clubs, eq(s.clubs.id, s.teams.clubId)).where(eq(s.clubs.name, "Fremder Verein"));
    const wrong = other?.id ?? "3f0c1f5e-8a55-4b8c-9d53-0f6c5b7f1a11";
    await send(admin, "put", `/club/connections/${id}/team-links`, { links: [link(wrong)] }).expect(400);
    await send(admin, "delete", `/club/connections/${id}`).expect(204);
    expect(await db.select().from(s.connectionGameLinks)).toEqual([]);
    expect((await games()).map((g) => g.id)).toEqual([game.id]); // übernommenes Spiel bleibt
  });
  it("„Jetzt abrufen“ höchstens alle zehn Minuten", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a")];
    expect((await send(admin, "post", `/club/connections/${id}/sync`).expect(200)).body).toEqual({ openProposals: 1 });
    await send(admin, "post", `/club/connections/${id}/sync`).expect(409);
  });
});

describe("Abruf", () => {
  it("schreibt nur Vorschläge, nie Termine; wiederholt ergibt nichts Neues", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a"), rg("b", { startsAt: at(40), opponent: "ERC Süd", home: false, location: null })];
    await pull(id); await pull(id);
    expect(await games()).toEqual([]);
    expect(await db.select().from(s.notifications)).toEqual([]);
    expect((await proposals()).map((p) => [p.kind, p.remote!.opponent])).toEqual([["new", "EV Nordstadt"], ["new", "ERC Süd"]]);
    // Verschwindet ein nie übernommenes Spiel, verschwindet der Vorschlag.
    remote.games.t1 = [rg("b", { startsAt: at(40), opponent: "ERC Süd" })];
    await pull(id);
    expect(await proposals()).toHaveLength(1);
  });
  it("Zugangsdaten abgelehnt: Hinweis an Admins einmal, danach wieder gut", async () => {
    const id = await connect();
    remote.status = 403;
    const now = new Date();
    await pull(id, now); await pull(id, new Date(now.getTime() + DAY));
    expect(await row(id)).toMatchObject({ lastError: "reauth", nextSyncAt: new Date(now.getTime() + 2 * DAY) });
    const mails = await db.select().from(s.notifications).where(eq(s.notifications.kind, "connection_failed"));
    expect(mails.map((m) => m.payload)).toEqual([{ name: "Verband", error: "reauth" }]);
    remote.status = 200; remote.games.t1 = [rg("a")];
    await pull(id);
    expect(await row(id)).toMatchObject({ lastError: null, failingSince: null, notifiedAt: null });
  });
  it("neue Zugangsdaten während eines Abrufs: die alte Antwort zählt nicht", async () => {
    const id = await connect();
    let free = () => {};
    const asked = new Promise<void>((r) => { remote.onCall = r; });
    remote.hold = new Promise<void>((r) => { free = r; });
    remote.status = 403;
    const running = pull(id);
    await asked;
    await send(admin, "patch", `/club/connections/${id}`, { credentials: { apiKey: KEY } }).expect(200);
    free();
    await running;
    expect(await row(id)).toMatchObject({ lastError: null });
    expect((await row(id)).nextSyncAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await db.select().from(s.notifications).where(eq(s.notifications.kind, "connection_failed"))).toEqual([]);
  });
  it("abgelehnt, dann von Hand erledigt und gelöscht: kommt nicht als neu zurück", async () => {
    const { id, game } = await taken();
    remote.games.t1 = [rg("a", { location: "Halle D" })];
    await pull(id);
    await send(coach, "post", "/game-proposals/dismiss", { items: (await proposals()).map(ref) }).expect(200);
    await send(coach, "patch", `/events/${game.eventId}`, { location: "Halle E" }).expect(200);
    remote.games.t1 = [rg("a", { location: "Halle E" })];
    await pull(id);
    expect(await proposals()).toEqual([]);
    await db.delete(s.events).where(eq(s.events.id, game.eventId));
    await pull(id);
    expect(await proposals()).toEqual([]);
  });
  it("Störung: Wartezeit des Anbieters gilt, Hinweis erst nach drei Tagen, Bekanntes bleibt", async () => {
    const { id } = await taken();
    const now = new Date();
    remote.status = 429; remote.headers = { "retry-after": "7200" };
    await pull(id, now);
    expect(await row(id)).toMatchObject({ lastError: "unavailable", nextSyncAt: new Date(now.getTime() + 2 * HOUR) });
    remote.status = 200;
    for (const raw of ["<html>", JSON.stringify([{ id: 1 }]), "[]"]) {
      remote.raw = raw;
      await pull(id, now);
      expect(await row(id)).toMatchObject({ lastError: "unavailable", nextSyncAt: new Date(now.getTime() + HOUR) });
    }
    expect(await proposals()).toEqual([]);
    const failed = () => db.select().from(s.notifications).where(eq(s.notifications.kind, "connection_failed"));
    expect(await failed()).toEqual([]);
    await pull(id, new Date(now.getTime() + CONNECTION_NOTIFY_AFTER_MS));
    expect(await failed()).toHaveLength(1);
  });
  it("Lauf holt nur fällige und erlaubte Verbindungen", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a")];
    expect(await sync.sweep()).toBe(1);
    expect(await sync.sweep()).toBe(0);
    await db.update(s.connections).set({ nextSyncAt: new Date() }).where(eq(s.connections.id, id));
    await send(admin, "put", "/club/modules/connections", { enabled: false }).expect(200);
    remote.calls = [];
    expect(await sync.sweep(new Date(Date.now() + 1000))).toBe(0);
    expect(remote.calls).toEqual([]);
    await send(admin, "put", "/club/modules/connections", { enabled: true }).expect(200);
  });
  it("Zwei gleichzeitige Läufe holen einmal", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a")];
    const now = new Date();
    expect((await Promise.all([sync.sync(id, now), sync.sync(id, now)])).filter(Boolean)).toHaveLength(1);
  });
});

describe("Übernehmen", () => {
  it("mehrere neue Spiele: Termin, Wettbewerb, Ergebnis und eine Nachricht", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a"), rg("b", { startsAt: at(40), opponent: "ERC Süd", home: false, location: null }), rg("c", { startsAt: at(-20), opponent: "SC Alt", status: "final", score: { goalsFor: 4, goalsAgainst: 2, overtime: null } })];
    await pull(id);
    await parent.get(`/teams/${ids.u11}/game-proposals`).expect(403);
    const open = await proposals();
    await send(parent, "post", "/game-proposals/apply", { items: [{ ...ref(open[0]!), action: "create" }] }).expect(404);
    expect((await apply(open.map((p) => ({ ...ref(p), action: "create" }))).expect(200)).body).toEqual({ applied: 3, skipped: [] });
    expect((await games()).map((g) => [g.opponent, g.location, g.competition.name, g.status, g.score?.goalsFor ?? null])).toEqual([
      ["SC Alt", "Eishalle", "Landesliga", "final", 4], ["EV Nordstadt", "Eishalle", "Landesliga", "scheduled", null], ["ERC Süd", "Auswärts bei ERC Süd", "Landesliga", "scheduled", null],
    ]);
    const mails = (await db.select().from(s.notifications)).filter((n) => n.channel === "email");
    expect(new Set(mails.map((m) => m.userId)).size).toBe(mails.length);
    expect(mails[0]).toMatchObject({ kind: "event_created", payload: { count: 2 } });
    // Zweimal tippen ergibt kein zweites Spiel.
    await apply([{ ...ref(open[0]!), action: "create" }]).expect(409);
    await pull(id);
    expect(await proposals()).toEqual([]);
  });
  it("gleichzeitig getippt: ein Spiel", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a")];
    await pull(id);
    const [p] = await proposals();
    const codes = (await Promise.all([1, 2].map(() => apply([{ ...ref(p!), action: "create" }])))).map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
    expect(await games()).toHaveLength(1);
  });
  it("offene Uhrzeit braucht eine Eingabe und bleibt danach ruhig", async () => {
    const id = await connect();
    const day = at(30).slice(0, 10);
    remote.games.t1 = [rg("a", { startsAt: `${day}T00:00:00.000Z`, timeConfirmed: false })];
    await pull(id);
    const [p] = await proposals();
    await apply([{ ...ref(p!), action: "create" }]).expect(400);
    await apply([{ ...ref(p!), action: "create", time: "18:30" }]).expect(200);
    const g = (await games())[0]!;
    expect(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", timeStyle: "short" }).format(new Date(g.startsAt))).toBe("18:30");
    await pull(id);
    expect(await proposals()).toEqual([]);
    remote.games.t1 = [rg("a", { startsAt: `${day}T12:00:00.000Z` })];
    await pull(id);
    expect((await proposals())[0]).toMatchObject({ kind: "changed", changes: [{ field: "time", manual: false }] });
  });
  it("ähnliches Spiel: verknüpfen oder bewusst als eigenes anlegen", async () => {
    const [e] = await db.insert(s.events).values({ teamId: ids.u11, type: "game", startsAt: new Date(at(30, 14)), endsAt: new Date(at(30, 16)), location: "Eishalle" }).returning();
    const own = (await send(coach, "post", `/events/${e!.id}/games`, { opponent: "Nordstadt", home: true }).expect(201)).body;
    const id = await connect();
    remote.games.t1 = [rg("a"), rg("b", { startsAt: at(30, 18), opponent: "Ganz anders" })];
    await pull(id);
    const open = await proposals();
    expect(open.map((p) => p.candidates.map((c) => c.gameId))).toEqual([[own.id], [own.id]]);
    await apply([{ ...ref(open[0]!), action: "create" }]).expect(409);
    await apply([{ ...ref(open[0]!), action: "link", gameId: own.id }]).expect(200);
    // Danach kommt der Unterschied als gewöhnliche Änderung, und das Spiel ist kein Treffer mehr.
    const next = await proposals();
    expect(next.map((p) => [p.kind, p.changes.map((c) => c.field), p.candidates.length])).toEqual([["changed", ["time", "opponent", "competition"], 0], ["new", [], 0]]);
    await apply([{ ...ref(next[1]!), action: "link", gameId: own.id }]).expect(409);
    await apply([{ ...ref(next[1]!), action: "create", separate: true }]).expect(200);
    expect(await games()).toHaveLength(2);
  });
  it("geänderte Zeit und Ort: Dauer bleibt, Handarbeit ist markiert, nicht Gewähltes bleibt stehen", async () => {
    const { id, game } = await taken();
    await send(coach, "patch", `/events/${game.eventId}`, { location: "Außenplatz", endsAt: at(30, 19) }).expect(200);
    await db.delete(s.notifications);
    remote.games.t1 = [rg("a", { startsAt: at(31, 17), location: "Halle 2" })];
    await pull(id);
    const [p] = await proposals();
    expect(p!.changes).toEqual([{ field: "time", manual: false }, { field: "location", manual: true }]);
    await apply([{ ...ref(p!), action: "update", fields: ["opponent"] }]).expect(409);
    await apply([{ ...ref(p!), action: "update", fields: ["time"] }]).expect(200);
    const [e] = await db.select().from(s.events).where(eq(s.events.id, game.eventId));
    expect(e).toMatchObject({ startsAt: new Date(at(31, 17)), endsAt: new Date(at(31, 20)), location: "Außenplatz" });
    expect((await db.select().from(s.notifications))[0]).toMatchObject({ kind: "event_updated", payload: { changes: ["time"] } });
    await pull(id);
    expect(await proposals()).toEqual([]);
  });
  it("mehrere Änderungen: je Person eine Sammelnachricht", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a"), rg("b", { startsAt: at(45), opponent: "ERC Süd" })];
    await pull(id);
    await apply((await proposals()).map((p) => ({ ...ref(p), action: "create" }))).expect(200);
    await db.delete(s.notifications);
    remote.games.t1 = remote.games.t1!.map((g) => ({ ...g, location: "Halle 2" }));
    await pull(id);
    await apply((await proposals()).map((p) => ({ ...ref(p), action: "update", fields: ["location"] }))).expect(200);
    const rows = await db.select().from(s.notifications);
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => `${r.userId}|${r.channel}`)).size).toBe(rows.length);
    expect(rows.every((r) => r.kind === "event_updated" && (r.payload as { count: number }).count === 2)).toBe(true);
    for (const l of ["de", "en"] as const) {
      const mail = renderMail("event_updated", rows[0]!.payload as MailPayload, "https://verein.example", l);
      expect(mail.subject).toContain("2");
      expect(mail.body.match(/^- .*Halle 2 \((vorher|before) Eishalle/gm)).toHaveLength(2);
    }
  });

  it("CSV-Spielplan erkennt ein übernommenes Spiel ohne Spielnummer und legt es nicht doppelt an", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a")];
    await pull(id);
    await apply((await proposals()).map((p) => ({ ...ref(p), action: "create" }))).expect(200);
    const before = await games();
    const day = new Date(before[0]!.startsAt).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
    const csv = `datum;uhrzeit;gegner\n${day};12:00;${before[0]!.opponent.toLowerCase()}\n`;
    const r = (await send(coach, "post", `/teams/${ids.u11}/games/import`, { csv, dryRun: false }).expect(201)).body;
    expect(r).toMatchObject({ created: 0, exists: 1 });
    expect(await games()).toHaveLength(before.length);
  });
  it("Ergebnis füllt nur Leeres, abgesagt und gelöscht bleiben Sache des Trainerstabs", async () => {
    const { id, game } = await taken(rg("a", { startsAt: at(-3) }));
    const final = rg("a", { startsAt: at(-3), status: "final", score: { goalsFor: 2, goalsAgainst: 3, overtime: "so" } });
    remote.games.t1 = [final];
    await pull(id);
    const [p] = await proposals();
    await apply([{ ...ref(p!), action: "update", fields: ["result"] }]).expect(200);
    expect((await games())[0]).toMatchObject({ status: "final", score: { goalsFor: 2, goalsAgainst: 3, overtime: "so", source: "manual" } });
    remote.games.t1 = [{ ...final, score: { goalsFor: 9, goalsAgainst: 3, overtime: null } }];
    await pull(id);
    expect(await proposals()).toEqual([]);
    // Hier gelöscht: kommt nicht von selbst wieder.
    await send(coach, "delete", `/games/${game.id}`).expect(204);
    await pull(id);
    expect(await proposals()).toEqual([]);
  });
  it("beim Verband abgesagt oder verschwunden: nur ein Hinweis, ablehnen hält", async () => {
    const id = await connect();
    remote.games.t1 = [rg("a"), rg("b", { startsAt: at(45), opponent: "ERC Süd" }), rg("c", { startsAt: at(60), opponent: "SC West" })];
    await pull(id);
    await apply((await proposals()).map((p) => ({ ...ref(p), action: "create" }))).expect(200);
    const all = remote.games.t1!;
    remote.games.t1 = [{ ...all[0]!, status: "cancelled" }, all[2]!];
    await pull(id);
    const open = await proposals();
    expect(open.map((p) => p.kind)).toEqual(["cancelled", "missing"]);
    await apply([{ ...ref(open[0]!), action: "update", fields: ["time"] }]).expect(409);
    await send(coach, "post", "/game-proposals/dismiss", { items: open.map(ref) }).expect(200);
    await pull(id);
    expect(await proposals()).toEqual([]);
    // Wieder da und wieder weg: neuer Hinweis.
    remote.games.t1 = all; await pull(id);
    remote.games.t1 = [all[0]!, all[2]!]; await pull(id);
    expect((await proposals()).map((p) => p.kind)).toEqual(["missing"]);
    expect((await games()).every((g) => !g.eventCancelled)).toBe(true);
  });
  it("Turnier: nur der Anwurf dieses Spiels, außerhalb des Turniers eine Meldung", async () => {
    const [e] = await db.insert(s.events).values({ teamId: ids.u11, type: "tournament", startsAt: new Date(at(30, 8)), endsAt: new Date(at(30, 18)), location: "Eishalle" }).returning();
    const g = (await send(coach, "post", `/events/${e!.id}/games`, { opponent: "EV Nordstadt", home: null, startsAt: at(30, 9) }).expect(201)).body;
    const id = await connect();
    remote.games.t1 = [rg("a", { startsAt: at(30, 11), home: null, location: "Halle 2", competition: null })];
    await pull(id);
    await apply([{ ...ref((await proposals())[0]!), action: "link", gameId: g.id }]).expect(200);
    const [p] = await proposals();
    expect(p!.changes.map((c) => c.field)).toEqual(["time"]);
    await apply([{ ...ref(p!), action: "update", fields: ["time"] }]).expect(200);
    expect((await db.select().from(s.games).where(eq(s.games.id, g.id)))[0]!.startsAt).toEqual(new Date(at(30, 11)));
    expect((await db.select().from(s.events).where(eq(s.events.id, e!.id)))[0]!.startsAt).toEqual(new Date(at(30, 8)));
    remote.games.t1 = [rg("a", { startsAt: at(30, 20), home: null, competition: null })];
    await pull(id);
    const [late] = await proposals();
    expect((await apply([{ ...ref(late!), action: "update", fields: ["time"] }]).expect(400)).body.details).toEqual(["Der Anwurf muss im Zeitraum des Turniers liegen"]);
  });
  it("belegte Halle: warnen, einzeln trotzdem übernehmen, in der Liste überspringen", async () => {
    const [club] = await db.select({ id: s.teams.clubId }).from(s.teams).where(eq(s.teams.id, ids.u11));
    await send(admin, "put", "/club/modules/venues", { enabled: true });
    const [v] = await db.insert(s.venues).values({ clubId: club!.id, name: "Anschluss-Arena" }).returning();
    await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt: new Date(at(30, 15)), endsAt: new Date(at(30, 17)), location: "Anschluss-Arena", venueId: v!.id });
    const id = await connect();
    remote.games.t1 = [rg("a", { location: "anschluss-arena" }), rg("b", { startsAt: at(45), opponent: "ERC Süd" })];
    await pull(id);
    const items = (await proposals()).map((p) => ({ ...ref(p), action: "create" }));
    expect((await apply(items).expect(200)).body).toMatchObject({ applied: 1, skipped: [{ id: items[0]!.id, message: "Die Halle ist zu dieser Zeit schon belegt" }] });
    expect((await apply([items[0]!]).expect(409)).body.code).toBe("VENUE_WARNING");
    await apply([items[0]!], { allowConflict: true }).expect(200);
    const logs = await db.select({ subject: s.auditLog.subject }).from(s.auditLog);
    expect(logs.some((x) => JSON.stringify(x.subject).includes('"venueConflicts":1'))).toBe(true);
    expect(await db.select().from(s.events).where(and(eq(s.events.venueId, v!.id), eq(s.events.type, "game")))).toHaveLength(1);
  });
  it("zwei eigene Teams gegeneinander: jedes hat seinen Vorschlag; Zuordnung weg, Vorschlag weg", async () => {
    const [second] = await db.select({ id: s.teams.id }).from(s.teams).where(eq(s.teams.clubId, ids.clubId)).then((r) => r.filter((t) => t.id !== ids.u11));
    const id = await connect([link(ids.u11), link(second!.id, "t2")]);
    remote.games = { t1: [rg("derby", { opponent: "Dummy 2" })], t2: [rg("derby", { opponent: "Dummy U11", home: false })] };
    await pull(id);
    expect((await admin.get("/club/connections").expect(200)).body.connections[0].openProposals).toBe(2);
    expect(await proposals()).toHaveLength(1);
    const other = (await admin.get(`/teams/${second!.id}/game-proposals`).expect(200)).body.proposals as Proposal[];
    await send(admin, "post", "/game-proposals/apply", { items: [...(await proposals()), ...other].map((p) => ({ ...ref(p), action: "create" })) }).expect(400);
    await send(admin, "put", `/club/connections/${id}/team-links`, { links: [link(ids.u11)] }).expect(200);
    expect((await admin.get("/club/connections").expect(200)).body.connections[0].openProposals).toBe(1);
  });
});

describe("Sicherheit", () => {
  it("keine Weiterleitung, keine riesige Antwort, kein Inhalt in der Meldung", async () => {
    for (const path of ["/umleitung", "/gross", "/games?key=geheim"]) {
      const e = await getJson(new URL(path, base), {}, z.array(z.string())).catch((x: Error) => x) as Error;
      expect(e.constructor.name).toBe(path.startsWith("/games") ? "CloudAuthError" : "CloudUnavailableError");
      expect(e.message).not.toMatch(/geheim|falscher/);
    }
  });
  it("Testadresse in Produktion verboten; ohne Anbieter nicht schaltbar", async () => {
    expect(() => loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "production", WEB_URL: "https://v.example", SMTP_URL: "smtps://m.example", CONNECTION_TEST_URL: base })).toThrow(/CONNECTION_TEST_URL/);
    const { module } = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" }));
    const { ModulesController } = await import("./modules");
    const mod = await Test.createTestingModule({ imports: [module] }).compile();
    const list = await mod.get(ModulesController).list({ actor: { clubId: "x", userId: "x", modules: new Set(), clubRoles: [], staff: [], groupIds: [], parentLinks: [], groupGrants: [] }, user: {} });
    expect(list.modules.find((m: { id: string }) => m.id === "connections")!.state).toBe("planned");
    await mod.close();
  });
});
