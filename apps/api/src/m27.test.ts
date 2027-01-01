import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { readFileSync } from "node:fs";
import { and, desc, eq, sql } from "drizzle-orm";
import { localDate, type Action } from "@openhockey/shared";
import { createDb, loadActorContext, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { applyErasures } from "./erasures-apply";
import { runRetention } from "./retention";
import { setupApp } from "./setup";

// M27 Teil A: Adressbuch (docs/Mitglieder-Plan.md, Abschnitt 10)
const DB = "openhockey_m27_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
type Body = Record<string, unknown>;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let conn: ReturnType<typeof createDb>;
let db: ReturnType<typeof createDb>["db"];
let admin: Agent, office: Agent, parent: Agent, officeId: string, groupId: string;
let type: Record<string, string>, label: Record<string, string>;
const DAY = 86_400_000;
/** Tage wie der Server in der Zeitzone des Vereins, sonst scheitern die Tests kurz vor Mitternacht. */
const day = (offset: number) => new Date(Date.parse(localDate(new Date(), "Europe/Berlin")) + offset * DAY).toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * DAY);
const audit = async (action: string) => (await db.select().from(s.auditLog).where(eq(s.auditLog.action, action)).orderBy(desc(s.auditLog.at)).limit(1))[0]!.subject as Body;
const row = async (id: string) => (await db.select().from(s.addressEntries).where(eq(s.addressEntries.id, id)))[0];

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const member = async (body: Body = {}, status = 201) => (await admin.post("/address-entries").send({ kind: "person", firstName: "Mia", lastName: "Muster", membership: { typeId: type.Aktiv, validFrom: day(-400) }, ...body }).expect(status)).body;
const detail = async (id: string, a = admin) => (await a.get(`/address-entries/${id}`).expect(200)).body;
const grant = async (...actions: Action[]) => {
  await db.delete(s.groupGrants).where(eq(s.groupGrants.groupId, groupId));
  if (actions.length) await db.insert(s.groupGrants).values(actions.map((action) => ({ groupId, action })));
};
const newPlayer = async (firstName: string, birthDate = "2012-05-01") => (await db.insert(s.players).values({ clubId: ids.clubId, firstName, lastName: "Kufe", birthDate }).returning())[0]!.id;

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`).finally(() => pg.pool.end());
  await runMigrations(URL);
  conn = createDb(URL);
  db = conn.db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, office, parent] = await Promise.all(["admin@dummy.test", "trainer@dummy.test", "eltern1@dummy.test"].map(login)) as [Agent, Agent, Agent];
  officeId = (await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test")))[0]!.id;
  groupId = (await db.insert(s.groups).values({ clubId: ids.clubId, name: "Geschäftsstelle" }).returning())[0]!.id;
  await db.insert(s.groupMembers).values({ groupId, userId: officeId, validFrom: inDays(-1) });
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });

describe("M27: Modul und Rechte", () => {
  it("Standard aus (404), Einschalten legt Mitgliedsarten und Kennzeichen an, ein zweites Mal nicht noch einmal", async () => {
    await admin.get("/address-entries").expect(404);
    expect((await admin.get("/me").expect(200)).body.canViewMembers).toBe(false);
    for (const enabled of [true, false, true]) await admin.put("/club/modules/members").send({ enabled }).expect(200);
    const st = (await admin.get("/member-settings").expect(200)).body;
    expect(st.types.map((t: { name: string }) => t.name)).toEqual(["Aktiv", "Passiv", "Ehrenmitglied", "Fördermitglied"]);
    expect(st.labels.map((t: { name: string }) => t.name)).toEqual(["Spender", "Sponsor", "Lieferant"]);
    type = Object.fromEntries(st.types.map((t: { name: string; id: string }) => [t.name, t.id]));
    label = Object.fromEntries(st.labels.map((t: { name: string; id: string }) => [t.name, t.id]));
    await admin.put("/club/modules/scouting").send({ enabled: true }).expect(400); // erst geplant
  });

  it("ohne Recht nichts, mit view nur lesen, mit manage schreiben; löschen und einstellen nur Admins", async () => {
    const { id } = await member();
    for (const a of [parent, office]) {
      await a.get("/address-entries").expect(403);
      await a.get(`/address-entries/${id}`).expect(403);
      await a.get("/member-settings").expect(403);
      expect((await a.get("/search?q=Muster").expect(200)).body.members).toEqual([]);
    }
    await grant("member:view");
    expect(await detail(id, office)).toMatchObject({ name: "Mia Muster", canManage: false, canErase: false });
    await office.patch(`/address-entries/${id}`).send({ city: "X" }).expect(403);
    await office.post("/address-entries").send({ kind: "organization", orgName: "X" }).expect(403);
    expect((await office.get("/search?q=Muster").expect(200)).body.members).toHaveLength(1);
    await grant("member:manage");
    await office.patch(`/address-entries/${id}`).send({ city: "Musterstadt" }).expect(200);
    await office.delete(`/address-entries/${id}`).expect(403);
    await office.put("/member-settings").send({ nextNumber: 5 }).expect(403);
    await office.post("/membership-types").send({ name: "Neu" }).expect(403);
    await grant("member:export");
    await office.get("/address-entries").expect(403);
    await grant();
    await admin.delete(`/address-entries/${id}`).expect(204);
  });

  it("F2: nur das Adressbuch an und kein zweiter Faktor: Admin-Rolle und Rechte ruhen, /me erklärt es, der Dialog nennt die Namen", async () => {
    await grant("member:manage");
    const before = process.env.MFA_ENFORCE;
    process.env.MFA_ENFORCE = "1";
    try {
      for (const a of [admin, office]) {
        await a.get("/address-entries").expect(403);
        expect((await a.get("/me").expect(200)).body.mfa).toMatchObject({ required: true, missing: true });
      }
      expect((await parent.get("/me").expect(200)).body.mfa).toMatchObject({ required: false, missing: false });
      expect((await loadActorContext(db, officeId, ids.clubId)).mfaMissing).toBe(true);
      await db.update(s.clubModules).set({ enabled: false }).where(eq(s.clubModules.moduleId, "members"));
      const m = (await admin.get("/club/modules").expect(200)).body.modules.find((x: { id: string }) => x.id === "members");
      expect(m.needsTwoFactor).toBe(true);
      expect(m.withoutTwoFactor).toHaveLength(2);
      await admin.put("/club/modules/members").send({ enabled: true }).expect(409);
    } finally {
      process.env.MFA_ENFORCE = before;
      await db.update(s.clubModules).set({ enabled: true }).where(eq(s.clubModules.moduleId, "members"));
      await grant();
    }
  });
});

describe("M27: Einträge", () => {
  it("Person, Organisation, ohne Zweck 400; Konto nimmt keine Route an (F6)", async () => {
    await admin.post("/address-entries").send({ kind: "organization", orgName: "Eisbau", labels: [{ labelId: label.Lieferant }] }).expect(201);
    const before = (await db.select().from(s.addressEntries)).length;
    await admin.post("/address-entries").send({ kind: "organization", orgName: "Ohne Zweck" }).expect(400);
    await member({ membership: undefined }, 400);
    await member({ membership: { typeId: type.Aktiv, validFrom: day(-50), validTo: day(-1) } }, 400);
    await member({ userId: officeId }, 400);
    expect((await db.select().from(s.addressEntries)).length).toBe(before);
    const { id } = await member();
    await admin.patch(`/address-entries/${id}`).send({ userId: officeId }).expect(400);
    expect(await audit("member:manage")).toEqual({ op: "entry:create", kind: "person", addressEntryId: id });
  });

  it("Mitgliedsnummer fortlaufend, belegte werden übersprungen, doppelte abgelehnt", async () => {
    await admin.put("/member-settings").send({ nextNumber: 100 }).expect(200);
    await member({ memberNumber: "101" });
    const made = [];
    for (let i = 0; i < 2; i++) made.push((await row((await member()).id))!.memberNumber);
    expect(made).toEqual(["100", "102"]);
    await member({ memberNumber: "100" }, 409);
    const parallel = await Promise.all([member(), member(), member()]);
    expect(new Set(await Promise.all(parallel.map(async (x) => (await row(x.id))!.memberNumber)))).toEqual(new Set(["103", "104", "105"]));
  });

  it("Zeiträume: Überschneidung 409, Austritt beendet Abteilungen, Rückkehr geht; der letzte Tag zählt mit", async () => {
    const [area] = await db.insert(s.areas).values({ clubId: ids.clubId, name: "M27 Eishockey" }).returning();
    const { id } = await member({ areaIds: [area!.id] });
    await admin.post(`/address-entries/${id}/memberships`).send({ typeId: type.Passiv, validFrom: day(0) }).expect(409);
    const mid = (await detail(id)).memberships[0].id;
    await admin.patch(`/address-entries/${id}/memberships/${mid}`).send({ validTo: day(-500) }).expect(400);
    await admin.patch(`/address-entries/${id}/memberships/${mid}`).send({ validTo: day(0) }).expect(200);
    await admin.post(`/address-entries/${id}/memberships`).send({ typeId: type.Passiv, validFrom: day(0) }).expect(409);
    const d = await detail(id);
    expect(d).toMatchObject({ hasPurpose: true, areas: [{ area: "M27 Eishockey", validTo: day(0) }] });
    await admin.patch(`/address-entries/${id}/memberships/${mid}`).send({ validTo: day(-30) }).expect(200);
    expect((await detail(id)).hasPurpose).toBe(false);
    const list = async (q: string) => (await admin.get(`/address-entries?pageSize=1&q=Muster&${q}`).expect(200)).body.entries.map((x: { id: string }) => x.id);
    expect(await list("status=former")).toContain(id);
    expect(await list("status=members")).not.toContain(id);
    await admin.post(`/address-entries/${id}/memberships`).send({ typeId: type.Passiv, validFrom: day(5) }).expect(201);
    expect(await list("status=future")).toContain(id);
    expect(await list(`status=all&typeId=${type.Passiv}`)).toContain(id);
  });

  it("anderer Verein: Eintrag, Kind, Familie, Abteilung, Art, Kennzeichen, Spieler 404", async () => {
    const [club] = await db.insert(s.clubs).values({ name: "Fremd" }).returning();
    const c = { clubId: club!.id };
    const [x] = await db.insert(s.addressEntries).values({ ...c, kind: "person", firstName: "F", lastName: "F", birthDate: day(-3000) }).returning();
    const [t] = await db.insert(s.membershipTypes).values({ ...c, name: "A" }).returning();
    const [l] = await db.insert(s.addressLabels).values({ ...c, name: "A" }).returning();
    const [ar] = await db.insert(s.areas).values({ ...c, name: "A" }).returning();
    const [p] = await db.insert(s.players).values({ ...c, firstName: "F", lastName: "F", birthDate: "2012-01-01" }).returning();
    await admin.get(`/address-entries/${x!.id}`).expect(404);
    await admin.patch(`/address-entries/${x!.id}`).send({ city: "X" }).expect(404);
    await admin.delete(`/address-entries/${x!.id}`).expect(404);
    await admin.post(`/address-entries/${x!.id}/memberships`).send({ typeId: type.Aktiv, validFrom: day(0) }).expect(404);
    await member({ guardianOf: x!.id }, 404);
    await member({ familyWith: x!.id }, 404);
    await member({ areaIds: [ar!.id] }, 404);
    await member({ membership: { typeId: t!.id, validFrom: day(0) } }, 404);
    await member({ labels: [{ labelId: l!.id }] }, 404);
    await admin.post("/address-entries").send({ kind: "person", playerId: p!.id, membership: { typeId: type.Aktiv, validFrom: day(0) } }).expect(404);
    await expect(db.insert(s.entryLabels).values({ clubId: ids.clubId, entryId: x!.id, labelId: label.Spender! })).rejects.toThrow();
  });

  it("Familie und Sorgeberechtigte: Anschrift nur für Ausgewählte, nur unter 18 mit Geburtsdatum", async () => {
    const child = (await member({ firstName: "Kim", birthDate: day(-10 * 365) })).id;
    const adult = (await member({ firstName: "Alt", birthDate: "1980-01-01" })).id;
    // Zweck „Kind“: ohne eigene Mitgliedschaft erlaubt.
    const mum = (await member({ firstName: "Eva", membership: undefined, guardianOf: child, familyWith: child, street: "Weg 1", city: "Ort" })).id;
    await member({ firstName: "X", membership: undefined, guardianOf: adult }, 400);
    await admin.patch(`/address-entries/${child}`).send({ birthDate: null }).expect(400);
    await admin.patch(`/address-entries/${child}`).send({ guardianIds: [child] }).expect(400);
    expect(await detail(child)).toMatchObject({ minor: true, guardians: [{ name: "Eva Muster" }], family: { name: "Muster", members: [{ name: "Eva Muster" }] }, street: null });
    await admin.patch(`/address-entries/${mum}`).send({ street: "Weg 2" }).expect(200);
    expect((await row(child))!.street).toBeNull();
    await admin.patch(`/address-entries/${mum}`).send({ street: "Weg 3", addressAlsoFor: [child] }).expect(200);
    expect((await row(child))!.street).toBe("Weg 3");
    await admin.patch(`/address-entries/${mum}`).send({ street: "Weg 4", addressAlsoFor: [adult] }).expect(400);
    expect((await row(mum))!.street).toBe("Weg 3");
    await admin.patch(`/address-entries/${mum}`).send({ familyWith: null }).expect(200);
    expect(await detail(child)).toMatchObject({ family: null });
  });

  it("eigene Felder: geprüft, entfernbar, höchstens 30", async () => {
    const field = async (b: Body, st = 201) => (await admin.post("/entry-fields").send(b).expect(st)).body.id as string;
    const size = await field({ name: "Größe", type: "choice", options: ["S", "M"] }), key = await field({ name: "Schlüssel", type: "boolean" });
    await field({ name: "größe", type: "text" }, 409);
    await field({ name: "Leer", type: "choice" }, 400);
    const { id } = await member({ extra: { [size]: "M" } });
    await admin.patch(`/address-entries/${id}`).send({ extra: { [size]: "XL" } }).expect(400);
    await admin.patch(`/address-entries/${id}`).send({ extra: { [key]: true } }).expect(200);
    expect((await row(id))!.extra).toEqual({ [size]: "M", [key]: true });
    await admin.patch(`/address-entries/${id}`).send({ extra: { [key]: null } }).expect(200);
    await admin.patch(`/address-entries/${id}`).send({ extra: { [ids.clubId]: "x" } }).expect(404);
    await admin.patch(`/entry-fields/${key}`).send({ name: "Kabinenschlüssel" }).expect(200);
    await admin.delete(`/entry-fields/${size}`).expect(204);
    // #430: Das Protokoll nennt Feld und Person, gespeichert ist von der Person nur die Kennung.
    const log = (await admin.get("/admin/audit?category=club&limit=100").expect(200)).body.entries as { op: string; object: string | null }[];
    expect(log.filter((e) => e.op?.startsWith("member-field:")).map((e) => [e.op, e.object])).toEqual([["member-field:delete", "Größe"], ["member-field:update", "Kabinenschlüssel"], ["member-field:add", "Schlüssel"], ["member-field:add", "Größe"]]);
    expect(log.find((e) => e.op === "entry:update")!.object).toBe("Mia Muster");
    expect(await audit("member:manage")).not.toHaveProperty("name");
    expect((await row(id))!.extra).toEqual({});
    await db.insert(s.entryFields).values(Array.from({ length: 29 }, (_, i) => ({ clubId: ids.clubId, name: `F${i}`, type: "text" as const })));
    await field({ name: "Zu viel", type: "text" }, 400);
    await db.delete(s.entryFields).where(eq(s.entryFields.clubId, ids.clubId));
  });
});

describe("M27: Verknüpfung mit einem Spieler (F1, F9)", () => {
  const linked = async (playerId: string) => (await admin.post("/address-entries").send({ kind: "person", playerId, membership: { typeId: type.Aktiv, validFrom: day(-10) } }).expect(201)).body.id as string;

  it("Name kommt vom Spieler, ändern nur mit player:manage, trennen schreibt ihn zurück", async () => {
    const p = await newPlayer("Lou"), id = await linked(p);
    expect(await row(id)).toMatchObject({ firstName: null, lastName: null, birthDate: null });
    await admin.patch(`/players/${p}`).send({ firstName: "Luca" }).expect(200);
    expect(await detail(id)).toMatchObject({ name: "Luca Kufe", birthDate: "2012-05-01", playerLinked: true });
    await admin.post("/address-entries").send({ kind: "person", playerId: p, membership: { typeId: type.Aktiv, validFrom: day(0) } }).expect(409);
    await grant("member:manage");
    await office.patch(`/address-entries/${id}`).send({ firstName: "Neu" }).expect(403);
    await office.patch(`/address-entries/${id}`).send({ playerId: null }).expect(403);
    await office.get("/address-entries/players").expect(403);
    await office.patch(`/address-entries/${id}`).send({ phone: "0171 0000000" }).expect(200);
    await grant();
    await admin.patch(`/address-entries/${id}`).send({ lastName: "Kante" }).expect(200);
    expect((await db.select().from(s.players).where(eq(s.players.id, p)))[0]).toMatchObject({ firstName: "Luca", lastName: "Kante" });
    await admin.patch(`/address-entries/${id}`).send({ playerId: null }).expect(200);
    expect(await row(id)).toMatchObject({ playerId: null, firstName: "Luca", lastName: "Kante", birthDate: "2012-05-01" });
    expect((await admin.get("/address-entries/players?q=Luca").expect(200)).body).toHaveLength(1);
  });

  it("anonymisieren: ganze Person, nur sportliche Daten, gesammelt; Auskunft enthält den Eintrag", async () => {
    const whole = await newPlayer("Ganz"), sport = await newPlayer("Sport"), bulk = await newPlayer("Sammel");
    const eWhole = await linked(whole), eSport = await linked(sport), eBulk = await linked(bulk);
    const exp = JSON.parse((await admin.get(`/players/${sport}/export`).expect(200)).text);
    expect(exp.addressBook).toMatchObject([{ name: "Sport Kufe", memberships: [{ type: "Aktiv" }] }]);
    await admin.post(`/players/${whole}/anonymize`).send({}).expect(201);
    expect(await audit("privacy:erase")).toEqual({ playerId: whole, addressEntryId: eWhole });
    expect(await row(eWhole)).toBeUndefined();
    await admin.post(`/players/${sport}/anonymize`).send({ keepEntry: true }).expect(201);
    expect(await audit("privacy:erase")).toEqual({ playerId: sport, keptEntryId: eSport });
    expect(await detail(eSport)).toMatchObject({ name: "Sport Kufe", birthDate: "2012-05-01", playerLinked: false });
    await db.insert(s.teamMemberships).values({ playerId: bulk, teamId: (await db.select().from(s.teams).where(eq(s.teams.clubId, ids.clubId)).limit(1))[0]!.id, validFrom: inDays(-50), validTo: inDays(-5) });
    await admin.post("/players/anonymize-bulk").send({ playerIds: [bulk] }).expect(201);
    expect(await audit("privacy:erase")).toMatchObject({ op: "bulk", keptEntryIds: [eBulk] });
    expect((await row(eBulk))!.firstName).toBe("Sammel");
  });

  it("F12: Auskunft für Eltern nennt nie die Anschrift des Kindes, sonst verriete sie den Umzug nach einer Trennung", async () => {
    const parentId = (await db.select().from(s.users).where(eq(s.users.email, "eltern1@dummy.test")))[0]!.id;
    const kid = await newPlayer("Getrennt");
    await db.insert(s.parentPlayerLinks).values({ parentUserId: parentId, playerId: kid, validFrom: inDays(-5) });
    const entry = await linked(kid);
    const home = { street: "Neue Str. 9", postalCode: "80331", city: "München", email: "kind@dummy.test", phone: "0123" };
    await admin.patch(`/address-entries/${entry}`).send(home).expect(200);
    const seen = async (agent: Agent) => JSON.parse((await agent.get(`/players/${kid}/export`).expect(200)).text).addressBook[0];
    // Ohne Haken und ohne Sorgeberechtigte im Adressbuch: Die API weiß nicht, welcher Elternteil fragt.
    for (const key of Object.keys(home)) expect(await seen(parent)).not.toHaveProperty(key);
    expect(await seen(parent)).toMatchObject({ name: "Getrennt Kufe", address: "hinterlegt, Auskunft über den Verein" });
    expect(await seen(admin)).toMatchObject(home);
  });

  it("Löschliste nach einer Wiederherstellung: gelöschter Eintrag und die damalige Wahl gelten", async () => {
    const whole = await newPlayer("RWhole"), sport = await newPlayer("RSport"), loose = await newPlayer("RLose");
    const eWhole = await linked(whole), eSport = await linked(sport), eLoose = await linked(loose), gone = (await member({ firstName: "Weg" })).id as string;
    const keep = async (t: typeof s.players | typeof s.addressEntries | typeof s.clubMemberships, c: string, v: string[]) =>
      (await db.execute(sql`select * from ${t} where ${sql.identifier(c)} in (${sql.join(v.map((x) => sql`${x}::uuid`), sql`, `)})`)).rows;
    const players = await keep(s.players, "id", [whole, sport, loose]), entries = await keep(s.addressEntries, "id", [eWhole, eSport, eLoose, gone]), ms = await keep(s.clubMemberships, "entry_id", [eWhole, eSport, eLoose, gone]);
    await admin.post(`/players/${whole}/anonymize`).send({}).expect(201);
    await admin.post(`/players/${sport}/anonymize`).send({ keepEntry: true }).expect(201);
    // Erst nach der Sicherung getrennt: Der Nachweis kennt den Eintrag nicht, das Mitglied muss trotzdem bleiben.
    await admin.patch(`/address-entries/${eLoose}`).send({ playerId: null }).expect(200);
    await admin.post(`/players/${loose}/anonymize`).send({}).expect(201);
    await admin.delete(`/address-entries/${gone}`).expect(204);
    // Liste wie scripts/restore.sh sie schreibt, aus derselben SQL-Datei.
    const script = readFileSync(new globalThis.URL("../../../scripts/erasures-export.sql", import.meta.url), "utf8");
    const results = await conn.pool.query(script) as unknown as { rows: Record<string, unknown>[] }[];
    const list = results.flatMap((r) => r.rows ?? []).map((r) => Object.values(r)[0]).map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");
    // Stand der Sicherung: alles wieder da, Mitgliedschaften laufen noch.
    for (const id of [eSport, eLoose]) await db.delete(s.addressEntries).where(eq(s.addressEntries.id, id));
    for (const p of players as { id: string; first_name: string; last_name: string; birth_date: string }[]) await db.update(s.players).set({ firstName: p.first_name, lastName: p.last_name, birthDate: "2012-05-01", anonymizedAt: null }).where(eq(s.players.id, p.id));
    await db.execute(sql`insert into address_entries select * from jsonb_populate_recordset(null::address_entries, ${JSON.stringify(entries)}::jsonb)`);
    await db.execute(sql`insert into club_memberships select * from jsonb_populate_recordset(null::club_memberships, ${JSON.stringify(ms)}::jsonb)`);
    expect(await detail(gone)).toMatchObject({ name: "Weg Muster" });
    const agents = await applyErasures(db, list);
    expect(agents).toMatchObject({ players: 3, addressEntries: 2 });
    expect(await row(eWhole)).toBeUndefined();
    expect(await row(gone)).toBeUndefined();
    expect(await row(eSport)).toMatchObject({ firstName: "RSport", playerId: null });
    expect(await row(eLoose)).toMatchObject({ firstName: "RLose", playerId: null });
    // Das Nachholen beendet alle Anmeldungen.
    [admin, office, parent] = await Promise.all(["admin@dummy.test", "trainer@dummy.test", "eltern1@dummy.test"].map(login)) as [Agent, Agent, Agent];
  });
});

describe("M27: Löschlauf", () => {
  it("F5: alte Mitgliedschaft, Kennzeichen entfällt heute: Frist beginnt heute, Rückkehr hebt sie auf, danach gelöscht", async () => {
    const { id } = await member({ membership: { typeId: type.Aktiv, validFrom: day(-3000), validTo: day(-2000) }, labels: [{ labelId: label.Sponsor }] });
    const [f] = await db.insert(s.entryFields).values({ clubId: ids.clubId, name: "Spind", type: "text", deleteAtExit: true }).returning();
    await admin.patch(`/address-entries/${id}`).send({ extra: { [f!.id]: "12" } }).expect(200);
    await runRetention(db);
    expect(await row(id)).toMatchObject({ inactiveSince: null, extra: { [f!.id]: "12" } });
    await admin.patch(`/address-entries/${id}`).send({ labels: [] }).expect(200);
    await runRetention(db);
    const today = (await detail(id)).today;
    expect(await row(id)).toMatchObject({ inactiveSince: today, extra: {} });
    expect((await detail(id)).deletesOn).toBe(new Date(Date.parse(today) + 366 * DAY).toISOString().slice(0, 10));
    await runRetention(db, inDays(360));
    expect((await row(id))!.inactiveSince).toBe(today);
    await admin.patch(`/address-entries/${id}`).send({ labels: [{ labelId: label.Spender }] }).expect(200);
    await runRetention(db, inDays(400));
    expect((await row(id))!.inactiveSince).toBeNull();
    await admin.patch(`/address-entries/${id}`).send({ labels: [] }).expect(200);
    await runRetention(db, inDays(400));
    await runRetention(db, inDays(700));
    expect(await row(id)).toBeDefined();
    expect((await runRetention(db, inDays(767))).addressEntries).toBeGreaterThanOrEqual(1);
    expect(await row(id)).toBeUndefined();
  });

  it("Sorgeberechtigte: Verknüpfung endet am 18. Geburtstag, danach fehlt der Zweck", async () => {
    const birth = new Date(); birth.setUTCFullYear(birth.getUTCFullYear() - 18); birth.setUTCDate(birth.getUTCDate() + 10);
    const child = (await member({ firstName: "Bald", birthDate: birth.toISOString().slice(0, 10) })).id;
    const dad = (await member({ firstName: "Papa", membership: undefined, guardianOf: child })).id;
    const links = () => db.select().from(s.entryGuardians).where(and(eq(s.entryGuardians.childEntryId, child), eq(s.entryGuardians.guardianEntryId, dad)));
    await runRetention(db, inDays(8));
    expect(await links()).toHaveLength(1);
    expect((await row(dad))!.inactiveSince).toBeNull();
    await runRetention(db, inDays(12));
    expect(await links()).toHaveLength(0);
    expect((await row(dad))!.inactiveSince).not.toBeNull();
  });
});
