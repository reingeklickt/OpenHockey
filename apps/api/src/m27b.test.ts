import "reflect-metadata";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { readFileSync } from "node:fs";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { localDate, type Action } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

// M27 Teil B: Import, Export, Listen, Sammeländerung, Zusammenführen (docs/Mitglieder-Plan.md, Abschnitt 10)
const DB = "openhockey_m27b_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
type Body = Record<string, unknown>;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let conn: ReturnType<typeof createDb>;
let db: ReturnType<typeof createDb>["db"];
let admin: Agent, office: Agent, groupId: string, areaId: string, fieldId: string;
let type: Record<string, string>, label: Record<string, string>;
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.parse(localDate(new Date(), "Europe/Berlin")) + offset * DAY).toISOString().slice(0, 10);
const e = s.addressEntries;
const lastAudit = async (action: string) => (await db.select().from(s.auditLog).where(eq(s.auditLog.action, action)).orderBy(desc(s.auditLog.at)).limit(1))[0]!.subject as Body;
const row = async (id: string) => (await db.select().from(e).where(eq(e.id, id)))[0]!;
const periods = async (id: string) => (await db.select({ type: s.membershipTypes.name, from: s.clubMemberships.validFrom, to: s.clubMemberships.validTo }).from(s.clubMemberships)
  .innerJoin(s.membershipTypes, eq(s.membershipTypes.id, s.clubMemberships.typeId)).where(eq(s.clubMemberships.entryId, id)).orderBy(asc(s.clubMemberships.validFrom)));
const member = async (body: Body = {}) => (await admin.post("/address-entries").send({ kind: "person", firstName: "Mia", lastName: "Muster", membership: { typeId: type.Aktiv, validFrom: day(-400) }, ...body }).expect(201)).body.id as string;
const grant = async (...actions: Action[]) => {
  await db.delete(s.groupGrants).where(eq(s.groupGrants.groupId, groupId));
  if (actions.length) await db.insert(s.groupGrants).values(actions.map((action) => ({ groupId, action })));
};
const player = async (firstName: string, birthDate = "2012-05-01") => (await db.insert(s.players).values({ clubId: ids.clubId, firstName, lastName: "Kufe", birthDate }).returning())[0]!.id;
const csvSend = (csv: string, apply = false, agent = admin) => agent.post("/imports/members").send({ csv, apply });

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
  conn = createDb(URL);
  db = conn.db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, office] = await Promise.all(["admin@dummy.test", "trainer@dummy.test"].map(login)) as [Agent, Agent];
  const officeId = (await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test")))[0]!.id;
  groupId = (await db.insert(s.groups).values({ clubId: ids.clubId, name: "Geschäftsstelle" }).returning())[0]!.id;
  await db.insert(s.groupMembers).values({ groupId, userId: officeId, validFrom: new Date(Date.now() - DAY) });
  await admin.post("/imports/members").send({ csv: "x", apply: false }).expect(404); // Modul noch aus
  await admin.put("/club/modules/members").send({ enabled: true }).expect(200);
  areaId = (await db.insert(s.areas).values({ clubId: ids.clubId, name: "M27 Eishockey" }).returning())[0]!.id;
  fieldId = (await admin.post("/entry-fields").send({ name: "Trikot Größe", type: "choice", options: ["S", "M"] }).expect(201)).body.id;
  const st = (await admin.get("/member-settings").expect(200)).body;
  const byName = (list: { name: string; id: string }[]) => Object.fromEntries(list.map((t) => [t.name, t.id]));
  type = byName(st.types); label = byName(st.labels);
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });
beforeEach(async () => { await db.delete(e).where(eq(e.clubId, ids.clubId)); await db.delete(s.families); await grant(); });

describe("M27 B: Import", () => {
  const HEAD = "Mitgliedsnummer;Vorname;Nachname;Geburtsdatum;Geschlecht;Straße;PLZ;Ort;E-Mail;Telefon;Mitgliedsart;Eintritt;Austritt;Abteilungen;Familie;Kennzeichen;Feld: Trikot Größe\n";
  const FILE = `${HEAD}5;Mia;Muster;14.03.2013;weiblich;Eisweg 4;00000;Talsee;;+49 000 123;Aktiv;01.09.2019;;M27 Eishockey;Muster;;m
;Jana;Muster;02.06.1984;;Eisweg 4;00000;Talsee;jana@beispiel.test;;Passiv;01.09.2019;;;Muster;Spender;\n`;

  it("Vorschau zeigt dasselbe wie das Übernehmen, ein zweites Mal ändert nichts, das Protokoll nennt keine Werte", async () => {
    await admin.put("/member-settings").send({ nextNumber: 5 }).expect(200);
    const preview = (await csvSend(FILE).expect(200)).body;
    expect(preview).toMatchObject({ applied: false, errors: [], counts: { new: 2, updated: 0, exists: 0, invites: 0 } });
    expect(await db.select().from(e)).toHaveLength(0);
    const applied = (await csvSend(FILE, true).expect(200)).body;
    expect(applied).toMatchObject({ ...preview, applied: true });
    const [jana, mia] = await db.select().from(e).orderBy(asc(e.firstName));
    expect(mia).toMatchObject({ memberNumber: "5", phone: "+49 000 123", extra: { [fieldId]: "M" }, gender: "f" });
    // Nummer 5 steht in der Datei, die vergebene weicht aus.
    expect(jana).toMatchObject({ memberNumber: "6", familyId: mia!.familyId, email: "jana@beispiel.test" });
    expect(mia!.familyId).not.toBeNull();
    expect(await lastAudit("member:manage")).toEqual({ op: "data_import", kind: "members", rows: 2 });
    expect((await csvSend(FILE, true).expect(200)).body.counts).toEqual({ new: 0, updated: 0, exists: 2, invites: 0 });
    expect(await db.select().from(s.families)).toHaveLength(1);
  });

  it("überschreibt nichts, füllt nur leere Angaben; eine abweichende Mitgliedschaft bleibt mit Hinweis", async () => {
    const id = await member({ birthDate: "2013-03-14", city: "Altstadt", email: "alt@beispiel.test" });
    const r = (await csvSend(FILE, true).expect(200)).body;
    expect(r.counts).toMatchObject({ new: 1, updated: 1 });
    expect(r.warnings.map((w: { message: string }) => w.message).join()).toMatch(/Mitgliedschaft in der Datei weicht/);
    expect(await row(id)).toMatchObject({ city: "Altstadt", street: null, email: "alt@beispiel.test", phone: "+49 000 123" });
    expect(await periods(id)).toEqual([{ type: "Aktiv", from: day(-400), to: null }]);
  });

  it("zwei Zeilen zum selben Eintrag: Was die erste gefüllt hat, überschreibt die zweite nicht", async () => {
    const id = await member({ birthDate: "2013-03-14", memberNumber: "9" });
    await csvSend("mitgliedsnummer;vorname;nachname;geburtsdatum;telefon\n9;Mia;Muster;;+49 000 1\n;Mia;Muster;14.03.2013;+49 000 2", true).expect(200);
    expect((await row(id))!.phone).toBe("+49 000 1");
  });

  it("vor 3 Jahren ausgetreten wird übersprungen, vor 3 Monaten nicht; ein Kennzeichen hält auch den alten", async () => {
    const head = "vorname;nachname;geburtsdatum;mitgliedsart;eintritt;austritt;kennzeichen\n";
    const r = (await csvSend(`${head}Alt;Weg;01.01.1980;Aktiv;${day(-3000)};${day(-3 * 365)};\nKurz;Weg;01.01.1980;Aktiv;${day(-3000)};${day(-90)};\nAlt;Sponsor;01.01.1980;Aktiv;${day(-3000)};${day(-3 * 365)};Sponsor`, true).expect(200)).body;
    expect(r.counts).toMatchObject({ new: 2, exists: 0 });
    expect(r.warnings).toHaveLength(1);
    expect((await db.select().from(e)).map((x) => `${x.firstName} ${x.lastName}`).sort()).toEqual(["Alt Sponsor", "Kurz Weg"]);
  });

  it("gleicher Name ohne Geburtsdatum: Hinweis, nichts Neues; Treffer im Kader wird nur vorgeschlagen", async () => {
    await member();
    const head = "vorname;nachname;geburtsdatum;mitgliedsart;eintritt\n";
    const r = (await csvSend(`${head}Mia;Muster;;Aktiv;01.01.2020`, true).expect(200)).body;
    expect(r).toMatchObject({ counts: { new: 0, exists: 1 }, warningCount: 1 });
    await player("Lena");
    const k = (await csvSend(`${head}Lena;Kufe;01.05.2012;Aktiv;01.01.2020`, true).expect(200)).body;
    expect(k.warnings[0].message).toMatch(/steht auch im Kader/);
    expect((await db.select().from(e).where(eq(e.firstName, "Lena")))[0]!.playerId).toBeNull();
  });

  it("Fehler nennen Zeile und Grund: unbekannte Art, fremde Nummer, kein Grund, doppelt, unbekanntes Feld, Formel", async () => {
    await member({ memberNumber: "77" });
    const problems = async (csv: string) => (await csvSend(csv).expect(200)).body.errors.map((x: { line: number; message: string }) => `${x.line} ${x.message}`);
    const head = "mitgliedsnummer;vorname;nachname;mitgliedsart;eintritt;telefon\n";
    expect(await problems(`${head}1;A;B;Gold;01.01.2020;`)).toEqual([expect.stringMatching(/^2 Spalte mitgliedsart: „Gold“ gibt es nicht. Vorhanden: /)]);
    expect(await problems(`${head}77;A;B;Aktiv;01.01.2020;`)).toEqual([expect.stringMatching(/^2 Mitgliedsnummer 77 gehört schon zu Mia Muster/)]);
    expect(await problems(`${head}1;A;B;;;`)).toEqual([expect.stringMatching(/^2 Ohne Mitgliedschaft und ohne Kennzeichen/)]);
    expect(await problems(`${head}1;A;B;Aktiv;01.01.2020;\n1;C;D;Aktiv;01.01.2020;`)).toEqual([expect.stringMatching(/^3 Doppelt in der Datei/)]);
    expect(await problems(`${head}1;A;B;Aktiv;01.01.2020;+1+cmd`)).toEqual([expect.stringMatching(/^2 Zelle beginnt mit/)]);
    expect(await problems(`vorname;nachname;feld:Gibtsnicht\nA;B;x`)).toEqual([expect.stringMatching(/^1 Eigene Felder gibt es nicht/)]);
  });

  it("nur Admins, auch nicht mit Adressbuchrecht", async () => {
    await grant("member:manage");
    await csvSend(FILE, true, office).expect(403);
  });
});

describe("M27 B: Herunterladen und gespeicherte Listen", () => {
  const body = { filter: { status: "members" }, fields: ["last_name", "first_name", "city", "type", "labels"] };
  it("braucht ein eigenes Recht und das Recht, die Liste zu sehen; Protokoll ohne Werte; Formeln entschärft", async () => {
    await member({ city: "=1+1", labels: [{ labelId: label.Spender }] });
    await member({ firstName: "Nicht", membership: undefined, labels: [{ labelId: label.Sponsor }] });
    for (const g of [[], ["member:view"], ["member:manage"], ["member:export"]] as Action[][]) { await grant(...g); await office.post("/address-entries/export").send(body).expect(403); }
    await grant("member:view", "member:export");
    const r = (await office.post("/address-entries/export").send(body).expect(200)).body;
    expect(r.csv).toBe("\uFEFFNachname;Vorname;Ort;Mitgliedsart;Kennzeichen\r\nMuster;Mia;'=1+1;Aktiv;Spender\r\n");
    await admin.post("/address-entries/export").send({ ...body, filter: { status: "all", q: "Mia" } }).expect(200);
    expect(await lastAudit("member:export")).toEqual({ fields: body.fields, filter: { status: "all", search: true }, rows: 1 });
  });

  it("alle Spalten, eigenes Feld, Sorgeberechtigte; englische Überschriften; fremdes Feld 404", async () => {
    const child = await member({ birthDate: day(-3650), extra: { [fieldId]: "S" }, areaIds: [areaId] });
    await admin.post("/address-entries").send({ kind: "person", firstName: "Jana", lastName: "Muster", email: "jana@beispiel.test", phone: "+49 1", guardianOf: child, familyWith: child }).expect(201);
    const r = (await admin.post("/address-entries/export").set("Accept-Language", "en").send({ filter: { status: "members" }, fields: ["joined", "areas", "family", "guardian_contacts", `field:${fieldId}`] }).expect(200)).body;
    expect(r.csv).toContain("Joined;Departments;Family;Guardian contact details;Trikot Größe");
    expect(r.csv).toContain(`${day(-400)};M27 Eishockey;Muster;"Jana Muster, jana@beispiel.test, +49 1";S`);
    await admin.post("/address-entries/export").send({ filter: {}, fields: [`field:${areaId}`] }).expect(404);
  });

  it("die heruntergeladene Liste lässt sich wieder einlesen, ohne etwas zu ändern", async () => {
    await member({ birthDate: "2013-03-14", phone: "+49 000 1", street: "Eisweg 4", city: "Talsee", gender: "f", areaIds: [areaId] });
    const { csv } = (await admin.post("/address-entries/export").send({ filter: {}, fields: ["member_number", "last_name", "first_name", "birth_date", "gender", "street", "city", "phone", "type", "joined", "left", "areas", "labels"] }).expect(200)).body;
    expect((await csvSend(csv).expect(200)).body).toMatchObject({ errors: [], warnings: [], counts: { new: 0, updated: 0, exists: 1 } });
  });

  it("Listen: sehen mit view, ändern mit manage, Name einmalig, kein Suchtext", async () => {
    const list = { name: "Aktive", filter: { status: "members", typeId: type.Aktiv }, fields: ["last_name"] };
    await grant("member:view");
    await office.post("/entry-lists").send(list).expect(403);
    const { id } = (await admin.post("/entry-lists").send(list).expect(201)).body;
    await admin.post("/entry-lists").send({ ...list, name: "aktive" }).expect(409);
    await admin.post("/entry-lists").send({ ...list, name: "X", filter: { q: "Mia" } }).expect(400);
    expect((await office.get("/entry-lists").expect(200)).body).toEqual([{ id, ...list }]);
    await admin.put(`/entry-lists/${id}`).send({ ...list, name: "Aktive 2" }).expect(200);
    await office.delete(`/entry-lists/${id}`).expect(403);
    await admin.delete(`/entry-lists/${id}`).expect(204);
    const log = (await admin.get("/admin/audit?category=club&limit=10").expect(200)).body.entries as { op: string; object: string | null }[];
    expect(log.slice(0, 3).map((x) => [x.op, x.object])).toEqual([["list:delete", "Aktive 2"], ["list:update", "Aktive 2"], ["list:add", "Aktive"]]);
  });
});

describe("M27 B: Sammeländerung", () => {
  const bulk = (change: Body, checksum?: string, filter: Body = { status: "members" }) => admin.post("/address-entries/bulk").send({ filter, change, ...(checksum ? { checksum } : {}) });
  const run = async (change: Body, filter?: Body) => { const p = (await bulk(change, undefined, filter).expect(200)).body; return (await bulk(change, p.checksum, filter).expect(200)).body; };

  it("Mitgliedsart ab Datum: alter Zeitraum endet am Vortag, Austritt bleibt; wer sie schon hat, zählt nicht", async () => {
    const a = await member(), b = await member({ firstName: "Ben", membership: { typeId: type.Aktiv, validFrom: day(-400), validTo: day(100) } });
    await member({ firstName: "Pia", membership: { typeId: type.Passiv, validFrom: day(-400) } });
    const change = { kind: "type", typeId: type.Passiv, validFrom: day(10) };
    const p = (await bulk(change).expect(200)).body;
    expect(p).toMatchObject({ applied: false, selected: 3, count: 2 });
    expect(await periods(a)).toHaveLength(1);
    expect((await bulk(change, p.checksum).expect(200)).body).toMatchObject({ applied: true, count: 2 });
    expect(await periods(a)).toEqual([{ type: "Aktiv", from: day(-400), to: day(9) }, { type: "Passiv", from: day(10), to: null }]);
    expect((await periods(b))[1]).toEqual({ type: "Passiv", from: day(10), to: day(100) });
    const subject = await lastAudit("member:manage");
    expect(subject).toMatchObject({ op: "bulk:type", count: 2 });
    expect((subject.addressEntryIds as string[]).sort()).toEqual([a, b].sort());
  });

  it("veraltete Vorschau: 409, nichts geschrieben", async () => {
    const a = await member();
    await member({ firstName: "Ben" });
    const change = { kind: "type", typeId: type.Passiv, validFrom: day(0) };
    const p = (await bulk(change).expect(200)).body;
    const mid = (await db.select().from(s.clubMemberships).where(eq(s.clubMemberships.entryId, a)))[0]!.id;
    await admin.patch(`/address-entries/${a}/memberships/${mid}`).send({ validTo: day(30) }).expect(200);
    await bulk(change, p.checksum).expect(409);
    await bulk({ ...change, validFrom: day(1) }, p.checksum).expect(409);
    expect((await periods(a)).map((x) => x.type)).toEqual(["Aktiv"]);
  });

  it("Abteilung, Kennzeichen und eigenes Feld setzen und wieder wegnehmen; Organisationen bekommen keine Abteilung", async () => {
    const a = await member();
    await admin.post("/address-entries").send({ kind: "organization", orgName: "Eisbau", labels: [{ labelId: label.Lieferant }] }).expect(201);
    const all = { status: "all" };
    expect(await run({ kind: "area-add", areaId, validFrom: day(-10) }, all)).toMatchObject({ selected: 2, count: 1 });
    expect((await run({ kind: "area-add", areaId, validFrom: day(-10) }, all)).count).toBe(0);
    expect((await run({ kind: "area-end", areaId, validTo: day(0) }, all)).count).toBe(1);
    expect((await db.select().from(s.membershipAreas).where(eq(s.membershipAreas.entryId, a)))[0]).toMatchObject({ validFrom: day(-10), validTo: day(0) });
    expect((await run({ kind: "label-add", labelId: label.Spender }, all)).count).toBe(2);
    expect((await run({ kind: "label-add", labelId: label.Spender, until: day(5) }, all)).count).toBe(2);
    expect((await run({ kind: "label-remove", labelId: label.Spender }, all)).count).toBe(2);
    expect((await run({ kind: "field", fieldId, value: "M" }, all)).count).toBe(2);
    expect((await row(a)).extra).toEqual({ [fieldId]: "M" });
    await bulk({ kind: "field", fieldId, value: "XXL" }).expect(400);
    expect((await run({ kind: "field", fieldId, value: null }, all)).count).toBe(2);
    expect((await row(a)).extra).toEqual({});
  });

  it("nur mit member:manage; Kennungen anderer Vereine gibt es nicht", async () => {
    await grant("member:view", "member:export");
    await office.post("/address-entries/bulk").send({ filter: {}, change: { kind: "label-remove", labelId: label.Spender } }).expect(403);
    await bulk({ kind: "type", typeId: areaId, validFrom: day(0) }).expect(404);
    await bulk({ kind: "area-add", areaId: type.Aktiv, validFrom: day(0) }).expect(404);
  });
});

describe("M27 B: Aus dem Kader übernehmen", () => {
  it("neue Einträge mit Eintritt ab dem ersten Tag im Kader, passender Eintrag wird verknüpft; ohne player:manage 403", async () => {
    await grant("member:manage");
    await office.get("/address-entries/adoptable").expect(403);
    const [team] = await db.select().from(s.teams).where(eq(s.teams.clubId, ids.clubId)).limit(1);
    const neu = await player("Neu"), da = await player("Da"), ohne = await player("Ohne");
    await db.insert(s.teamMemberships).values({ teamId: team!.id, playerId: neu, kind: "primary", validFrom: new Date(`${day(-200)}T12:00:00Z`) });
    const entryId = await member({ firstName: "Da", lastName: "Kufe", birthDate: "2012-05-01" });
    const list = (await admin.get("/address-entries/adoptable").expect(200)).body as { id: string; match: string | null; since: string | null }[];
    expect(list.find((p) => p.id === da)).toMatchObject({ match: entryId, since: null });
    expect(list.find((p) => p.id === neu)).toMatchObject({ match: null, since: day(-200) });
    await admin.post("/address-entries/adopt").send({ typeId: type.Aktiv, players: [{ playerId: ohne }] }).expect(400);
    await admin.post("/address-entries/adopt").send({ typeId: type.Aktiv, players: [{ playerId: ohne, entryId }] }).expect(409);
    expect((await admin.post("/address-entries/adopt").send({ typeId: type.Aktiv, players: [{ playerId: neu }, { playerId: da, entryId }] }).expect(200)).body).toEqual({ created: 1, linked: 1 });
    expect(await row(entryId)).toMatchObject({ playerId: da, firstName: null });
    const [made] = await db.select().from(e).where(eq(e.playerId, neu));
    expect(await periods(made!.id)).toEqual([{ type: "Aktiv", from: day(-200), to: null }]);
    expect((await admin.get("/address-entries/adoptable").expect(200)).body.map((p: { id: string }) => p.id)).not.toContain(neu);
    await admin.post("/address-entries/adopt").send({ typeId: type.Aktiv, players: [{ playerId: neu }] }).expect(409);
  });
});

describe("M27 B: Doppelte Einträge", () => {
  const merge = (body: Body) => admin.post("/address-entries/merge").send(body);

  it("findet Paare und führt sie zusammen: Zeiträume, Kennzeichen, Verweise ziehen um, Leeres wird gefüllt, Gewähltes übernommen", async () => {
    const keep = await member({ birthDate: day(-4000), city: "Neu", email: "neu@beispiel.test", membership: { typeId: type.Aktiv, validFrom: day(-400) } });
    const drop = await member({ city: "Alt", street: "Altweg 1", email: "alt@beispiel.test", phone: "+49 1", hideAddress: true, extra: { [fieldId]: "S" }, areaIds: [areaId], labels: [{ labelId: label.Spender }], membership: { typeId: type.Passiv, validFrom: day(-900), validTo: day(-300) } });
    const jana = (await admin.post("/address-entries").send({ kind: "person", firstName: "Jana", lastName: "Muster", guardianOf: keep, familyWith: drop, labels: [] }).expect(201)).body.id;
    const d = (await admin.get("/address-entries/duplicates").expect(200)).body;
    expect(d.total).toBe(1);
    expect(d.pairs[0].map((x: { id: string }) => x.id).sort()).toEqual([keep, drop].sort());
    const number = (await row(keep)).memberNumber;
    await merge({ keepId: keep, dropId: drop, take: ["email"] }).expect(200);
    expect(await row(keep)).toMatchObject({ city: "Neu", street: null, email: "alt@beispiel.test", phone: "+49 1", memberNumber: number, hideAddress: true, extra: { [fieldId]: "S" } });
    expect(await periods(keep)).toEqual([{ type: "Passiv", from: day(-900), to: day(-401) }, { type: "Aktiv", from: day(-400), to: null }]);
    const after = (await admin.get(`/address-entries/${keep}`).expect(200)).body;
    expect(after).toMatchObject({ labels: [{ name: "Spender" }], guardians: [{ id: jana }], family: { members: [{ id: jana }] }, areas: [{ area: "M27 Eishockey" }] });
    await admin.get(`/address-entries/${drop}`).expect(404);
    expect(await lastAudit("member:manage")).toEqual({ op: "entry:merge", addressEntryId: keep, mergedEntryId: drop, fields: ["email"] });
    expect((await admin.get("/address-entries/duplicates").expect(200)).body.total).toBe(0);
  });

  it("zwei Spieler oder Person und Organisation: Abbruch, beide bleiben; ein Spieler zieht mit um", async () => {
    const [p1, p2] = [await player("Eins"), await player("Zwei")];
    const ms = { membership: { typeId: type.Aktiv, validFrom: day(-10) } };
    const linked = async (playerId: string) => (await admin.post("/address-entries").send({ kind: "person", playerId, ...ms }).expect(201)).body.id as string;
    const [a, b] = [await linked(p1), await linked(p2)];
    expect((await merge({ keepId: a, dropId: b }).expect(409)).body.message).toMatch(/verschiedenen Athleten/);
    const org = (await admin.post("/address-entries").send({ kind: "organization", orgName: "X", labels: [{ labelId: label.Sponsor }] }).expect(201)).body.id;
    await merge({ keepId: a, dropId: org }).expect(400);
    const free = await member({ firstName: "Eins", lastName: "Kufe" });
    await grant("member:manage");
    await office.post("/address-entries/merge").send({ keepId: free, dropId: a }).expect(403);
    await merge({ keepId: free, dropId: a }).expect(200);
    expect(await row(free)).toMatchObject({ playerId: p1, firstName: null, birthDate: null });
  });

  it("Auskunft und Löschnachweis kennen auch den aufgegangenen Eintrag", async () => {
    const a = await member(), b = await member(), c = await member();
    await merge({ keepId: b, dropId: c }).expect(200);
    await merge({ keepId: a, dropId: b }).expect(200);
    await admin.delete(`/address-entries/${a}`).expect(204);
    const erased = (await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "privacy:erase"), sql`${s.auditLog.subject}->>'op' = 'address'`))).map((x) => (x.subject as Body).addressEntryId);
    expect(erased).toEqual(expect.arrayContaining([a, b, c]));
    // Die Löschliste nimmt alle drei mit.
    expect(readFileSync(new globalThis.URL("../../../scripts/erasures-export.sql", import.meta.url), "utf8")).toContain("subject->'addressEntryId'");
  });
});
