import "reflect-metadata";
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq, inArray } from "drizzle-orm";
import { createDb, decryptSecret, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { NotificationWorker } from "./notifications";
import { OFFICE_WRITES_MANUAL, type OfficeCalendarSync } from "./office-calendar";
import { anonymizeAccount } from "./privacy.controller";
import { setupApp } from "./setup";
import { OFFICE_CALENDAR } from "./tokens";

const DB = "openhockey_vereinskalender_test";
const URL_ = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000", PW = "dummy-passwort", APP_SECRET = "test-secret-1234567890";
const DOMAIN = "dummy.example", TENANT = "11111111-2222-3333-4444-555555555555";
const HOUR = 3600_000, DAY = 24 * HOUR;
const today = new Date().toISOString().slice(0, 10);
type Which = "google" | "microsoft";

/** Nachbau beider Anbieter: Anmeldung, Erneuern mit Wechsel des Zugangs und je ein einfacher Kalenderdienst. */
const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
/** Inhalt einer Anfrage, so weit die Tests hineinsehen. */
interface Body { id: string; name?: string; summary: string; subject: string; start: { dateTime: string }; singleValueExtendedProperties?: { value: string }[] }
interface Entry { body: Body; gone?: boolean }
const fresh = () => ({
  person: "verein", scope: undefined as string | undefined, offline: true, asked: new Map<string, URLSearchParams>(),
  refresh: "", n: 0, refuse: "", revoked: [] as string[],
  calendars: new Map<string, Map<string, Entry>>(), names: [] as string[],
  calls: [] as { method: string; path: string; body: Body }[],
  /** Antwort für die nächsten Schreibzugriffe; `lost`: ausführen, aber mit 503 antworten. */
  /** Läuft mitten in einem Schreibzugriff. */
  during: null as null | (() => Promise<unknown>),
  fail: null as null | { status: number; body?: unknown; after?: number; headers?: Record<string, string>; lost?: boolean; only?: string },
});
let remote = fresh();
const writes = () => remote.calls.filter((c) => c.method !== "GET");
const entries = () => [...remote.calendars.values()].flatMap((m) => [...m.values()]).filter((e) => !e.gone).map((e) => e.body);
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
let provider: Server, base: string;
let app: INestApplication, db: ReturnType<typeof createDb>["db"], sync: OfficeCalendarSync;
let ids: Awaited<ReturnType<typeof seedDummy>>;

function calendarService(which: Which, method: string, path: string, query: URLSearchParams, body: Body): [number, unknown] {
  const [, kind, calId, sub, evId] = (which === "google" ? path : path.replace(/^\/me/, "")).split("/").map(decodeURIComponent);
  if (kind === "calendars" && !calId) {
    const name = body.summary ?? body.name;
    if (which === "microsoft" && remote.names.includes(name)) return [409, { error: { code: "ErrorFolderExists" } }];
    const id = `kal-${remote.names.push(name)}`;
    remote.calendars.set(id, new Map());
    return [201, { id }];
  }
  if (kind === "calendars") {
    const cal = remote.calendars.get(calId!);
    if (!cal) return [404, {}];
    if (!sub) { if (method === "DELETE") remote.calendars.delete(calId!); return [method === "DELETE" ? 204 : 200, { id: calId }]; }
    if (method === "GET") {
      const id = /ep\/value eq '([^']+)'/.exec(query.get("$filter") ?? "")?.[1];
      return [200, { value: [...cal].filter(([, e]) => e.body.singleValueExtendedProperties?.[0]?.value === id).map(([x]) => ({ id: x })) }];
    }
    if (method === "POST") {
      const id = which === "google" ? body.id : `ms-${randomUUID()}`;
      if (cal.has(id)) return [409, { error: { errors: [{ reason: "duplicate" }] } }];
      cal.set(id, { body });
      return [201, { id }];
    }
    const e = cal.get(evId!);
    if (!e) return [404, {}];
    if (method === "DELETE") { if (e.gone) return [410, {}]; e.gone = true; return [204, null]; }
    cal.set(evId!, { body });
    return [200, { id: evId }];
  }
  for (const cal of remote.calendars.values()) {
    const e = cal.get(calId!);
    if (!e) continue;
    if (method === "DELETE") cal.delete(calId!); else Object.assign(e.body, body);
    return [method === "DELETE" ? 204 : 200, { id: calId }];
  }
  return [404, {}];
}

type Agent = ReturnType<typeof request.agent>;
const send = (a: Agent, method: "post" | "put" | "delete", path: string, body: object = {}, club = ids.clubId) => a[method](path).set("Origin", ORIGIN).set("x-club-id", club).send(body);
async function login(email: string) {
  const a = request.agent(app.getHttpServer());
  await a.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: PW }).expect(200);
  return a;
}
const setModule = (clubId: string, moduleId: string, enabled: boolean) => db.insert(s.clubModules).values({ clubId, moduleId, enabled, changedAt: new Date() })
  .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled } });
async function begin(a: Agent, which: Which, club = ids.clubId) {
  const url = new URL((await send(a, "post", `/club/office/${which}/calendar/connect`, {}, club).expect(200)).body.url);
  const code = `code-${remote.asked.size}`;
  remote.asked.set(code, url.searchParams);
  return { code, state: url.searchParams.get("state")!, url };
}
async function connect(a: Agent, which: Which = "google") {
  const { code, state } = await begin(a, which);
  return send(a, "post", "/club/office/calendar/complete", { code, state });
}
const calendar = async () => (await db.select().from(s.officeCalendars))[0]!;
const mapped = () => db.select().from(s.officeCalendarEvents);
const mails = async () => (await db.select().from(s.notifications).where(eq(s.notifications.kind, "office_calendar_failed"))).map((n) => (n.payload as { error: string }).error);
/** Ein Lauf des Workers zu einem späteren Zeitpunkt. */
let clock = 0;
const later = (ms = 5 * 60_000) => new Date((clock = Math.max(clock, Date.now()) + ms));
const run = async (ms?: number) => sync.sweep(later(ms));
async function addEvent(o: Partial<typeof s.events.$inferInsert> = {}) {
  const startsAt = o.startsAt ?? new Date(Date.now() + 2 * DAY);
  const [e] = await db.insert(s.events).values({ teamId: ids.u11, type: "training", startsAt, endsAt: new Date(startsAt.getTime() + HOUR), location: "Halle 1", note: "Max Mustermann bringt Tee mit", ...o }).returning();
  return e!;
}
const edit = (id: string, set: Partial<typeof s.events.$inferInsert>) => db.update(s.events).set(set).where(eq(s.events.id, id));

beforeAll(async () => {
  provider = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; }).on("end", async () => {
      const url = new URL(req.url!, "http://x"), path = url.pathname;
      const json = (status: number, v: unknown, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }).end(status === 204 ? "" : JSON.stringify(v)); };
      const [, first, second, ...rest] = path.split("/");
      if (first === "api") {
        if (req.headers.authorization !== `Bearer zugang-${remote.refresh}`) return json(401, {});
        const at = `/${rest.join("/")}`, body = raw ? JSON.parse(raw) : undefined, f = remote.fail;
        remote.calls.push({ method: req.method!, path: at, body });
        if (req.method !== "GET") await remote.during?.();
        if (f && req.method !== "GET" && (!f.only || raw.includes(f.only)) && (f.after ?? 0) < 1) {
          if (f.lost) calendarService(second as Which, req.method!, at, url.searchParams, body);
          return json(f.status, f.body ?? {}, f.headers);
        }
        if (f?.after && req.method !== "GET") f.after--;
        return json(...calendarService(second as Which, req.method!, at, url.searchParams, body));
      }
      const issuer = `${base}/${first}/${second}`, at = rest.join("/"), f = new URLSearchParams(raw);
      if (at === ".well-known/openid-configuration") return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, ...(first === "google" ? { revocation_endpoint: `${issuer}/revoke` } : {}), id_token_signing_alg_values_supported: ["RS256"] });
      if (at === "keys") return json(200, { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
      if (at === "revoke") { remote.revoked.push(f.get("token")!); return json(200, {}); }
      if (f.get("grant_type") === "refresh_token") {
        if (remote.refuse) return json(400, { error: remote.refuse });
        if (f.get("refresh_token") !== remote.refresh) return json(400, { error: "invalid_grant" });
        if (first === "microsoft") remote.refresh = `dauer-${++remote.n}`;
        return json(200, { access_token: `zugang-${remote.refresh}`, token_type: "bearer", expires_in: 3600, ...(first === "microsoft" ? { refresh_token: remote.refresh } : {}) });
      }
      const asked = remote.asked.get(f.get("code") ?? "");
      if (!asked) return json(400, { error: "invalid_grant" });
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: issuer, aud: f.get("client_id"), iat: now, exp: now + 600, nonce: asked.get("nonce"), sub: `sub-${remote.person}`, ...(first === "google" ? { hd: second, email: `${remote.person}@${second}` } : { tid: second, oid: `oid-${remote.person}`, preferred_username: `${remote.person}@verein.example` }) };
      const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`;
      remote.refresh = `dauer-${++remote.n}`;
      json(200, { access_token: `zugang-${remote.refresh}`, token_type: "bearer", expires_in: 600, scope: remote.scope ?? asked.get("scope"), ...(remote.offline ? { refresh_token: remote.refresh } : {}), id_token: `${head}.${createSign("RSA-SHA256").update(head).sign(key.privateKey, "base64url")}` });
    });
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const pg = createDb(URL_.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`);
  await pg.pool.end();
  await runMigrations(URL_);
  db = createDb(URL_).db;
  ids = await seedDummy(db);
  const m = appModule(loadConfig({ DATABASE_URL: URL_, APP_SECRET, NODE_ENV: "test", OFFICE_TEST_URL: base }));
  const mod = await Test.createTestingModule({ imports: [m.module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), m.auth, false, [ORIGIN]);
  await app.init();
  sync = app.get(OFFICE_CALENDAR);
  for (const mId of ["office", "office_calendar"]) await setModule(ids.clubId, mId, true);
});
afterAll(async () => { await app?.close(); provider?.close(); });

let admin: Agent;
beforeEach(async () => {
  remote = fresh(); clock = 0;
  await db.delete(s.officeAccounts); await db.delete(s.notifications); await db.delete(s.events);
  admin ??= await login("admin@dummy.test");
  const common = { clientId: "client-1", clientSecret: "geheim", contractOn: today };
  await send(admin, "put", "/club/office/google", { ...common, directory: DOMAIN }).expect(200);
  await send(admin, "put", "/club/office/microsoft", { ...common, directory: TENANT }).expect(200);
});

describe("Verbinden", () => {
  it("fragt dauerhaften Zugriff an, legt den Kalender an und speichert den Zugang verschlüsselt", async () => {
    const g = await begin(admin, "google");
    expect(g.url.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/calendar.app.created");
    expect(g.url.searchParams.get("access_type")).toBe("offline");
    expect(g.url.searchParams.get("prompt")).toContain("consent");
    expect((await begin(admin, "microsoft")).url.searchParams.get("scope")).toBe("openid profile offline_access https://graph.microsoft.com/Calendars.ReadWrite");
    const r = await send(admin, "post", "/club/office/calendar/complete", { code: g.code, state: g.state }).expect(200);
    expect(r.body).toEqual({ name: "Google Workspace", account: `verein@${DOMAIN}` });
    expect(remote.names).toEqual([expect.stringMatching(/^OpenHockey – /)]);
    const c = await calendar();
    expect(c.refreshTokenEnc).not.toContain(remote.refresh);
    expect(decryptSecret(c.refreshTokenEnc, APP_SECRET)).toBe(remote.refresh);
    const list = (await admin.get("/club/office/calendar").set("x-club-id", ids.clubId).expect(200)).body;
    expect(list.providers[0]).toMatchObject({ id: "google", calendar: { account: `verein@${DOMAIN}`, error: null, written: 0 } });
    expect(JSON.stringify(list)).not.toContain(remote.refresh);
    expect((await admin.get("/me/export").expect(200)).body.officeCalendars).toMatchObject([{ provider: "google" }]);
    await send(admin, "post", "/club/office/calendar/complete", { code: g.code, state: g.state }).expect(400); // gilt nur einmal
  });
  it("ohne Kalenderrecht, ohne dauerhaften Zugang oder mit fremdem Konto entsteht nichts", async () => {
    remote.scope = "openid email";
    expect((await connect(admin)).body.message).toContain("nicht erlaubt");
    remote.scope = undefined; remote.offline = false;
    expect((await connect(admin)).status).toBe(400);
    expect(remote.names).toEqual([]);
    expect(await calendar()).toBeUndefined();
  });
  it("nur mit Vereinsrecht, eingeschaltetem Modul und für den Verein, in dem es begann", async () => {
    await send(await login("trainer@dummy.test"), "post", "/club/office/google/calendar/connect").expect(403);
    await setModule(ids.clubId, "office_calendar", false);
    try { await send(admin, "post", "/club/office/google/calendar/connect").expect(404); } finally { await setModule(ids.clubId, "office_calendar", true); }
    // Begonnene Anmeldungen anderer Art oder Personen lassen sich nicht umwidmen.
    const g = await begin(admin, "google");
    await db.update(s.officeStates).set({ purpose: "link" });
    await send(admin, "post", "/club/office/calendar/complete", { code: g.code, state: g.state }).expect(400);
  });
  it("neu verbinden: dasselbe Konto behält den Kalender, ein anderes bekommt einen neuen", async () => {
    await addEvent();
    await connect(admin); await run();
    const before = await calendar();
    await connect(admin);
    expect((await calendar()).id).toBe(before.id);
    expect(await mapped()).toHaveLength(1);
    remote.person = "anderes";
    await connect(admin);
    expect((await calendar()).calendarId).not.toBe(before.calendarId);
    expect(await mapped()).toHaveLength(0);
  });
});

describe.each(["google", "microsoft"] as const)("Abgleich mit %s", (which) => {
  const title = (b: Body) => b.summary ?? b.subject;
  it("schreibt neue, geänderte, abgesagte und gelöschte Termine, sonst nichts", async () => {
    const e = await addEvent();
    await connect(admin, which);
    await run();
    expect(entries().map(title)).toEqual(["Training U11 A"]);
    remote.calls = [];
    await run();
    expect(remote.calls).toEqual([]); // unverändert: keine Anfrage
    await edit(e.id, { location: "Halle 2", startsAt: new Date(e.startsAt.getTime() + HOUR), endsAt: new Date(e.endsAt.getTime() + HOUR) });
    await run();
    expect(writes()).toHaveLength(1);
    expect(JSON.stringify(entries())).toContain("Halle 2");
    await edit(e.id, { status: "cancelled" });
    await run();
    expect(entries().map(title)).toEqual(["Abgesagt: Training U11 A"]);
    await db.delete(s.events).where(eq(s.events.id, e.id));
    await run();
    expect(entries()).toEqual([]);
    expect(await mapped()).toEqual([]);
  });
  it("CRITICAL: keine Notiz, keine Personen, keine Einladungen", async () => {
    await addEvent();
    await connect(admin, which);
    await run();
    const [b] = entries();
    expect(JSON.stringify(remote.calls)).not.toMatch(/Mustermann|attendees|@/);
    expect(Object.keys(b!).sort()).toEqual(which === "google"
      ? ["description", "end", "id", "location", "reminders", "start", "status", "summary", "transparency"]
      : ["body", "end", "isReminderOn", "location", "showAs", "singleValueExtendedProperties", "start", "subject"]);
  });
  it("Antwort geht verloren: der nächste Lauf findet den Eintrag, nichts steht doppelt", async () => {
    await addEvent();
    await connect(admin, which);
    remote.fail = { status: 503, lost: true };
    await run();
    expect(await calendar()).toMatchObject({ lastError: "unavailable", pending: 1 });
    remote.fail = null;
    await run(HOUR);
    expect(entries()).toHaveLength(1);
    expect(await calendar()).toMatchObject({ lastError: null, pending: 0 });
  });
  it("Termin nur noch für eine Teilgruppe verschwindet und kommt danach wieder", async () => {
    const e = await addEvent();
    await connect(admin, which);
    await run();
    await edit(e.id, { nominatedOnly: true });
    await run();
    expect(entries()).toEqual([]);
    await edit(e.id, { nominatedOnly: false });
    await run();
    expect(entries()).toHaveLength(1);
  });
  it("von Hand gelöschter Eintrag entsteht bei der nächsten Änderung neu", async () => {
    const e = await addEvent();
    await connect(admin, which);
    await run();
    for (const m of remote.calendars.values()) m.clear();
    await edit(e.id, { location: "Halle 3" });
    await run();
    expect(entries()).toHaveLength(1);
  });
  it("Kalender beim Anbieter gelöscht: kein stiller Neubau, Hinweis an die Admins, neu verbinden hilft", async () => {
    await addEvent();
    await connect(admin, which);
    await run();
    remote.calendars.clear();
    await run(25 * HOUR); // ohne Änderung fällt es beim täglichen Nachfragen auf
    expect(await calendar()).toMatchObject({ lastError: "gone" });
    expect(remote.calendars.size).toBe(0);
    expect(await mails()).toEqual(["gone"]);
    await run(25 * HOUR);
    expect(await mails()).toHaveLength(1);
    expect((await connect(admin, which)).status).toBe(200);
    await sync.sweep(new Date());
    expect(entries()).toHaveLength(1);
  });
});

describe("Auswahl", () => {
  it("Teilgruppen, Nominierte, andere Vereine und Termine außerhalb des Fensters fehlen; Älteres bleibt stehen", async () => {
    const [sub] = await db.insert(s.teamSubgroups).values({ teamId: ids.u11, clubId: ids.clubId, name: "Torhüter" }).returning();
    await addEvent({ subgroupId: sub!.id }); await addEvent({ nominatedOnly: true });
    const other = await db.select({ id: s.teams.id }).from(s.teams).where(eq(s.teams.clubId, ids.otherClubId));
    if (other[0]) await addEvent({ teamId: other[0].id });
    await addEvent({ startsAt: new Date(Date.now() - 40 * DAY) }); await addEvent({ startsAt: new Date(Date.now() + 400 * DAY) });
    const old = await addEvent({ startsAt: new Date(Date.now() - 10 * DAY) });
    await connect(admin);
    await run();
    expect((await mapped()).map((x) => x.eventId)).toEqual([old.id]);
    remote.calls = [];
    await run(21 * DAY);
    expect(await mapped()).toEqual([]);
    expect(writes()).toEqual([]);
    expect(entries()).toHaveLength(1);
  });
  it("„Jetzt abgleichen“ schreibt die nächsten Termine zuerst, den Rest holt der Worker", async () => {
    for (let i = 1; i <= OFFICE_WRITES_MANUAL + 3; i++) await addEvent({ startsAt: new Date(Date.now() + i * DAY) });
    await connect(admin);
    const r = await send(admin, "post", "/club/office/google/calendar/sync").expect(200);
    expect(r.body.providers[0].calendar).toMatchObject({ written: OFFICE_WRITES_MANUAL, pending: 3 });
    const last = Math.max(...entries().map((b) => Date.parse(b.start.dateTime)));
    expect(last).toBeLessThan(Date.now() + (OFFICE_WRITES_MANUAL + 0.5) * DAY);
    await sync.sweep(new Date());
    expect(entries()).toHaveLength(OFFICE_WRITES_MANUAL + 3);
    await db.update(s.officeCalendars).set({ lockedUntil: new Date(Date.now() + HOUR) });
    await send(admin, "post", "/club/office/google/calendar/sync").expect(409);
  });
});

describe("Störungen", () => {
  it("erneuerter Zugang ist gespeichert, auch wenn danach alles scheitert", async () => {
    await addEvent();
    await connect(admin, "microsoft");
    const first = remote.refresh;
    remote.fail = { status: 500 };
    await run();
    expect(remote.refresh).not.toBe(first);
    expect(decryptSecret((await calendar()).refreshTokenEnc, APP_SECRET)).toBe(remote.refresh);
  });
  it("Zustimmung zurückgezogen: reauth, eine Mail, erst am nächsten Tag wieder", async () => {
    await addEvent();
    await connect(admin);
    remote.refuse = "invalid_grant";
    await run();
    const c = await calendar();
    expect(c.lastError).toBe("reauth");
    expect(Math.round((c.nextSyncAt.getTime() - clock) / 1000)).toBe(DAY / 1000);
    await run(25 * HOUR);
    expect(await mails()).toEqual(["reauth"]);
    const out: { subject: string; text: string }[] = [];
    (app.get(NotificationWorker) as unknown as { send: unknown }).send = async (m: { subject: string; text: string }) => { out.push(m); };
    await app.get(NotificationWorker).runOnce();
    expect(out[0]!.subject).toContain("Vereinskalender gestört");
    expect(out[0]!.text).toContain("/verwaltung/module/office_calendar");
  });
  it.each([
    [{ status: 429, headers: { "retry-after": "7200" } }, 2 * HOUR], [{ status: 503 }, 15 * 60_000],
    [{ status: 403, body: { error: { errors: [{ reason: "rateLimitExceeded" }] } } }, 15 * 60_000],
  ])("Grenze oder Ausfall %j: wartet und meldet sich erst nach drei Tagen", async (fail, wait) => {
    await addEvent(); await addEvent();
    await connect(admin);
    remote.fail = { ...fail, after: 1 };
    await run();
    const c = await calendar();
    expect(c).toMatchObject({ lastError: "unavailable", pending: 1 });
    expect(Math.round((c.nextSyncAt.getTime() - clock) / 1000)).toBe(wait / 1000);
    expect(await mails()).toEqual([]);
    await run(3 * DAY + 60_000);
    expect(await mails()).toEqual(["unavailable"]);
  });
  it("ein abgelehnter Termin hält die anderen nicht auf", async () => {
    await addEvent({ location: "Giftig", startsAt: new Date(Date.now() + DAY) }); await addEvent();
    await connect(admin);
    remote.fail = { status: 400, only: "Giftig" };
    await run();
    expect(entries()).toHaveLength(1);
    expect(await calendar()).toMatchObject({ lastError: null, pending: 1 });
  });
  it("Modul aus: kein Aufruf, der letzte Stand bleibt", async () => {
    await connect(admin); await run();
    await addEvent();
    remote.calls = [];
    await setModule(ids.clubId, "office_calendar", false);
    try { await run(); expect(remote.calls).toEqual([]); } finally { await setModule(ids.clubId, "office_calendar", true); }
    await run();
    expect(entries()).toHaveLength(1);
  });
  it("nie zwei Läufe zugleich, auch nicht nach neuem Verbinden mit demselben Konto; der alte hört auf", async () => {
    await addEvent(); await addEvent();
    await connect(admin, "microsoft");
    const { id } = await calendar(), busy: boolean[] = [];
    remote.during = async () => {
      if (busy.length) return;
      busy.push(await sync.sync(id, { manual: true }));
      await connect(admin, "microsoft");
      busy.push(await sync.sync(id, { manual: true }));
    };
    await run();
    expect(busy).toEqual([false, false]);
    expect(entries().length).toBeLessThanOrEqual(1);
    expect((await calendar()).lockedUntil).toBeNull();
    expect(await sync.sync(id, { manual: true })).toBe(true);
    expect(entries()).toHaveLength(2);
  });
  it("409 auf einen Termin hält die anderen nicht auf", async () => {
    const e = await addEvent({ startsAt: new Date(Date.now() + DAY) });
    await connect(admin, "microsoft"); await run();
    await edit(e.id, { location: "Strittig" }); await addEvent();
    remote.fail = { status: 409, only: "Strittig" };
    await run();
    expect(entries()).toHaveLength(2);
    expect(await calendar()).toMatchObject({ lastError: null, pending: 1 });
  });
  it("Modul mitten im Lauf ausgeschaltet: kein weiterer Termin geht hinaus", async () => {
    await addEvent(); await addEvent();
    await connect(admin);
    remote.during = () => setModule(ids.clubId, "office_calendar", false);
    try { await run(); expect(entries()).toHaveLength(1); } finally { await setModule(ids.clubId, "office_calendar", true); }
  });
  it("getrennt während eines Laufs: hört auf, ohne Störung zu melden", async () => {
    await addEvent(); await addEvent();
    await connect(admin);
    remote.during = () => db.delete(s.officeCalendars);
    await run();
    expect(writes().filter((c) => c.path.endsWith("/events"))).toHaveLength(1);
    expect([await calendar(), await mails()]).toEqual([undefined, []]);
  });
  it("neu verbunden während eines Laufs: das alte Ergebnis zählt nicht", async () => {
    await addEvent();
    await connect(admin);
    remote.fail = { status: 500 };
    remote.during = () => db.update(s.officeCalendars).set({ refreshTokenEnc: "neuer-zugang" });
    await run();
    expect(await calendar()).toMatchObject({ lastError: null });
  });
});

describe("Trennen", () => {
  it("behält oder löscht den Kalender und gibt den Zugang zurück", async () => {
    await addEvent();
    await connect(admin); await run();
    const token = remote.refresh;
    await send(admin, "delete", "/club/office/google/calendar").expect(400); // ohne Entscheidung nicht
    await send(admin, "delete", "/club/office/google/calendar", { keepEvents: true }).expect(200);
    expect(entries()).toHaveLength(1);
    expect(remote.revoked).toEqual([token]);
    expect([await calendar(), await mapped()]).toEqual([undefined, []]);
    await connect(admin);
    await send(admin, "delete", "/club/office/google/calendar", { keepEvents: false }).expect(200);
    expect(remote.calendars.size).toBe(1);
  });
  it("löschen gelingt beim Anbieter nicht: bleibt verbunden und sagt es", async () => {
    await connect(admin);
    remote.fail = { status: 503 };
    await send(admin, "delete", "/club/office/google/calendar", { keepEvents: false }).expect(424);
    expect(await calendar()).toBeDefined();
    remote.fail = null;
    await connect(admin, "microsoft");
    const old = remote.refresh;
    remote.fail = { status: 503 };
    await send(admin, "delete", "/club/office/microsoft/calendar", { keepEvents: false }).expect(424);
    expect(remote.refresh).not.toBe(old);
    const [ms] = await db.select().from(s.officeCalendars).where(eq(s.officeCalendars.provider, "microsoft"));
    expect(decryptSecret(ms!.refreshTokenEnc, APP_SECRET)).toBe(remote.refresh);
    await send(admin, "delete", "/club/office/google/calendar", { keepEvents: true }).expect(200);
  });
  it("andere Domain oder entfernter Zugang trennt; ein neues Geheimnis nicht", async () => {
    await connect(admin);
    const put = (o: object) => send(admin, "put", "/club/office/google", { clientId: "client-1", contractOn: today, directory: DOMAIN, ...o }).expect(200);
    expect((await put({ clientSecret: "neu" })).body.providers[0].calendar).toBe(true);
    expect((await put({ directory: "neu.example" })).body.providers[0].calendar).toBe(false);
    expect(await calendar()).toBeUndefined();
  });
  it("Konto der verbindenden Person gelöscht: der Kalender läuft weiter, ohne Bezug zur Person", async () => {
    await connect(admin);
    const uid = (await calendar()).connectedBy!;
    const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, "manager@dummy.test"));
    await db.update(s.officeCalendars).set({ connectedBy: u!.id }).where(inArray(s.officeCalendars.connectedBy, [uid]));
    await db.transaction((tx) => anonymizeAccount(tx, u!.id, new Date()));
    expect((await calendar()).connectedBy).toBeNull();
  });
});
