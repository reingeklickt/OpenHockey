import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { like, and, count, eq, getTableName, inArray, is, isNull } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { CLUB_FILE_TABLES, createDb, exportClubFile, importClubFile, isTestEmail, NOT_IN_FILE, runMigrations, schema as s, seedDummy, seedTestverein, type ClubFile } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { NotificationWorker } from "./notifications";
import { ReminderPlanner } from "./reminders";
import { setupApp } from "./setup";

/** Testverein als Datei: ausgeben aus einer Datenbank, einlesen in eine andere (docs/Testverein-Datei.md). */
const url = (name: string) => (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${name}`);
const SOURCE = "openhockey_club_file_source_test";
const TARGET = "openhockey_club_file_test";
const ORIGIN = "http://localhost:3000";
const PASSWORD = "ein-eigenes-passwort";
const PATH = "/club/test-club-import";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let file: ClubFile;
let sourceCounts: Record<string, number>;
let clubsBefore = 0;

async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password }).expect(200);
  return agent;
}
const clone = () => structuredClone(file);
const set = (f: ClubFile, table: string, column: string, value: any, row = 0) => { const t = f.tables[table]!; t.rows[row]![t.columns.indexOf(column)] = value; };
const total = async () => (await db.select({ n: count() }).from(s.clubs))[0]!.n;

beforeAll(async () => {
  const admin = createDb(url("postgres"));
  for (const name of [SOURCE, TARGET]) {
    await admin.pool.query(`drop database if exists ${name}`);
    await admin.pool.query(`create database ${name}`);
    await runMigrations(url(name));
  }
  await admin.pool.end();
  const source = createDb(url(SOURCE));
  const { clubId } = await seedTestverein(source.db);
  file = JSON.parse(JSON.stringify(await exportClubFile(source.db, clubId)));
  sourceCounts = Object.fromEntries(await Promise.all(CLUB_FILE_TABLES.map(async (t) => [t, Number((await source.pool.query(`select count(*) from ${t}`)).rows[0].count)])));
  await source.pool.end();
  db = createDb(url(TARGET)).db;
  await seedDummy(db);
  clubsBefore = await total();
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: url(TARGET), APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
}, 120_000);
afterAll(() => app?.close());

describe("Testverein als Datei", () => {
  it("kennt jede Tabelle des Schemas: entweder in der Datei oder mit Grund ausgelassen", () => {
    const all = (Object.values(s) as unknown[]).filter((x) => is(x, PgTable)).map((t) => getTableName(t as PgTable)).sort();
    expect([...CLUB_FILE_TABLES, ...Object.keys(NOT_IN_FILE)].sort()).toEqual(all);
  });

  it("enthält alle Zeilen, aber keine Passwörter und keine echten Kennungen", () => {
    for (const t of CLUB_FILE_TABLES) expect(file.tables[t]?.rows.length ?? 0, t).toBe(sourceCounts[t]);
    for (const t of ["attendance", "game_events", "measurements", "poll_votes", "survey_answers", "measures"]) expect(sourceCounts[t], t).toBeGreaterThan(0);
    const text = JSON.stringify(file);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
    expect(text).not.toMatch(/password/i);
    expect(text.length).toBeLessThan(3_000_000); // Grenze der API: 4 MB
  });

  it("nur Admins dürfen einlesen, ohne Anmeldung geht nichts", async () => {
    await request(app.getHttpServer()).post(PATH).send({ file, apply: false }).expect(401);
    await (await login("trainer@dummy.test")).post(PATH).send({ file, apply: false }).expect(403);
  });

  it("lehnt Dateien ab, die mehr wollen als einen Testverein", async () => {
    const agent = await login("admin@dummy.test");
    const [foreign] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, "eltern@dummy.test"));
    const [foreignTeam] = await db.select({ id: s.teams.id }).from(s.teams);
    const cases: [string, (f: ClubFile) => void, RegExp][] = [
      ["echte Adresse", (f) => set(f, "users", "email", "person@gmail.com"), /erfundene Konten/],
      ["fremdes Konto als Admin", (f) => set(f, "club_roles", "userId", foreign?.id ?? foreignTeam!.id), /unbekannte Kennung/],
      ["fremdes Team", (f) => set(f, "events", "teamId", foreignTeam!.id), /unbekannte Kennung/],
      ["fremde Abstimmende", (f) => set(f, "poll_votes", "voterKey", `u:${foreignTeam!.id}`), /unbekannte Kennung/],
      ["Zeitzone, die Hintergrundaufgaben abbrechen ließe", (f) => set(f, "clubs", "timezone", "Mars/Olympus"), /Zeitzone/],
      ["Uhrzeit der Umfrage", (f) => set(f, "surveys", "timeLocal", "99:99"), /Zeitplan/],
      ["Umfrage, die Durchgänge aller Vereine abbrechen ließe", (f) => set(f, "surveys", "openHours", 2_000_000_000), /Zeitplan/],
      ["Altersgrenze, die Hinweise aller Vereine abbrechen ließe", (f) => set(f, "club_settings", "parentProxyAgeLimit", 2_000_000), /parentProxyAgeLimit/],
      ["Vorlauf der Erinnerungen", (f) => set(f, "club_settings", "reminderOpenHours", 2_000_000_000), /reminderOpenHours/],
      ["Geburtsdatum ohne Ende", (f) => set(f, "players", "birthDate", "infinity"), /ungültiger Wert bei „birthDate“/],
      ["kein Datum", (f) => set(f, "surveys", "startsOn", "morgen"), /ungültiger Wert bei „startsOn“/],
      ["Zeitpunkt weit weg", (f) => set(f, "events", "startsAt", "+200000-01-01T00:00:00Z"), /ungültiger Wert bei „startsAt“/],
      ["Lizenz ohne Namen", (f) => set(f, "person_profiles", "licenses", [{ name: "" }]), /Lizenz/],
      ["Telefonnummer", (f) => { f.tables.person_profiles!.columns.push("phone"); f.tables.person_profiles!.rows.forEach((r) => r.push("0123")); }, /Unbekannte Spalte/],
      ["verbotene Tabelle", (f) => { f.tables.accounts = { columns: ["userId"], rows: [[1]] }; }, /Unbekannter Abschnitt/],
      ["verbotene Spalte", (f) => { f.tables.users!.columns.push("emailVerified"); f.tables.users!.rows.forEach((r) => r.push(true)); }, /Unbekannte Spalte/],
      ["Spaltenname aus dem Objekt-Prototyp", (f) => { f.tables.users!.columns.push("constructor"); f.tables.users!.rows.forEach((r) => r.push(1)); }, /Unbekannte Spalte/],
      ["ungültiger Auswahlwert", (f) => set(f, "club_roles", "role", "superadmin"), /ungültiger Wert bei „role“/],
      ["Regel der Datenbank", (f) => set(f, "games", "periods", 99), /nicht stimmig/],
      ["kein Admin", (f) => { delete f.tables.club_roles; }, /fehlt ein Admin/],
    ];
    for (const [name, change, message] of cases) {
      const f = clone();
      change(f);
      if (name === "Regel der Datenbank" || name === "echte Adresse") {
        const r = await agent.post(PATH).set("Origin", ORIGIN).send({ file: f, apply: true, password: PASSWORD });
        expect(r.status, name).toBe(400);
        expect(r.body.details.join(), name).toMatch(message);
      } else {
        await expect(db.transaction((tx) => importClubFile(tx, f, "x")), name).rejects.toThrow(message);
      }
    }
    expect(await total()).toBe(clubsBefore);
  }, 30_000);

  it("Vorschau legt nichts an, Anlegen braucht ein Passwort ab 10 Zeichen", async () => {
    const agent = await login("admin@dummy.test");
    const r = (await agent.post(PATH).set("Origin", ORIGIN).send({ file, apply: false }).expect(200)).body;
    expect(r).toMatchObject({ name: "EC Talsee Falken", shiftedWeeks: 0, counts: { teams: 24, players: 245 } });
    await agent.post(PATH).set("Origin", ORIGIN).send({ file, apply: true }).expect(400);
    await agent.post(PATH).set("Origin", ORIGIN).send({ file, apply: true, password: "kurz" }).expect(400);
    expect(await total()).toBe(clubsBefore);
  }, 15_000);

  it("legt den ganzen Verein neben dem eigenen an, rückt Termine nach und verschickt nichts", async () => {
    const before = new Set((await db.select({ id: s.clubs.id }).from(s.clubs)).map((c) => c.id));
    const old = clone();
    old.referenceDate = new Date(Date.parse(file.referenceDate) - 15 * 86_400_000).toISOString().slice(0, 10);
    // #280: Der jüngste Messwert als bestätigter Ruhetag; sein Tag steckt auch in der Kennung.
    const values = old.tables.measurements!, at = values.columns.indexOf("measuredAt");
    values.columns.push("externalId");
    values.rows.forEach((x) => x.push(null));
    const last = values.rows.reduce((x, y) => (String(y[at]) > String(x[at]) ? y : x));
    last[last.length - 1] = `rest:${String(last[at]).slice(0, 10)}`;
    const agent = await login("admin@dummy.test");
    const r = (await agent.post(PATH).set("Origin", ORIGIN).send({ file: old, apply: true, password: PASSWORD }).expect(200)).body;
    expect(r.shiftedWeeks).toBe(2);
    const rest = await db.select().from(s.measurements).where(and(eq(s.measurements.clubId, r.clubId), like(s.measurements.externalId, "rest:%")));
    expect(rest.map((x) => x.externalId)).toEqual([`rest:${rest[0]!.measuredAt.toISOString().slice(0, 10)}`]);
    expect(rest[0]!.externalId).not.toBe(last[last.length - 1]);
    expect(before.has(r.clubId)).toBe(false);
    expect(r.admins.map((a: any) => a.email).sort()).toEqual(["admin@testverein.test", "vorsitz@testverein.test"]);
    const again = await exportClubFile(db, r.clubId);
    for (const t of CLUB_FILE_TABLES) expect(again.tables[t]?.rows.length ?? 0, t).toBe(file.tables[t]?.rows.length ?? 0);
    // Die laufende Saison rückt nach (Zeitumstellung: höchstens eine Stunde Unterschied), die archivierte bleibt, wo sie war.
    const starts = (f: ClubFile, archived: boolean) => {
      const col = (table: string, name: string) => f.tables[table]!.columns.indexOf(name);
      const old = new Set(f.tables.teams!.rows.filter((x) => x[col("teams", "archivedAt")] !== null).map((x) => x[col("teams", "id")]));
      return f.tables.events!.rows.filter((x) => old.has(x[col("events", "teamId")]!) === archived).map((x) => Date.parse(String(x[col("events", "startsAt")]))).sort((x, y) => x - y);
    };
    expect(starts(again, true)).toEqual(starts(file, true));
    expect(starts(file, true).length).toBeGreaterThan(500);
    const shift = (starts(again, false)[0]! - starts(file, false)[0]!) / 86_400_000;
    expect(Math.abs(shift - 14)).toBeLessThan(0.1);
    const column = (f: ClubFile, table: string, name: string) => f.tables[table]!.rows.map((x) => x[f.tables[table]!.columns.indexOf(name)]).sort();
    expect(column(again, "player_club_transfers", "transferredOn")).toEqual(column(file, "player_club_transfers", "transferredOn"));
    const birth = (f: ClubFile) => f.tables.players!.rows.map((x) => x[f.tables.players!.columns.indexOf("birthDate")]).sort();
    expect(birth(again)).toEqual(birth(file));
    const people = await db.select({ mail: s.users.notifyEmail, push: s.users.notifyPush }).from(s.users).where(inArray(s.users.email, file.tables.users!.rows.map((x) => String(x[1]))));
    expect(people.every((p) => !p.mail && !p.push)).toBe(true);
    expect(await db.select().from(s.notifications).where(eq(s.notifications.clubId, r.clubId))).toEqual([]);
  }, 15_000);

  it("die automatischen Hinweise laufen mit dem neuen Verein durch, Testkonten bekommen keine Mail", async () => {
    const [club] = await db.select().from(s.clubs).where(eq(s.clubs.name, "EC Talsee Falken"));
    const [kid] = await db.select({ id: s.players.id }).from(s.players).innerJoin(s.parentPlayerLinks, eq(s.parentPlayerLinks.playerId, s.players.id))
      .where(and(eq(s.players.clubId, club!.id), isNull(s.players.userId))).limit(1);
    const now = new Date(`${new Date().toISOString().slice(0, 10)}T11:00:00Z`);
    await db.update(s.players).set({ birthDate: new Date(Date.UTC(now.getUTCFullYear() - 16, now.getUTCMonth(), now.getUTCDate() + 10)).toISOString().slice(0, 10) }).where(eq(s.players.id, kid!.id));
    expect(await new ReminderPlanner(db as any, { pushEnabled: false }).ageLimitNotices(now)).toBeGreaterThan(0);
    const outbox: string[] = [];
    await new NotificationWorker(db as any, { NODE_ENV: "test", WEB_URL: ORIGIN } as any, async (m) => { outbox.push(m.to); }, async () => ({ status: 201 })).runOnce();
    expect(outbox.filter((m) => m.endsWith("@testverein.test"))).toEqual([]);
    const rows = await db.select().from(s.notifications).where(eq(s.notifications.clubId, club!.id));
    expect(rows.every((n) => n.status === "sent")).toBe(true);
  });

  it("Testpersonen melden sich mit dem gewählten Passwort an und sehen Verlauf, Statistik und Tests", async () => {
    await request(app.getHttpServer()).post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email: "admin@testverein.test", password: "dummy-passwort" }).expect(401);
    const coach = await login("trainer@testverein.test", PASSWORD);
    const me = (await coach.get("/me").expect(200)).body;
    expect(me.teams.map((t: any) => t.name)).toEqual(["U15"]);
    const [game] = await db.select().from(s.games).where(eq(s.games.teamId, me.teams[0].id));
    expect(game).toBeTruthy();
    const parent = (await (await login("eltern@testverein.test", PASSWORD)).get("/me").expect(200)).body;
    expect(parent.kids).toHaveLength(2);
  });

  it("ein zweites Mal geht nicht", async () => {
    const agent = await login("admin@dummy.test");
    const r = await agent.post(PATH).set("Origin", ORIGIN).send({ file, apply: true, password: PASSWORD }).expect(409);
    expect(r.body.message).toMatch(/gibt es hier schon/);
    expect(await total()).toBe(clubsBefore + 1);
  }, 15_000);

  it("gibt keinen Verein mit echten Adressen aus", async () => {
    const [club] = await db.select().from(s.clubs).where(eq(s.clubs.name, "EC Talsee Falken"));
    await db.update(s.users).set({ email: "person@gmail.com" }).where(eq(s.users.email, "medien@testverein.test"));
    await expect(exportClubFile(db, club!.id)).rejects.toThrow(/echten Adressen/);
    expect(["a@b.test", "a@x.example", "a@b.invalid"].every(isTestEmail)).toBe(true);
    expect(["a@test", "a@b.test.de", "a@gmail.com", "a@b.test\n@gmail.com", "x a@b.test"].some(isTestEmail)).toBe(false);
  });
});
