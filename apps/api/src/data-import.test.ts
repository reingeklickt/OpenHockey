import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { hashPassword } from "better-auth/crypto";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ThrottlerGuard } from "@nestjs/throttler";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedTestverein } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { ImportContext, parseImportCsv } from "./data-import/framework";
import { IMPORT_KINDS } from "./data-import/kinds";
import { testClubCsv } from "./export-testverein-csv";
import { hashToken } from "./secret-token";
import { setupApp } from "./setup";

/**
 * „Daten importieren“ (docs/Datenimport.md): Der große Testverein wird als CSV-Dateien ausgegeben und in einen leeren Verein
 * eingelesen. Danach muss dort dasselbe stehen, und ein zweiter Lauf darf nichts mehr anlegen.
 */
const url = (name: string) => (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${name}`);
const SOURCE = "openhockey_data_import_source_test";
const TARGET = "openhockey_data_import_test";
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let source: ReturnType<typeof createDb>;
let clubId = "";
let sourceClub = "";
let files: { kind: string; csv: string }[];
let admin: ReturnType<typeof request.agent>;
type Counts = { new: number; updated: number; exists: number; invites: number };

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const send = (kind: string, csv: string, apply = false, agent = admin) => agent.post(`/imports/${kind}`).set("Origin", ORIGIN).send({ csv, apply });
/** Muss klappen; liefert die Zahlen. */
async function put(kind: string, csv: string): Promise<{ counts: Counts; warnings: { message: string }[]; warningCount: number }> {
  const r = await send(kind, csv, true);
  expect(r.body.details ?? [], kind).toEqual([]);
  expect(r.status, kind).toBe(200);
  return r.body;
}
const problems = async (kind: string, csv: string) => ((await send(kind, csv).expect(200)).body.errors as { line: number; message: string }[]).map((e) => `${e.line} ${e.message}`);
const n = async (table: any, where?: any) => Number((await db.select({ n: count() }).from(table).where(where))[0]!.n);

beforeAll(async () => {
  const root = createDb(url("postgres"));
  for (const name of [SOURCE, TARGET]) {
    await root.pool.query(`drop database if exists ${name}`);
    await root.pool.query(`create database ${name}`);
    await runMigrations(url(name));
  }
  await root.pool.end();
  source = createDb(url(SOURCE));
  sourceClub = (await seedTestverein(source.db)).clubId;
  files = await testClubCsv(source.db, sourceClub);

  db = createDb(url(TARGET)).db;
  const password = await hashPassword("dummy-passwort");
  const person = async (email: string, name: string) => {
    const [u] = await db.insert(s.users).values({ email, name, emailVerified: true }).returning();
    await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password });
    return u!.id;
  };
  const [club] = await db.insert(s.clubs).values({ name: "SC Wolkenstadt" }).returning();
  const [other] = await db.insert(s.clubs).values({ name: "EHC Musterberg" }).returning();
  clubId = club!.id;
  await db.insert(s.clubRoles).values([
    { clubId, userId: await person("chef@import.test", "Alex Chef"), role: "admin" },
    { clubId, userId: await person("kader@import.test", "Kim Kader"), role: "squad_manager" },
    { clubId: other!.id, userId: await person("fremd@import.test", "Robin Fremd"), role: "admin" },
    { clubId: other!.id, userId: await person("woanders@import.test", "Wiebke Woanders"), role: "squad_manager" },
  ]);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: url(TARGET), APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
  const mod = await Test.createTestingModule({ imports: [module] }).overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  admin = await login("chef@import.test");
}, 120_000);
afterAll(async () => { await app?.close(); await source?.pool.end(); });

describe("Daten importieren", () => {
  it("nur Admins, auch nicht Kaderverantwortliche; unbekannter Bereich ist 404", async () => {
    await request(app.getHttpServer()).get("/imports").expect(401);
    const squad = await login("kader@import.test");
    await squad.get("/imports").expect(403);
    await squad.get("/imports/players/template").expect(403);
    await send("players", "vorname\nA", true, squad).expect(403);
    await send("gibtsnicht", "a\nb").expect(404);
    await admin.get("/imports/gibtsnicht/template").expect(404);
  });

  it("jede Vorlage passt zu ihren Spalten und lässt sich lesen", async () => {
    const list = (await admin.get("/imports").expect(200)).body as { id: string }[];
    expect(list.map((k) => k.id)).toEqual(IMPORT_KINDS.filter((k) => k.module !== "members").map((k) => k.id)); // „members“ ist Standard aus
    for (const k of IMPORT_KINDS) {
      for (const row of k.sample) expect(row.length, k.id).toBe(k.columns.length);
      const csv = (await admin.get(`/imports/${k.id}/template`).expect(200)).text;
      const parsed = parseImportCsv(csv, k);
      expect(parsed.errors, k.id).toEqual([]);
      expect(parsed.rows).toHaveLength(k.sample.length);
    }
  });

  it("alle Vorlagen hintereinander laden, auch mehrfach: nur das Einlesen ist begrenzt", async () => {
    const { module, auth } = appModule(loadConfig({ DATABASE_URL: url(TARGET), APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as any));
    // Ohne overrideGuard: hier zählt der echte ThrottlerGuard.
    const mod = await Test.createTestingModule({ imports: [module] }).compile();
    const limited = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
    await limited.init();
    try {
      const agent = request.agent(limited.getHttpServer());
      await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email: "chef@import.test", password: "dummy-passwort" }).expect(200);
      for (const k of IMPORT_KINDS) expect((await agent.get(`/imports/${k.id}/template`)).status, k.id).toBe(200);
      for (let i = 0; i < 10; i++) await agent.get("/imports").expect(200);
      const read = () => agent.post("/imports/teams").set("Origin", ORIGIN).send({ csv: "", apply: false });
      let last = 0;
      for (let i = 0; i < 61; i++) last = (await read()).status;
      expect(last).toBe(429);
    } finally { await limited.close(); }
  });

  it("Vorschau schreibt nichts, auch keine Mails", async () => {
    const r = await send("teams", files[0]!.csv).expect(200);
    expect(r.body).toMatchObject({ applied: false, errors: [], counts: { new: 24 } });
    expect(await n(s.teams)).toBe(0);
    expect(await n(s.seasons)).toBe(0);
    const [audit] = await db.select().from(s.auditLog).where(eq(s.auditLog.clubId, clubId));
    expect(audit).toBeUndefined();
  });

  it("liest den ganzen Testverein aus dreizehn Dateien ein, ohne Familien Terminmails zu schicken", async () => {
    for (const f of files) {
      const { counts } = await put(f.kind, f.csv);
      expect(counts.new, f.kind).toBeGreaterThan(0);
    }
    const kinds = await db.selectDistinct({ kind: s.notifications.kind }).from(s.notifications).where(eq(s.notifications.clubId, clubId));
    expect(kinds.map((k) => k.kind)).toEqual(["invite_new"]);
  }, 120_000);

  it("danach steht im neuen Verein dasselbe wie im Testverein", async () => {
    const again = await testClubCsv(db, clubId);
    for (const [i, f] of files.entries()) expect(again[i]!.csv.split("\n").sort(), f.kind).toEqual(f.csv.split("\n").sort());
  }, 60_000);

  it("ein zweiter Lauf mit denselben Dateien legt nichts an und lädt niemanden noch einmal ein", async () => {
    const mails = await n(s.notifications);
    for (const f of files) expect((await put(f.kind, f.csv)).counts, f.kind).toMatchObject({ new: 0, updated: 0, invites: 0 });
    expect(await n(s.notifications)).toBe(mails);
  }, 120_000);

  it("eine fehlerhafte Zeile: nichts wird übernommen, die Meldung nennt Zeile und Grund", async () => {
    const before = await n(s.venues);
    const r = await send("venues", "halle;art\nWesthalle;eis\nOsthalle;schwimmbad", true).expect(400);
    expect(r.body.details).toEqual(["Zeile 3: Spalte art: „schwimmbad“ gibt es nicht"]);
    expect(await n(s.venues)).toBe(before);
    expect(await problems("venues", "ort\nA")).toEqual(["1 In der Kopfzeile fehlen Spalten: halle"]);
    expect(await problems("venues", "halle;farbe\nA;b")).toEqual(["1 Unbekannte Spalten in der Kopfzeile: farbe"]);
    expect(await problems("venues", "halle\n=1+1")).toEqual(["2 Zelle beginnt mit =, +, -, @ (nicht erlaubt)"]);
    expect(await problems("venues", "")).toEqual(["0 Datei ist leer"]);
    const en = await admin.post("/imports/venues").set("Origin", ORIGIN).set("Accept-Language", "en").send({ csv: "halle;art\nOsthalle;schwimmbad", apply: true }).expect(400);
    expect(en.body.details).toEqual(["Row 2: Column art: “schwimmbad” does not exist"]);
  });

  it("mehr Einträge als Spalten: Fehler mit Zeile statt stillem Wegfall, leere Zellen und Text in Anführungszeichen gehen (#264)", async () => {
    const before = await n(s.venues);
    const r = await send("venues", "halle;adresse;art\nZusatzhalle;Weg 1;eis;Hinweis", true).expect(400);
    expect(r.body.details).toEqual(["Zeile 2: Mehr Einträge als Spalten in der Kopfzeile (3). Text mit Trennzeichen bitte in Anführungszeichen setzen."]);
    expect(await n(s.venues)).toBe(before);
    expect(await problems("venues", "halle;adresse;art\nZusatzhalle;\"Weg 1; Hof\";eis;;")).toEqual([]);
    const en = await admin.post("/imports/venues").set("Origin", ORIGIN).set("Accept-Language", "en").send({ csv: "halle;art\nA;eis;B", apply: true }).expect(400);
    expect(en.body.details).toEqual(["Row 2: More entries than columns in the header row (2). Please put text containing separators in quotation marks."]);
  });

  it("Ende nach Mitternacht gilt am nächsten Kalendertag, auch bei der Zeitumstellung (#263)", () => {
    const ctx = new ImportContext(db as never, { clubId } as never);
    const end = (day: string) => ctx.range(day, "23:30", "04:00", 60).endsAt.toISOString();
    expect(end("2026-03-28")).toBe("2026-03-29T02:00:00.000Z");
    expect(end("2026-10-24")).toBe("2026-10-25T03:00:00.000Z");
    expect(end("2026-11-27")).toBe("2026-11-28T03:00:00.000Z");
  });

  it("Saisons: überlappende Zeiten und halbe Wechselfristen werden erklärt", async () => {
    const head = "saison;saison_beginn;saison_ende;wechselfrist_von;wechselfrist_bis\n";
    expect(await problems("teams", `${head}Halb;01.08.2028;31.07.2029;01.06.2028;`)).toEqual(["2 Wechselfrist: beide Tage angeben, der erste nicht nach dem zweiten"]);
    expect(await problems("teams", `${head}Doppelt;01.01.2027;31.12.2027;;`)).toEqual(["2 Überschneidung: Zeitraum ist schon belegt"]);
    expect((await put("teams", `${head}2026/27;;;01.05.2026;31.08.2026`)).counts).toMatchObject({ new: 0, updated: 1 });
  });

  it("Spieler: Alter für eigenes Konto, zweites Stammteam und Geschwister mit gemeinsamem Elternteil", async () => {
    const head = "vorname;nachname;geburtsdatum;team;kaderart;email;eltern_name_1;eltern_email_1\n";
    expect(await problems("players", `${head}Ida;Klein;01.02.2017;U11;;ida@import.test;;`)).toEqual(["2 Ein eigenes Athletenkonto gibt es erst ab 14 Jahren."]);
    expect(await problems("players", `${head}Ida;Klein;01.02.2016;U11;;;;\nIda;Klein;01.02.2016;U13;;;;`)).toEqual(["3 In diesem Zeitraum gibt es schon ein Stammteam. Bitte „zweitteam“ oder „gast“ angeben oder den Zeitraum ändern."]);
    const r = await put("players", `${head}Ida;Klein;01.02.2016;U11;;;Pat Klein;pat@import.test\nIda;Klein;01.02.2016;U13;gast;;Pat Klein;pat@import.test\nOle;Klein;03.04.2014;U13;;;Pat Klein;pat@import.test`);
    expect(r.counts).toEqual({ new: 2, updated: 1, exists: 0, invites: 1 });
    const [pat] = await db.select().from(s.users).where(eq(s.users.email, "pat@import.test"));
    expect(await n(s.parentPlayerLinks, eq(s.parentPlayerLinks.parentUserId, pat!.id))).toBe(2);
  });

  it("Trainerstab: Konto eines anderen Vereins bekommt nur eine Einladung, keine Rechte und keine Lizenzen", async () => {
    const csv = "name;email;team;aufgabe;lizenz_1;lizenz_1_bis\nRobin Fremd;fremd@import.test;U15;Betreuung;Trainerlizenz C;31.12.2027";
    const r = await put("staff", csv);
    expect(r.counts).toMatchObject({ new: 1, invites: 1 });
    expect(r.warningCount).toBe(0);
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "fremd@import.test"));
    expect(await n(s.staffAssignments, eq(s.staffAssignments.userId, u!.id))).toBe(0);
    expect(await n(s.personProfiles, eq(s.personProfiles.userId, u!.id))).toBe(0);
    expect((await put("staff", csv)).counts).toEqual({ new: 0, updated: 0, exists: 1, invites: 0 });
  });

  it("Lizenzen: neues Ablaufdatum ersetzt das alte, andere Lizenzen bleiben", async () => {
    const [row] = await db.select({ userId: s.personProfiles.userId, licenses: s.personProfiles.licenses, email: s.users.email, name: s.users.name }).from(s.personProfiles)
      .innerJoin(s.users, eq(s.users.id, s.personProfiles.userId)).where(eq(s.personProfiles.clubId, clubId));
    const old = row!.licenses as { name: string }[];
    expect((await put("staff", `name;email;lizenz_1;lizenz_1_bis\n${row!.name};${row!.email};${old[0]!.name};31.12.2031`)).counts).toMatchObject({ updated: 1, invites: 0 });
    const [now] = await db.select().from(s.personProfiles).where(and(eq(s.personProfiles.userId, row!.userId), eq(s.personProfiles.clubId, clubId)));
    const list = now!.licenses as { name: string; validUntil?: string }[];
    expect(list.map((l) => l.name).sort()).toEqual(old.map((l) => l.name).sort());
    expect(list.find((l) => l.name === old[0]!.name)!.validUntil).toBe("2031-12-31");
  });

  it("Abgang beendet den Kader zum Datum, außerhalb der Wechselfrist mit Hinweis", async () => {
    const csv = "vorname;nachname;geburtsdatum;richtung;verein;datum\nOle;Klein;03.04.2014;Abgang;EV Talbrunn;15.12.2026";
    const r = await put("transfers", csv);
    expect(r.warnings.map((w) => w.message)).toEqual(["Ole Klein: Der 15.12.2026 liegt in keiner Wechselfrist", "Ole Klein: Kader endet mit dem 15.12.2026 (U13)"]);
    const [ole] = await db.select().from(s.players).where(and(eq(s.players.lastName, "Klein"), eq(s.players.firstName, "Ole")));
    const rows = await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, ole!.id));
    expect(rows.map((m) => m.validTo?.toISOString())).toEqual(["2026-12-14T23:00:00.000Z"]);
    expect((await put("transfers", csv)).counts.exists).toBe(1);
    const profile = (await admin.get(`/players/${ole!.id}/profile`).expect(200)).body;
    expect(profile.clubTransfers).toMatchObject([{ direction: "out", otherClub: "EV Talbrunn", transferredOn: "2026-12-15" }]);
  });

  it("Abgang mit altem Datum: vergangene Zusagen und Aufstellungen bleiben, künftige Zusagen werden frei", async () => {
    await put("players", "vorname;nachname;geburtsdatum;team\nUwe;Alt;05.06.2013;U15");
    const [uwe] = await db.select().from(s.players).where(and(eq(s.players.lastName, "Alt"), eq(s.players.firstName, "Uwe")));
    const [member] = await db.select().from(s.teamMemberships).where(eq(s.teamMemberships.playerId, uwe!.id));
    const rows = await db.select({ event: s.events, gameId: s.games.id }).from(s.events).innerJoin(s.games, eq(s.games.eventId, s.events.id)).where(eq(s.events.teamId, member!.teamId)).orderBy(s.events.startsAt);
    const past = rows.find((r) => r.event.startsAt > new Date("2026-09-15"))!, next = rows.at(-1)!;
    expect(past.event.startsAt < new Date() && next.event.startsAt > new Date()).toBe(true);
    const by = (await db.select().from(s.users).where(eq(s.users.email, "chef@import.test")))[0]!.id;
    await db.insert(s.rsvps).values([past, next].map((r) => ({ eventId: r.event.id, playerId: uwe!.id, status: "yes" as const, answeredByUserId: by })));
    await put("transfers", "vorname;nachname;geburtsdatum;richtung;verein;datum\nUwe;Alt;05.06.2013;Abgang;EV Talbrunn;10.08.2026");
    expect((await db.select().from(s.rsvps).where(eq(s.rsvps.playerId, uwe!.id))).map((r) => r.eventId)).toEqual([past.event.id]);
  });

  it("Ehemalige im Trainerstab und Personen nur mit Lizenz: zweiter Lauf ohne Fehler, laufendes Team nur mit Einladung", async () => {
    const head = "name;email;saison;team;aufgabe;lizenz_1\n";
    const csv = `${head}Udo Früher;udo@import.test;2025/26;U15;Betreuung;\nEva Lizenz;eva@import.test;;;;Trainerlizenz C`;
    expect((await put("staff", csv)).counts).toEqual({ new: 2, updated: 0, exists: 0, invites: 2 });
    expect((await put("staff", csv)).counts).toEqual({ new: 0, updated: 0, exists: 2, invites: 0 });
    expect(await problems("duties", "saison;team;datum;dienst;uebernommen_von\n2025/26;U15;01.01.2026;Kasse;udo@import.test")).not.toContain("2 udo@import.test gehört nicht zum Verein");
    const [udo] = await db.select().from(s.users).where(eq(s.users.email, "udo@import.test"));
    expect(await n(s.staffAssignments, and(eq(s.staffAssignments.userId, udo!.id), isNull(s.staffAssignments.validTo)))).toBe(0);
  });

  it("beendete Aufgabe in einem laufenden Team: zweiter Lauf lädt nicht erneut ein, Fremde lassen sich so nicht einlesen", async () => {
    const head = "name;email;team;aufgabe;bis\n";
    const csv = `${head}Kai Kurz;kai@import.test;U15;Co-Trainer;30.11.2026`;
    expect((await put("staff", csv)).counts).toMatchObject({ new: 1, invites: 1 });
    expect((await put("staff", csv)).counts).toEqual({ new: 0, updated: 0, exists: 1, invites: 0 });
    const [kai] = await db.select().from(s.users).where(eq(s.users.email, "kai@import.test"));
    expect(await n(s.clubInvitations, eq(s.clubInvitations.userId, kai!.id))).toBe(0);
  });

  /** Sicherheit: Sonst findet ein Admin über die Vorschau heraus, welche E-Mails anderswo auf dem Server ein Konto haben. */
  it("Vorschau: E-Mail mit Konto in einem anderen Verein sieht genauso aus wie eine unbekannte", async () => {
    const staffHead = "name;email;team;aufgabe;von;bis;lizenz_1;lizenz_1_bis\n", playerHead = "vorname;nachname;geburtsdatum;team;email;eltern_name_1;eltern_email_1\n";
    const cases: [string, (mail: string) => string][] = [
      ["staff", (m) => `${staffHead}Pia Probe;${m};U15;Betreuung;;;;`],
      ["staff", (m) => `${staffHead}Pia Probe;${m};;;;;Trainerlizenz C;31.12.2027`],
      ["staff", (m) => `${staffHead}Pia Probe;${m};;;;;;`],
      ["staff", (m) => `${staffHead}Pia Probe;${m};U15;Betreuung;;30.11.2026;;`],
      ["staff", (m) => `${staffHead}Pia Probe;${m};U15;Betreuung;;30.11.2026;C;\nPia Probe;${m};U15;Betreuung;01.12.2026;;C;\nPia Probe;${m};U15;Betreuung;15.12.2026;;C;31.12.2027\nPia Probe;${m};U13;Co-Trainer;;;;\nPia Probe;${m};U13;Co-Trainer;;;;`],
      ["staff", (m) => `name;email;team;aufgabe;funktion\nPia Probe;${m};U15;Betreuung;${"x".repeat(61)}`],
      ["staff", (m) => `name;email;team;aufgabe;funktion\nPia Probe;${m};U15;Betreuung;Material\nPia Probe;${m};U15;Betreuung;${"x".repeat(61)}`],
      ["staff", (m) => `${staffHead}${Array.from({ length: 11 }, (_, i) => `Pia Probe;${m};;;;;Lizenz ${i};`).join("\n")}`],
      ["players", (m) => `${playerHead}Lia;Probe;01.02.2009;;${m};;\nMia;Probe;01.02.2008;;${m};;`],
      ["players", (m) => `${playerHead}Lia;Probe;01.02.2009;;${m};;\nLia;Probe;01.02.2009;;zweite@import.test;;`],
      ["players", (m) => `${playerHead}Lia;Probe;01.02.2009;;${m};Lia Probe;${m}`],
      ["players", (m) => `${playerHead}Lia;Probe;01.02.2009;;${m};;\nMia;Probe;01.02.2016;;;Lia Probe;${m}\nLia;Probe;01.02.2009;;${m};;`],
    ];
    for (const [i, [kind, csv]] of cases.entries()) {
      const unknown = (await send(kind, csv("unbekannt@import.test")).expect(200)).body;
      expect((await send(kind, csv("woanders@import.test")).expect(200)).body, `Fall ${i + 1}`).toEqual(unknown);
    }
  });

  it("Trainerstab: Zeitraum, Funktion und Lizenzen gelten nach der Bestätigung", async () => {
    const csv = "name;email;team;aufgabe;funktion;von;bis;lizenz_1;lizenz_1_bis\nWiebke Woanders;woanders@import.test;U15;Betreuung;Material;01.10.2026;30.11.2026;Trainerlizenz C;31.12.2027\nWiebke Woanders;woanders@import.test;U15;Betreuung;;01.12.2026;;;";
    expect((await put("staff", csv)).counts).toEqual({ new: 1, updated: 1, exists: 0, invites: 1 });
    expect((await put("staff", csv)).counts).toEqual({ new: 0, updated: 0, exists: 2, invites: 0 });
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "woanders@import.test"));
    expect(await n(s.staffAssignments, eq(s.staffAssignments.userId, u!.id))).toBe(0);
    const token = "test-token-woanders";
    await db.update(s.clubInvitations).set({ tokenHash: hashToken(token) }).where(eq(s.clubInvitations.userId, u!.id));
    const own = await login("woanders@import.test");
    const seen = await own.post("/invitations/preview").set("Origin", ORIGIN).send({ token });
    expect(seen.body.licenses).toEqual(["Trainerlizenz C"]);
    expect((await own.post("/invitations/accept").set("Origin", ORIGIN).send({ token })).body).toEqual({ ok: true });
    const staff = await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.userId, u!.id)).orderBy(s.staffAssignments.validFrom);
    expect(staff.map((x) => [x.title, x.validFrom.toISOString(), x.validTo?.toISOString()])).toEqual([
      ["Material", "2026-09-30T22:00:00.000Z", "2026-11-30T23:00:00.000Z"], [null, "2026-11-30T23:00:00.000Z", undefined]]);
    const [profile] = await db.select().from(s.personProfiles).where(eq(s.personProfiles.userId, u!.id));
    expect(profile!.licenses).toEqual([{ name: "Trainerlizenz C", validUntil: "2027-12-31" }]);
    const [log] = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "invitation:accept"));
    expect(log!.subject).not.toHaveProperty("licenses");
  });

  it("zwei gleichzeitige Läufe derselben Datei legen nichts doppelt an", async () => {
    const csv = "team;datum;beginn;ende;halle\nU15;02.01.2027;06:00;07:00;Nordhalle\nU15;03.01.2027;06:00;07:00;Nordhalle";
    const before = await n(s.events);
    const runs = await Promise.all([put("trainings", csv), put("trainings", csv)]);
    expect(runs.map((r) => r.counts.new).sort()).toEqual([0, 2]);
    expect(await n(s.events)).toBe(before + 2);
  });

  it("Testwerte nur für Spieler, die an dem Tag zum Team gehören", async () => {
    expect(await problems("tests", "team;datum;vorname;nachname;test;wert\nU15;01.12.2026;Ida;Klein;test_sprint_30;5,2")).toEqual(["2 Ida Klein gehört am 01.12.2026 nicht zu U15"]);
  });

  it("Ergebnis zu einem angesetzten Spiel nachtragen, vorhandene Ergebnisse nie überschreiben", async () => {
    const head = "saison;team;datum;uhrzeit;gegner;heim;tore;gegentore\n";
    await put("games", `${head}2026/27;U15;01.12.2026;18:00;Testgegner;heim;;`);
    expect((await put("games", `${head}2026/27;U15;01.12.2026;18:00;Testgegner;heim;3;1`)).counts).toMatchObject({ new: 0, updated: 1 });
    expect((await put("games", `${head}2026/27;U15;01.12.2026;18:00;Testgegner;heim;9;9`)).counts).toMatchObject({ updated: 0, exists: 1 });
    expect(await db.select({ a: s.games.goalsFor, b: s.games.goalsAgainst }).from(s.games).where(and(eq(s.games.clubId, clubId), eq(s.games.opponent, "Testgegner")))).toEqual([{ a: 3, b: 1 }]);
    expect(await problems("games", `${head}2025/26;U15;01.12.2026;18:00;Testgegner;heim;;`)).toEqual(["2 Der 01.12.2026 liegt nicht in der Saison 2025/26"]);
    expect(await problems("games", `${head}2026/27;U15;01.07.2027;18:00;Testgegner;heim;3;1`)).toEqual(["2 Ein Ergebnis gibt es erst nach dem Spiel"]);
  });

  it("zwei Spiele am selben Tag gegen denselben Gegner bleiben über die Spielnummer getrennt", async () => {
    const head = "team;datum;uhrzeit;gegner;heim;tore;gegentore;spielnummer\n";
    const a = "U15;05.12.2026;10:00;Doppelgegner;heim;;;A1", b = "U15;05.12.2026;15:00;Doppelgegner;heim;4;2;B2";
    const list = () => db.select({ id: s.games.externalId, goals: s.games.goalsFor }).from(s.games).where(eq(s.games.opponent, "Doppelgegner")).orderBy(s.games.externalId);
    expect((await put("games", head + a)).counts.new).toBe(1);
    expect((await put("games", head + b)).counts).toMatchObject({ new: 1, updated: 0 });
    expect((await list()).map((g) => g.goals)).toEqual([null, 4]);
    expect((await put("games", `${head}${a}\n${b}`)).counts).toMatchObject({ new: 0, exists: 2 });
    // Ohne Nummer entscheidet die Uhrzeit; passt keine, wird nicht geraten.
    expect((await put("games", `${head}U15;05.12.2026;10:00;Doppelgegner;heim;1;0;`)).counts).toMatchObject({ new: 0, updated: 1 });
    expect((await list()).map((g) => g.goals)).toEqual([1, 4]);
    expect(await problems("games", `${head}U15;05.12.2026;12:00;Doppelgegner;heim;;;`)).toEqual(["2 An dem Tag gibt es mehrere Spiele gegen diesen Gegner, bitte Uhrzeit und Spielnummer prüfen"]);
    // Ein von Hand angelegtes Spiel ohne Nummer gehört nur zu einer Zeile, und zwar zu der mit derselben Uhrzeit.
    await put("games", `${head}U15;06.12.2026;15:00;Handgegner;heim;;;`);
    expect((await put("games", `${head}U15;06.12.2026;10:00;Handgegner;heim;;;A3\nU15;06.12.2026;15:00;Handgegner;heim;;;B4`)).counts).toMatchObject({ new: 1, exists: 1 });
  });

  it("Ergebnis aus der Datei wartet auf eine laufende Erfassung und überschreibt sie nicht", async () => {
    const csv = (goals: string) => `team;datum;uhrzeit;gegner;heim;tore;gegentore\nU15;07.12.2026;18:00;Livegegner;heim;${goals}`;
    await put("games", csv(";"));
    const [game] = await db.select().from(s.games).where(eq(s.games.opponent, "Livegegner"));
    let running!: ReturnType<typeof put>;
    await db.transaction(async (tx) => {
      await tx.update(s.games).set({ status: "final", goalsFor: 2, goalsAgainst: 2 }).where(eq(s.games.id, game!.id));
      running = put("games", csv("9;9"));
      // Erst abschließen, wenn der Import wirklich an der Sperre steht.
      await expect.poll(async () => Number((await db.execute(sql`select count(*) n from pg_stat_activity where datname = ${TARGET} and wait_event_type = 'Lock'`)).rows[0]!.n), { timeout: 10_000 }).toBeGreaterThan(0);
    });
    expect((await running).counts).toMatchObject({ updated: 0, exists: 1 });
    expect((await db.select().from(s.games).where(eq(s.games.id, game!.id)))[0]).toMatchObject({ goalsFor: 2, goalsAgainst: 2 });
  });

  it("private Übungen anderer werden weder verknüpft noch als vorhanden gemeldet", async () => {
    const [other] = await db.select().from(s.users).where(eq(s.users.email, "kader@import.test"));
    await db.insert(s.exercises).values({ clubId, authorUserId: other!.id, title: "Geheime Übung", description: "nur für mich", visibility: "private" });
    await put("plans", "plan;uebung\nPlan mit fremder Übung;Geheime Übung");
    const [item] = await db.select().from(s.trainingPlanItems).where(eq(s.trainingPlanItems.titleSnapshot, "Geheime Übung"));
    expect(item!.exerciseId).toBeNull();
    expect((await put("exercises", "uebung\nGeheime Übung")).counts).toMatchObject({ new: 1, exists: 0 });
  });

  it("überzählige Einträge sind ein Zeilenfehler, leere am Zeilenende nicht", async () => {
    expect(await problems("exercises", "uebung;beschreibung\nPassen;Teil eins;Teil zwei")).toEqual(["2 Mehr Einträge als Spalten in der Kopfzeile (2). Text mit Trennzeichen bitte in Anführungszeichen setzen."]);
    expect(await problems("exercises", "uebung;beschreibung\nPassen neu;Teil eins;;")).toEqual([]);
  });

  it("Export als CSV bricht ab, wenn nur eine ehemalige Person eine echte Adresse hat", async () => {
    const [udo] = await db.select().from(s.users).where(eq(s.users.email, "udo@import.test"));
    await db.update(s.users).set({ email: "udo@example.org" }).where(eq(s.users.id, udo!.id));
    await expect(testClubCsv(db, clubId)).rejects.toThrow("echten Adressen");
    await db.update(s.users).set({ email: "udo@import.test" }).where(eq(s.users.id, udo!.id));
  });

  it("Dienste nur für Personen aus dem Verein und höchstens so viele wie Plätze", async () => {
    const head = "team;datum;dienst;plaetze;uebernommen_von\n";
    expect(await problems("duties", `${head}U15;01.12.2026;Zeitnahme;1;fremd@import.test`)).toEqual(["2 fremd@import.test gehört nicht zum Verein"]);
    expect(await problems("duties", `${head}U15;01.12.2026;Zeitnahme;1;pat@import.test|chef@import.test`)).toEqual(["2 Mehr Personen als Plätze"]);
  });

  it("Module: ausgeschaltete Bereiche fehlen in der Liste und nehmen nichts an", async () => {
    const [on] = await db.select().from(s.clubModules).where(and(eq(s.clubModules.clubId, clubId), eq(s.clubModules.moduleId, "tests")));
    await db.insert(s.clubModules).values({ clubId, moduleId: "tests", enabled: false }).onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled: false } });
    const list = (await admin.get("/imports").expect(200)).body as { id: string }[];
    expect(list.map((k) => k.id)).not.toContain("tests");
    expect((await send("tests", files.at(-1)!.csv)).status).toBeGreaterThanOrEqual(400);
    if (on) await db.update(s.clubModules).set({ enabled: on.enabled }).where(eq(s.clubModules.clubId, clubId)); else await db.delete(s.clubModules).where(eq(s.clubModules.clubId, clubId));
  });

  it("protokolliert jeden übernommenen Import ohne Inhalte", async () => {
    const rows = (await db.select().from(s.auditLog).where(eq(s.auditLog.clubId, clubId))).map((r) => r.subject as any).filter((x) => x?.op === "data_import");
    expect(rows.length).toBeGreaterThan(files.length);
    expect(Object.keys(rows[0]).sort()).toEqual(["kind", "op", "rows"]);
    expect(await n(s.players, isNull(s.players.clubId))).toBe(0);
  });
});
