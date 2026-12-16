import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createDb, loadActorContext, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { can } from "@openhockey/shared";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_m14_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

const send = (agent: any, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
/** Konto ohne jeden Bezug zum Verein (z. B. neues Vorstandsmitglied). */
async function loneUser(name: string, email: string) {
  const [u] = await db.insert(s.users).values({ name, email, emailVerified: true }).returning();
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: await hashPassword("dummy-passwort") });
  return u!;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app.close());


const day = (offset: number) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);

describe("M14 Teil A: Bereiche", () => {
  let area: any;
  it("Admin legt Bereiche an, Name je Verein eindeutig, andere dürfen nur lesen", async () => {
    const admin = await login("admin@dummy.test");
    area = (await send(admin, "post", "/areas", { name: "Nachwuchs" }).expect(201)).body;
    await send(admin, "post", "/areas", { name: " nachwuchs " }).expect(409);
    await send(await login("trainer@dummy.test"), "post", "/areas", { name: "Leistung" }).expect(403);
    await send(await login("kader@dummy.test"), "post", "/areas", { name: "Leistung" }).expect(403);
    const seen = (await (await login("eltern@dummy.test")).get("/areas").expect(200)).body;
    expect(seen.map((x: any) => x.name)).toEqual(["Nachwuchs"]);
    // Fremder Verein sieht nichts davon und kann den Bereich nicht nutzen
    const foreign = await login("admin@fremd.test");
    expect((await foreign.get("/areas").expect(200)).body).toEqual([]);
    await send(foreign, "patch", `/areas/${area.id}`, { name: "Gekapert" }).expect(404);
  });

  it("Team bekommt einen Bereich; archivierte und fremde Bereiche gehen nicht", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "patch", `/teams/${ids.u11}`, { areaId: area.id }).expect(200);
    const teams = (await admin.get("/teams").expect(200)).body;
    expect(teams.find((t: any) => t.id === ids.u11).areaId).toBe(area.id);
    const old = (await send(admin, "post", "/areas", { name: "Alt" }).expect(201)).body;
    await send(admin, "patch", `/areas/${old.id}`, { archived: true }).expect(200);
    await send(admin, "patch", `/teams/${ids.u13}`, { areaId: old.id }).expect(400);
    const [other] = await db.insert(s.areas).values({ clubId: ids.otherClubId, name: "Fremd" }).returning();
    await send(admin, "patch", `/teams/${ids.u13}`, { areaId: other!.id }).expect(404);
  });

  it("Bereichsgruppe: Rechte gelten für alle Teams des Bereichs, auch für später zugeordnete; nicht für andere Teams", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "post", "/groups", { name: "Doppelt", teamId: ids.u11, areaId: area.id }).expect(400);
    const g = (await send(admin, "post", "/groups", { name: "Jugendleitung", areaId: area.id }).expect(201)).body;
    // Gleicher Name als Vereinsgruppe bleibt möglich
    await send(admin, "post", "/groups", { name: "Jugendleitung" }).expect(201);
    await send(admin, "put", `/groups/${g.id}/grants`, { grants: [{ functionId: null, actions: ["team:view", "event:create"] }] }).expect(200);
    const sabine = await userId("kader@dummy.test");
    await send(admin, "post", `/groups/${g.id}/members`, { userId: sabine }).expect(201);
    const list = (await admin.get("/groups").expect(200)).body.groups;
    expect(list.find((x: any) => x.id === g.id)).toMatchObject({ areaId: area.id, areaName: "Nachwuchs", teamId: null });

    let ctx = await loadActorContext(db, sabine, ids.clubId);
    const now = new Date();
    expect(can(ctx, "event:create", { type: "team", clubId: ids.clubId, teamId: ids.u11 }, now)).toBe(true);
    expect(can(ctx, "event:create", { type: "team", clubId: ids.clubId, teamId: ids.u13 }, now)).toBe(false);
    expect(can(ctx, "event:create", { type: "club", clubId: ids.clubId }, now)).toBe(false);

    await send(admin, "patch", `/teams/${ids.u13}`, { areaId: area.id }).expect(200);
    ctx = await loadActorContext(db, sabine, ids.clubId);
    expect(can(ctx, "event:create", { type: "team", clubId: ids.clubId, teamId: ids.u13 }, now)).toBe(true);
    // Aus dem Bereich genommen: Recht ist weg
    await send(admin, "patch", `/teams/${ids.u13}`, { areaId: null }).expect(200);
    ctx = await loadActorContext(db, sabine, ids.clubId);
    expect(can(ctx, "event:create", { type: "team", clubId: ids.clubId, teamId: ids.u13 }, now)).toBe(false);
  });
});

describe("M14 Teil B: Trainerstab mit Zeitraum", () => {
  it("geplanter Eintrag zählt noch nicht, laufender schon; Überschneidung mit Datum ist 409", async () => {
    const admin = await login("admin@dummy.test");
    const maria = await userId("manager@dummy.test");
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach", from: day(10) }).expect(200);
    let t = (await admin.get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    expect(t.staff.some((x: any) => x.userId === maria)).toBe(false);
    expect(t.staffPlanned).toEqual([expect.objectContaining({ userId: maria, role: "head_coach" })]);
    let ctx = await loadActorContext(db, maria, ids.clubId);
    expect(ctx.staff.some((x) => x.teamId === ids.u13)).toBe(false);

    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach", from: day(20), to: day(40) }).expect(409);
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach", from: day(5), to: day(3) }).expect(400);
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach", from: "2027-02-30" }).expect(400);
    // Ohne Datum: ab jetzt, bis vor dem geplanten Beginn geht nicht (offenes Ende überschneidet)
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach", to: day(9) }).expect(200);
    ctx = await loadActorContext(db, maria, ids.clubId);
    expect(ctx.staff.some((x) => x.teamId === ids.u13 && x.role === "head_coach")).toBe(true);
    t = (await admin.get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    expect(t.staff.filter((x: any) => x.userId === maria)).toHaveLength(1);
    expect(t.staffPlanned).toHaveLength(1);
  });

  it("Beenden statt Löschen: Historie bleibt, Rechte enden, geplanter Eintrag fällt weg; laufender Eintrag lässt sich nicht löschen", async () => {
    const admin = await login("admin@dummy.test");
    const maria = await userId("manager@dummy.test");
    let t = (await admin.get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    const running = t.staff.find((x: any) => x.userId === maria);
    await send(admin, "delete", `/teams/${ids.u13}/staff-entries/${running.id}`).expect(409);
    await send(admin, "patch", `/teams/${ids.u13}/staff/${maria}`, { title: "Cheftrainerin" }).expect(200);

    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach" }).expect(200);
    t = (await admin.get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    expect(t.staff.some((x: any) => x.userId === maria)).toBe(false);
    expect(t.staffPlanned).toEqual([]);
    expect(t.staffPast).toEqual([expect.objectContaining({ userId: maria, role: "head_coach", title: "Cheftrainerin" })]);
    const ctx = await loadActorContext(db, maria, ids.clubId);
    expect(ctx.staff.some((x) => x.teamId === ids.u13)).toBe(false);
    // Titel nur für laufende oder geplante Einträge
    await send(admin, "patch", `/teams/${ids.u13}/staff/${maria}`, { title: "Nachträglich" }).expect(404);
    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: maria, role: "head_coach" }).expect(404);
    // Maria bleibt im Verein (Teammanagerin U11)
    expect(ctx.staff.some((x) => x.teamId === ids.u11)).toBe(true);
    // Beendeten Eintrag (Tippfehler) darf der Admin löschen
    await send(admin, "delete", `/teams/${ids.u13}/staff-entries/${t.staffPast[0].id}`).expect(200);
  });

  it("Beenden zum Datum: läuft bis dahin weiter; Trainer und Kaderverantwortliche dürfen den Stab nicht pflegen", async () => {
    const admin = await login("admin@dummy.test");
    const maria = await userId("manager@dummy.test");
    await send(admin, "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "assistant_coach" }).expect(200);
    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: maria, role: "assistant_coach", at: day(-2) }).expect(400);
    await send(admin, "delete", `/teams/${ids.u13}/staff`, { userId: maria, role: "assistant_coach", at: day(7) }).expect(200);
    const t = (await admin.get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    const e = t.staff.find((x: any) => x.userId === maria && x.role === "assistant_coach");
    expect(e.validTo).not.toBeNull();
    expect(new Date(e.validTo).getTime()).toBeGreaterThan(Date.now() + 6 * 86400_000);
    await send(await login("trainer@dummy.test"), "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "caretaker" }).expect(403);
    await send(await login("kader@dummy.test"), "put", `/teams/${ids.u13}/staff`, { userId: maria, role: "caretaker" }).expect(403);
  });

  it("Offene Einladung mit Trainerstab erscheint als „eingeladen“, nur für Admins", async () => {
    const admin = await login("admin@dummy.test");
    // Bestehendes Konto (anderer Verein, mit Passwort): wirkt erst nach Bestätigung, bis dahin „eingeladen“.
    await send(admin, "post", "/admin/users", { email: "admin@fremd.test", name: "Fritz Fremd", staff: [{ teamId: ids.u13, role: "assistant_coach" }] }).expect(201);
    const t = (await admin.get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    expect(t.staffInvited).toEqual([{ name: "Fritz Fremd", role: "assistant_coach" }]);
    expect(t.staff.some((x: any) => x.name === "Fritz Fremd")).toBe(false);
    const kader = (await (await login("kader@dummy.test")).get("/teams").expect(200)).body.find((x: any) => x.id === ids.u13);
    expect(kader.staffInvited).toEqual([]);
  });

  it("Datenbank verhindert überlappende Einträge derselben Funktion", async () => {
    const maria = await userId("manager@dummy.test");
    const from = new Date(Date.now() + 100 * 86400_000);
    await db.insert(s.staffAssignments).values({ userId: maria, teamId: ids.u13, role: "caretaker", validFrom: from });
    await expect(db.insert(s.staffAssignments).values({ userId: maria, teamId: ids.u13, role: "caretaker", validFrom: new Date(from.getTime() + 86400_000) }))
      .rejects.toThrow();
    await db.delete(s.staffAssignments).where(and(eq(s.staffAssignments.userId, maria), eq(s.staffAssignments.role, "caretaker")));
  });
});
