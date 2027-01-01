import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { anonymizePlayer } from "./privacy.controller";
import { runRetention } from "./retention";
import { setupApp } from "./setup";

const DB = "openhockey_m23_pass_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let db: ReturnType<typeof createDb>["db"];

type Agent = ReturnType<typeof request.agent>;
const send = (agent: Agent, method: "post" | "put" | "delete" | "patch", path: string, body?: object) => {
  const r = agent[method](path).set("Origin", ORIGIN);
  return body ? r.send(body) : r;
};
async function login(email: string, password = "dummy-passwort") {
  const agent = request.agent(app.getHttpServer());
  await send(agent, "post", "/api/auth/sign-in/email", { email, password }).expect(200);
  return agent;
}
beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" }));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

const pid = async (first: string) => (await db.select().from(s.players).where(and(eq(s.players.clubId, ids.clubId), eq(s.players.firstName, first))))[0]!.id;
let anna: string, ben: string;
beforeAll(async () => { anna = await pid("Anna"); ben = await pid("Ben"); });

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const passes = async (agent: Agent, id: string) => (await agent.get(`/players/${id}/profile`).expect(200)).body.passes;
const rowsOf = (playerId: string) => db.select().from(s.playerPasses).where(eq(s.playerPasses.playerId, playerId));

describe("M23 Teil A: Spielerpass", () => {
  it("nur Kader und Admin pflegen; Trainerstab und Familie sehen, fremde Familie nicht", async () => {
    const kader = await login("kader@dummy.test"), coach = await login("trainer@dummy.test");
    const body = { association: "Verband Nord", number: "0012345", validFrom: day(-100), validTo: day(200) };
    await send(coach, "post", `/players/${anna}/passes`, body).expect(403);
    await send(kader, "post", `/players/${anna}/passes`, { ...body, validTo: day(-101) }).expect(400);
    const row = (await send(kader, "post", `/players/${anna}/passes`, body).expect(201)).body;
    expect(row).toMatchObject({ number: "0012345", clubId: ids.clubId });
    await send(coach, "put", `/players/${anna}/passes/${row.id}`, body).expect(403);
    await send(coach, "delete", `/players/${anna}/passes/${row.id}`).expect(403);

    expect(await passes(coach, anna)).toEqual([{ id: row.id, ...body, status: "valid" }]);
    const own = await login("eltern@dummy.test");
    expect(await passes(own, anna)).toHaveLength(1);
    // Kein Elternteil ohne Bezug zu Anna bekommt das Profil und damit die Nummer.
    const links = await db.select({ email: s.users.email, playerId: s.parentPlayerLinks.playerId }).from(s.parentPlayerLinks).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId));
    const foreign = [...new Set(links.map((l) => l.email))].find((e) => !links.some((l) => l.email === e && l.playerId === anna))!;
    await (await login(foreign)).get(`/players/${anna}/profile`).expect(404);
    await send(await login(foreign), "delete", `/players/${anna}/passes/${row.id}`).expect(403);

    // Die Auswahl der Verbände bekommt nur, wer Pässe pflegt; die Nummer steht nicht im Protokoll.
    expect((await kader.get(`/players/${anna}/profile`)).body.passAssociations).toEqual(["Verband Nord"]);
    expect((await coach.get(`/players/${anna}/profile`)).body.passAssociations).toEqual([]);
    expect(JSON.stringify(await db.select().from(s.auditLog))).not.toContain("0012345");
  });

  it("Gruppe mit Spielerprofil, aber ohne Pass-Recht sieht keinen Pass und keinen Kaderhinweis", async () => {
    const links = await db.select({ email: s.users.email, userId: s.users.id, playerId: s.parentPlayerLinks.playerId }).from(s.parentPlayerLinks).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId));
    const other = links.find((l) => !links.some((x) => x.email === l.email && x.playerId === anna))!;
    const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, name: "Praxis" }).returning();
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: other.userId });
    await db.insert(s.groupGrants).values((["player:view", "rsvp:view_names"] as const).map((action) => ({ groupId: g!.id, action })));
    const agent = await login(other.email);
    expect(await passes(agent, anna)).toBeNull();
    const hints = async () => (await agent.get(`/teams/${ids.u11}/overview`).expect(200)).body.players.map((p: { pass: string | null }) => p.pass);
    expect((await hints()).every((x: unknown) => x === null)).toBe(true);
    await db.insert(s.groupGrants).values({ groupId: g!.id, action: "pass:view" });
    expect(await passes(agent, anna)).toHaveLength(1);
    expect(await hints()).toContain("missing");
    await db.delete(s.groups).where(eq(s.groups.id, g!.id));
  });

  it("Nummer je Verband einmal im Verein; Verlängern ändert dieselbe Zeile; fremder Pass 404", async () => {
    const kader = await login("kader@dummy.test");
    const [row] = await rowsOf(anna);
    const same = { association: "verband nord", number: "0012345" };
    expect((await send(kader, "post", `/players/${anna}/passes`, same).expect(409)).body.message).toBe("Dieser Pass ist schon eingetragen");
    expect((await send(kader, "post", `/players/${ben}/passes`, same).expect(409)).body.message).toBe("Diese Passnummer ist schon bei einem anderen Athleten eingetragen");
    await send(kader, "post", `/players/${ben}/passes`, { association: "Verband Süd", number: "0012345" }).expect(201);
    await send(kader, "put", `/players/${ben}/passes/${row!.id}`, same).expect(404);
    await send(kader, "delete", `/players/${ben}/passes/${row!.id}`).expect(404);
    await send(kader, "put", `/players/${anna}/passes/${row!.id}`, { association: "Verband Nord", number: "0012345", validFrom: null, validTo: day(10) }).expect(200);
    expect(await passes(kader, anna)).toEqual([expect.objectContaining({ id: row!.id, validFrom: null, validTo: day(10), status: "expiring" })]);
  });

  it("Mandanten: Pass eines anderen Vereins gibt es nicht, und die Datenbank lässt keinen Pass über Kreuz zu", async () => {
    const kader = await login("kader@dummy.test");
    const [club] = await db.insert(s.clubs).values({ name: "Anderer Verein" }).returning();
    const [player] = await db.insert(s.players).values({ clubId: club!.id, firstName: "Fremd", lastName: "Kind", birthDate: "2015-01-01" }).returning();
    const [foreign] = await db.insert(s.playerPasses).values({ clubId: club!.id, playerId: player!.id, association: "Verband Nord", number: "0012345" }).returning();
    const body = { association: "X", number: "1" };
    await send(kader, "post", `/players/${player!.id}/passes`, body).expect(404);
    await send(kader, "put", `/players/${player!.id}/passes/${foreign!.id}`, body).expect(404);
    await send(kader, "put", `/players/${anna}/passes/${foreign!.id}`, body).expect(404);
    await send(kader, "delete", `/players/${anna}/passes/${foreign!.id}`).expect(404);
    expect(await rowsOf(player!.id)).toHaveLength(1);
    await expect(db.insert(s.playerPasses).values({ clubId: ids.clubId, playerId: player!.id, association: "X", number: "2" })).rejects.toThrow();
  });

  it("Kader: Hinweis nur, wenn heute kein Pass gilt, und nur in Teams, die Pässe pflegen", async () => {
    const coach = await login("trainer@dummy.test");
    const players = async () => (await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body.players as { id: string; pass: string | null }[];
    const [row] = await rowsOf(anna);
    let list = await players();
    expect(list.find((p) => p.id === anna)!.pass).toBeNull();
    expect(list.filter((p) => p.id !== anna && p.id !== ben).every((p) => p.pass === "missing")).toBe(true);
    await db.update(s.playerPasses).set({ validTo: day(-2) }).where(eq(s.playerPasses.id, row!.id));
    list = await players();
    expect(list.find((p) => p.id === anna)!.pass).toBe("expired");
    const saved = await db.delete(s.playerPasses).where(eq(s.playerPasses.clubId, ids.clubId)).returning();
    expect((await players()).every((p) => p.pass === null)).toBe(true);
    await db.insert(s.playerPasses).values(saved);
  });

  it("CSV: zweimal eingelesen legt nichts doppelt an, neues Ablaufdatum verlängert, leere Zelle löscht nichts, fremde Nummer ist ein Fehler", async () => {
    const admin = await login("admin@dummy.test");
    const [a] = await db.select().from(s.players).where(eq(s.players.id, anna));
    const [b] = await db.select().from(s.players).where(eq(s.players.id, ben));
    const who = (p: typeof a) => `${p!.firstName};${p!.lastName};${p!.birthDate.split("-").reverse().join(".")}`;
    const head = "vorname;nachname;geburtsdatum;verband;nummer;von;bis\n";
    const put = (rows: string) => send(admin, "post", "/imports/passes", { csv: head + rows, apply: true });
    const line = (bis: string) => `${who(a)};Verband West;0007;01.08.2026;${bis}`;
    expect((await put(line("31.07.2027"))).body.counts).toMatchObject({ new: 1 });
    expect((await put(line("31.07.2027"))).body.counts).toMatchObject({ new: 0, updated: 0, exists: 1 });
    expect((await put(line("31.07.2028"))).body.counts).toMatchObject({ new: 0, updated: 1 });
    expect((await put(line(""))).body.counts).toMatchObject({ exists: 1 });
    const west = (await rowsOf(anna)).filter((p) => p.association === "Verband West");
    expect(west).toEqual([expect.objectContaining({ number: "0007", validFrom: "2026-08-01", validTo: "2028-07-31" })]);
    expect(JSON.stringify((await put(`${who(b)};Verband West;0007;;`)).body)).toContain("schon bei einem anderen Athleten");
    expect(JSON.stringify((await put(`${who(b)};Verband West;0008;;\n${who(b)};verband west;0008;;`)).body)).toContain("Doppelt in der Datei");
    // QA 31.12. (ISSUE-003): Die Meldung nennt die Spalte der Datei, auch wenn das alte Ende gegen den neuen Beginn steht.
    const wrong = "Spalte bis: Ende darf nicht vor dem Beginn liegen";
    expect(JSON.stringify((await put(`${who(b)};Verband West;0009;31.07.2027;01.08.2026`)).body)).toContain(wrong);
    expect(JSON.stringify((await put(`${who(a)};Verband West;0007;01.08.2028;`)).body)).toContain(wrong);
    expect(await rowsOf(ben)).toHaveLength(1);
  });

  it("Löschfrist: 12 Monate nach dem letzten gültigen Tag, unbefristete bleiben", async () => {
    await db.insert(s.playerPasses).values([[day(-364), "A"], [day(-367), "B"], [null, "C"]].map(([validTo, number]) => ({ clubId: ids.clubId, playerId: ben, association: "Frist", number: number!, validTo })));
    expect((await runRetention(db)).passes).toBe(1);
    expect((await rowsOf(ben)).filter((p) => p.association === "Frist").map((p) => p.number).sort()).toEqual(["A", "C"]);
  });

  it("Auskunft enthält Pässe, Anonymisieren löscht sie", async () => {
    const admin = await login("admin@dummy.test"), own = await login("eltern@dummy.test");
    for (const agent of [admin, own]) {
      const file = JSON.parse((await agent.get(`/players/${anna}/export`).expect(200)).text);
      expect(file.passes).toContainEqual({ association: "Verband West", number: "0007", validFrom: "2026-08-01", validTo: "2028-07-31" });
    }
    await send(admin, "post", `/players/${anna}/anonymize`).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await rowsOf(anna)).toEqual([]);
  });

  it("Gleichzeitiges Anonymisieren: Ein Pass, der darauf warten musste, wird nicht mehr eingetragen", async () => {
    const kader = await login("kader@dummy.test"), admin = await login("admin@dummy.test");
    const [b] = await db.select().from(s.players).where(eq(s.players.id, ben));
    const csv = `vorname;nachname;geburtsdatum;verband;nummer;von;bis\n${b!.firstName};${b!.lastName};${b!.birthDate.split("-").reverse().join(".")};Verband Ost;02;;`;
    const waiting = async () => Number((await db.execute(sql`select count(*) as n from pg_stat_activity where datname = ${DB} and wait_event_type = 'Lock'`)).rows[0]!.n);
    const pending = await db.transaction(async (tx) => {
      await anonymizePlayer(tx, ben, null);
      const both = [
        send(kader, "post", `/players/${ben}/passes`, { association: "Verband Ost", number: "01" }).then((r) => r),
        send(admin, "post", "/imports/passes", { csv, apply: true }).then((r) => r),
      ];
      await vi.waitFor(async () => expect(await waiting()).toBe(2), { timeout: 5000, interval: 50 });
      return { both };
    });
    const [added, imported] = await Promise.all(pending.both);
    expect(added!.status).toBe(404);
    expect(JSON.stringify(imported!.body)).toContain("Der Athlet wurde gerade gelöscht");
    expect(await rowsOf(ben)).toEqual([]);
  });
});
