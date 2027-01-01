import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, desc, eq } from "drizzle-orm";
import type { Action } from "@openhockey/shared";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { removeFromClub } from "./club-leave";
import { loadConfig } from "./config";
import { anonymizeAccount } from "./privacy.controller";
import { runRetention } from "./retention";
import { hashToken } from "./secret-token";
import { setupApp } from "./setup";

// M22: Partner des Vereins mit Ansprechpersonen und Absprachen (docs/M22-Plan.md)
const DB = "openhockey_m22_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
let app: INestApplication;
let ids: Awaited<ReturnType<typeof seedDummy>>;
let conn: ReturnType<typeof createDb>;
let db: ReturnType<typeof createDb>["db"];
let admin: Agent, coach: Agent, parent: Agent;
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const partner = async (body: Record<string, unknown>) => (await admin.post("/partners").send({ kind: "physio", ...body }).expect(201)).body.id as string;
const group = async (name: string, partnerId: string | null, actions: Action[] = []) => {
  const [g] = await db.insert(s.groups).values({ clubId: ids.clubId, name, partnerId }).returning();
  if (actions.length) await db.insert(s.groupGrants).values(actions.map((action) => ({ groupId: g!.id, action })));
  return g!.id;
};
const setModule = (on: boolean) => db.insert(s.clubModules).values({ clubId: ids.clubId, moduleId: "partners", enabled: on })
  .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled: on } });

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  // #408: Auch ein Abbruch schließt, was schon offen ist, und lässt nur den ursprünglichen Fehler stehen.
  await pg.pool.query(`create database ${DB}`).finally(() => pg.pool.end());
  await runMigrations(URL);
  conn = createDb(URL);
  db = conn.db;
  ids = await seedDummy(db);
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, coach, parent] = await Promise.all(["admin@dummy.test", "trainer@dummy.test", "eltern1@dummy.test"].map(login)) as [Agent, Agent, Agent];
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });

describe("M22: Modul und Rechte", () => {
  it("Standard aus: Schnittstelle 404, keine Kachel, keine Verknüpfung; eingeschaltet nur für Berechtigte", async () => {
    await admin.get("/partners").expect(404);
    expect((await admin.get("/me").expect(200)).body.canViewPartners).toBe(false);
    await admin.post("/groups").send({ name: "Zu früh", teamId: null, visibility: "group", partnerId: null }).expect(400);
    await setModule(true);
    expect((await admin.get("/me").expect(200)).body.canViewPartners).toBe(true);
    expect((await admin.get("/partners").expect(200)).body).toEqual({ canManage: true, partners: [] });
    for (const a of [coach, parent]) {
      await a.get("/partners").expect(403);
      await a.post("/partners").send({ name: "X", kind: "physio" }).expect(403);
      expect((await a.get("/me").expect(200)).body.canViewPartners).toBe(false);
    }
  });

  it("`partner:view` aus einer Gruppe liest, `partner:manage` schreibt; Gruppen verknüpft damit niemand", async () => {
    const id = await partner({ name: "Rechte-Praxis" });
    const g = await group("Partnerbetreuung", null, ["partner:view"]);
    await db.insert(s.groupMembers).values({ groupId: g, userId: await userId("eltern1@dummy.test"), validFrom: new Date(Date.now() - 1000) });
    expect((await parent.get("/me").expect(200)).body.canViewPartners).toBe(true);
    const d = (await parent.get(`/partners/${id}`).expect(200)).body;
    expect([d.canManage, d.canEndMemberships, d.canInvite]).toEqual([false, false, false]);
    await parent.patch(`/partners/${id}`).send({ name: "Neu" }).expect(403);
    await parent.put(`/partners/${id}/end`).send({ endsOn: day(0), endMemberships: false }).expect(403);

    await db.update(s.groupGrants).set({ action: "partner:manage" }).where(eq(s.groupGrants.groupId, g));
    await parent.patch(`/partners/${id}`).send({ description: "Neu" }).expect(200);
    const linked = await group("Rechte-Gruppe", id);
    await db.insert(s.groupMembers).values({ groupId: linked, userId: await userId("trainer@dummy.test"), validFrom: new Date(Date.now() - 1000) });
    // Wer in der Gruppe ist, sieht nur, wer Gruppen verwaltet; beenden kann es auch nur diese Person.
    expect((await parent.get(`/partners/${id}`).expect(200)).body.groups).toEqual([{ id: linked, name: "Rechte-Gruppe", members: null }]);
    await parent.put(`/partners/${id}/end`).send({ endsOn: day(0), endMemberships: true }).expect(403);
    await parent.patch(`/groups/${linked}`).send({ partnerId: null }).expect(403);
    await parent.post("/venues").send({ name: "H", kind: "ice", partnerId: id }).expect(403);
    const c = (await parent.post(`/partners/${id}/contacts`).send({ name: "Petra", email: "petra-rechte@praxis.test" }).expect(201)).body.id;
    await parent.post(`/partners/${id}/contacts/${c}/invite`).send({ groupId: linked }).expect(403);
    await db.delete(s.groups).where(eq(s.groups.id, g));
    await parent.get("/partners").expect(403);
  });
});

describe("M22: Mandantentrennung", () => {
  it("Partner eines anderen Vereins: 404, Verknüpfung 400, und die Datenbank lehnt sie selbst ab", async () => {
    const [f] = await db.insert(s.partners).values({ clubId: ids.otherClubId, name: "Fremd", kind: "physio" }).returning();
    const [fc] = await db.insert(s.partnerContacts).values({ partnerId: f!.id, clubId: ids.otherClubId, name: "Fremd" }).returning();
    const own = await partner({ name: "Eigene Praxis" });
    await admin.get(`/partners/${f!.id}`).expect(404);
    await admin.patch(`/partners/${f!.id}`).send({ name: "X" }).expect(404);
    await admin.delete(`/partners/${f!.id}`).expect(404);
    await admin.put(`/partners/${f!.id}/end`).send({ endsOn: day(0), endMemberships: true }).expect(404);
    await admin.post(`/partners/${f!.id}/contacts`).send({ name: "X" }).expect(404);
    await admin.post(`/partners/${f!.id}/agreements`).send({ title: "X", kind: "other" }).expect(404);
    await admin.patch(`/partners/${own}/contacts/${fc!.id}`).send({ name: "X" }).expect(404);
    await admin.post("/groups").send({ name: "Fremde Gruppe", teamId: null, visibility: "group", partnerId: f!.id }).expect(400);
    await admin.post("/venues").send({ name: "Fremde Halle", kind: "ice", partnerId: f!.id }).expect(400);
    for (const t of [s.groups, s.venues]) await expect(db.insert(t).values({ clubId: ids.clubId, name: "Direkt", partnerId: f!.id })).rejects.toThrow();
    await expect(db.insert(s.partnerContacts).values({ partnerId: f!.id, clubId: ids.clubId, name: "Direkt" })).rejects.toThrow();
    await admin.post(`/partners/${own}/contacts`).send({ name: "X", userId: await userId("admin@fremd.test") }).expect(400);
  });
});

describe("M22: Partner, Ansprechpersonen, Absprachen", () => {
  it("Name je Verein nur einmal, Datumsfolge, Verknüpfen über Gruppe und Halle, Hinweise in der Liste", async () => {
    const id = await partner({ name: "Eishalle Nord", kind: "venue", startsOn: "2026-01-01", website: "https://halle.example" });
    await admin.post("/partners").send({ name: "eishalle nord", kind: "venue" }).expect(409);
    await admin.put(`/partners/${id}/end`).send({ endsOn: "2025-12-31", endMemberships: false }).expect(400);
    const g = (await admin.post("/groups").send({ name: "Hallenteam", teamId: null, visibility: "group", partnerId: id }).expect(201)).body.id;
    const v = (await admin.post("/venues").send({ name: "Halle Nord", kind: "ice", partnerId: id }).expect(201)).body.id;
    expect((await admin.get("/groups").expect(200)).body.groups.find((x: { id: string }) => x.id === g).partnerId).toBe(id);
    const venue = async (a: Agent) => (await a.get("/venues").expect(200)).body.venues.find((x: { id: string }) => x.id === v);
    expect((await venue(admin)).partnerId).toBe(id);
    expect(await venue(coach)).not.toHaveProperty("partnerId");
    // Andere Änderungen lassen die Verknüpfung stehen.
    await admin.patch(`/venues/${v}`).send({ address: "Eisweg 1" }).expect(200);
    await admin.patch(`/groups/${g}`).send({ description: "Eismeister" }).expect(200);

    const add = (body: Record<string, unknown>) => admin.post(`/partners/${id}/agreements`).send({ kind: "venue_use", ...body });
    await add({ title: "Falsch", validFrom: "2026-02-01", validTo: "2026-01-01" }).expect(400);
    await add({ title: "Alt", validTo: day(-3) }).expect(201);
    const soon = (await add({ title: "Bald", validFrom: day(-100), validTo: day(10), content: "Kabine 3", filedAt: "Ordner Vorstand" }).expect(201)).body.id;
    await add({ title: "Unbefristet" }).expect(201);
    await admin.patch(`/partners/${id}/agreements/${soon}`).send({ validFrom: day(20) }).expect(400);
    const row = (await admin.get("/partners?kind=venue").expect(200)).body.partners;
    expect(row).toEqual([expect.objectContaining({ id, agreements: 2, expired: 1, expiring: 1, ended: false })]);
    const d = (await admin.get(`/partners/${id}`).expect(200)).body;
    expect(d.agreements.map((x: { title: string; hint: string | null }) => [x.title, x.hint]).sort()).toEqual([["Alt", "expired"], ["Bald", "expiring"], ["Unbefristet", null]]);
    expect([d.groups[0].name, d.venues[0].name]).toEqual(["Hallenteam", "Halle Nord"]);
    await admin.delete(`/partners/${id}/agreements/${soon}`).expect(204);

    // Löschen: Gruppe und Halle bleiben ohne Verknüpfung.
    await admin.delete(`/partners/${id}`).expect(204);
    expect((await db.select().from(s.groups).where(eq(s.groups.id, g)))[0]).toMatchObject({ partnerId: null, clubId: ids.clubId });
    expect((await db.select().from(s.venues).where(eq(s.venues.id, v)))[0]).toMatchObject({ partnerId: null, clubId: ids.clubId });
    expect(await db.select().from(s.partnerAgreements).where(eq(s.partnerAgreements.partnerId, id))).toEqual([]);
  });

  it("„Wer ist wer“ und Suche: nur laufende Partner mit „alle im Verein“, nie Absprachen, Notizen oder frühere Personen", async () => {
    const open = await partner({ name: "Physio Offen", visibility: "club", description: "intern" });
    const hidden = await partner({ name: "Physio Verdeckt" });
    const over = await partner({ name: "Physio Vorbei", visibility: "club" });
    await partner({ name: "Physio Künftig", visibility: "club", startsOn: day(20) });
    await admin.put(`/partners/${over}/end`).send({ endsOn: day(-2), endMemberships: false }).expect(200);
    await admin.post(`/partners/${open}/contacts`).send({ name: "Petra Praxis", phone: "0170 1", note: "geheim" }).expect(201);
    await admin.post(`/partners/${open}/contacts`).send({ name: "Frida Früher", endsOn: day(-2) }).expect(201);
    await admin.post(`/partners/${hidden}/contacts`).send({ name: "Vera Verdeckt" }).expect(201);
    await admin.post(`/partners/${open}/agreements`).send({ title: "Geheime Absprache", kind: "privacy" }).expect(201);

    const org = (await parent.get("/organigramm").expect(200)).body;
    expect(org.partners.map((x: { name: string }) => x.name)).toEqual(["Physio Offen"]);
    expect(org.partners[0].contacts).toEqual([{ id: expect.any(String), name: "Petra Praxis", role: null, phone: "0170 1", email: null }]);
    expect(JSON.stringify(org)).not.toMatch(/geheim|Absprache|Früher|intern/i);

    const find = async (a: Agent, q: string) => (await a.get("/search").query({ q }).expect(200)).body.partners.map((x: { name: string; href: string }) => [x.name, x.href]);
    expect((await find(admin, "Physio")).map((x: string[]) => x[0])).toEqual(["Physio Künftig", "Physio Offen", "Physio Verdeckt", "Physio Vorbei", "Rechte-Praxis", "Eigene Praxis"].sort((a, b) => a.localeCompare(b, "de")));
    expect(await find(admin, "Vera")).toEqual([["Physio Verdeckt", `/partner/${hidden}`]]);
    expect(await find(parent, "Physio")).toEqual([["Physio Offen", "/verein"]]);
    expect(await find(parent, "Petra")).toEqual([["Physio Offen", "/verein"]]);
    for (const q of ["Vera", "Frida", "Vorbei"]) expect(await find(parent, q)).toEqual([]);

    // QA 27.12. (ISSUE-005): gesucht wird die angezeigte Art (de/en), nicht der gespeicherte Schlüssel; eigene Arten wörtlich.
    const shop = await partner({ name: "Laden am Eck", kind: "supplier", visibility: "club" });
    await partner({ name: "Turnverein", kind: "Eigene Kooperation" });
    for (const q of ["Ausrüster", "ausrü", "supplier"]) {
      expect(await find(admin, q)).toEqual([["Laden am Eck", `/partner/${shop}`]]);
      expect(await find(parent, q)).toEqual([["Laden am Eck", "/verein"]]);
    }
    expect((await find(admin, "Medizin")).map((x: string[]) => x[0])).toContain("Physio Verdeckt");
    expect(await find(parent, "Medizin")).toEqual([["Physio Offen", "/verein"]]);
    expect((await find(admin, "Eigene Koop")).map((x: string[]) => x[0])).toEqual(["Turnverein"]);

    // „Künftig“ steht in der Liste, ist aber noch nicht für alle sichtbar: die Liste sagt es.
    const future = (await admin.get("/partners").expect(200)).body.partners.filter((x: { upcoming: boolean }) => x.upcoming).map((x: { name: string }) => x.name);
    expect(future).toEqual(["Physio Künftig"]);

    // Bereich aus: überall weg, Verknüpfungen bleiben in der Datenbank.
    await setModule(false);
    expect((await parent.get("/organigramm").expect(200)).body.partners).toEqual([]);
    expect(await find(admin, "Physio")).toEqual([]);
    await setModule(true);
  });
});

describe("M22: Zusammenarbeit beenden", () => {
  const member = async (groupId: string, email: string, from = -10, to: number | null = null) => (await db.insert(s.groupMembers)
    .values({ groupId, userId: await userId(email), validFrom: new Date(Date.now() + from * 86_400_000), validTo: to === null ? null : new Date(Date.now() + to * 86_400_000) }).returning())[0]!.id;
  const term = async (id: string) => (await db.select().from(s.groupMembers).where(eq(s.groupMembers.id, id)))[0];

  it("beendet nur Amtszeiten in Gruppen dieses Partners und aktive Absprachen; der Zugang endet sofort", async () => {
    const id = await partner({ name: "Praxis Ende" });
    const g = await group("Physio Ende", id, ["partner:view"]), other = await group("Andere Gruppe", null);
    const m1 = await member(g, "eltern1@dummy.test"), later = await member(g, "eltern2@dummy.test", 30), past = await member(g, "trainer@dummy.test", -20, -5), kept = await member(other, "eltern1@dummy.test");
    const today = await member(g, "manager@dummy.test", -0.0001);
    const pastEnd = (await term(past))!.validTo;
    await admin.post(`/partners/${id}/agreements`).send({ title: "Lang", kind: "cooperation", validFrom: day(-50), validTo: day(300) }).expect(201);
    await admin.post(`/partners/${id}/agreements`).send({ title: "Entwurf", kind: "cooperation", status: "draft" }).expect(201);
    await admin.post(`/partners/${id}/agreements`).send({ title: "Künftig", kind: "cooperation", validFrom: day(50) }).expect(201);
    await parent.get("/partners").expect(200);
    const r = (await admin.put(`/partners/${id}/end`).send({ endsOn: day(0), endMemberships: true }).expect(200)).body;
    expect(r).toEqual({ endedMemberships: 3, groups: ["Physio Ende"] });
    await parent.get("/partners").expect(403);
    expect((await term(m1))!.validTo!.toISOString().slice(0, 10)).toBe(day(0));
    expect(await term(later)).toBeUndefined();
    expect((await term(today))!.validTo!.getTime()).toBeLessThanOrEqual(Date.now());
    expect((await term(past))!.validTo).toEqual(pastEnd);
    expect((await term(kept))!.validTo).toBeNull();
    const ag = await db.select().from(s.partnerAgreements).where(eq(s.partnerAgreements.partnerId, id));
    expect(Object.fromEntries(ag.map((x) => [x.title, [x.status, x.validTo]]))).toEqual({ Lang: ["ended", day(0)], Entwurf: ["draft", null], Künftig: ["ended", day(50)] });
    const [log] = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "partner:manage")).orderBy(desc(s.auditLog.at)).limit(1);
    expect(log!.subject).toMatchObject({ op: "end", partnerId: id, memberships: 3 });
    expect((await admin.get("/partners?status=ended").expect(200)).body.partners.map((x: { name: string }) => x.name)).toContain("Praxis Ende");
    expect((await admin.get("/partners").expect(200)).body.partners.map((x: { name: string }) => x.name)).not.toContain("Praxis Ende");
    // Wieder aufnehmen gibt niemandem den Zugang zurück.
    await admin.patch(`/partners/${id}`).send({ endsOn: null }).expect(200);
    await parent.get("/partners").expect(403);
  });

  it("Ende in der Zukunft: Zugang gilt bis dahin; ohne Häkchen bleiben die Amtszeiten", async () => {
    const id = await partner({ name: "Praxis Bald" });
    const g = await group("Physio Bald", id, ["partner:view"]);
    const m = await member(g, "eltern1@dummy.test");
    expect((await admin.put(`/partners/${id}/end`).send({ endsOn: day(5), endMemberships: false }).expect(200)).body.endedMemberships).toBe(0);
    expect((await term(m))!.validTo).toBeNull();
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(5), endMemberships: true }).expect(200);
    expect((await term(m))!.validTo!.toISOString()).toBe(`${day(5)}T00:00:00.000Z`);
    await parent.get("/partners").expect(200);
    expect((await admin.get(`/partners/${id}`).expect(200)).body).toMatchObject({ ended: false, endsOn: day(5) });
    await db.delete(s.groups).where(eq(s.groups.id, g));
  });

  it("offene Einladungen in Gruppen des Partners: nach dem Ende hilft auch eine späte Bestätigung nicht", async () => {
    const id = await partner({ name: "Praxis Einladung" });
    const g = await group("Physio Einladung", id), other = await group("Elternrat", null);
    const uid = await userId("eltern2@dummy.test");
    const base = { clubRole: null, staff: [], parentOfPlayerIds: [], playerSelfId: null };
    const invite = async (groups: { groupId: string; functionId: null }[]) => (await db.insert(s.clubInvitations)
      .values({ clubId: ids.clubId, userId: uid, email: "eltern2@dummy.test", name: "E", grants: { ...base, groups }, tokenHash: crypto.randomUUID(), expiresAt: new Date(Date.now() + 86_400_000) }).returning())[0]!.id;
    const grants = async (i: string) => (await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.id, i)))[0]?.grants;
    const both = await invite([{ groupId: g, functionId: null }, { groupId: other, functionId: null }]);
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(5), endMemberships: true }).expect(200);
    expect(await grants(both)).toMatchObject({ groups: [{ groupId: g, validTo: day(5) }, { groupId: other }] });
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(0), endMemberships: true }).expect(200);
    expect(await grants(both)).toMatchObject({ groups: [{ groupId: other, functionId: null }] });
    await db.delete(s.clubInvitations).where(eq(s.clubInvitations.id, both));
    const only = await invite([{ groupId: g, functionId: null }]);
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(0), endMemberships: true }).expect(200);
    expect(await grants(only)).toBeUndefined();
  });
});

describe("M22: Einladen und Konto", () => {
  it("lädt nur in Gruppen dieses Partners ein, verknüpft das Konto und folgt einem feststehenden Ende", async () => {
    const id = await partner({ name: "Praxis Konto" });
    const g = await group("Physio Konto", id), foreign = await group("Nicht vom Partner", null);
    const contact = async (body: Record<string, unknown>) => (await admin.post(`/partners/${id}/contacts`).send(body).expect(201)).body.id as string;
    const invite = (c: string, groupId: string) => admin.post(`/partners/${id}/contacts/${c}/invite`).send({ groupId });
    await invite(await contact({ name: "Ohne Mail" }), g).expect(400);
    await invite(await contact({ name: "Vorbei", email: "vorbei@praxis.test", endsOn: day(-2) }), g).expect(400);
    const c = await contact({ name: "Petra Konto", email: "petra-konto@praxis.test" });
    await invite(c, foreign).expect(400);
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(9), endMemberships: true }).expect(200);
    await invite(c, g).expect(201);
    const uid = await userId("petra-konto@praxis.test");
    expect((await admin.get(`/partners/${id}`).expect(200)).body.contacts.find((x: { id: string }) => x.id === c).userId).toBe(uid);
    const [m] = await db.select().from(s.groupMembers).where(and(eq(s.groupMembers.groupId, g), eq(s.groupMembers.userId, uid)));
    expect(m!.validTo!.toISOString().slice(0, 10)).toBe(day(9));

    // Verlässt die Person den Verein, bleibt der Kontakt ohne Konto; Löschen des Kontos ebenso.
    await db.transaction((tx) => removeFromClub(tx, uid, ids.clubId, new Date()));
    expect((await db.select().from(s.partnerContacts).where(eq(s.partnerContacts.id, c)))[0]).toMatchObject({ userId: null, name: "Petra Konto" });
    await db.update(s.partnerContacts).set({ userId: uid }).where(eq(s.partnerContacts.id, c));
    await db.transaction((tx) => anonymizeAccount(tx, uid, new Date()));
    expect((await db.select().from(s.partnerContacts).where(eq(s.partnerContacts.id, c)))[0]!.userId).toBeNull();
    // Die E-Mail der Einladung steht nicht mehr im Protokoll.
    expect(JSON.stringify(await db.select().from(s.auditLog))).not.toContain("petra-konto@praxis.test");
  });

  it("nach „Wieder aufnehmen“ gilt eine neue Einladung ohne das alte Ende", async () => {
    const id = await partner({ name: "Praxis Fortsetzung" });
    const g = await group("Physio Fortsetzung", id);
    const contact = (await admin.post(`/partners/${id}/contacts`).send({ name: "Konto", email: "eltern2@dummy.test" }).expect(201)).body.id;
    const invite = () => admin.post(`/partners/${id}/contacts/${contact}/invite`).send({ groupId: g }).expect(201);
    const open = async () => (await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.email, "eltern2@dummy.test")))[0]!;
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(5), endMemberships: true }).expect(200);
    await invite();
    expect((await open()).grants).toMatchObject({ groups: [{ groupId: g, validTo: day(5) }] });
    await admin.patch(`/partners/${id}`).send({ endsOn: null }).expect(200);
    await invite();
    const inv = await open();
    expect(inv.grants).toMatchObject({ groups: [{ groupId: g, validTo: null }] });
    await db.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv.id));
  });
  it("bestehendes Konto: verknüpft wird erst mit der Bestätigung; die Auskunft enthält den Eintrag", async () => {
    const id = await partner({ name: "Praxis Bestand" });
    const g = await group("Physio Bestand", id);
    const c = (await admin.post(`/partners/${id}/contacts`).send({ name: "Eltern Eins", email: "eltern1@dummy.test", note: "ruft zurück" }).expect(201)).body.id;
    await admin.post(`/partners/${id}/contacts/${c}/invite`).send({ groupId: g }).expect(201);
    const uid = await userId("eltern1@dummy.test");
    const linked = async () => (await db.select().from(s.partnerContacts).where(eq(s.partnerContacts.id, c)))[0]!.userId;
    expect(await linked()).toBeNull();
    // QA 27.12. (ISSUE-006): Bis zur Bestätigung zeigt die Seite die offene Einladung, abgelaufene nicht.
    const invited = async () => (await admin.get(`/partners/${id}`).expect(200)).body.contacts[0].invited;
    expect(await invited()).toBe(true);
    const expires = (at: number) => db.update(s.clubInvitations).set({ expiresAt: new Date(at) }).where(eq(s.clubInvitations.userId, uid));
    await expires(Date.now() - 1000);
    expect(await invited()).toBe(false);
    await expires(Date.now() + 86_400_000);
    await db.update(s.clubInvitations).set({ tokenHash: hashToken("ein-langes-test-token") }).where(eq(s.clubInvitations.userId, uid));
    await parent.post("/invitations/accept").send({ token: "ein-langes-test-token" }).expect(201);
    expect(await linked()).toBe(uid);
    expect(await invited()).toBe(false);
    expect((await parent.get("/me/export").expect(200)).body.partnerContacts).toEqual([expect.objectContaining({ partner: "Praxis Bestand", name: "Eltern Eins", note: "ruft zurück" })]);
  });
});

describe("M22: Löschfrist", () => {
  it("löscht Partner und Ansprechpersonen 12 Monate nach ihrem Ende, Gruppe und Halle bleiben", async () => {
    const add = async (name: string, endsOn: string | null) => (await db.insert(s.partners).values({ clubId: ids.clubId, name, kind: "physio", endsOn }).returning())[0]!.id;
    const due = await add("Frist um", day(-367)), notYet = await add("Frist läuft", day(-360)), running = await add("Läuft", null);
    const g = await group("Frist-Gruppe", due);
    const [v] = await db.insert(s.venues).values({ clubId: ids.clubId, name: "Frist-Halle", partnerId: due }).returning();
    await db.insert(s.partnerContacts).values([{ partnerId: due, clubId: ids.clubId, name: "Mit weg" }, { partnerId: running, clubId: ids.clubId, name: "Lange weg", endsOn: day(-367) }, { partnerId: running, clubId: ids.clubId, name: "Noch da" }]);
    const r = await runRetention(db);
    expect([r.partners, r.partnerContacts]).toEqual([1, 1]);
    expect(await db.select().from(s.partners).where(eq(s.partners.id, due))).toEqual([]);
    for (const id of [notYet, running]) expect(await db.select().from(s.partners).where(eq(s.partners.id, id))).toHaveLength(1);
    expect((await db.select().from(s.partnerContacts).where(eq(s.partnerContacts.partnerId, running))).map((x) => x.name)).toEqual(["Noch da"]);
    expect((await db.select().from(s.groups).where(eq(s.groups.id, g)))[0]!.partnerId).toBeNull();
    expect((await db.select().from(s.venues).where(eq(s.venues.id, v!.id)))[0]!.partnerId).toBeNull();
  });
});

describe("M22: Saisonwechsel", () => {
  it("die übernommene Teamgruppe bleibt beim Partner: Beenden schließt auch dort den Zugang", async () => {
    const id = await partner({ name: "Praxis Saison" });
    const uid = await userId("eltern2@dummy.test");
    const [old] = await db.insert(s.groups).values({ clubId: ids.clubId, teamId: ids.u11, name: "Physio U11", partnerId: id }).returning();
    await db.insert(s.groupMembers).values({ groupId: old!.id, userId: uid, validFrom: new Date(Date.now() - 86_400_000) });
    const [season] = await db.select().from(s.seasons).where(eq(s.seasons.clubId, ids.clubId));
    const next = (await admin.post("/seasons").send({ name: "2027/28", startDate: "2027-08-01", endDate: "2028-07-31" }).expect(201)).body.id;
    await admin.post(`/seasons/${season!.id}/rollover`).send({ targetSeasonId: next, teams: [{ fromTeamId: ids.u11, name: "U11", ageGroup: "U11", copyStaff: true }, { fromTeamId: ids.u13, name: "U13", ageGroup: "U13", copyStaff: false }], moves: [] }).expect(201);
    const linked = await db.select().from(s.groups).where(eq(s.groups.partnerId, id));
    expect(linked).toHaveLength(2);
    await admin.put(`/partners/${id}/end`).send({ endsOn: day(0), endMemberships: true }).expect(200);
    const left = await db.select().from(s.groupMembers).where(eq(s.groupMembers.userId, uid));
    const copy = linked.find((g) => g.id !== old!.id)!.id;
    expect(left.filter((m) => m.groupId === copy && (!m.validTo || m.validTo > new Date()))).toEqual([]);
  });
});
