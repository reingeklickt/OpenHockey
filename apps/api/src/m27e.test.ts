import "reflect-metadata";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, desc, eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { recordFigures, stockXml } from "./member-figures";
import { setupApp } from "./setup";

// M27 Teil E: Mitgliederzahlen und Bestandsmeldung (docs/Mitglieder-Plan.md, Abschnitt 7). Zählregeln: packages/shared/src/member-figures.test.ts.
const DB = "openhockey_m27e_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
const cfg = loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv);
let app: INestApplication, conn: ReturnType<typeof createDb>, db: ReturnType<typeof createDb>["db"];
let clubId: string, admin: Agent, coach: Agent, type: Record<string, string>, ice: string, inline: string;
const e = s.addressEntries, f = s.memberFigures;

async function member(over: Partial<typeof e.$inferInsert> = {}, x: { from?: string; to?: string | null; type?: string; areas?: string[] } = {}) {
  const [row] = await db.insert(e).values({ clubId, kind: "person", firstName: "Mia", lastName: "Muster", birthDate: "2000-05-05", gender: "f", ...over }).returning();
  await db.insert(s.clubMemberships).values({ clubId, entryId: row!.id, typeId: type[x.type ?? "Aktiv"]!, validFrom: x.from ?? "2020-01-01", validTo: x.to ?? null });
  for (const areaId of x.areas ?? [ice]) await db.insert(s.membershipAreas).values({ clubId, entryId: row!.id, areaId, validFrom: x.from ?? "2020-01-01", validTo: x.to ?? null });
  return row!.id;
}
const figures = async (on: string) => (await admin.get(`/member-figures?on=${on}`).expect(200)).body;
const exportFile = (over: object = {}) => admin.post("/member-reports/export").send({ on: "2026-01-01", format: "xml", contact: "Kai Müller", ...over });
const setNumbers = (associationNumber: string | null, a: string | null, b: string | null) => admin.put("/member-reports/settings").send({ associationNumber, codes: [{ areaId: ice, code: a }, { areaId: inline, code: b }] });
const stored = async (dimension: string) => Object.fromEntries((await db.select().from(f).where(and(eq(f.clubId, clubId), eq(f.dimension, dimension as never)))).map((r) => [r.key, r.count]));

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`).finally(() => pg.pool.end());
  await runMigrations(URL);
  conn = createDb(URL); db = conn.db;
  ({ clubId } = await seedDummy(db));
  const { module, auth } = appModule(cfg);
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, coach] = await Promise.all(["admin@dummy.test", "trainer@dummy.test"].map(login)) as [Agent, Agent];
  await admin.put("/club/modules/members").send({ enabled: true }).expect(200);
  [ice, inline] = (await db.insert(s.areas).values([{ clubId, name: "M27 Eishockey" }, { clubId, name: "M27 Inline" }]).returning()).map((x) => x.id) as [string, string];
  type = Object.fromEntries((await admin.get("/member-settings").expect(200)).body.types.map((t: { name: string; id: string }) => [t.name, t.id]));
  await admin.get("/member-figures").expect(404); // Untermodul noch aus
  await admin.post("/member-reports/export").send({}).expect(404);
  await admin.put("/club/modules/member_reports").send({ enabled: true }).expect(200);
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });
beforeEach(async () => { await db.delete(f); await db.delete(e).where(eq(e.clubId, clubId)); await setNumbers("123456", "12", "12").expect(200); });

describe("M27 E: Zahlen", () => {
  it("zählt Personen am Stichtag, auch passive, keine Organisationen; Namen nur bei Jahrestagen und Lücken", async () => {
    await member({}, { from: "2026-01-01", to: "2026-06-30" });
    await member({ lastName: "Passiv", gender: null, birthDate: "1966-03-03" }, { type: "Passiv", areas: [] });
    const [org] = await db.insert(e).values({ clubId, kind: "organization", orgName: "Eis GmbH" }).returning();
    await db.insert(s.clubMemberships).values({ clubId, entryId: org!.id, typeId: type["Fördermitglied"]!, validFrom: "2020-01-01" });
    expect(await Promise.all(["2025-12-31", "2026-01-01", "2026-06-30", "2026-07-01"].map(async (d) => (await figures(d)).total))).toEqual([1, 2, 2, 1]);
    const x = await figures("2026-01-01");
    expect(x.type).toEqual([{ key: type.Aktiv, label: "Aktiv", count: 1 }, { key: type.Passiv, label: "Passiv", count: 1 }]);
    expect(x.area).toEqual([{ key: ice, label: "M27 Eishockey", count: 1 }, { key: "none", label: null, count: 1 }]);
    expect(x.birthdays).toEqual([expect.objectContaining({ name: "Mia Passiv", on: "2026-03-03", years: 60 })]);
    expect(x.report).toMatchObject({ canExport: true, number: true, codes: 2, gaps: { birthDate: { count: 0 }, gender: { count: 1, people: [{ name: "Mia Passiv" }] }, federation: { count: 1 } } });
    for (const q of ["on=1999-01-01", "on=2026-01-01&on=2026-01-02"]) await admin.get(`/member-figures?${q}`).expect(400);
  });

  it("nur mit Recht: ohne nichts, mit Sehen keine Datei, Nummern nur Admins und nur eigene Abteilungen", async () => {
    for (const path of ["/member-figures", "/member-reports/settings"]) await coach.get(path).expect(403);
    await coach.post("/member-reports/export").send({ on: "2026-01-01", format: "csv" }).expect(403);
    await coach.put("/member-reports/settings").send({ associationNumber: null, codes: [] }).expect(403);
    const [other] = await db.insert(s.clubs).values({ name: "Anderer" }).returning();
    const [foreign] = await db.insert(s.areas).values({ clubId: other!.id, name: "Fremd" }).returning();
    await admin.put("/member-reports/settings").send({ associationNumber: "999", codes: [{ areaId: foreign!.id, code: "1" }] }).expect(404);
    expect((await admin.get("/member-reports/settings").expect(200)).body).toMatchObject({ associationNumber: "123456" });
  });
});

describe("M27 E: Bestandsmeldung", () => {
  it("XML wie im Beispiel der amtlichen Beschreibung 1.3", () => {
    const line = { year: 1972, d: 1, o: 0 };
    expect(stockXml({ number: "123456", name: "Sport & Spiel <Berlin> e.V.", contact: "Kai\u0001 Müller", lines: [{ ...line, kind: "A", code: "", m: 234, w: 132 }, { ...line, kind: "B", code: "12", m: 12, w: 3 }] })).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<Mitglieder>
  <Software>
    <Schluessel>OpenHockey</Schluessel>
  </Software>
  <Verein>
    <Nummer>123456</Nummer>
    <Bezeichnung>Sport &amp; Spiel &lt;Berlin&gt; e.V.</Bezeichnung>
    <Ansprechpartner>Kai Müller</Ansprechpartner>
  </Verein>
  <Zahlen>
    <Typ>A</Typ>
    <Fachverband></Fachverband>
    <Jahrgang>1972</Jahrgang>
    <AnzahlM>234</AnzahlM>
    <AnzahlW>132</AnzahlW>
    <AnzahlD>1</AnzahlD>
    <AnzahlO>0</AnzahlO>
  </Zahlen>
  <Zahlen>
    <Typ>B</Typ>
    <Fachverband>12</Fachverband>
    <Jahrgang>1972</Jahrgang>
    <AnzahlM>12</AnzahlM>
    <AnzahlW>3</AnzahlW>
    <AnzahlD>1</AnzahlD>
    <AnzahlO>0</AnzahlO>
  </Zahlen>
</Mitglieder>`);
  });

  it("zwei Abteilungen im selben Verband zählen einmal; die Ausgabe steht ohne Namen im Protokoll", async () => {
    await member({}, { areas: [ice, inline] });
    const r = (await exportFile().expect(200)).body;
    expect(r.filename).toBe("bestandsmeldung-2026-01-01.xml");
    expect(r.content.match(/<Zahlen>/g)).toHaveLength(2);
    expect(r.content).not.toContain("Muster<");
    const csv = (await exportFile({ format: "csv", contact: "" }).expect(200)).body.content;
    expect(csv).toBe("\uFEFFTyp;Fachverband;Jahrgang;männlich;weiblich;divers;ohne Angabe\r\nA;;2000;0;1;0;0\r\nB;12;2000;0;1;0;0\r\n");
    const [log] = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "member:export")).orderBy(desc(s.auditLog.at)).limit(1);
    expect(log!.subject).toEqual({ report: "stock", on: "2026-01-01", format: "csv", rows: 2, missing: { birthDate: 0, gender: 0, federation: 0 } });
  });

  it("fehlende Angaben: keine Datei ohne Bestätigung; XML nur mit Nummer und Ansprechperson", async () => {
    await member({ birthDate: null });
    await exportFile().expect(409);
    expect((await exportFile({ checked: true }).expect(200)).body.rows).toBe(0);
    await exportFile({ checked: true, contact: " " }).expect(400);
    await setNumbers(null, null, null).expect(200);
    await exportFile({ checked: true }).expect(409);
    await exportFile({ checked: true, format: "csv" }).expect(200);
  });
});

describe("M27 E: festgehaltene Zahlen", () => {
  const at = (d: string) => new Date(`${d}T12:00:00Z`);
  it("bis 31. März neu gerechnet, danach fest; 1 und 2 stehen nicht da, Austritte sinken nach dem Löschen nicht", async () => {
    const ids = [await member(), await member({ gender: "m" }), await member({}, { to: "2025-02-15" })];
    await recordFigures(db, at("2026-01-01"));
    expect(await stored("total")).toEqual({ all: null });
    expect(await stored("flow")).toEqual({ joined: 0, left: null });
    await member({ gender: "m" });
    await db.delete(e).where(eq(e.id, ids[2]!));
    await recordFigures(db, at("2026-03-31"));
    expect(await stored("total")).toEqual({ all: 3 });
    expect(await stored("gender")).toEqual({}); // 1 und 2 von 3 ließen sich erraten
    expect(await stored("flow")).toEqual({ joined: 0, left: null });
    expect(await recordFigures(db, at("2026-04-02"))).toBe(0);
    await db.delete(e).where(eq(e.clubId, clubId));
    await recordFigures(db, at("2026-04-03"));
    expect((await figures("2026-01-01")).history).toEqual([{ year: 2026, rows: expect.arrayContaining([{ dimension: "total", key: "all", label: null, count: 3 }, { dimension: "area", key: ice, label: "M27 Eishockey", count: 3 }]) }]);
  });
  it("später eingeschaltet: erst mit Mitgliedern, dann 90 Tage offen, ohne Ein- und Austritte; nur mit eingeschaltetem Modul", async () => {
    expect(await recordFigures(db, at("2026-05-01"))).toBe(0);
    await member();
    await admin.put("/club/modules/member_reports").send({ enabled: false }).expect(200);
    expect(await recordFigures(db, at("2026-05-02"))).toBe(0);
    await admin.put("/club/modules/member_reports").send({ enabled: true }).expect(200);
    expect(await recordFigures(db, at("2026-05-02"))).toBe(1);
    expect(await stored("flow")).toEqual({});
    await member(); await member();
    await recordFigures(db, at("2026-07-31"));
    expect(await stored("total")).toEqual({ all: 3 });
    expect(await recordFigures(db, at("2026-08-01"))).toBe(0);
  });
});
