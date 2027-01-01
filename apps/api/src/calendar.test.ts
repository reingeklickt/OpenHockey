import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";
import { buildFeed, purgeIdleFeeds } from "./calendar-feed";
import { FEED_FETCH_LIMIT } from "./calendar.controller";
import { hashToken } from "./secret-token";

const DB = "openhockey_m6_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
const DAY = 24 * 3600_000;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
/** Abruf wie eine Kalender-App: ohne Cookie, Pfad ohne /api (das Präfix entfernt der Next-Rewrite). */
const fetchFeed = (url: string, headers: Record<string, string> = {}) => {
  const path = new globalThis.URL(url).pathname.replace(/^\/api/, "");
  const r = request(app.getHttpServer()).get(path);
  for (const [k, v] of Object.entries(headers)) r.set(k, v);
  return r;
};
const ics = (res: request.Response) => res.text ?? "";

async function mkEvent(teamId: string, startsAt: Date, opts: { status?: "planned" | "cancelled"; location?: string; note?: string } = {}) {
  const [e] = await db.insert(s.events).values({
    teamId, type: "training", startsAt, endsAt: new Date(startsAt.getTime() + 90 * 60_000), location: opts.location ?? "Halle M6",
    note: opts.note ?? null, status: opts.status ?? "planned",
  }).returning();
  return e!.id;
}
async function setEnabled(enabled: boolean) {
  await db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "calendar_feed", enabled })
    .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled } });
}

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test"} as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth);
  await app.init();
});
afterAll(() => app?.close());

describe("Kalender-Abo: Vereinsschalter und Link", () => {
  it("Standard aus: kein Link; nur Admin schaltet ein", async () => {
    const parent = await login("eltern1@dummy.test");
    expect((await parent.get("/me/calendar-feed").expect(200)).body).toMatchObject({ enabled: false, exists: false, canEditClub: false });
    await send(parent, "post", "/me/calendar-feed").expect(409);
    await send(parent, "put", "/club/modules/calendar_feed", { enabled: true }).expect(403);
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", "/club/modules/calendar_feed", { enabled: true }).expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/calendar_feed", { enabled: "ja" }).expect(400);
    expect((await send(admin, "put", "/club/modules/calendar_feed", { enabled: true }).expect(200)).body).toEqual({ id: "calendar_feed", enabled: true });
    expect((await admin.get("/me/calendar-feed").expect(200)).body).toMatchObject({ enabled: true, canEditClub: true });
    // Fremder Verein bleibt aus.
    const other = await db.select().from(s.clubModules).where(eq(s.clubModules.clubId, ids.otherClubId));
    expect(other.find((m) => m.moduleId === "calendar_feed")?.enabled ?? false).toBe(false);
  });

  it("Link wird einmal gezeigt, in der DB liegt nur der Hash; GET zeigt nie den Token", async () => {
    const parent = await login("eltern1@dummy.test");
    const res = (await send(parent, "post", "/me/calendar-feed").expect(201)).body;
    expect(res.url).toMatch(/^http:\/\/localhost:3000\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    expect(res.webcalUrl).toBe(res.url.replace("http://", "webcal://"));
    expect(res.replaced).toBe(false);
    const token = res.url.match(/calendar\/(.+)\.ics$/)[1];
    const [row] = await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, await userId("eltern1@dummy.test")));
    expect(row!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const info = (await parent.get("/me/calendar-feed").expect(200)).body;
    expect(info).toMatchObject({ exists: true, lastFetchedAt: null });
    expect(JSON.stringify(info)).not.toContain(token);
  });
});

describe("Kalender-Abo: Inhalt", () => {
  let url: string;
  let planned: string;
  let cancelled: string;
  beforeAll(async () => {
    const now = Date.now();
    planned = await mkEvent(ids.u11, new Date(now + 3 * DAY), { location: "Halle Nord, Eingang B; hinten", note: "Treffpunkt 17:30, Schläger mitbringen. Bitte pünktlich sein, wir fahren gemeinsam los und warten nicht." });
    cancelled = await mkEvent(ids.u11, new Date(now + 5 * DAY), { status: "cancelled" });
    const parent = await login("eltern1@dummy.test");
    url = (await send(parent, "post", "/me/calendar-feed").expect(201)).body.url;
  });

  it("gültiges ICS mit UTC-Zeiten, TTL, Link zur Terminseite; Abgesagt als CANCELLED", async () => {
    const res = await fetchFeed(url).expect(200);
    expect(res.headers["content-type"]).toMatch(/^text\/calendar/);
    const body = ics(res);
    expect(body).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(body).toContain("X-WR-CALNAME:OpenHockey – EC Dummy Eisbären");
    expect(body).toContain("X-PUBLISHED-TTL:PT1H");
    expect(body).toContain(`UID:${planned}@openhockey`);
    expect(body).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    expect(body).not.toContain("TZID");
    expect(body).toContain("SUMMARY:Training U11 A");
    expect(body).toContain("LOCATION:Halle Nord\\, Eingang B\\; hinten");
    const unfolded = body.replace(/\r\n /g, "");
    expect(unfolded).toContain(`http://localhost:3000/events/${planned}?club=${ids.clubId}`);
    expect(unfolded).toContain("Treffpunkt 17:30");
    expect(body.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    const block = unfolded.split("BEGIN:VEVENT").find((b) => b.includes(cancelled))!;
    expect(block).toContain("STATUS:CANCELLED");
    expect(block).toContain("SUMMARY:Abgesagt: Training U11 A");
  });

  it("keine Kindernamen, keine Zusagen", async () => {
    const body = ics(await fetchFeed(url).expect(200));
    const kids = await db.select({ f: s.players.firstName, l: s.players.lastName }).from(s.players);
    for (const k of kids) expect(body).not.toContain(k.f);
    for (const l of new Set(kids.map((k) => k.l))) expect(body).not.toContain(l);
    expect(body).not.toMatch(/ATTENDEE|Zusage/);
  });

  it("nur Teams des eigenen Kindes (U11), nicht U13", async () => {
    const u13 = await mkEvent(ids.u13, new Date(Date.now() + 4 * DAY));
    const body = ics(await fetchFeed(url).expect(200));
    expect(body).toContain(planned);
    expect(body).not.toContain(u13);
  });

  it("Zeitfenster: vor 29 Tagen ja, vor 31 Tagen und in 13 Monaten nein", async () => {
    const recent = await mkEvent(ids.u11, new Date(Date.now() - 29 * DAY));
    const old = await mkEvent(ids.u11, new Date(Date.now() - 31 * DAY));
    const far = await mkEvent(ids.u11, new Date(Date.now() + 395 * DAY));
    const body = ics(await fetchFeed(url).expect(200));
    expect(body).toContain(recent);
    expect(body).not.toContain(old);
    expect(body).not.toContain(far);
  });

  it("ETag: gleicher Inhalt 304, nach Terminänderung wieder 200", async () => {
    const first = await fetchFeed(url).expect(200);
    const etag = first.headers.etag as string;
    expect(first.headers["cache-control"]).toBe("private, max-age=900");
    await fetchFeed(url, { "If-None-Match": etag }).expect(304);
    await db.update(s.events).set({ location: "Andere Halle", updatedAt: new Date() }).where(eq(s.events.id, planned));
    const again = await fetchFeed(url, { "If-None-Match": etag }).expect(200);
    expect(again.headers.etag).not.toBe(etag);
  });

  it("last_fetched_at höchstens einmal je Stunde", async () => {
    const uid = await userId("eltern1@dummy.test");
    const stamp = async () => (await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid)))[0]!.lastFetchedAt!;
    const t1 = await stamp();
    expect(t1).toBeInstanceOf(Date);
    await fetchFeed(url).expect(200);
    expect((await stamp()).getTime()).toBe(t1.getTime());
    await db.update(s.calendarFeeds).set({ lastFetchedAt: new Date(Date.now() - 2 * 3600_000) }).where(eq(s.calendarFeeds.userId, uid));
    await fetchFeed(url).expect(200);
    expect((await stamp()).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("Kalender-Abo: Widerruf, Rechte, Mandanten", () => {
  it("Neu erzeugen: alter Link 404, neuer 200; Widerrufen: 404", async () => {
    const parent = await login("eltern2@dummy.test");
    const a = (await send(parent, "post", "/me/calendar-feed").expect(201)).body.url;
    const b = (await send(parent, "post", "/me/calendar-feed").expect(201)).body;
    expect(b.replaced).toBe(true);
    await fetchFeed(a).expect(404);
    await fetchFeed(b.url).expect(200);
    await send(parent, "delete", "/me/calendar-feed").expect(204);
    await fetchFeed(b.url).expect(404);
    expect((await parent.get("/me/calendar-feed").expect(200)).body.exists).toBe(false);
  });

  it("gleiche leere 404 für unbekannt, falsches Format, ohne .ics und abgeschalteten Verein", async () => {
    const parent = await login("eltern3@dummy.test");
    const url = (await send(parent, "post", "/me/calendar-feed").expect(201)).body.url as string;
    const variants = [
      url.replace(/[A-Za-z0-9_-]{43}\.ics$/, `${"A".repeat(43)}.ics`),
      url.replace(/\.ics$/, "x.ics"),
      url.replace(/\.ics$/, ""),
    ];
    for (const v of variants) {
      const r = await fetchFeed(v).expect(404);
      expect(r.text ?? "").toBe("");
    }
    await setEnabled(false);
    expect((await fetchFeed(url).expect(404)).text ?? "").toBe("");
    // Wieder einschalten: der alte Link gilt wieder (Abschalten zerstört keine Abos).
    await setEnabled(true);
    await fetchFeed(url).expect(200);
  });

  it("Rechte beim Abruf: Kind über der Altersgrenze nicht mehr, Verknüpfung weg → Abo gelöscht", async () => {
    const parent = await login("eltern4@dummy.test");
    const url = (await send(parent, "post", "/me/calendar-feed").expect(201)).body.url as string;
    const ev = await mkEvent(ids.u11, new Date(Date.now() + 6 * DAY));
    expect(ics(await fetchFeed(url).expect(200))).toContain(ev);
    // Altersgrenze 9: alle U11-Kinder (Jahrgang 2016) sind darüber, Eltern handeln nicht mehr für sie.
    await db.update(s.clubSettings).set({ parentProxyAgeLimit: 9 }).where(eq(s.clubSettings.clubId, ids.clubId));
    expect(ics(await fetchFeed(url).expect(200))).not.toContain(ev);
    await db.update(s.clubSettings).set({ parentProxyAgeLimit: 16 }).where(eq(s.clubSettings.clubId, ids.clubId));
    const uid = await userId("eltern4@dummy.test");
    await db.delete(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, uid));
    await fetchFeed(url).expect(404);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid))).toHaveLength(0);
  });

  it("Mandanten: Link aus Verein A zeigt nie Termine aus Verein B, auch bei Konto in beiden", async () => {
    const [season] = await db.insert(s.seasons).values({ clubId: ids.otherClubId, name: "2026/27", startDate: "2026-08-01", endDate: "2027-07-31" }).returning();
    const [team] = await db.insert(s.teams).values({ clubId: ids.otherClubId, seasonId: season!.id, name: "Fremd U11", ageGroup: "U11" }).returning();
    const foreign = await mkEvent(team!.id, new Date(Date.now() + 2 * DAY));
    const uid = await userId("eltern5@dummy.test");
    await db.insert(s.clubRoles).values({ userId: uid, clubId: ids.otherClubId, role: "admin" });
    const parent = await login("eltern5@dummy.test");
    const url = (await send(parent, "post", "/me/calendar-feed").set("X-Club-Id", ids.clubId).expect(201)).body.url as string;
    const body = ics(await fetchFeed(url).expect(200));
    expect(body).not.toContain(foreign);
    expect(body).not.toContain("Fremd U11");
    // Im Fremdverein ist das Abo nicht freigegeben.
    await send(parent, "post", "/me/calendar-feed").set("X-Club-Id", ids.otherClubId).expect(409);
  });

  it(`Ratenbegrenzung je Link: ${FEED_FETCH_LIMIT + 1}. Abruf in der Stunde 429, anderer Link frei`, async () => {
    const p6 = await login("eltern6@dummy.test");
    const p7 = await login("eltern7@dummy.test");
    const a = (await send(p6, "post", "/me/calendar-feed").expect(201)).body.url as string;
    const b = (await send(p7, "post", "/me/calendar-feed").expect(201)).body.url as string;
    for (let i = 0; i < FEED_FETCH_LIMIT; i++) await fetchFeed(a).expect(200);
    await fetchFeed(a).expect(429);
    await fetchFeed(b).expect(200);
    // Die Passwortgrenze (5 in 15 min) gilt nicht für Abrufe: b hatte gerade erst einen.
  });
});

describe("Kalender-Abo: Datenschutz", () => {
  it("Auskunft enthält das Abo ohne Token; Konto löschen entfernt es", async () => {
    const parent = await login("eltern8@dummy.test");
    const url = (await send(parent, "post", "/me/calendar-feed").expect(201)).body.url as string;
    const token = url.match(/calendar\/(.+)\.ics$/)![1]!;
    const exp = await parent.get("/me/export").expect(200);
    const data = JSON.parse(exp.text);
    expect(data.calendarFeeds).toEqual([expect.objectContaining({ club: "EC Dummy Eisbären", lastFetchedAt: null })]);
    expect(exp.text).not.toContain(token);
    expect(exp.text).not.toContain(hashToken(token));
    await send(parent, "post", "/me/delete", { password: "dummy-passwort" }).expect(201);
    await fetchFeed(url).expect(404);
    const uid = (await db.select().from(s.users).where(eq(s.users.email, `deleted+${await idOfDeleted()}@invalid`)))[0]?.id;
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid!))).toHaveLength(0);
  });

  it("Aufräumen: 180 Tage ohne Abruf weg, jüngere bleiben", async () => {
    const p9 = await login("eltern9@dummy.test");
    await send(p9, "post", "/me/calendar-feed").expect(201);
    const uid = await userId("eltern9@dummy.test");
    const now = new Date();
    const old = new Date(now.getTime() - 181 * DAY);
    await db.update(s.calendarFeeds).set({ createdAt: old, lastFetchedAt: new Date(now.getTime() - 179 * DAY) }).where(eq(s.calendarFeeds.userId, uid));
    await purgeIdleFeeds(db, now);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid))).toHaveLength(1);
    await db.update(s.calendarFeeds).set({ lastFetchedAt: old }).where(eq(s.calendarFeeds.userId, uid));
    await purgeIdleFeeds(db, now);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid))).toHaveLength(0);
    // Nie abgerufen: zählt ab dem Anlegen.
    await send(p9, "post", "/me/calendar-feed").expect(201);
    await db.update(s.calendarFeeds).set({ createdAt: old }).where(and(eq(s.calendarFeeds.userId, uid)));
    await purgeIdleFeeds(db, now);
    expect(await db.select().from(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid))).toHaveLength(0);
  });
});

describe("buildFeed (ohne DB)", () => {
  it("Zeilenumbruch in der Notiz wird escaped, nichts außer den Terminfeldern landet im Text", () => {
    const body = buildFeed([{
      id: "00000000-0000-0000-0000-000000000001", type: "game", status: "planned", startsAt: new Date("2027-01-10T09:00:00Z"),
      endsAt: new Date("2027-01-10T11:00:00Z"), location: "Halle", note: "Zeile 1\nZeile 2", updatedAt: new Date("2027-01-01T00:00:00Z"), teamName: "U13 A",
    }], { id: "c1", name: "Verein" }, "https://x.example/");
    expect(body).toContain("SUMMARY:Spiel U13 A");
    expect(body).toContain("DTSTART:20270110T090000Z");
    expect(body.replace(/\r\n /g, "")).toContain("DESCRIPTION:Zeile 1\\nZeile 2\\n\\nZum Termin: https://x.example/events/00000000-0000-0000-0000-000000000001?club=c1");
  });
});

/** Konto eltern8 nach dem Löschen: E-Mail ist durch deleted+<id>@invalid ersetzt. */
async function idOfDeleted() {
  const rows = await db.select({ id: s.users.id, email: s.users.email }).from(s.users);
  return rows.find((r) => r.email.startsWith("deleted+"))!.id;
}
