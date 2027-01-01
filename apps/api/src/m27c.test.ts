import "reflect-metadata";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, desc, eq, sql } from "drizzle-orm";
import { hasClubRelation, localDate, type Action } from "@openhockey/shared";
import { createDb, loadActorContext, personInClub, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { memberPage } from "./person-list";
import { applyErasures } from "./erasures-apply";
import { runRetention } from "./retention";
import { hashToken } from "./secret-token";
import { setupApp } from "./setup";

// M27 Teil C: Mitgliederbereich (docs/Mitglieder-Plan.md, Abschnitt 10)
const DB = "openhockey_m27c_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
type Agent = ReturnType<typeof request.agent>;
type Body = Record<string, unknown>;
let app: INestApplication;
let clubId: string;
let conn: ReturnType<typeof createDb>;
let db: ReturnType<typeof createDb>["db"];
let admin: Agent, office: Agent, groupId: string, areaId: string;
let type: Record<string, string>, label: Record<string, string>;
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.parse(localDate(new Date(), "Europe/Berlin")) + offset * DAY).toISOString().slice(0, 10);
const years = (n: number, offset = 0) => `${Number(day(offset).slice(0, 4)) - n}${day(offset).slice(4).replace("-02-29", "-02-28")}`;
const e = s.addressEntries;
const row = async (id: string) => (await db.select().from(e).where(eq(e.id, id)))[0]!;
const setModule = (id: string, enabled: boolean) => admin.put(`/club/modules/${id}`).send({ enabled }).expect(200);
const grant = async (...actions: Action[]) => {
  await db.delete(s.groupGrants).where(eq(s.groupGrants.groupId, groupId));
  if (actions.length) await db.insert(s.groupGrants).values(actions.map((action) => ({ groupId, action })));
};
/** Eintrag mit laufender Mitgliedschaft; `range` setzt danach andere Tage, auch solche, die man nicht anlegen kann. */
async function entry(body: Body = {}, range?: { validFrom?: string; validTo?: string | null }) {
  const r = await admin.post("/address-entries").send({ kind: "person", firstName: "Mia", lastName: "Muster", membership: { typeId: type.Aktiv, validFrom: day(-400) }, ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  if (range) await db.update(s.clubMemberships).set(range).where(eq(s.clubMemberships.entryId, r.body.id));
  return r.body.id as string;
}
const mails = async (kind: string, userId?: string) => (await db.select().from(s.notifications).where(and(eq(s.notifications.kind, kind), userId ? eq(s.notifications.userId, userId) : undefined)).orderBy(desc(s.notifications.createdAt)));
const lastAudit = async (action: string) => (await db.select().from(s.auditLog).where(eq(s.auditLog.action, action)).orderBy(desc(s.auditLog.at)).limit(1))[0]!;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
let n = 0;
/** Konto ohne Verein, mit dem Passwort der Testkonten. */
async function account(name = "Kim Konto") {
  const email = `konto${++n}@dummy.test`;
  const [u] = await db.insert(s.users).values({ email, name, emailVerified: true }).returning();
  const [pw] = await db.select({ p: s.accounts.password }).from(s.accounts).limit(1);
  await db.insert(s.accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: pw!.p });
  return { id: u!.id, email };
}
/** Konto am Eintrag, wie nach einer bestätigten Einladung. */
async function joined(entryId: string) {
  const u = await account();
  await db.update(e).set({ userId: u.id }).where(eq(e.id, entryId));
  return { ...u, agent: await login(u.email) };
}

beforeAll(async () => {
  const pg = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await pg.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await pg.pool.query(`create database ${DB}`).finally(() => pg.pool.end());
  await runMigrations(URL);
  conn = createDb(URL);
  db = conn.db;
  ({ clubId } = await seedDummy(db));
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
  [admin, office] = await Promise.all(["admin@dummy.test", "trainer@dummy.test"].map(login)) as [Agent, Agent];
  const officeId = (await db.select().from(s.users).where(eq(s.users.email, "trainer@dummy.test")))[0]!.id;
  groupId = (await db.insert(s.groups).values({ clubId, name: "Geschäftsstelle" }).returning())[0]!.id;
  await db.insert(s.groupMembers).values({ groupId, userId: officeId, validFrom: new Date(Date.now() - DAY) });
  await setModule("members", true);
  await admin.get("/member-requests").expect(404); // Untermodul noch aus
  await admin.get("/me/memberships").expect(404);
  await setModule("member_area", true);
  areaId = (await db.insert(s.areas).values({ clubId, name: "M27 Eishockey" }).returning())[0]!.id;
  const st = (await admin.get("/member-settings").expect(200)).body;
  const byName = (list: { name: string; id: string }[]) => Object.fromEntries(list.map((t) => [t.name, t.id]));
  type = byName(st.types); label = byName(st.labels);
});
afterAll(async () => { await app?.close(); await conn?.pool.end(); });
beforeEach(async () => {
  await db.delete(e).where(eq(e.clubId, clubId)); await db.delete(s.families); await db.delete(s.consentPurposes); await db.delete(s.entryFields); await grant();
  await db.delete(s.clubInvitations);
});

describe("M27 C: Zugang zum Verein (F3)", () => {
  /** Anmeldung (View), Rechte und Personenliste müssen dasselbe sagen. */
  async function access(userId: string) {
    const ctx = await loadActorContext(db, userId, clubId);
    const all = [await personInClub(db, userId, clubId), hasClubRelation(ctx), (await memberPage(db, clubId, {}, null)).ids.includes(userId)];
    expect(new Set(all).size, `View, Rechte und Personenliste: ${all}`).toBe(1);
    return all[0];
  }

  it("View, Rechte-Kontext und Personenliste sind sich je Art von Bezug einig", async () => {
    for (const u of await db.select({ id: s.users.id }).from(s.users)) await access(u.id);
    const cases: [string, Body, { validFrom?: string; validTo?: string } | undefined, boolean][] = [
      ["endet heute", {}, { validTo: day(0) }, true],
      ["endete gestern", {}, { validTo: day(-1) }, false],
      ["beginnt morgen", {}, { validFrom: day(1) }, false],
      ["nur Spender", { membership: undefined, labels: [{ labelId: label.Spender }] }, undefined, false],
    ];
    for (const [name, body, range, yes] of cases) expect(await access((await joined(await entry(body, range))).id), name).toBe(yes);
    // Sorgeberechtigte: bis zum Tag vor dem 18. Geburtstag und nur, solange das Kind Mitglied ist.
    for (const [birthDate, validTo, yes] of [[years(18, 1), null, true], [years(10), day(-1), false]] as const) {
      const child = await entry({ birthDate }, { validTo });
      const g = await entry({ firstName: "Jana", membership: undefined, labels: [{ labelId: label.Spender }] });
      await db.insert(s.entryGuardians).values({ clubId, childEntryId: child, guardianEntryId: g });
      const u = await joined(g);
      expect(await access(u.id), birthDate).toBe(yes);
      if (!yes) continue;
      await db.update(e).set({ birthDate: years(18) }).where(eq(e.id, child));
      expect(await access(u.id), "Kind ist heute 18").toBe(false);
    }
  });

  it("nur mit eingeschaltetem Modul; gibt keine Rechte an Teams, aber Mitteilungen an den Verein", async () => {
    const u = await joined(await entry());
    const ctx = await loadActorContext(db, u.id, clubId);
    expect(ctx).toMatchObject({ clubRoles: [], staff: [], children: [], ownPlayer: null, groupGrants: [] });
    const me = (await u.agent.get("/me").expect(200)).body;
    expect(me).toMatchObject({ activeClubId: clubId, teams: [], isAdmin: false, hasMembership: true, memberTodo: 0, canViewMembers: false });
    for (const p of ["/address-entries", "/member-requests", "/admin/users", "/consent-purposes"]) await u.agent.get(p).expect(403);
    await admin.post("/announcements").send({ title: "An alle", body: "Sommerfest am Samstag", targets: [{ clubWide: true }], audience: "all" });
    const users = (await admin.get("/admin/users?role=member").expect(200)).body.users as { id: string; member: boolean }[];
    expect(users).toMatchObject([{ id: u.id, member: true }]);
    expect((await admin.get("/admin/users/summary").expect(200)).body.byRole.member).toBe(1);
    await setModule("member_area", false);
    expect(await access(u.id)).toBe(false);
    await runRetention(db); // Modul aus räumt nichts auf
    expect((await u.agent.get("/me").expect(200)).body).toMatchObject({ activeClubId: null, hasMembership: false });
    await setModule("member_area", true);
    expect(await access(u.id)).toBe(true);
  });

  it("aus dem Verein entfernen löst das Konto vom Eintrag, die Mitgliedschaft bleibt (F4)", async () => {
    const id = await entry(), u = await joined(id);
    await admin.post(`/admin/users/${u.id}/remove`).expect(201);
    expect(await access(u.id)).toBe(false);
    expect((await row(id)).userId).toBeNull();
    expect((await admin.get(`/address-entries/${id}`).expect(200)).body.memberships).toHaveLength(1);
  });

  it("nach dem Ende räumt der Löschlauf auf; mit anderem Bezug oder offener Einladung nicht", async () => {
    const ended = { validTo: day(-1) };
    const gone = await entry({}, ended), stays = await entry({}, ended), waits = await entry({}, ended);
    const u = await joined(gone), v = await joined(stays), w = await joined(waits);
    await db.insert(s.calendarFeeds).values([u, v].map((x) => ({ userId: x.id, clubId, tokenHash: `t${x.id}` })));
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Vic", lastName: "Kufe", birthDate: "2000-01-01", userId: v.id }).returning();
    await db.insert(s.clubInvitations).values({ clubId, userId: w.id, email: w.email, name: "W", grants: {}, tokenHash: "x", expiresAt: new Date(Date.now() + DAY) });
    expect((await admin.get(`/address-entries/${stays}/member-area`).expect(200)).body.keepsAccess).toBe(true);
    expect((await runRetention(db)).membersLeft).toBe(1);
    expect((await row(gone)).userId).toBeNull();
    expect((await row(stays)).userId).toBe(v.id);
    expect((await row(waits)).userId).toBe(w.id);
    expect((await db.select().from(s.calendarFeeds)).map((f) => f.userId)).toEqual([v.id]);
    expect(await lastAudit("role:manage")).toMatchObject({ actorId: null, subject: { op: "membership-ended", userId: u.id } });
    expect((await runRetention(db)).membersLeft).toBe(0);
    await db.delete(s.players).where(eq(s.players.id, p!.id));
  });

  it("5.000 Einträge: die Anmeldung sucht über Indizes", async () => {
    const u = await joined(await entry());
    await db.execute(sql`insert into address_entries (club_id, kind, first_name, last_name) select ${clubId}, 'person', 'A', 'B' || i from generate_series(1, 5000) i`);
    await db.execute(sql`insert into club_memberships (club_id, entry_id, type_id, valid_from) select club_id, id, ${type.Aktiv}, '2020-01-01' from address_entries where last_name like 'B%'`);
    await db.execute(sql`analyze address_entries`); await db.execute(sql`analyze club_memberships`);
    const plan = JSON.stringify((await db.execute(sql`explain select distinct club_id from club_people where user_id = ${u.id}`)).rows);
    expect(plan).not.toMatch(/Seq Scan on (address_entries|club_memberships|entry_guardians)/);
  });
});

describe("M27 C: Einladung (F6)", () => {
  const invite = (id: string, body: Body = {}, agent = admin) => agent.post(`/address-entries/${id}/invite`).send(body);
  const accept = async (u: { id: string; email: string }) => {
    await db.update(s.clubInvitations).set({ tokenHash: hashToken("token-1234567890") }).where(eq(s.clubInvitations.userId, u.id));
    return login(u.email);
  };

  it("neue E-Mail: Konto am Eintrag ohne Rolle; nur Admins laden ein; user_id nimmt keine Schnittstelle an", async () => {
    const id = await entry({ email: "neu@beispiel.test" });
    await grant("member:manage");
    await invite(id, {}, office).expect(403);
    await office.patch(`/address-entries/${id}`).send({ userId: id }).expect(400);
    await invite(id).expect(201);
    const u = (await db.select().from(s.users).where(eq(s.users.email, "neu@beispiel.test")))[0]!;
    expect((await row(id)).userId).toBe(u.id);
    expect(await mails("invite_new", u.id)).toHaveLength(1);
    expect(await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, u.id))).toEqual([]);
    expect((await lastAudit("user:invite")).subject).toMatchObject({ addressEntryId: id, userId: u.id, pendingConfirmation: false });
    await invite(id).expect(409);
  });

  it("bestehendes Konto muss bestätigen und sieht vorher, worum es geht", async () => {
    const id = await entry(), u = await account();
    await invite(id, { email: u.email }).expect(201);
    expect((await row(id)).userId).toBeNull();
    expect((await admin.get(`/address-entries/${id}/member-area`).expect(200)).body).toMatchObject({ account: null, canInvite: true });
    const agent = await accept(u);
    expect((await agent.post("/invitations/preview").send({ token: "token-1234567890" }).expect(201)).body).toMatchObject({ membership: "Mia Muster", clubRole: null, staff: [] });
    await agent.post("/invitations/accept").send({ token: "token-1234567890" }).expect(201);
    expect((await row(id)).userId).toBe(u.id);
    // Konto wieder lösen: Zugang endet.
    await office.delete(`/address-entries/${id}/account`).expect(403);
    await admin.delete(`/address-entries/${id}/account`).expect(204);
    expect((await row(id)).userId).toBeNull();
    expect((await agent.get("/me").expect(200)).body.activeClubId).toBeNull();
  });

  it("beim Bestätigen gelöscht, vergeben, abgelaufen oder Konto schon an einem anderen Eintrag: klarer Fehler, nichts geändert", async () => {
    const other = await account();
    const spoil: [string, (id: string, uid: string) => Promise<unknown>][] = [
      ["gibt es nicht mehr", (id) => db.delete(e).where(eq(e.id, id))],
      ["schon ein anderes Konto", (id) => db.update(e).set({ userId: other.id }).where(eq(e.id, id))],
      ["nur mit laufender Mitgliedschaft", (id) => db.update(s.clubMemberships).set({ validTo: day(-1) }).where(eq(s.clubMemberships.entryId, id))],
      ["an einem anderen Eintrag", async (_, uid) => db.update(e).set({ userId: uid }).where(eq(e.id, await entry({ firstName: "Zwei" })))],
    ];
    for (const [text, fn] of spoil) {
      await db.update(e).set({ userId: null }); await db.delete(s.clubInvitations);
      const id = await entry(), u = await account();
      await invite(id, { email: u.email }).expect(201);
      const agent = await accept(u);
      await fn(id, u.id);
      const r = await agent.post("/invitations/accept").send({ token: "token-1234567890" }).expect(409);
      expect(r.body.message).toContain(text);
      expect(await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, u.id))).toHaveLength(1);
    }
  });

  it("neue Einladung mit anderer E-Mail: die alte gilt nicht mehr, ihre übrigen Rechte bleiben", async () => {
    const id = await entry(), wrong = await account(), coach = await account(), right = await account();
    const teamId = (await db.select({ id: s.teams.id }).from(s.teams).limit(1))[0]!.id;
    await admin.post("/admin/users").send({ email: coach.email, name: "Coach", staff: [{ teamId, role: "head_coach" }], parentOfPlayerIds: [] }).expect(201);
    for (const u of [wrong, coach, right]) await invite(id, { email: u.email }).expect(201);
    const open = await db.select().from(s.clubInvitations);
    expect(open.map((i) => [i.userId, (i.grants as Body).addressEntryId]).sort()).toEqual([[coach.id, undefined], [right.id, id]].sort());
    expect((await admin.get(`/address-entries/${id}/member-area`).expect(200)).body.invitedEmail).toBe(right.email);
    await grant("member:view");
    expect((await office.get(`/address-entries/${id}/member-area`).expect(200)).body.invitedEmail).toBeNull();
  });

  it("geht die Mitgliedschaft beim Bestätigen nicht mehr, gilt die Rolle daneben trotzdem", async () => {
    const id = await entry(), u = await account();
    const teamId = (await db.select({ id: s.teams.id }).from(s.teams).limit(1))[0]!.id;
    await invite(id, { email: u.email }).expect(201);
    await admin.post("/admin/users").send({ email: u.email, name: "Coach", staff: [{ teamId, role: "head_coach" }], parentOfPlayerIds: [] }).expect(201);
    await db.update(s.clubMemberships).set({ validTo: day(-1) }).where(eq(s.clubMemberships.entryId, id));
    const agent = await accept(u);
    expect((await agent.post("/invitations/accept").send({ token: "token-1234567890" }).expect(201)).body).toMatchObject({ membershipSkipped: true });
    expect((await row(id)).userId).toBeNull();
    expect(await db.select().from(s.staffAssignments).where(eq(s.staffAssignments.userId, u.id))).toHaveLength(1);
    expect((await lastAudit("invitation:accept")).subject).not.toHaveProperty("addressEntryId");
  });

  it("Eintrag löschen: Einladung verfällt, Name und E-Mail verschwinden aus dem Protokoll, das Konto verlässt den Verein", async () => {
    const id = await entry(), open = await entry({ firstName: "Offen" }), stays = await account();
    await invite(id, { email: "weg@beispiel.test" }).expect(201);
    await invite(open, { email: stays.email }).expect(201);
    const userId = (await row(id)).userId!;
    await db.insert(s.personProfiles).values({ userId, clubId, phone: "0123" }).onConflictDoUpdate({ target: [s.personProfiles.userId, s.personProfiles.clubId], set: { phone: "0123" } });
    for (const x of [id, open]) await admin.delete(`/address-entries/${x}`).expect(204);
    expect(await db.select().from(s.clubInvitations)).toEqual([]);
    for (const x of [id, open]) {
      const [log] = await db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "user:invite"), sql`${s.auditLog.subject}->>'addressEntryId' = ${x}`));
      expect(log!.subject).not.toHaveProperty("email"); expect(log!.subject).not.toHaveProperty("name");
    }
    expect(await db.select().from(s.personProfiles).where(eq(s.personProfiles.userId, userId))).toEqual([]);
    // Eine Einladung mit Rolle überlebt das Löschen des Eintrags.
    const both = await entry(), coach = await joined(both);
    await admin.post("/admin/users").send({ email: coach.email, name: "Coach", clubRole: "squad_manager" }).expect(201);
    await admin.delete(`/address-entries/${both}`).expect(204);
    expect(await db.select().from(s.clubInvitations)).toMatchObject([{ userId: coach.id }]);
  });

  it("kein Konto ohne laufende Mitgliedschaft, unter 14, ohne E-Mail oder am Eintrag eines Athleten", async () => {
    await invite(await entry({ membership: undefined, labels: [{ labelId: label.Sponsor }] }), { email: "a@beispiel.test" }).expect(409);
    await invite(await entry({ birthDate: years(13) }), { email: "a@beispiel.test" }).expect(400);
    await invite(await entry()).expect(400);
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Ath", lastName: "Kufe", birthDate: "2000-01-01" }).returning();
    const linked = (await admin.post("/address-entries").send({ kind: "person", playerId: p!.id, membership: { typeId: type.Aktiv, validFrom: day(-9) } }).expect(201)).body.id;
    await invite(linked, { email: "a@beispiel.test" }).expect(409);
    await db.delete(e).where(eq(e.id, linked)); await db.delete(s.players).where(eq(s.players.id, p!.id));
    expect(await db.select().from(s.users).where(eq(s.users.email, "a@beispiel.test"))).toEqual([]);
  });

  it("Einträge mit Konto führt nur ein Admin zusammen; Anträge und Einwilligungen ziehen mit", async () => {
    const keep = await entry({ firstName: "Mia" }), drop = await entry({ firstName: "Mia" }, { validFrom: day(-900), validTo: day(-500) });
    const u = await joined(drop);
    await db.insert(s.memberRequests).values({ clubId, entryId: drop, kind: "exit", wanted: { on: day(9) }, requestedBy: u.id });
    await grant("member:manage");
    await office.post("/address-entries/merge").send({ keepId: keep, dropId: drop, take: [] }).expect(403);
    await admin.post("/address-entries/merge").send({ keepId: keep, dropId: drop, take: [] }).expect(200);
    expect((await row(keep)).userId).toBe(u.id);
    expect(await db.select().from(s.memberRequests).where(eq(s.memberRequests.entryId, keep))).toHaveLength(1);
  });
});

describe("M27 C: eigene Angaben und Anträge", () => {
  it("Anschrift sofort, Mitgliedsart nur als Antrag; die Geschäftsstelle sieht es, bis sie es angesehen hat", async () => {
    const shown = (await admin.post("/entry-fields").send({ name: "Helm", type: "text", selfVisible: true, selfEditable: true }).expect(201)).body.id;
    const fixed = (await admin.post("/entry-fields").send({ name: "Schrank", type: "text", selfVisible: true }).expect(201)).body.id;
    const secret = (await admin.post("/entry-fields").send({ name: "Intern", type: "text" }).expect(201)).body.id;
    const id = await entry({ city: "Alt", extra: { [fixed]: "12", [secret]: "x" } }), u = await joined(id);
    await u.agent.patch(`/me/memberships/${id}`).send({ city: "Neu", email: "post@beispiel.test", extra: { [shown]: "M" } }).expect(200);
    expect(await row(id)).toMatchObject({ city: "Neu", email: "post@beispiel.test", updatedBySelf: true, extra: { [shown]: "M", [fixed]: "12", [secret]: "x" } });
    expect((await lastAudit("membership:self")).subject).toEqual({ op: "update", fields: ["city", "email", "extra"], addressEntryId: id });
    for (const bad of [{ typeId: type.Passiv }, { firstName: "X" }, { memberNumber: "1" }, { hideAddress: true }, {}]) await u.agent.patch(`/me/memberships/${id}`).send(bad).expect(400);
    for (const f of [fixed, secret]) await u.agent.patch(`/me/memberships/${id}`).send({ extra: { [f]: "y" } }).expect(403);
    const mine = (await u.agent.get(`/me/memberships/${id}`).expect(200)).body;
    expect(mine.fields.map((f: Body) => [f.name, f.value, f.editable])).toEqual([["Helm", "M", true], ["Schrank", "12", false]]);
    expect(JSON.stringify(mine)).not.toContain("Intern");

    await grant("member:manage");
    expect((await office.get("/me").expect(200)).body.memberTodo).toBe(1);
    const at = (await office.get("/member-requests").expect(200)).body.changed[0].at as string;
    await office.post(`/address-entries/${id}/seen`).send({ until: new Date(Date.parse(at) - 1000).toISOString() }).expect(200);
    expect((await row(id)).selfChangedAt).not.toBeNull(); // neuer als das, was auf der Seite stand
    await office.post(`/address-entries/${id}/seen`).send({ until: at }).expect(200);
    expect((await office.get("/me").expect(200)).body.memberTodo).toBe(0);
  });

  it("Name, Geburtsdatum, Mitgliedsart und Abteilung: Antrag, Bestätigung, Entscheidung wirkt", async () => {
    const id = await entry({ birthDate: "1990-01-01" }), u = await joined(id);
    const ask = (body: Body, status = 201) => u.agent.post(`/me/memberships/${id}/requests`).send(body).expect(status);
    const decide = (rid: string, body: Body, status = 200) => admin.post(`/member-requests/${rid}/decide`).send(body).expect(status);
    const name = (await ask({ kind: "name", firstName: "Mia", lastName: "Neu" })).body.id;
    await ask({ kind: "name", firstName: "Mia", lastName: "Anders" }, 409);
    await ask({ kind: "type", typeId: type.Aktiv }, 409);
    await ask({ kind: "area", areaId, join: false }, 409);
    const birth = (await ask({ kind: "birth_date", birthDate: "1991-02-03" })).body.id;
    const change = (await ask({ kind: "type", typeId: type.Passiv })).body.id;
    const join = (await ask({ kind: "area", areaId, join: true })).body.id;
    expect(await mails("member_request_received", u.id)).toHaveLength(4);

    const list = (await admin.get("/member-requests").expect(200)).body.requests;
    expect(list.map((r: Body) => [r.kind, r.canDecide, r.before])).toEqual([["name", true, "Mia Muster"], ["birth_date", true, "1990-01-01"], ["type", true, null], ["area", true, null]]);
    await decide(name, { accept: true }); await decide(name, { accept: true }, 409);
    await decide(birth, { accept: false }, 400);
    await decide(birth, { accept: false, note: "Bitte den Ausweis zeigen" });
    await decide(change, { accept: true, effectiveOn: day(10) });
    await decide(join, { accept: true, effectiveOn: day(0) });
    const d = (await admin.get(`/address-entries/${id}`).expect(200)).body;
    expect(d).toMatchObject({ lastName: "Neu", birthDate: "1990-01-01" });
    expect(d.memberships.map((m: Body) => [m.type, m.validFrom, m.validTo])).toEqual([["Passiv", day(10), null], ["Aktiv", day(-400), day(9)]]);
    expect(d.areas).toMatchObject([{ areaId, validFrom: day(0), validTo: null }]);
    expect((await mails("member_request_decided", u.id)).find((m) => (m.payload as Body).request === "birth_date")!.payload).toMatchObject({ accepted: false, note: "Bitte den Ausweis zeigen" });
    expect((await lastAudit("member:manage")).subject).toEqual({ op: "request:accept", addressEntryId: id, requestId: join, request: "area" });

    const leave = (await ask({ kind: "area", areaId, join: false })).body.id;
    await decide(leave, { accept: true, effectiveOn: day(5) });
    expect((await admin.get(`/address-entries/${id}`).expect(200)).body.areas).toMatchObject([{ validTo: day(5) }]);
  });

  it("Austritt: Eingangsbestätigung, kein Ablehnen, anderer Tag nur mit Begründung, Abteilungen enden mit", async () => {
    const id = await entry({ areaIds: [areaId] }), u = await joined(id);
    await u.agent.post(`/me/memberships/${id}/requests`).send({ kind: "exit", on: day(-1) }).expect(400);
    const rid = (await u.agent.post(`/me/memberships/${id}/requests`).send({ kind: "exit", on: day(30) }).expect(201)).body.id;
    expect((await mails("member_request_received", u.id))[0]!.payload).toEqual({ request: "exit", name: "Mia Muster", on: day(30) });
    const decide = (body: Body) => admin.post(`/member-requests/${rid}/decide`).send(body);
    await decide({ accept: false, note: "nein" }).expect(400);
    await decide({ accept: true, effectiveOn: day(90) }).expect(400);
    await decide({ accept: true, effectiveOn: day(90), note: "Laut Satzung zum Quartalsende" }).expect(200);
    const d = (await admin.get(`/address-entries/${id}`).expect(200)).body;
    expect(d.memberships).toMatchObject([{ validTo: day(90) }]);
    expect(d.areas).toMatchObject([{ validTo: day(90) }]);
    expect((await u.agent.get(`/me/memberships/${id}`).expect(200)).body.requests).toMatchObject([{ kind: "exit", status: "accepted", effectiveOn: day(90), note: "Laut Satzung zum Quartalsende" }]);
    await u.agent.post(`/me/memberships/${id}/requests`).send({ kind: "exit", on: day(90) }).expect(409);
  });

  it("Austritt, den die Geschäftsstelle schon selbst eingetragen hat, lässt sich erledigen; ein Tag vor dem Beginn löscht nichts", async () => {
    const id = await entry(), { agent } = await joined(id);
    const req = (await agent.post(`/me/memberships/${id}/requests`).send({ kind: "exit", on: day(9) }).expect(201)).body.id;
    await admin.post(`/member-requests/${req}/decide`).send({ accept: true, effectiveOn: day(-900), note: "Tippfehler" }).expect(409);
    await db.update(s.clubMemberships).set({ validTo: day(-1) }).where(eq(s.clubMemberships.entryId, id));
    await admin.post(`/member-requests/${req}/decide`).send({ accept: true }).expect(200);
    expect((await db.select().from(s.clubMemberships).where(eq(s.clubMemberships.entryId, id)))[0]!.validTo).toBe(day(-1));
    expect((await db.select().from(s.memberRequests).where(eq(s.memberRequests.id, req)))[0]!.effectiveOn).toBe(day(-1)); // steht so auch in der Mail
  });

  it("Name eines verknüpften Athleten ändert nur, wer den Kader pflegt", async () => {
    const u = await account();
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Ath", lastName: "Kufe", birthDate: "2000-01-01", userId: u.id }).returning();
    const id = (await admin.post("/address-entries").send({ kind: "person", playerId: p!.id, membership: { typeId: type.Aktiv, validFrom: day(-9) } }).expect(201)).body.id;
    const agent = await login(u.email); // Athletenkonto sieht die Mitgliedschaft ohne eigene Einladung
    const rid = (await agent.post(`/me/memberships/${id}/requests`).send({ kind: "name", firstName: "Ath", lastName: "Neu" }).expect(201)).body.id;
    await grant("member:manage");
    expect((await office.get("/member-requests").expect(200)).body.requests[0].canDecide).toBe(false);
    await office.post(`/member-requests/${rid}/decide`).send({ accept: true }).expect(403);
    await admin.post(`/member-requests/${rid}/decide`).send({ accept: true }).expect(200);
    expect((await db.select().from(s.players).where(eq(s.players.id, p!.id)))[0]!.lastName).toBe("Neu");
    await db.delete(e).where(eq(e.id, id)); await db.delete(s.players).where(eq(s.players.id, p!.id));
  });

  it("entschiedene Anträge 90 Tage, offene bleiben; widerrufene Einwilligungen bis Ende des dritten Folgejahres", async () => {
    const id = await entry();
    const r = (decidedAt: Date | null, kind: "name" | "birth_date" | "exit") => ({ clubId, entryId: id, kind, wanted: {}, createdAt: new Date(0), decidedAt, status: decidedAt ? "accepted" as const : "open" as const });
    await db.insert(s.memberRequests).values([r(new Date(Date.now() - 91 * DAY), "name"), r(new Date(Date.now() - 89 * DAY), "birth_date"), r(null, "exit")]);
    const [p] = await db.insert(s.consentPurposes).values({ clubId, name: "Fotos", text: "x" }).returning();
    const c = (revokedAt: Date | null, bySelf: boolean) => ({ clubId, entryId: id, purposeId: p!.id, textVersion: 1, text: "x", bySelf, revokedAt });
    await db.insert(s.entryConsents).values([c(new Date(Date.UTC(new Date().getUTCFullYear() - 4, 11, 31)), true), c(new Date(Date.UTC(new Date().getUTCFullYear() - 3, 0, 2)), true), c(null, true)]);
    expect(await runRetention(db)).toMatchObject({ memberRequests: 1, entryConsents: 1 });
  });
});

describe("M27 C: Kinder und getrennte Eltern (F12)", () => {
  const address = { street: "Eisweg 4", postalCode: "00000", city: "Talsee" };
  async function family(childBody: Body, a: Body, b: Body) {
    const child = await entry({ birthDate: years(10), email: "kind@beispiel.test", ...childBody });
    const parents = [];
    for (const [firstName, body] of [["Jana", a], ["Jo", b]] as const) parents.push(await entry({ firstName, membership: undefined, guardianOf: child, ...body }));
    const [ua, ub] = [await joined(parents[0]!), await joined(parents[1]!)];
    return { child, parents, a: ua, b: ub };
  }

  it("gleiche Anschrift: beide sehen und ändern; zieht eine Person um, sieht niemand mehr die Anschrift des Kindes", async () => {
    const f = await family(address, address, { ...address, street: "Eisweg  4 " });
    const view = async (x: { agent: Agent }) => (await x.agent.get(`/me/memberships/${f.child}`).expect(200)).body;
    expect((await view(f.a)).contact).toMatchObject(address);
    expect((await f.a.agent.get("/me/memberships").expect(200)).body).toMatchObject([{ id: f.parents[0], as: "self" }, { id: f.child, as: "guardian" }]);
    await f.b.agent.get(`/me/memberships/${f.parents[0]}`).expect(404);
    await f.b.agent.patch(`/me/memberships/${f.parents[1]}`).send({ street: "Geheimweg 9" }).expect(200);
    for (const x of [f.a, f.b]) {
      expect((await view(x)).contact).toBeNull();
      await x.agent.patch(`/me/memberships/${f.child}`).send({ street: "Weg 1" }).expect(403);
    }
    expect(JSON.stringify(await view(f.a))).not.toContain("Geheimweg");
    // Anträge bleiben möglich, auch ohne Anschrift.
    await f.a.agent.post(`/me/memberships/${f.child}/requests`).send({ kind: "exit", on: day(20) }).expect(201);
  });

  it("die Geschäftsstelle verbirgt auch bei gleicher Anschrift; fremdes Kind und Kind über 18: 404", async () => {
    const f = await family({ ...address, hideAddress: true }, address, address);
    expect((await f.a.agent.get(`/me/memberships/${f.child}`).expect(200)).body.contact).toBeNull();
    await f.a.agent.get(`/me/memberships/${await entry({ birthDate: years(9) })}`).expect(404);
    await f.a.agent.post(`/me/memberships/${await entry()}/requests`).send({ kind: "exit", on: day(1) }).expect(404);
    await db.update(e).set({ birthDate: years(18) }).where(eq(e.id, f.child));
    await f.a.agent.get(`/me/memberships/${f.child}`).expect(403); // gehört damit gar nicht mehr zum Verein
  });

  it("Eltern mit Verknüpfung zum Athleten: Zugriff ohne Eintrag, Anschrift nur hinterlegt, auch in der Auskunft", async () => {
    const u = await account("Pat Kufe");
    const [p] = await db.insert(s.players).values({ clubId, firstName: "Kid", lastName: "Kufe", birthDate: years(10) }).returning();
    await db.insert(s.parentPlayerLinks).values({ parentUserId: u.id, playerId: p!.id, validFrom: new Date(Date.now() - DAY) });
    const id = (await admin.post("/address-entries").send({ kind: "person", playerId: p!.id, ...address, membership: { typeId: type.Aktiv, validFrom: day(-9) } }).expect(201)).body.id;
    const agent = await login(u.email);
    expect((await agent.get(`/me/memberships/${id}`).expect(200)).body).toMatchObject({ as: "guardian", contact: null, rights: { request: true, editContact: false } });
    const exported = async () => JSON.stringify(JSON.parse((await agent.get(`/players/${p!.id}/export`).expect(200)).text).addressBook);
    expect(await exported()).not.toContain("Eisweg");
    // Mit eigenem Eintrag als einzige sorgeberechtigte Person ist klar, wer fragt.
    const g = await entry({ firstName: "Pat", membership: undefined, guardianOf: id });
    await db.update(e).set({ userId: u.id }).where(eq(e.id, g));
    expect((await agent.get(`/me/memberships/${id}`).expect(200)).body.contact).toMatchObject(address);
    expect(await exported()).toContain("Eisweg");
    await db.delete(e); await db.delete(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.playerId, p!.id)); await db.delete(s.players).where(eq(s.players.id, p!.id));
  });

  it("Jugendliche: unter der Altersgrenze nur ansehen, darüber Anschrift ändern, Anträge nie", async () => {
    const id = await entry({ birthDate: years(15) }), u = await joined(id);
    await u.agent.patch(`/me/memberships/${id}`).send({ city: "X" }).expect(403);
    await db.update(e).set({ birthDate: years(17) }).where(eq(e.id, id));
    await u.agent.patch(`/me/memberships/${id}`).send({ city: "X" }).expect(200);
    await u.agent.post(`/me/memberships/${id}/requests`).send({ kind: "exit", on: day(3) }).expect(403);
  });
});

describe("M27 C: Einwilligungen", () => {
  const TEXT = "Der Verein darf Fotos von mir auf seiner Website zeigen.";
  it("geben, neue Fassung, widerrufen; Nachweis mit Wortlaut in der Auskunft", async () => {
    await grant("member:manage");
    await office.post("/consent-purposes").send({ name: "Fotos", text: TEXT }).expect(403);
    const pid = (await admin.post("/consent-purposes").send({ name: "Fotos", text: TEXT }).expect(201)).body.id;
    const id = await entry(), u = await joined(id);
    const put = (body: Body) => u.agent.put(`/me/memberships/${id}/consents/${pid}`).send(body);
    const state = async () => (await office.get(`/address-entries/${id}/member-area`).expect(200)).body.consents[0];
    expect(await state()).toMatchObject({ name: "Fotos", valid: false, at: null });
    await put({ given: true, version: 1 }).expect(200); await put({ given: true, version: 1 }).expect(200);
    expect(await state()).toMatchObject({ valid: true, outdated: false });
    await admin.patch(`/consent-purposes/${pid}`).send({ text: `${TEXT} Auch in der Zeitung.` }).expect(200);
    expect(await state()).toMatchObject({ valid: true, outdated: true });
    await put({ given: true, version: 1 }).expect(409); // gelesen wurde der alte Text
    await put({ given: true, version: 2 }).expect(200);
    await put({ given: false }).expect(200);
    expect(await state()).toMatchObject({ valid: false });
    const rows = await db.select().from(s.entryConsents).where(eq(s.entryConsents.entryId, id));
    expect(rows.map((r) => [r.textVersion, r.text, r.revokedAt !== null]).sort()).toEqual([[1, TEXT, true], [2, `${TEXT} Auch in der Zeitung.`, true]]);
    const book = JSON.parse((await u.agent.get("/me/export").expect(200)).text).addressBook;
    expect(book[0].consents).toHaveLength(2);
  });

  it("Widerruf gilt nach dem Einspielen einer älteren Sicherung weiter", async () => {
    const id = await entry(), { agent } = await joined(id);
    const purposeId = (await admin.post("/consent-purposes").send({ name: "Fotos", text: "Der Verein darf Fotos von mir auf seiner Website zeigen." }).expect(201)).body.id;
    await agent.put(`/me/memberships/${id}/consents/${purposeId}`).send({ given: true, version: 1 }).expect(200);
    await admin.patch(`/consent-purposes/${purposeId}`).send({ text: "Der Verein darf Fotos von mir auf Website und Plakaten zeigen." }).expect(200);
    await agent.put(`/me/memberships/${id}/consents/${purposeId}`).send({ given: true, version: 2 }).expect(200);
    await agent.put(`/me/memberships/${id}/consents/${purposeId}`).send({ given: false }).expect(200);
    const ids = (await db.select({ id: s.entryConsents.id }).from(s.entryConsents)).map((c) => c.id);
    const results = await conn.pool.query(readFileSync(new globalThis.URL("../../../scripts/erasures-export.sql", import.meta.url), "utf8")) as unknown as { rows: Body[] }[];
    const list = results.flatMap((r) => r.rows ?? []).map((r) => Object.values(r)[0]).map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
    const mine = [list[0], ...list.filter((l) => ids.some((c) => l!.includes(c))), list.at(-1)].join("\n");
    // Stand der Sicherung: nur die Zustimmung zur ersten Fassung, und sie läuft.
    await db.delete(s.entryConsents).where(eq(s.entryConsents.textVersion, 2));
    await db.update(s.entryConsents).set({ revokedAt: null, revokedBy: null });
    expect(await applyErasures(db, mine)).toMatchObject({ consents: 1 });
    expect((await db.select().from(s.entryConsents)).map((c) => c.revokedAt !== null)).toEqual([true]);
    [admin, office] = await Promise.all(["admin@dummy.test", "trainer@dummy.test"].map(login)) as [Agent, Agent]; // Nachholen beendet Anmeldungen
  });

  it("Kind: die Vertretung entscheidet, ab der Altersgrenze mit eigenem Konto beide", async () => {
    const pid = (await admin.post("/consent-purposes").send({ name: "Fotos", text: TEXT }).expect(201)).body.id;
    const child = await entry({ birthDate: years(17) });
    const parent = await joined(await entry({ firstName: "Jana", membership: undefined, guardianOf: child }));
    const valid = async () => (await admin.get(`/address-entries/${child}/member-area`).expect(200)).body.consents[0].valid;
    const put = (x: { agent: Agent }, body: Body) => x.agent.put(`/me/memberships/${child}/consents/${pid}`).send(body).expect(200);
    await put(parent, { given: true, version: 1 });
    expect(await valid()).toBe(true);
    const kid = await joined(child);
    expect(await valid()).toBe(false);
    await put(kid, { given: true, version: 1 });
    expect(await valid()).toBe(true);
    await put(parent, { given: false });
    expect(await valid()).toBe(false);
  });
});
