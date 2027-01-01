import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq, inArray, ne } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { ADMIN_AUDIT, auditObjectMissing, type AdminAuditAction, type AdminAuditEntry } from "@openhockey/shared";
import de from "@openhockey/shared/messages/de.json";
import { appModule } from "./app.module";
import { resendAdminInvite } from "./club-create";
import { loadConfig } from "./config";
import { anonymizePlayer } from "./privacy.controller";
import { runRetention } from "./retention";
import { hashToken } from "./secret-token";
import { setupApp } from "./setup";

/** Verwaltung des Vereins (docs/Verwaltung-Plan.md): Übersicht, Protokoll, Person, Untermodule. */
const DB = "openhockey_admin_center_test";
const URL = (process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x").replace(/\/[^/]+$/, `/${DB}`);
const ORIGIN = "http://localhost:3000";
let app: INestApplication;
let db: ReturnType<typeof createDb>["db"];
let clubId: string;

async function login(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post("/api/auth/sign-in/email").set("Origin", ORIGIN).send({ email, password: "dummy-passwort" }).expect(200);
  return agent;
}
const userId = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;
/** Jeder Eintrag mindestens eine Millisekunde nach dem vorigen; bei gleicher Zeit entschiede sonst die zufällige ID über die Reihenfolge. */
let lastAt = 0;
const tick = () => new Date((lastAt = Math.max(lastAt + 1, Date.now())));
const log = (action: string, subject: object, at = tick(), actorId: string | null = null) => db.insert(s.auditLog).values({ clubId, actorId, action, subject, at });

beforeAll(async () => {
  const admin = createDb(URL.replace(/\/[^/]+$/, "/postgres"));
  await admin.pool.query(`drop database if exists ${DB}`).catch(() => {});
  await admin.pool.query(`create database ${DB}`);
  await admin.pool.end();
  await runMigrations(URL);
  db = createDb(URL).db;
  await seedDummy(db);
  clubId = (await db.select().from(s.clubRoles).where(eq(s.clubRoles.userId, await userId("admin@dummy.test"))))[0]!.clubId;
  const { module, auth } = appModule(loadConfig({ DATABASE_URL: URL, APP_SECRET: "test-secret-1234567890", NODE_ENV: "test" } as NodeJS.ProcessEnv));
  const mod = await Test.createTestingModule({ imports: [module] }).compile();
  app = setupApp(mod.createNestApplication<NestExpressApplication>({ bodyParser: false }), auth, false, [ORIGIN]);
  await app.init();
});
afterAll(() => app?.close());

describe("Verwaltung", () => {
  it("nur Admins des eigenen Vereins", async () => {
    const parent = await userId("eltern@dummy.test");
    for (const email of ["eltern@dummy.test", "trainer@dummy.test", "kader@dummy.test"]) {
      const who = await login(email);
      for (const path of ["/admin/status", "/admin/audit", "/admin/audit/export", `/admin/users/${parent}`]) await who.get(path).expect(403);
    }
    const foreign = (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.name, "Admin Fremdverein")))[0]!.id;
    await (await login("admin@dummy.test")).get(`/admin/users/${foreign}`).expect(404);
  });

  it("Protokoll: nur Verwaltungsvorgänge, aufgelöste Namen, anonymisierte Spieler namenlos", async () => {
    const admin = await login("admin@dummy.test");
    const actor = await userId("admin@dummy.test"), person = await userId("trainer@dummy.test");
    const [a, b] = await db.select().from(s.players).where(eq(s.players.clubId, clubId));
    await db.update(s.players).set({ anonymizedAt: new Date() }).where(eq(s.players.id, b!.id));
    for (const hidden of ["rsvp:answer", "health:record", "consent:answer", "privacy:export", "wellness:view"]) await log(hidden, { playerId: a!.id });
    await log("privacy:request", { playerId: a!.id, repeat: true });
    await log("player:manage", { op: "update", playerId: a!.id, geheim: "Inhalt" }, undefined, actor);
    await log("privacy:erase", { playerId: b!.id });
    await log("role:manage", { op: "club-role:add", userId: person, role: "admin" }, undefined, actor);
    const r = await admin.get("/admin/audit").expect(200);
    const e = r.body.entries as AdminAuditEntry[];
    expect(e.map((x) => x.action)).toEqual(["role:manage", "privacy:erase", "player:manage"]);
    expect(e[0]).toMatchObject({ op: "club-role:add", role: "admin", person: { id: person } });
    expect(e[0]!.actor).toBeTruthy();
    expect(e[1]).toMatchObject({ player: null, actor: null });
    expect(e[2]!.player).toBe(`${a!.firstName} ${a!.lastName}`);
    expect(JSON.stringify(r.body)).not.toContain("geheim");
    expect((await admin.get("/admin/audit?category=people").expect(200)).body.entries).toHaveLength(1);
    await admin.get("/admin/audit?category=health").expect(400);
    // Was eine andere Person im fremden Verein tut, bleibt dort.
    const other = (await db.select().from(s.users).where(eq(s.users.name, "Admin Fremdverein")))[0]!;
    expect((await (await login(other.email)).get("/admin/audit").expect(200)).body.entries).toEqual([]);
    // Seite der Person: nur Änderungen an ihr, auch aus Sammelaktionen.
    await log("role:manage", { op: "bulk:club-role:remove", role: "admin", userIds: [person, actor] });
    const p = (await admin.get(`/admin/users/${person}`).expect(200)).body;
    expect(p.person.id).toBe(person);
    expect(p.changes.map((x: AdminAuditEntry) => [x.op, x.count])).toEqual([["bulk:club-role:remove", 2], ["club-role:add", null]]);
    expect(p.teams.length).toBeGreaterThan(0);
  });

  it("Protokoll blättert lückenlos, auch wenn Einträge in derselben Millisekunde liegen; Datei mit allem", async () => {
    const admin = await login("admin@dummy.test");
    await db.execute(`insert into audit_log (club_id, action, subject, at) select '${clubId}', 'season:manage', jsonb_build_object('op', 'x' || i), '2026-06-01 10:00:00.123+00'::timestamptz + (i % 4) * interval '1 microsecond' from generate_series(1, 25) i`);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r: { body: { entries: AdminAuditEntry[]; nextCursor: string | null } } = await admin.get("/admin/audit").query({ category: "teams", limit: 7, ...(cursor && { cursor }) }).expect(200);
      seen.push(...r.body.entries.map((x) => x.id)); cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(26);
    expect(new Set(seen).size).toBe(26);
    await admin.get("/admin/audit?cursor=quatsch").expect(400);

    const csv = (await admin.get("/admin/audit/export?category=teams").expect(200).expect("Content-Type", /text\/csv/)).text.trim().split("\r\n");
    expect(csv).toHaveLength(27);
    // Der Abruf steht selbst im Protokoll.
    expect((await admin.get("/admin/audit?category=privacy&limit=1").expect(200)).body.entries[0].action).toBe("audit:export");
  });

  it("Übersicht zählt, was zu tun ist", async () => {
    const admin = await login("admin@dummy.test");
    const before = (await admin.get("/admin/status").expect(200)).body;
    expect(before.privacy).toMatchObject({ auditDays: 365, auditProofYears: 3 });
    const [player] = await db.select().from(s.players).where(eq(s.players.firstName, "Greta"));
    await log("privacy:request", { playerId: player!.id });
    const invited = await userId("trainer@dummy.test");
    await db.insert(s.clubInvitations).values({ clubId, userId: invited, email: "x@dummy.test", name: "X", grants: {}, tokenHash: "x", expiresAt: new Date(0) });
    await db.insert(s.notifications).values({ clubId, userId: invited, kind: "invite_notice", payload: {}, channel: "email", status: "failed" });
    const now = (await admin.get("/admin/status").expect(200)).body;
    for (const k of ["erasureRequests", "expiredInvitations", "failedMails"]) expect(now.todo[k] - before.todo[k], k).toBe(1);
    expect(now.todo.singleAdmin).toBe(1);
    expect(now.privacy).toMatchObject({ admins: 1, adminsWithoutTwoFactor: 1, twoFactorRequired: false, sensitiveModules: [] });
    // Abgelehnt: kein offener Antrag mehr.
    await log("privacy:erase", { op: "decline", playerId: player!.id }, new Date(Date.now() + 1000));
    expect((await admin.get("/admin/status").expect(200)).body.todo.erasureRequests).toBe(before.todo.erasureRequests);
  });

  it("Untermodul: steht bei seinem Hauptmodul und lässt sich nur mit ihm einschalten", async () => {
    const admin = await login("admin@dummy.test");
    const put = (id: string, enabled: boolean) => admin.put(`/club/modules/${id}`).set("Origin", ORIGIN).send({ enabled });
    const list = (await admin.get("/club/modules").expect(200)).body.modules as { id: string; parent: string | null; area: string }[];
    expect(list.find((m) => m.id === "video")).toMatchObject({ parent: "games", area: "sport" });
    await put("games", false).expect(200);
    expect((await put("video", true).expect(409)).body.message).toContain("Spiele und Statistik");
    await put("games", true).expect(200);
    await put("video", true).expect(200);
    expect((await put("games", false).expect(409)).body.message).toContain("Video");
    await put("video", false).expect(200);
  });

  it("Jeder Vorgang der Erlaubnisliste nennt, was geändert wurde", async () => {
    const admin = await login("admin@dummy.test");
    const userIdOf = await userId("trainer@dummy.test");
    const [player] = await db.select().from(s.players).where(eq(s.players.firstName, "Carla"));
    const [t1, t2] = await db.select().from(s.teams).where(eq(s.teams.clubId, clubId));
    const [season] = await db.select().from(s.seasons).where(eq(s.seasons.clubId, clubId));
    const [area] = await db.insert(s.areas).values({ clubId, name: "Probeabteilung" }).returning();
    const [venue] = await db.insert(s.venues).values({ clubId, name: "Probehalle", kind: "ice" }).returning();
    const [group] = await db.insert(s.groups).values({ clubId, name: "Probegruppe", visibility: "club", sort: 0 }).returning();
    const [partner] = await db.insert(s.partners).values({ clubId, name: "Probepartner", kind: "other" }).returning();
    const [req] = await db.insert(s.transferRequests).values({ playerId: player!.id, fromTeamId: t1!.id, toTeamId: t2!.id, requestedBy: userIdOf }).returning();
    const [entry] = await db.insert(s.addressEntries).values({ clubId, kind: "organization", orgName: "Probeverband" }).returning();
    await db.insert(s.clubModules).values({ clubId, moduleId: "members", enabled: true });
    const p = { playerId: player!.id }, u = { userId: userIdOf }, team = { teamId: t1!.id };
    /** Je Aktion der Inhalt, wie ihn die Endpunkte speichern. Eine neue Aktion ohne Zeile hier ist ein Typfehler, ein neuer Satz ohne Zeile lässt den Test scheitern. */
    const SUBJECTS: Record<AdminAuditAction, object[]> = {
      "user:invite": [{ name: "Kim", email: "kim@dummy.test" }, { op: "bulk:reinvite", userIds: [userIdOf] }, { op: "player-account:unlink", ...p, ...u }, { op: "member-account:unlink", addressEntryId: entry!.id, ...u }],
      "role:manage": [...["club-role:add", "club-role:remove", "remove", "mfa:reset"].map((op) => ({ op, role: "admin", ...u })), { op: "parent-link:end", ...u, ...p }, { op: "membership-ended", ...u },
        ...["bulk:club-role:add", "bulk:club-role:remove", "bulk:remove"].map((op) => ({ op, userIds: [userIdOf] }))],
      "invitation:accept": [{}], "invitation:decline": [{ name: "Kim" }], "club:resend_admin_invite": [{ adminUserId: userIdOf, mail: "invite", newAccount: true }],
      "mfa:on": [u], "mfa:off": [u], "mfa:reset": [u], "account:deactivate": [u], "account:delete": [u], "office:link": [u], "office:unlink": [u],
      "season:manage": [{ op: "create", name: "2030/31" }, { op: "update", seasonId: season!.id }, { op: "data_import", kind: "teams", rows: 3 }],
      "team:manage": [{ op: "create", name: "U9" }, { op: "update", ...team }, { op: "area:create", name: "Neu" }, { op: "area:update", areaId: area!.id }, { op: "licenses", ...u }, { op: "data_import", kind: "staff", rows: 1 },
        ...["staff:add", "staff:remove", "staff:delete", "staff:title"].map((op) => ({ op, ...team, ...u }))],
      "player:manage": [{ op: "import", count: 4 }, { op: "data_import", kind: "players", rows: 2 },
        ...["create", "update", "pass:add", "pass:update", "pass:remove", "loan:add", "loan:remove", "club_transfer:add", "club_transfer:remove"].map((op) => ({ op, ...p }))],
      "squad:manage": [...["add", "update", "end"].map((op) => ({ op, ...team, ...p })), ...["rollover", "plan:save", "plan:delete"].map((op) => ({ op, seasonId: season!.id, targetSeasonId: season!.id }))],
      "transfer:request": [{ ...p, fromTeamId: t1!.id, toTeamId: t2!.id }], "transfer:decide": [{ requestId: req!.id, approve: true, ...p }],
      "club:create": [{ name: "Probeverein" }],
      "club:settings": [{ op: "module", module: "games", enabled: true },
        ...["age-limit", "appearance", "logo", "logo_delete", "reminders", "consent-text", "former-review", "profile-settings", "wellness-settings", "video-settings", "test_club_import", "member-settings"].map((op) => ({ op })), ...["add", "update", "delete"].map((op) => ({ op: `member-field:${op}`, name: "Trikotgröße" })),
        { op: "connection_create", name: "Probeanschluss" }, { op: "connection_delete", connectionId: venue!.id, name: "Probeanschluss" }, { op: "connection_teams", connectionId: venue!.id, count: 1 },
        ...["fitness-provider", "fitness-provider-remove"].map((op) => ({ op, adapter: "probe" })), ...["extension-on", "extension-off"].map((op) => ({ op, extension: "probe" })), ...["office", "office-remove", "office-calendar-connect", "office-calendar-remove"].map((op) => ({ op, provider: "probe" }))],
      "group:manage": [{ op: "group:create", name: "Neu" }, { op: "group:delete", name: "Weg", groupId: venue!.id }, { op: "grants:set", groupId: group!.id }, ...["member:add", "member:end", "member:delete"].map((op) => ({ op, groupId: group!.id, ...u }))],
      "venue:manage": [{ op: "create", name: "Neu" }, { op: "data_import", kind: "venues", rows: 1 }, ...["update", "slot:add", "slot:update", "slot:remove"].map((op) => ({ op, venueId: venue!.id }))],
      "partner:manage": [{ op: "create", name: "Neu" }, { op: "delete", partnerId: venue!.id, name: "Weg" }, ...["update", "end", "contact:add", "agreement:add"].map((op) => ({ op, partnerId: partner!.id, title: "Freitext" }))],
      "member:manage": [...["entry:create", "entry:update", "membership:add", "membership:update", "membership:delete", "area:add", "area:update", "area:delete", "entry:merge", "request:accept", "request:decline"].map((op) => ({ op, addressEntryId: entry!.id })), ...["application:accept", "application:decline", "application:delete"].map((op) => ({ op, applicationId: entry!.id })),
        ...["bulk:type", "bulk:area-add", "bulk:area-end", "bulk:label-add", "bulk:label-remove", "bulk:field", "adopt"].map((op) => ({ op, count: 2, addressEntryIds: [entry!.id] })),
        ...["list:add", "list:update", "list:delete"].map((op) => ({ op, name: "Aktive" })), { op: "data_import", kind: "members", rows: 2 }],
      "member:export": [{ count: 1 }],
      "finance:manage": [...["settings", "tax-status:add", "tax-status:delete", "fiscal-year:add", "fiscal-year:update", "fiscal-year:delete", "hold:confirm", "party:add", "party:update", "file:add", "payment:add", "payment:payout", "payment:allocate", "payment:release", "payment:reverse", "draft:add", "draft:update", "draft:delete"].map((op) => ({ op, text: "Freitext" })),
        ...["category:add", "category:update"].map((op) => ({ op, name: "Kurs" })), ...["invoice:issue", "invoice:cancel", "invoice:recreate", "claim:waive", "claim:write-off", "claim:restore"].map((op) => ({ op, number: "2027-0001", reason: "Freitext" }))],
      "finance:bank": ["account:add", "account:update"].map((op) => ({ op, name: "Hauptkonto" })),
      "privacy:request": [p], "privacy:erase": [p, { op: "address", addressEntryId: entry!.id }, { op: "decline", ...p }, { op: "bulk", players: [player!.id] }], "roster:export": [{ teamIds: [t1!.id, t2!.id], rows: 9 }], "audit:export": [{ rows: 1, category: null }],
    };
    const key = (x: string) => x.replace(/[^a-z]+/gi, "_");
    const said = new Set(Object.entries(SUBJECTS).flatMap(([a, list]) => list.map((x) => `${key(a)}_${key((x as { op?: string }).op ?? "")}`)));
    expect(Object.keys(de.protokoll.vorgang).filter((k) => !said.has(k))).toEqual([]);

    for (const [category, actions] of Object.entries(ADMIN_AUDIT)) {
      const logged = (actions as readonly AdminAuditAction[]).flatMap((a) => SUBJECTS[a].map((x) => [a, x] as const));
      for (const [a, x] of logged) await log(a, x);
      const entries = (await admin.get("/admin/audit").query({ category, limit: logged.length }).expect(200)).body.entries as AdminAuditEntry[];
      expect(entries).toHaveLength(logged.length);
      expect(entries.filter(auditObjectMissing).map((e) => `${e.action} ${e.op}`), category).toEqual([]);
      expect(JSON.stringify(entries)).not.toContain("Freitext");
    }
    const last = async (category: string) => (await admin.get("/admin/audit").query({ category, limit: 60 }).expect(200)).body.entries as AdminAuditEntry[];
    const moves = (await last("teams")).filter((e) => e.action.startsWith("transfer:"));
    expect(moves.map((e) => e.object)).toEqual([`${t1!.name} → ${t2!.name}`, `${t1!.name} → ${t2!.name}`]);
    // Namen aus dem Adressbuch nur, wenn der Bereich an ist und der Eintrag noch besteht.
    const named = async () => (await last("club")).filter((e) => e.action === "member:manage" && /^(entry|membership|area):/.test(e.op!)).map((e) => e.object);
    expect(new Set(await named())).toEqual(new Set(["Probeverband"]));
    await db.update(s.clubModules).set({ enabled: false }).where(eq(s.clubModules.moduleId, "members"));
    expect(new Set(await named())).toEqual(new Set([null]));
    await db.update(s.clubModules).set({ enabled: true }).where(eq(s.clubModules.moduleId, "members"));
    await db.delete(s.addressEntries).where(eq(s.addressEntries.id, entry!.id));
    expect(new Set(await named())).toEqual(new Set([null]));
    // Ein Eintrag ohne Angabe (von früher) bleibt als solcher erkennbar.
    await log("player:manage", { op: "create", teamId: null });
    expect(auditObjectMissing((await last("teams"))[0]!)).toBe(true);
  });

  it("Endpunkte speichern das Objekt: Spieler, Gruppe samt Mitglied, Trainerstab, Halle, Saison, Partner; auch nach dem Löschen", async () => {
    const admin = await login("admin@dummy.test");
    const actor = await userId("trainer@dummy.test");
    const send = (method: "post" | "put" | "delete", path: string, body?: object) => admin[method](path).set("Origin", ORIGIN).send(body);
    // Einträge mit Urheber kommen von den Endpunkten, die der anderen Tests haben keinen.
    const top = async () => ((await admin.get("/admin/audit?limit=100").expect(200)).body.entries as AdminAuditEntry[]).find((e) => e.actor)!;
    for (const m of ["groups", "partners"]) await send("put", `/club/modules/${m}`, { enabled: true }).expect(200);
    await send("post", "/players", { firstName: "Mia", lastName: "Probe", birthDate: "2014-05-05" }).expect(201);
    expect(await top()).toMatchObject({ op: "create", player: "Mia Probe" });
    await send("post", "/venues", { name: "Halle Nord", kind: "ice" }).expect(201);
    expect(await top()).toMatchObject({ object: "Halle Nord" });
    await send("post", "/seasons", { name: "2031/32", startDate: "2031-08-01", endDate: "2032-07-31" }).expect(201);
    expect(await top()).toMatchObject({ object: "2031/32" });

    const g = (await send("post", "/groups", { name: "Festausschuss" }).expect(201)).body.id as string;
    const m1 = (await send("post", `/groups/${g}/members`, { userId: actor }).expect(201)).body.id as string;
    await send("delete", `/groups/${g}/members/${m1}`).expect(204);
    expect(await top()).toMatchObject({ op: "member:delete", group: "Festausschuss", person: { id: actor } });
    const m2 = (await send("post", `/groups/${g}/members`, { userId: actor }).expect(201)).body.id as string;
    await send("post", `/groups/${g}/members/${m2}/end`, {}).expect(201);
    expect(await top()).toMatchObject({ op: "member:end", group: "Festausschuss", person: { id: actor } });
    await send("delete", `/groups/${g}`).expect(204);
    const ofGroup = ((await admin.get("/admin/audit?category=club").expect(200)).body.entries as AdminAuditEntry[]).filter((e) => e.actor).slice(0, 6);
    expect(ofGroup.map((e) => e.group)).toEqual(Array(6).fill("Festausschuss"));

    const [team] = await db.select().from(s.teams).where(eq(s.teams.clubId, clubId));
    const [planned] = await db.insert(s.staffAssignments).values({ teamId: team!.id, userId: actor, role: "assistant_coach", validFrom: new Date(Date.now() + 86_400_000) }).returning();
    await send("delete", `/teams/${team!.id}/staff-entries/${planned!.id}`).expect(200);
    expect(await top()).toMatchObject({ op: "staff:delete", team: team!.name, person: { id: actor } });
    // Auch auf der Seite der Person.
    const changes = (await admin.get(`/admin/users/${actor}`).expect(200)).body.changes as AdminAuditEntry[];
    expect(changes.map((e) => e.op)).toEqual(expect.arrayContaining(["staff:delete", "member:end", "member:delete"]));

    const pid = (await send("post", "/partners", { name: "Praxis Probe", kind: "physio" }).expect(201)).body.id as string;
    await send("delete", `/partners/${pid}`);
    const csv = (await admin.get("/admin/audit/export?category=club").expect(200)).text;
    for (const name of ["Praxis Probe", "Festausschuss", "Halle Nord"]) expect(csv).toContain(name);
  });

  it("Einladungen nennen den eingetragenen Namen", async () => {
    const admin = await login("admin@dummy.test");
    const other = (await db.select().from(s.users).where(eq(s.users.name, "Admin Fremdverein")))[0]!;
    const grants = { staff: [], parentOfPlayerIds: [], clubRole: "admin" };
    for (const [email, name] of [[other.email, "Kim Bekannt"], ["neu@dummy.test", "Kim Neu"]]) await admin.post("/admin/users").set("Origin", ORIGIN).send({ email, name, ...grants }).expect(201);
    const people = async () => (await admin.get("/admin/audit?category=people").expect(200)).body.entries as AdminAuditEntry[];
    expect((await people()).slice(0, 2).map((x) => [x.action, x.person])).toEqual([["user:invite", { id: null, name: "Kim Neu" }], ["user:invite", { id: null, name: "Kim Bekannt" }]]);

    // Ablehnen.
    const token = "einladung-fremdverein";
    await db.update(s.clubInvitations).set({ tokenHash: hashToken(token) }).where(eq(s.clubInvitations.userId, other.id));
    await (await login(other.email)).post("/invitations/decline").set("Origin", ORIGIN).send({ token }).expect(201);
    expect((await people())[0]).toMatchObject({ action: "invitation:decline", actor: "Kim Bekannt", person: null });

    // Einträge von vor dieser Änderung und Einladungen des Betreibers an ein bestehendes Konto.
    await log("user:invite", { email: other.email, userId: other.id, pendingConfirmation: true });
    await log("invitation:decline", { invitationId: other.id }, undefined, other.id);
    await log("club:resend_admin_invite", { adminUserId: other.id, mail: "invite_existing" });
    await log("club:create", { adminUserId: other.id, newAccount: false });
    expect((await people()).slice(0, 3).map((x) => [x.actor, x.person?.name ?? null])).toEqual([[null, null], [null, null], [null, other.email]]);
    expect((await admin.get("/admin/audit?category=club&limit=1").expect(200)).body.entries[0]).toMatchObject({ action: "club:create", person: null });
    const csv = (await admin.get("/admin/audit/export").expect(200)).text;
    expect(csv).toContain("Kim Bekannt");
    expect(csv).not.toContain(other.name);

    // Einladung durch den Betreiber.
    await resendAdminInvite(db, { adminEmail: other.email, clubId });
    expect((await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, other.id)))[0]!.name).toBe(other.email);

    // Anonymisieren entfernt den eingetragenen Namen eines Spielers.
    const [player] = await db.select().from(s.players).where(eq(s.players.firstName, "Greta"));
    await log("user:invite", { email: "greta@dummy.test", name: "Greta Eingetragen", playerSelfId: player!.id });
    expect((await people())[0]!.person?.name).toBe("Greta Eingetragen");
    await db.transaction((tx) => anonymizePlayer(tx, player!.id, null));
    expect((await people())[0]).toMatchObject({ action: "user:invite", person: null });
  });

  it("#456: Einladungen früher anonymisierter Athleten verlieren Name und E-Mail nachträglich, in jedem Verein; sonst ändert sich nichts", async () => {
    const admin = await login("admin@dummy.test");
    const [foreign] = await db.select().from(s.clubs).where(ne(s.clubs.id, clubId));
    const mk = async (club: string, anonymizedAt: Date | null) => (await db.insert(s.players).values({ clubId: club, firstName: anonymizedAt ? "Gelöscht" : "Aktiv", lastName: "", birthDate: "2009-01-01", anonymizedAt }).returning())[0]!.id;
    const gone = await mk(clubId, tick()), active = await mk(clubId, null), goneThere = await mk(foreign!.id, tick());
    const actorId = await userId("trainer@dummy.test");
    const old = (x: object) => ({ clubRole: null, teams: [], players: [], ...x });
    const add = async (club: string, action: string, subject: object) => (await db.insert(s.auditLog).values({ clubId: club, actorId, action, subject, at: tick() }).returning())[0]!.id;
    // Bis v0.13.0 nur mit E-Mail, danach auch mit Namen; die Anonymisierung war jeweils schon abgeschlossen.
    const clean = [
      await add(clubId, "user:invite", old({ email: "rest.alt@dummy.test", playerSelfId: gone, userId: actorId })),
      await add(clubId, "user:invite", old({ email: "rest.neu@dummy.test", name: "Rest Neu", playerSelfId: gone })),
      await add(clubId, "invitation:decline", { invitationId: active, email: "rest.neu@dummy.test", name: "Rest Neu", playerSelfId: gone }),
      await add(foreign!.id, "user:invite", old({ email: "rest.dort@dummy.test", playerSelfId: goneThere })),
    ];
    const kept = [
      await add(clubId, "user:invite", old({ email: "aktiv@dummy.test", name: "Aktiv Eingeladen", playerSelfId: active })),
      await add(clubId, "user:invite", old({ email: "normal@dummy.test", playerSelfId: null })),
      await add(clubId, "user:invite", old({ email: "elternteil@dummy.test", name: "Ein Elternteil", players: [gone], playerSelfId: null })),
      await add(clubId, "invitation:decline", { invitationId: active }),
      await add(clubId, "group:manage", { op: "group:create", name: "Gruppe Rest", playerSelfId: gone }),
    ];
    const rows = async () => new Map((await db.select().from(s.auditLog)).map((r) => [r.id, r]));
    const users = async () => db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).orderBy(s.users.id);
    const shown = async () => JSON.stringify((await admin.get("/admin/audit?category=people").expect(200)).body) + (await admin.get("/admin/audit/export").expect(200)).text;
    expect(await shown()).toContain("rest.alt@dummy.test");

    const before = await rows(), accounts = await users();
    expect((await runRetention(db)).invitationNames).toBe(4);
    const after = await rows();
    for (const [id, r] of before) {
      const { name: _n, email: _e, ...rest } = r.subject as Record<string, unknown>;
      expect(after.get(id)).toEqual(clean.includes(id) ? { ...r, subject: rest } : r);
    }
    expect(after.size).toBe(before.size);
    expect(await users()).toEqual(accounts);
    const page = await shown();
    expect(page).not.toMatch(/rest\.|Rest Neu/);
    for (const x of ["Aktiv Eingeladen", "normal@dummy.test", "Ein Elternteil", "Gruppe Rest"]) expect(page).toContain(x);

    const settled = await rows(); // enthält auch den Nachweis des CSV-Abrufs
    expect((await runRetention(db)).invitationNames).toBe(0);
    expect(await rows()).toEqual(settled);
    await db.delete(s.auditLog).where(inArray(s.auditLog.id, [...clean, ...kept]));
    await db.delete(s.players).where(inArray(s.players.id, [gone, active, goneThere]));
  });
});
