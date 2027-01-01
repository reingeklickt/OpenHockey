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

// #95: Kader- und Personenliste als CSV mit Feldauswahl
const DB = "openhockey_roster_export_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];
let areaId: string;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const lines = (csv: string) => csv.replace(/^\uFEFF/, "").trim().split("\r\n").map((l) => l.split(";"));

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const [area] = await db.insert(s.areas).values({ clubId: ids.clubId, name: "Nachwuchs" }).returning();
  areaId = area!.id;
  await db.update(s.teams).set({ areaId }).where(eq(s.teams.clubId, ids.clubId));
  const [anna] = await db.select().from(s.players).where(and(eq(s.players.firstName, "Anna"), eq(s.players.clubId, ids.clubId)));
  await db.insert(s.playerNumbers).values({ playerId: anna!.id, teamId: ids.u11, number: 17 });
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("#95 Kaderliste als CSV", () => {
  it("Trainer: Kaderfelder ja, Geburtsdatum und E-Mail nicht (403), nur das eigene Team", async () => {
    const coach = await login("trainer@dummy.test");
    const o = (await coach.get(`/roster-export/options?teamId=${ids.u11}`).expect(200)).body;
    expect(o.teams.map((t: any) => t.name)).toEqual(["U11 A"]);
    const allowed = o.fields.filter((f: any) => f.allowed).map((f: any) => f.key);
    expect(allowed).toContain("number");
    expect(allowed).not.toContain("birth_date");
    expect(allowed).not.toContain("parent_emails");
    await coach.get(`/roster-export?teamId=${ids.u11}&fields=last_name,birth_date`).expect(403);
    const r = (await coach.get(`/roster-export?teamId=${ids.u11}&fields=last_name,first_name,number`).expect(200)).body;
    const rows = lines(r.csv);
    expect(rows[0]).toEqual(["Nachname", "Vorname", "Nummer"]);
    expect(rows).toHaveLength(11);
    expect(rows).toContainEqual(["Muster", "Anna", "17"]);
    expect(r.filename).toMatch(/^kader-u11-a-\d{4}-\d{2}-\d{2}\.csv$/);
    // Abteilung: nur Teams, deren Kader er sehen darf.
    expect((await coach.get(`/roster-export/options?areaId=${areaId}`).expect(200)).body.teams.map((t: any) => t.name)).toEqual(["U11 A"]);
    await coach.get(`/roster-export?teamId=${ids.u13}&fields=last_name`).expect(404);
  });

  it("Admin: ganze Abteilung mit Geburtsdatum, Eltern und Trainerstab, Englisch, Protokoll", async () => {
    const adm = await login("admin@dummy.test");
    const r = (await adm.get(`/roster-export?areaId=${areaId}&fields=team,last_name,first_name,birth_date,parents,staff_name,staff_role`)
      .set("Accept-Language", "en").expect(200)).body;
    const rows = lines(r.csv);
    expect(rows[0]).toEqual(["Group", "Team", "Last name", "First name", "Date of birth", "Parents", "Name", "Role"]);
    expect(rows).toContainEqual(["Athlete", "U11 A", "Muster", "Anna", "2016-01-15", "Petra Elternteil", "", ""]);
    expect(rows).toContainEqual(["Staff", "", "", "", "", "", "Tom Trainer", "Head coach"]);
    expect(rows.filter((x) => x[0] === "Athlete")).toHaveLength(20);
    const log = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "roster:export"));
    expect(log.at(-1)!.subject).toMatchObject({ fields: ["team", "last_name", "first_name", "birth_date", "parents", "staff_name", "staff_role"], rows: 22 });
  });

  it("Eltern und fremder Verein sehen nichts, Eingaben werden geprüft", async () => {
    const parent = await login("eltern@dummy.test");
    await parent.get(`/roster-export/options?teamId=${ids.u11}`).expect(404);
    const other = await login("admin@fremd.test");
    await other.get(`/roster-export/options?teamId=${ids.u11}`).expect(404);
    const adm = await login("admin@dummy.test");
    await adm.get(`/roster-export?teamId=${ids.u11}&fields=passwort`).expect(400);
    await adm.get(`/roster-export?teamId=${ids.u11}&areaId=${areaId}&fields=last_name`).expect(400);
    await adm.get(`/roster-export?teamId=${ids.u11}&fields=`).expect(400);
  });

  it("Formeln in Namen werden entschärft", async () => {
    await db.update(s.players).set({ lastName: "=HYPERLINK(1)" }).where(and(eq(s.players.firstName, "Ben"), eq(s.players.clubId, ids.clubId)));
    const adm = await login("admin@dummy.test");
    const r = (await adm.get(`/roster-export?teamId=${ids.u11}&fields=last_name`).expect(200)).body;
    expect(r.csv).toContain("'=HYPERLINK(1)");
  });
});
