import "reflect-metadata";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { desc, eq, sql } from "drizzle-orm";
import { confirmersOf, localDate, type ApplicationData } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { addressEntryExport } from "./address-book";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { applyErasures } from "./erasures-apply";
import type { Mail } from "./mailer";
import { NotificationWorker } from "./notifications";
import { APPLICATIONS_PER_DAY } from "./public-applications.controller";
import { runRetention } from "./retention";
import { setupApp } from "./setup";

// M27 Teil D: Aufnahmeantrag (docs/Mitglieder-Plan.md, Abschnitt 10). Die Grenze je Absenderadresse ist hier echt, jede Anfrage nennt ihre eigene.
const DB = "openhockey_m27d_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
type Body = Record<string, unknown>;
const cfg = loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test", TRUSTED_PROXIES: "127.0.0.1" } as NodeJS.ProcessEnv);
let app: INestApplication, conn: ReturnType<typeof createDb>, db: ReturnType<typeof createDb>["db"];
let clubId: string, admin: Agent, coach: Agent, type: Record<string, string>, areaId: string, worker: NotificationWorker;
const outbox: Mail[] = [];
let failing = false;
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.parse(localDate(new Date(), "Europe/Berlin")) + offset * DAY).toISOString().slice(0, 10);
const born = (age: number) => `${Number(day(0).slice(0, 4)) - age}-01-01`;
const a = s.memberApplications, c = s.applicationConfirmations, e = s.addressEntries;
const STATUTES = "Es gilt die Satzung des Vereins.\nhttps://verein.example/satzung", PRIVACY = "So verarbeitet der Verein deine Daten.";
let ip = 0;
const anon = (method: "get" | "post", path: string, from = `203.0.113.${++ip % 250}`) => request(app.getHttpServer())[method](path).set("X-Forwarded-For", `${from}, 127.0.0.1`);
const form = (over: Partial<ApplicationData> = {}): Body => ({ street: "Eisweg 4", postalCode: "01234", city: "Musterstadt", country: "DE", startsOn: day(0), persons: [adult()], guardians: [], soleCustody: false, ...over });
const adult = (over: Body = {}) => ({ firstName: "Jana", lastName: "Neu", birthDate: born(40), typeId: type.Aktiv!, areaIds: [], email: "jana@dummy.test", phone: "", ...over }) as never;
const kid = (over: Body = {}) => adult({ firstName: "Mia", birthDate: born(10), email: "", ...over });
const guardian = (over: Body = {}) => ({ firstName: "Petra", lastName: "Neu", email: "petra@dummy.test", phone: null, sameAddress: true, ...over }) as never;
const settings = (over: Body = {}) => admin.put("/membership-applications/settings").send({ slug: "ehc-muster", statutes: STATUTES, privacy: PRIVACY, typeIds: [type.Aktiv, type.Passiv], published: true, ...over });
const version = async () => (await admin.get("/membership-applications/settings").expect(200)).body.version as number;
const submit = async (data: Body, over: Body = {}) => anon("post", "/public/membership-applications/ehc-muster").send({ version: await version(), accepted: true, data, ...over });
/** Verschickt alles und liefert die neuen Mails. */
async function flush() { outbox.length = 0; await worker.runOnce(200); return [...outbox]; }
const tokenIn = (m: Mail) => /token=([\w-]+)/.exec(m.text)![1]!;
const answer = (token: string, agree = true) => anon("post", "/public/membership-confirmations").send({ token, agree });
/** Von außen bis „alle haben bestätigt“. */
async function complete(data: Body) {
  expect((await submit(data)).status).toBe(200);
  for (let round = 0; round < 2; round++) for (const m of (await flush()).filter((x) => x.text.includes("token="))) await answer(tokenIn(m)).expect(200);
  return (await admin.get("/membership-applications").expect(200)).body.open.at(-1);
}
const accept = (id: string, people: Body[], over: Body = {}, as = admin) => as.post(`/membership-applications/${id}/accept`).send({ startsOn: day(0), people, ...over });
/** Früheres Mitglied: Mitgliedschaft abgelaufen, Eintrag noch in der Aufbewahrung. */
async function former(over: Body = {}) {
  const [row] = await db.insert(e).values({ clubId, kind: "person", firstName: "Jana", lastName: "Neu", ...over }).returning();
  await db.insert(s.clubMemberships).values({ clubId, entryId: row!.id, typeId: type.Passiv!, validFrom: day(-800), validTo: day(-400) });
  return row!.id;
}
const entries = () => db.select().from(e).where(eq(e.clubId, clubId)).orderBy(e.createdAt, e.firstName);

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
async function start(config = cfg) {
  const { module, auth } = appModule(config);
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  const x = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await x.init();
  return x;
}

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`).finally(() => pg.pool.end());
  await runMigrations(URL);
  conn = createDb(URL); db = conn.db;
  ({ clubId } = await seedDummy(db));
  app = await start();
  worker = new NotificationWorker(db, cfg, async (m) => { if (failing) throw new Error("SMTP weg"); outbox.push(m); }, async () => ({ status: "ok" }) as never);
  [admin, coach] = await Promise.all(["admin@dummy.test", "trainer@dummy.test"].map(login)) as [Agent, Agent];
  await admin.put("/club/modules/members").send({ enabled: true }).expect(200);
  areaId = (await db.insert(s.areas).values({ clubId, name: "M27 Eishockey" }).returning())[0]!.id;
  type = Object.fromEntries((await admin.get("/member-settings").expect(200)).body.types.map((t: { name: string; id: string }) => [t.name, t.id]));
  await admin.get("/membership-applications").expect(404); // Untermodul noch aus
  await admin.put("/club/modules/member_applications").send({ enabled: true }).expect(200);
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });
beforeEach(async () => {
  failing = false;
  await db.delete(a); await db.delete(s.notifications); await db.delete(e).where(eq(e.clubId, clubId)); await db.delete(s.families);
  await db.update(s.memberSettings).set({ applicationLimitNotifiedAt: null });
  await settings().expect(200);
});

describe("M27 D: Formular", () => {
  it("404 ohne Modul, mit falscher Kennung, nicht veröffentlicht oder ohne TRUSTED_PROXIES", async () => {
    const show = (slug = "ehc-muster") => anon("get", `/public/membership-applications/${slug}`);
    const f = (await show().expect(200)).body;
    expect(f).toMatchObject({ statutes: STATUTES, privacy: PRIVACY, types: [{ name: "Aktiv" }, { name: "Passiv" }], today: day(0) });
    expect(Object.keys(f).sort()).toEqual(["areas", "club", "privacy", "statutes", "today", "types", "version"]);
    await show("ehc-anders").expect(404); await show("Ehc%20Muster").expect(404);
    await admin.put("/club/modules/member_applications").send({ enabled: false }).expect(200);
    await show().expect(404);
    await anon("post", "/public/membership-applications/ehc-muster").send({ version: 1, accepted: true, data: form() }).expect(404);
    await admin.put("/club/modules/member_applications").send({ enabled: true }).expect(200);
    await settings({ published: false }).expect(200);
    await show().expect(404);

    const other = await start({ ...cfg, TRUSTED_PROXIES: undefined });
    try {
      const agent = request.agent(other.getHttpServer());
      await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email: "admin@dummy.test", password: "dummy-passwort" }).expect(200);
      const body = { slug: "ehc-muster", statutes: STATUTES, privacy: PRIVACY, typeIds: [type.Aktiv] };
      await agent.put("/membership-applications/settings").send({ ...body, published: true }).expect(409);
      await agent.put("/membership-applications/settings").send({ ...body, published: false }).expect(200);
      await settings().expect(200);
      await request(other.getHttpServer()).get("/public/membership-applications/ehc-muster").expect(404);
    } finally { await other.close(); }
  });

  it("nur Admins richten es ein; ein neuer Text ist eine neue Fassung, die alte gilt beim Absenden nicht mehr", async () => {
    await coach.get("/membership-applications/settings").expect(403);
    await coach.get("/membership-applications").expect(403);
    const before = await version();
    await settings().expect(200);
    expect(await version()).toBe(before);
    await settings({ privacy: `${PRIVACY} Neu.` }).expect(200);
    expect(await version()).toBe(before + 1);
    expect((await submit(form(), { version: before })).status).toBe(409);
    await settings({ slug: "bestaetigen" }).expect(400);
    await settings({ slug: "Ehc Muster" }).expect(400);
    await settings({ typeIds: [] }).expect(400);
    const [other] = await db.insert(s.clubs).values({ name: "Anderer" }).returning();
    await db.insert(s.memberSettings).values({ clubId: other!.id, applicationSlug: "vergeben" });
    await settings({ slug: "vergeben" }).expect(409);
    await db.delete(s.clubs).where(eq(s.clubs.id, other!.id));
  });

  it("prüft Personen, Sorgeberechtigte und Auswahl", async () => {
    const bad: [string, Body][] = [
      ["ab 18 ohne E-Mail", form({ persons: [adult({ email: "" })] })], ["Kind ohne Sorgeberechtigte", form({ persons: [kid()] })],
      ["eine ohne Erklärung", form({ persons: [kid()], guardians: [guardian()] })], ["zwei und allein", form({ persons: [kid()], guardians: [guardian(), guardian({ firstName: "Paul" })], soleCustody: true })],
      ["zweimal dieselbe", form({ persons: [kid()], guardians: [guardian(), guardian()] })], ["Kind als Sorgeberechtigte", form({ persons: [kid(), kid({ firstName: "Tom" })], guardians: [{ person: 1 }], soleCustody: true })],
      ["Sorgeberechtigte ohne Kind", form({ guardians: [guardian()] })], ["doppelt", form({ persons: [adult(), adult()] })], ["Eintritt gestern", form({ startsOn: day(-1) })], ["Eintritt zu spät", form({ startsOn: day(366) })],
      ["Art nicht zur Wahl", form({ persons: [adult({ typeId: type.Ehrenmitglied })] })], ["fremde Abteilung", form({ persons: [adult({ areaIds: [clubId] })] })],
      ["zu viele", form({ persons: Array.from({ length: 7 }, (_, i) => adult({ firstName: `P${i}` })) })], ["keine Anschrift", form({ street: " " })], ["unbekanntes Feld", form({ note: "x" } as never)],
    ];
    for (const [why, data] of bad) expect((await submit(data)).status, why).toBe(400);
    expect((await submit(form(), { accepted: false })).status).toBe(400);
    expect(await db.select().from(a)).toHaveLength(0);
  });

  it("gleiche Antwort für bekannt und unbekannt; das versteckte Feld speichert nichts", async () => {
    await db.insert(e).values({ clubId, kind: "person", firstName: "Jana", lastName: "Neu", birthDate: born(40), email: "jana@dummy.test" });
    const known = await submit(form()), unknown = await submit(form({ persons: [adult({ firstName: "Ute", email: "ute@dummy.test" })] })), bot = await submit(form(), { website: "https://spam.example" });
    for (const r of [known, unknown, bot]) expect([r.status, r.body]).toEqual([200, { ok: true }]);
    expect(await db.select().from(a)).toHaveLength(2);
  });

  it("noch einmal gesendet nach verlorener Antwort: ein Antrag, eine Mail (#502)", async () => {
    const id = "0b9a3c1e-5d0f-4a51-8f43-6f0c1d2e3a4b";
    const both = await Promise.all([submit(form(), { id }), submit(form(), { id })]);
    for (const r of [...both, await submit(form(), { id })]) expect([r.status, r.body]).toEqual([200, { ok: true }]);
    expect((await db.select().from(a)).map((x) => x.id)).toEqual([id]);
    expect(await flush()).toHaveLength(1);
    // Andere Angaben bekommen vom Formular eine neue Kennung, ältere Formulare senden keine.
    await submit(form(), { id: "0b9a3c1e-5d0f-4a51-8f43-6f0c1d2e3a4c" }); await submit(form());
    expect(await db.select().from(a)).toHaveLength(3);
    expect((await submit(form(), { id: "1" })).status).toBe(400);
  });

  it("höchstens drei unbestätigte Anträge je E-Mail-Adresse und Tag, nach außen dieselbe Antwort (#482)", async () => {
    const family = (over: Body = {}) => form({ persons: [kid()], guardians: [guardian(), guardian({ firstName: "Paul", email: "paul@dummy.test", sameAddress: false })], ...over });
    for (let i = 0; i < 5; i++) expect((await submit(family())).body).toEqual({ ok: true });
    expect(await db.select().from(a)).toHaveLength(3);
    // Auch als zweite Person nicht: Sonst bestätigt jemand mit eigenem Postfach und lässt die Mails an andere gehen.
    await submit(family({ guardians: [guardian({ firstName: "Eva", email: "eva@dummy.test" }), guardian({ firstName: "Paul", email: "paul@dummy.test", sameAddress: false })] }));
    expect(await db.select().from(a)).toHaveLength(3);
    await submit(form({ persons: [adult({ firstName: "Ute", email: "ute@dummy.test" })] }));
    expect(await db.select().from(a)).toHaveLength(4);
    await db.update(s.applicationConfirmations).set({ confirmedAt: new Date() });
    await submit(family());
    expect(await db.select().from(a)).toHaveLength(5);
  });

  it("Grenze je Absenderadresse, nicht für alle; Notgrenze je Verein mit einem Hinweis an die Admins", async () => {
    const v = await version(), send = (from: string) => anon("post", "/public/membership-applications/ehc-muster", from).send({ version: v, accepted: true, data: form() });
    for (let i = 0; i < 20; i++) await send("198.51.100.7").expect(200);
    await send("198.51.100.7").expect(429);
    // Wer sich eine andere Adresse in den Header schreibt, zählt trotzdem mit der echten: Nur der letzte Eintrag vor dem Proxy gilt.
    await request(app.getHttpServer()).post("/public/membership-applications/ehc-muster").set("X-Forwarded-For", "192.0.2.1, 198.51.100.7, 127.0.0.1").send({ version: v, accepted: true, data: form() }).expect(429);
    await send("198.51.100.8").expect(200);
    await db.insert(a).values(Array.from({ length: APPLICATIONS_PER_DAY }, () => ({ clubId, textVersion: v, locale: "de", data: form() as never, expiresAt: new Date(Date.now() + DAY) })));
    await send("198.51.100.9").expect(429); await send("198.51.100.10").expect(429);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.kind, "applications_limit"));
    expect(notes.length).toBeGreaterThan(0);
    expect(new Set(notes.map((n) => n.userId)).size).toBe(notes.length);
  });
});

describe("M27 D: Bestätigen", () => {
  it("vor der ersten Bestätigung geht genau eine Mail hinaus, ohne Text aus dem Formular; ansehen bestätigt nichts", async () => {
    expect((await submit(form({ persons: [kid()], guardians: [guardian(), guardian({ firstName: "Paul", email: "paul@dummy.test", sameAddress: false })] }))).status).toBe(200);
    const first = await flush();
    expect(first.map((m) => m.to)).toEqual(["petra@dummy.test"]);
    for (const word of ["Mia", "Petra", "Paul", "Neu", "Eisweg"]) expect(first[0]!.text + first[0]!.subject).not.toContain(word);
    expect(await flush()).toHaveLength(0);

    const token = tokenIn(first[0]!);
    const see = async (t: string) => anon("post", "/public/membership-confirmations/preview").send({ token: t });
    for (let i = 0; i < 2; i++) expect((await see(token)).body).toMatchObject({ state: "ask", name: "Petra Neu", guardian: true, first: true, others: 1, persons: [{ name: "Mia Neu", type: "Aktiv" }], soleCustody: false });
    expect(JSON.stringify((await see(token)).body)).not.toMatch(/Eisweg|Paul|paul@/);
    expect((await admin.get("/membership-applications").expect(200)).body).toMatchObject({ pending: 1, open: [] });
    expect(await flush()).toHaveLength(0);
    await admin.post(`/membership-applications/${(await db.select().from(a))[0]!.id}/accept`).send({ startsOn: day(0), people: [{}, {}, {}] }).expect(404);

    expect((await answer(token).expect(200)).body).toEqual({ waiting: 1 });
    expect((await answer(token).expect(200)).body).toMatchObject({ again: true }); // Link zweimal
    expect((await see(token)).body).toEqual({ state: "done", club: expect.any(String) });
    const second = await flush();
    expect(second.map((m) => m.to)).toEqual(["paul@dummy.test"]);
    expect(second[0]!.text).not.toContain("Mia");
    expect((await answer(tokenIn(second[0]!)).expect(200)).body).toEqual({ waiting: 0 });
    expect((await flush()).map((m) => [m.to, m.subject.includes("vollständig")])).toEqual([["petra@dummy.test", true]]);
    expect((await admin.get("/me").expect(200)).body.memberTodo).toBe(1);
    expect((await admin.get("/admin/status").expect(200)).body.todo.memberRequests).toBe(1); // auch in der Übersicht der Verwaltung
    expect((await admin.get("/membership-applications").expect(200)).body).toMatchObject({ pending: 0, open: [{ hints: [], confirmations: [{ name: "Petra Neu", guardian: true }, { name: "Paul Neu", guardian: true }] }] });
  });

  it("abgelaufen, falsch, abgelehnt: Der Link gilt nicht mehr und der Antrag ist weg", async () => {
    await submit(form());
    const token = tokenIn((await flush())[0]!);
    await answer("x".repeat(43)).expect(404); await answer("zu-kurz-aber-lang-genug").expect(404);
    await db.update(a).set({ expiresAt: new Date(Date.now() - 1000) });
    await answer(token).expect(404);
    await runRetention(db);
    expect(await db.select().from(a)).toHaveLength(0);
    await submit(form());
    expect((await answer(tokenIn((await flush())[0]!), false).expect(200)).body).toMatchObject({ deleted: true });
    expect(await db.select().from(a)).toHaveLength(0);
  });

  it("Mail ohne Konto (F7): einmal verschickt, nach fünf Versuchen gescheitert, mit dem Antrag gelöscht", async () => {
    await submit(form());
    const due = () => db.update(s.notifications).set({ nextAttemptAt: new Date(Date.now() - 1000) });
    const state = async () => (await db.select().from(s.notifications).where(eq(s.notifications.kind, "application_confirm")))[0];
    failing = true;
    for (let i = 0; i < 6; i++) { await due(); await flush(); }
    expect(await state()).toMatchObject({ status: "failed", attempts: 5, userId: null, channel: "email" });
    failing = false; await due();
    expect(await flush()).toHaveLength(0);
    await db.delete(a);
    expect(await state()).toBeUndefined();
    await submit(form()); await db.delete(a);
    expect(await flush()).toHaveLength(0);
    // Genau ein Empfänger, und ohne Konto nur per E-Mail.
    await submit(form());
    const [who] = await db.select().from(c), [user] = await db.select().from(s.users).limit(1);
    for (const bad of [{}, { userId: user!.id, confirmationId: who!.id }, { confirmationId: who!.id, channel: "push" }]) await expect(db.insert(s.notifications).values({ clubId, kind: "x", payload: {}, ...bad })).rejects.toThrow();
  });
});

describe("M27 D: Entscheiden", () => {
  it("Familie mit Kind: Einträge, Familie, Sorgeberechtigte, Mitgliedschaften und Nachweis; die Angaben sind danach weg", async () => {
    const x = await complete(form({ startsOn: day(10), persons: [adult(), kid({ areaIds: [areaId], gender: "f" })], guardians: [{ person: 0 }, guardian({ firstName: "Paul", email: "paul@dummy.test", sameAddress: false })] }));
    expect(x).toMatchObject({ startsOn: day(10), hints: [], waiting: false, people: [{ name: "Jana Neu", guardian: true, minor: false, type: "Aktiv" }, { name: "Mia Neu", minor: true, areas: ["M27 Eishockey"] }, { name: "Paul Neu", role: "guardian", sameAddress: false }] });
    await coach.post(`/membership-applications/${x.id}/accept`).send({ startsOn: day(0), people: [{}, {}, {}] }).expect(403);
    await accept(x.id, [{}, {}]).expect(400);
    await flush(); // „vollständig“
    const { entryIds } = (await accept(x.id, [{}, {}, {}], { startsOn: day(10) }).expect(200)).body as { entryIds: string[] };
    const get = async (id: string) => (await admin.get(`/address-entries/${id}`).expect(200)).body;
    const [jana, mia, paul] = await Promise.all(entryIds.map(get));
    expect(jana).toMatchObject({ name: "Jana Neu", street: "Eisweg 4", email: "jana@dummy.test", memberships: [{ type: "Aktiv", validFrom: day(10), validTo: null }], applications: [{ confirmations: [{ name: "Jana Neu", guardian: false }] }] });
    expect(mia).toMatchObject({ gender: "f", areas: [{ area: "M27 Eishockey" }], family: { members: [{ name: "Jana Neu" }] }, guardians: expect.arrayContaining([expect.objectContaining({ name: "Jana Neu" }), expect.objectContaining({ name: "Paul Neu" })]) });
    expect(mia.applications[0].confirmations.map((y: { name: string }) => y.name)).toEqual(["Jana Neu", "Paul Neu"]);
    expect(paul).toMatchObject({ street: null, family: null, memberships: [], hasPurpose: true, applications: [] });
    const [row] = await db.select().from(a);
    expect(row).toMatchObject({ status: "accepted", data: null });
    expect(await db.select().from(c)).toHaveLength(1);
    const [log] = await db.select().from(s.auditLog).where(sql`${s.auditLog.subject}->>'op' = 'application:accept'`).orderBy(desc(s.auditLog.at)).limit(1);
    expect(log!.subject).toEqual({ op: "application:accept", applicationId: x.id, count: 3, addressEntryIds: entryIds });
    await accept(x.id, [{}, {}, {}]).expect(409);

    await runRetention(db); // die Mail wartet noch
    expect(await db.select().from(a)).toHaveLength(1);
    expect((await flush()).map((m) => [m.to, m.subject.includes("Willkommen")])).toEqual([["jana@dummy.test", true]]);
    await runRetention(db);
    expect(await db.select().from(a)).toHaveLength(0);
    expect(await entries()).toHaveLength(3);
  });

  it("Prüfhinweise (F10): gleiche Adressen und allein sorgeberechtigt gehen nur mit „geprüft“", async () => {
    const same = await complete(form({ persons: [kid({ email: "petra@dummy.test" })], guardians: [guardian(), guardian({ firstName: "Paul" })] }));
    expect(same.hints).toEqual(["same_email_guardians", "same_email_child"]);
    await accept(same.id, [{}, {}, {}]).expect(400);
    await accept(same.id, [{}, {}, {}], { checked: true }).expect(200);
    const alone = await complete(form({ persons: [kid({ firstName: "Tom" })], guardians: [guardian()], soleCustody: true }));
    expect(alone.hints).toEqual(["sole_custody"]);
    await accept(alone.id, [{}, {}]).expect(400);
    await accept(alone.id, [{}, {}], { checked: true }).expect(200);
  });

  it("Kind, das der Verein schon kennt: neue Sorgeberechtigte nur mit „geprüft“", async () => {
    const first = await complete(form({ persons: [kid()], guardians: [guardian(), guardian({ firstName: "Paul", email: "paul@dummy.test" })] }));
    const { entryIds: [childId, petra, paul] } = (await accept(first.id, [{}, {}, {}]).expect(200)).body;
    const again = (g: ApplicationData["guardians"]) => complete(form({ persons: [kid()], guardians: g }));
    const other = await again([guardian(), guardian({ firstName: "Olaf", email: "olaf@dummy.test" })]);
    expect(other.people[0].entries).toMatchObject([{ id: childId, guardians: [expect.stringContaining("Paul"), expect.stringContaining("Petra")] }]);
    await accept(other.id, [{ entryId: childId }, { entryId: petra }, {}]).expect(400);
    expect(await db.select().from(s.entryGuardians).where(eq(s.entryGuardians.childEntryId, childId))).toHaveLength(2);
    await accept(other.id, [{ entryId: childId }, { entryId: petra }, {}], { checked: true }).expect(200);
    // Dieselben wie bisher: nichts Neues, kein Haken nötig.
    const same = await again([guardian(), guardian({ firstName: "Paul", email: "paul@dummy.test" })]);
    await accept(same.id, [{ entryId: childId }, { entryId: petra }, { entryId: paul }]).expect(200);
  });

  it("vorhandene Einträge: nur Leeres ergänzen, keine zweite Mitgliedschaft, Athlet aus dem Kader verknüpfen", async () => {
    const old = await former({ birthDate: born(40), street: "Alte Gasse 1", city: "Altstadt" });
    const x = await complete(form());
    expect(x.people[0].entries).toMatchObject([{ id: old, membership: "ended", city: "Altstadt" }]);
    await accept(x.id, [{ entryId: old }]).expect(200);
    expect((await entries())[0]).toMatchObject({ id: old, street: "Alte Gasse 1", email: "jana@dummy.test" });
    const again = await complete(form({ persons: [adult(), adult({ firstName: "Ute", email: "ute@dummy.test" })] }));
    expect(again.people[0].entries[0].membership).toBe("running");
    await accept(again.id, [{ entryId: old }, { entryId: old }]).expect(400);
    await accept(again.id, [{ entryId: old }, {}]).expect(200);
    const d = (await admin.get(`/address-entries/${old}`).expect(200)).body;
    expect(d.memberships).toHaveLength(2);
    expect(d.family.members).toMatchObject([{ name: "Ute Neu" }]);

    const [p] = await db.select().from(s.players).where(eq(s.players.clubId, clubId)).limit(1);
    const squad = await complete(form({ persons: [adult({ firstName: p!.firstName, lastName: p!.lastName, birthDate: p!.birthDate, email: "petra@dummy.test" })], guardians: [guardian({ email: "g@dummy.test" })], soleCustody: true }));
    expect(squad.people[0].players).toMatchObject([{ id: p!.id, birthDate: p!.birthDate }]);
    const { entryIds } = (await accept(squad.id, [{ playerId: p!.id }, {}], { checked: true }).expect(200)).body;
    expect((await admin.get(`/address-entries/${entryIds[0]}`).expect(200)).body).toMatchObject({ playerLinked: true, birthDate: p!.birthDate });
  });

  it("ausgetreten, aber noch nicht draußen: Die neue Mitgliedschaft schließt an", async () => {
    const [row] = await db.insert(e).values({ clubId, kind: "person", firstName: "Jana", lastName: "Neu", email: "jana@dummy.test" }).returning();
    await db.insert(s.clubMemberships).values({ clubId, entryId: row!.id, typeId: type.Passiv!, validFrom: day(-800), validTo: day(30) });
    await db.insert(s.membershipAreas).values({ clubId, entryId: row!.id, areaId, validFrom: day(-800) });
    const x = await complete(form({ persons: [adult({ areaIds: [areaId] })] }));
    expect(x.people[0].entries).toMatchObject([{ membership: "running", memberUntil: day(30) }]);
    await accept(x.id, [{ entryId: row!.id }]).expect(200);
    const d = (await admin.get(`/address-entries/${row!.id}`).expect(200)).body;
    expect(d.memberships.map((m: Body) => [m.type, m.validFrom, m.validTo]).sort()).toEqual([["Passiv", day(-800), day(30)], ["Aktiv", day(31), null]].sort());
    expect(d.areas).toHaveLength(1);
  });

  it("Ende 31.12.9999 gilt als unbefristet", async () => {
    const [row] = await db.insert(e).values({ clubId, kind: "person", firstName: "Jana", lastName: "Neu", email: "jana@dummy.test" }).returning();
    await db.insert(s.clubMemberships).values({ clubId, entryId: row!.id, typeId: type.Passiv!, validFrom: day(-800), validTo: "9999-12-31" });
    await accept((await complete(form())).id, [{ entryId: row!.id }]).expect(200);
    expect((await admin.get(`/address-entries/${row!.id}`).expect(200)).body.memberships).toHaveLength(1);
  });

  it("Löschliste nach einer Wiederherstellung: gelöschte Anträge und die später gelöschter Personen kommen nicht zurück", async () => {
    const sqlList = readFileSync(new globalThis.URL("../../../scripts/erasures-export.sql", import.meta.url), "utf8");
    const people = (name: string) => form({ persons: [adult({ firstName: name, email: `${name.toLowerCase()}@dummy.test` })] });
    const [gone, kept, erased] = [await complete(people("Ada")), await complete(people("Bea")), await complete(people("Cleo"))];
    const before = await db.select().from(a);
    await admin.post(`/membership-applications/${gone.id}/decline`).expect(200);
    await admin.delete(`/membership-applications/${gone.id}`).expect(204);
    await accept(kept.id, [{}]).expect(200);
    const { entryIds: [id] } = (await accept(erased.id, [{}]).expect(200)).body;
    await admin.delete(`/address-entries/${id}`).expect(204);
    const selects = sqlList.split(";").map((q) => q.replace(/^\s*--.*$/gm, "").trim()).filter((q) => q.startsWith("select"));
    const list: string[] = [];
    for (const q of selects) for (const r of (await conn.pool.query(q)).rows) list.push(typeof r === "object" && typeof Object.values(r)[0] === "string" ? Object.values(r)[0] as string : JSON.stringify(Object.values(r)[0]));
    // Stand der Sicherung: alle drei noch offen.
    await db.delete(a); await db.insert(a).values(before);
    expect((await applyErasures(db, list.join("\n"))).applications).toBe(2);
    expect((await db.select().from(a)).map((x) => x.id)).toEqual([kept.id]);
    admin = await login("admin@dummy.test"); // Nachholen beendet alle Anmeldungen.
  });

  it("zwei gleichzeitige Zusagen: ein Mitglied", async () => {
    const x = await complete(form());
    const both = await Promise.all([accept(x.id, [{}]), accept(x.id, [{}])]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await entries()).toHaveLength(1);
  });

  it("ablehnen: Mail ohne Begründung, 90 Tage Rückfragen, vorher auf Wunsch löschen; vergessene nach 180 Tagen", async () => {
    const x = await complete(form());
    await admin.delete(`/membership-applications/${x.id}`).expect(404);
    await admin.post(`/membership-applications/${x.id}/decline`).expect(200);
    await admin.post(`/membership-applications/${x.id}/decline`).expect(409);
    expect((await flush()).map((m) => m.to)).toEqual(["jana@dummy.test"]);
    expect((await admin.get("/membership-applications").expect(200)).body).toMatchObject({ open: [], declined: [{ id: x.id, names: ["Jana Neu"] }] });
    await runRetention(db, new Date(Date.now() + 89 * DAY));
    expect(await db.select().from(a)).toHaveLength(1);
    await runRetention(db, new Date(Date.now() + 91 * DAY));
    expect(await db.select().from(a)).toHaveLength(0);
    const y = await complete(form());
    await admin.post(`/membership-applications/${y.id}/decline`).expect(200);
    await admin.delete(`/membership-applications/${y.id}`).expect(204);

    await complete(form());
    for (const n of [13, 15, 16]) await runRetention(db, new Date(Date.now() + n * DAY));
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.kind, "applications_waiting"));
    expect(new Set(notes.map((n) => n.userId)).size).toBe(notes.length);
    expect(notes.length).toBeGreaterThan(0);
    await runRetention(db, new Date(Date.now() + 181 * DAY));
    expect(await db.select().from(a)).toHaveLength(0);
  });

  it("Nachweis steht in der Auskunft und zieht beim Zusammenführen mit", async () => {
    const x = await complete(form());
    const { entryIds: [id] } = (await accept(x.id, [{}]).expect(200)).body;
    const keep = await former();
    await admin.post("/address-entries/merge").send({ keepId: keep, dropId: id, take: [] }).expect(200);
    expect(await addressEntryExport(db, eq(e.id, keep))).toMatchObject([{ applications: [{ textVersion: expect.any(Number), statutes: STATUTES, confirmations: [{ name: "Jana Neu" }] }] }]);
  });
});

it("Reihenfolge der Zustimmungen: Sorgeberechtigte zuerst, danach weitere Erwachsene", () => {
  const d = form({ persons: [adult(), kid(), adult({ firstName: "Ute", email: "ute@dummy.test" })], guardians: [guardian({ firstName: "Paul" }), { person: 0 }] }) as unknown as ApplicationData;
  expect(confirmersOf(d, day(0)).map((x) => [x.name, x.self, x.guardian])).toEqual([["Paul Neu", false, true], ["Jana Neu", true, true], ["Ute Neu", true, false]]);
});
