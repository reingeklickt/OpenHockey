import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { clubsOf, createDb, groupMemberIds, loadActorContext, personInClub, runMigrations, schema as s, seedDummy, staffOrAdminIds } from "@openhockey/db";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_m11_test";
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
afterAll(() => app?.close());

describe("M11 Teil A: Module", () => {
  it("Liste für alle im Verein, Schalten nur Admin; Kern und geplante Bereiche lassen sich nicht schalten", async () => {
    const parent = await login("eltern@dummy.test");
    const list = (await parent.get("/club/modules").expect(200)).body;
    expect(list.canEdit).toBe(false);
    expect(list.modules.find((m: any) => m.id === "core")).toMatchObject({ state: "always", enabled: true });
    expect(list.modules.find((m: any) => m.id === "scouting")).toMatchObject({ state: "planned", enabled: false }); // seit v0.9.0 ist „health“ schaltbar
    expect(list.modules.find((m: any) => m.id === "calendar_feed")).toMatchObject({ state: "switchable", enabled: false });
    await send(parent, "put", "/club/modules/venues", { enabled: false }).expect(403);
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", "/club/modules/venues", { enabled: false }).expect(403);
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/core", { enabled: false }).expect(400);
    await send(admin, "put", "/club/modules/scouting", { enabled: true }).expect(400);
    await send(admin, "put", "/club/modules/gibtsnicht", { enabled: true }).expect(404);
    await send(admin, "put", "/club/modules/venues", { enabled: "nein" }).expect(400);
  });

  it("Modul aus: Endpunkte antworten 404, Daten bleiben; wieder an: alles wieder da; anderer Verein unberührt", async () => {
    const admin = await login("admin@dummy.test");
    const v = (await send(admin, "post", "/venues", { name: "Modulhalle", kind: "ice" }).expect(201)).body;
    await send(admin, "put", "/club/modules/venues", { enabled: false }).expect(200);
    await admin.get("/venues").expect(404);
    expect((await admin.get("/me").expect(200)).body.modules).not.toContain("venues");
    // Halle am neuen Termin geht nicht, Hallenfilter auch nicht
    await send(admin, "post", `/teams/${ids.u11}/events`, {
      type: "training", startsAt: "2027-01-10T16:00:00Z", endsAt: "2027-01-10T17:00:00Z", venueId: v.id,
    }).expect(404);
    await admin.get(`/events?from=2027-01-01T00:00:00Z&to=2027-01-31T00:00:00Z&venue=${v.id}`).expect(404);
    const [still] = await db.select().from(s.venues).where(eq(s.venues.id, v.id));
    expect(still).toBeTruthy();
    await send(admin, "put", "/club/modules/venues", { enabled: true }).expect(200);
    expect((await admin.get("/venues").expect(200)).body.venues.map((x: any) => x.id)).toContain(v.id);
    const other = await db.select().from(s.clubModules).where(eq(s.clubModules.clubId, ids.otherClubId));
    expect(other).toEqual([]);
  });

  it("Kontaktliste aus: Teamliste 404, eigene Kontaktdaten bleiben pflegbar, /me zeigt keine Kontaktliste", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "put", "/club/modules/contacts", { enabled: false }).expect(200);
    const coach = await login("trainer@dummy.test");
    await coach.get(`/teams/${ids.u11}/contacts`).expect(404);
    await coach.get("/me/contact").expect(200);
    expect((await coach.get("/me").expect(200)).body.teams.every((t: any) => t.canViewContacts === false)).toBe(true);
    await send(admin, "put", "/club/modules/contacts", { enabled: true }).expect(200);
    await coach.get(`/teams/${ids.u11}/contacts`).expect(200);
  });

  it("Schalten steht im Protokoll", async () => {
    const rows = await db.select().from(s.auditLog).where(and(eq(s.auditLog.clubId, ids.clubId), eq(s.auditLog.action, "club:settings")));
    expect(rows.some((r) => (r.subject as any).op === "module" && (r.subject as any).module === "venues")).toBe(true);
  });
});

describe("M11 Teil B: Gruppen und Rechte", () => {
  let board: any, youth: any;

  it("nur Admin pflegt Gruppen; Vorlage legt Funktionen und Rechte an; doppelter Name 409", async () => {
    const coach = await login("trainer@dummy.test");
    await coach.get("/groups").expect(403);
    await send(coach, "post", "/groups", { name: "Heimlich" }).expect(403);
    const admin = await login("admin@dummy.test");
    board = (await send(admin, "post", "/groups", { name: "Vorstand", template: "board", visibility: "club" }).expect(201)).body;
    youth = (await send(admin, "post", "/groups", { name: "Jugendleitung", template: "youth", visibility: "club" }).expect(201)).body;
    await send(admin, "post", "/groups", { name: "vorstand" }).expect(409);
    const list = (await admin.get("/groups").expect(200)).body;
    const b = list.groups.find((g: any) => g.id === board.id);
    expect(b.functions.map((f: any) => f.name)).toEqual(["1. Vorsitz", "2. Vorsitz", "Kasse", "Schriftführung"]);
    expect(b.grants).toEqual([]);
    const y = list.groups.find((g: any) => g.id === youth.id);
    expect(y.grants[0].actions).toContain("team:view");
    expect(list.grantable.map((x: any) => x.action)).not.toContain("user:invite");
    // Vorlagen in Katalog-Reihenfolge (Vorstand vor Jugendleitung), nicht alphabetisch.
    const ids = list.groups.map((g: any) => g.id);
    expect(ids.indexOf(board.id)).toBeLessThan(ids.indexOf(youth.id));
  });

  it("nicht vergebbare Rechte lehnt das Schema ab (400), Funktion aus anderer Gruppe auch", async () => {
    const admin = await login("admin@dummy.test");
    for (const action of ["user:invite", "role:manage", "club:settings", "privacy:erase", "privacy:export", "consent:answer", "group:manage"]) {
      const r = await send(admin, "put", `/groups/${board.id}/grants`, { grants: [{ functionId: null, actions: [action] }] }).expect(400);
      // #68: die Meldung nennt das Recht statt nur „Ungültige Auswahl“.
      expect(r.body.details.join(" ")).toContain(`„${action}“ ist kein Recht, das eine Gruppe bekommen kann`);
    }
    const yFn = (await admin.get("/groups").expect(200)).body.groups.find((g: any) => g.id === youth.id).functions[0].id;
    await send(admin, "put", `/groups/${board.id}/grants`, { grants: [{ functionId: yFn, actions: ["team:view"] }] }).expect(400);
  });

  it("Person ohne Bezug zum Verein lässt sich nicht per ID aufnehmen; Einladung mit Gruppe macht sie zum Mitglied", async () => {
    const admin = await login("admin@dummy.test");
    const lone = await loneUser("Karla Kasse", "kasse@dummy.test");
    await send(admin, "post", `/groups/${board.id}/members`, { userId: lone.id }).expect(400);
    const kasse = (await admin.get("/groups").expect(200)).body.groups.find((g: any) => g.id === board.id).functions.find((f: any) => f.name === "Kasse");
    // Bestehendes Konto: Einladung muss bestätigt werden, erst dann Mitglied
    await send(admin, "post", "/admin/users", { email: "kasse@dummy.test", name: "Karla Kasse", groups: [{ groupId: board.id, functionId: kasse.id }] }).expect(201);
    expect(await personInClub(db, lone.id, ids.clubId)).toBe(false);
    const [inv] = await db.select().from(s.clubInvitations).where(eq(s.clubInvitations.userId, lone.id));
    expect((inv!.grants as any).groups).toEqual([{ groupId: board.id, functionId: kasse.id }]);
    // Bestätigung über die Funktion applyGrants (Token liegt nur gehasht vor): direkt anwenden wie accept()
    const { applyGrants } = await import("./admin.controller");
    await db.transaction((tx) => applyGrants(tx, lone.id, ids.clubId, inv!.grants as any));
    expect(await personInClub(db, lone.id, ids.clubId)).toBe(true);
    expect(await clubsOf(db, lone.id)).toEqual([ids.clubId]);
    // Ohne Rechte: sieht keine Teams, aber den Verein (Kontext, Organigramm)
    const k = await login("kasse@dummy.test");
    const me = (await k.get("/me").expect(200)).body;
    expect(me.activeClubId).toBe(ids.clubId);
    expect(me.teams).toEqual([]);
    expect(me.canViewOrg).toBe(true);
    expect(me.isAdmin).toBe(false);
    await k.get("/admin/users").expect(403);
    await k.get("/groups").expect(403);
    // Fremde Gruppe aus anderem Verein in der Einladung: 400
    const [foreign] = await db.insert(s.groups).values({ clubId: ids.otherClubId, name: "Fremd" }).returning();
    await send(admin, "post", "/admin/users", { email: "neu@dummy.test", name: "Neu", groups: [{ groupId: foreign!.id }] }).expect(400);
  });

  it("Vereinsgruppe mit Rechten: Jugendleitung sieht alle Teams und Zusagen, plant Termine; Ende der Amtszeit nimmt alles", async () => {
    const admin = await login("admin@dummy.test");
    const parentId = await userId("eltern1@dummy.test");
    const m = (await send(admin, "post", `/groups/${youth.id}/members`, { userId: parentId }).expect(201)).body;
    const p = await login("eltern1@dummy.test");
    const me = (await p.get("/me").expect(200)).body;
    expect(me.teams.map((t: any) => t.id).sort()).toEqual([ids.u11, ids.u13].sort());
    expect(me.teams.find((t: any) => t.id === ids.u13).canViewNames).toBe(true);
    // Termin anlegen darf die Vorlage nicht (nur sehen)
    await send(p, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: "2027-02-01T16:00:00Z", endsAt: "2027-02-01T17:00:00Z", location: "Halle" }).expect(403);
    // Bündel um Termine ergänzen → darf in jedem Team planen
    const cur = (await admin.get("/groups").expect(200)).body.groups.find((g: any) => g.id === youth.id).grants[0].actions;
    await send(admin, "put", `/groups/${youth.id}/grants`, { grants: [{ functionId: null, actions: [...cur, "event:create"] }] }).expect(200);
    await send(p, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: "2027-02-01T16:00:00Z", endsAt: "2027-02-01T17:00:00Z", location: "Halle" }).expect(201);
    // Amtszeit beenden: Rechte sofort weg, Eintrag bleibt als Historie
    await send(admin, "post", `/groups/${youth.id}/members/${m.id}/end`, {}).expect(201);
    const me2 = (await p.get("/me").expect(200)).body;
    expect(me2.teams.map((t: any) => t.id)).toEqual([ids.u11]); // nur noch das Team des eigenen Kindes
    const hist = (await admin.get("/groups").expect(200)).body.groups.find((g: any) => g.id === youth.id).members;
    expect(hist.find((x: any) => x.id === m.id)).toMatchObject({ active: false });
  });

  it("Rechte einer Funktion gelten nur für Mitglieder mit dieser Funktion; Teamgruppe nur im eigenen Team", async () => {
    const admin = await login("admin@dummy.test");
    const g = (await send(admin, "post", "/groups", { name: "Betreuung U11", teamId: ids.u11, visibility: "team" }).expect(201)).body;
    const f = (await send(admin, "post", `/groups/${g.id}/functions`, { name: "Materialwart" }).expect(201)).body;
    await send(admin, "put", `/groups/${g.id}/grants`, { grants: [{ functionId: f.id, actions: ["team:view", "event:view", "helper:manage"] }] }).expect(200);
    const a2 = await userId("eltern2@dummy.test");
    const a3 = await userId("eltern3@dummy.test");
    await send(admin, "post", `/groups/${g.id}/members`, { userId: a2, functionId: f.id }).expect(201);
    await send(admin, "post", `/groups/${g.id}/members`, { userId: a3 }).expect(201);
    const ctx2 = await loadActorContext(db, a2, ids.clubId);
    const ctx3 = await loadActorContext(db, a3, ids.clubId);
    expect([...ctx2.groupGrants[0]!.actions].sort()).toEqual(["event:view", "helper:manage", "team:view"]);
    expect(ctx2.groupGrants[0]!.teamId).toBe(ids.u11);
    expect(ctx3.groupGrants).toEqual([]);
    expect(ctx3.groupIds).toEqual([g.id]);
    // Überschneidende Amtszeit in derselben Funktion: 409
    await send(admin, "post", `/groups/${g.id}/members`, { userId: a2, functionId: f.id }).expect(409);
    // Teil D: Schnittstelle für spätere Module
    expect((await groupMemberIds(db, g.id, ids.clubId)).sort()).toEqual([a2, a3].sort());
    expect(await groupMemberIds(db, g.id, ids.clubId, new Date(), f.id)).toEqual([a2]);
    expect(await groupMemberIds(db, g.id, ids.otherClubId)).toEqual([]);
  });

  it("nicht vergebbare Zeile direkt in der Datenbank wirkt nicht (zweite Sicherung im Lader)", async () => {
    const lone = await userId("kasse@dummy.test");
    await db.insert(s.groupGrants).values([
      { groupId: board.id, functionId: null, action: "user:invite" },
      { groupId: board.id, functionId: null, action: "role:manage" },
      { groupId: board.id, functionId: null, action: "club:settings" },
    ]);
    const ctx = await loadActorContext(db, lone, ids.clubId);
    expect(ctx.groupGrants).toEqual([]);
    const k = await login("kasse@dummy.test");
    expect((await k.get("/me").expect(200)).body.isAdmin).toBe(false);
    await k.get("/admin/users").expect(403);
    await send(k, "put", "/club/modules/venues", { enabled: false }).expect(403);
    await db.delete(s.groupGrants).where(eq(s.groupGrants.groupId, board.id));
  });

  it("Modul Gruppen aus: Gruppenrechte wirken nicht, Seiten 404; Mitglieder bleiben im Verein", async () => {
    const admin = await login("admin@dummy.test");
    const a2 = await userId("eltern2@dummy.test");
    expect((await loadActorContext(db, a2, ids.clubId)).groupGrants.length).toBe(1);
    await send(admin, "put", "/club/modules/groups", { enabled: false }).expect(200);
    expect((await loadActorContext(db, a2, ids.clubId)).groupGrants).toEqual([]);
    await admin.get("/groups").expect(404);
    await admin.get("/organigramm").expect(404);
    expect(await personInClub(db, await userId("kasse@dummy.test"), ids.clubId)).toBe(true);
    await send(admin, "put", "/club/modules/groups", { enabled: true }).expect(200);
  });

  it("Aus Verein entfernen beendet Amtszeiten; Konto löschen löscht sie; Auskunft nennt sie", async () => {
    const admin = await login("admin@dummy.test");
    const lone = await userId("kasse@dummy.test");
    const k = await login("kasse@dummy.test");
    const exp = (await k.get("/me/export").expect(200)).body;
    expect(exp.groups).toEqual([expect.objectContaining({ group: "Vorstand", function: "Kasse", validTo: null })]);
    await send(admin, "post", `/admin/users/${lone}/remove`, {}).expect(201);
    const rows = await db.select().from(s.groupMembers).where(eq(s.groupMembers.userId, lone));
    expect(rows.length).toBe(1);
    expect(rows[0]!.validTo).not.toBeNull();
    expect(await personInClub(db, lone, ids.clubId)).toBe(false);
  });
});

describe("M11: Trainerstab je Team mit Betreuer (Nico 15.12.)", () => {
  it("Elternteil ist Betreuer in U13 und Teammanager in U11: Rechte je Team, Betreuer plant keine Termine", async () => {
    const admin = await login("admin@dummy.test");
    const parentId = await userId("eltern@dummy.test");
    for (const [team, role] of [[ids.u13, "caretaker"], [ids.u11, "team_manager"]] as const) {
      const r = await send(admin, "put", `/teams/${team}/staff`, { userId: parentId, role });
      expect(r.status).toBeLessThan(300);
    }
    const p = await login("eltern@dummy.test");
    const me = (await p.get("/me").expect(200)).body;
    const u13 = me.teams.find((t: any) => t.id === ids.u13);
    const u11 = me.teams.find((t: any) => t.id === ids.u11);
    expect(u13).toMatchObject({ canViewNames: true, canCreateEvents: false, canViewContacts: true });
    expect(u11).toMatchObject({ canViewNames: true, canCreateEvents: true });
    const ev = { type: "training", startsAt: "2027-03-01T16:00:00Z", endsAt: "2027-03-01T17:00:00Z", location: "Halle" };
    await send(p, "post", `/teams/${ids.u13}/events`, ev).expect(403);
    await send(p, "post", `/teams/${ids.u11}/events`, ev).expect(201);
    // Organigramm zeigt die Funktion je Team
    const org = (await p.get("/organigramm").expect(200)).body;
    expect(org.teams.find((t: any) => t.teamId === ids.u13).staff.find((x: any) => x.userId === parentId).role).toBe("caretaker");
    // Hinweise zu offenen Diensten gehen an den Trainerstab, der Dienste verwaltet: nicht an Betreuer
    expect(await staffOrAdminIds(db, ids.u13, ids.clubId)).not.toContain(parentId);
    expect(await staffOrAdminIds(db, ids.u11, ids.clubId)).toContain(parentId);
    // Aufräumen für folgende Tests
    for (const team of [ids.u13, ids.u11]) await db.delete(s.staffAssignments).where(and(eq(s.staffAssignments.teamId, team), eq(s.staffAssignments.userId, parentId)));
  });
});

describe("M11 Teil C: Organigramm", () => {
  it("Sichtbarkeit je Gruppe: Verein für alle, Team für das Team, Gruppe nur Mitglieder und Admin", async () => {
    const admin = await login("admin@dummy.test");
    const hidden = (await send(admin, "post", "/groups", { name: "Elternrat", template: "parents" }).expect(201)).body;
    expect(hidden.visibility).toBe("group");
    const e4 = await userId("eltern4@dummy.test");
    await send(admin, "post", `/groups/${hidden.id}/members`, { userId: e4 }).expect(201);
    const pres = (await admin.get("/groups").expect(200)).body.groups.find((g: any) => g.name === "Vorstand");
    const e5 = await userId("eltern5@dummy.test");
    await send(admin, "post", `/groups/${pres.id}/members`, { userId: e5, functionId: pres.functions[0].id }).expect(201);

    const parentU13 = await login("eltern@dummy.test"); // Kinder in U11 und U13
    const o = (await parentU13.get("/organigramm").expect(200)).body;
    const names = o.groups.map((g: any) => g.name);
    expect(names).toContain("Vorstand");
    expect(names).toContain("Betreuung U11"); // Team-Sichtbarkeit, Kind in U11
    expect(names).not.toContain("Elternrat");
    expect(o.groups.find((g: any) => g.name === "Vorstand").functions[0]).toMatchObject({ name: "1. Vorsitz", people: [expect.objectContaining({ name: "Elternteil 5", phone: null, email: null })] });
    expect(o.teams.map((t: any) => t.teamId)).toContain(ids.u11);

    const member = await login("eltern4@dummy.test");
    expect((await member.get("/organigramm").expect(200)).body.groups.map((g: any) => g.name)).toContain("Elternrat");
    expect((await admin.get("/organigramm").expect(200)).body.groups.map((g: any) => g.name)).toContain("Elternrat");
  });

  it("Kontakt nur mit Freigabe UND „auch in Wer ist wer zeigen“", async () => {
    const e5 = await login("eltern5@dummy.test");
    await send(e5, "put", "/me/contact", { phone: "0171 0000000", sharePhone: true, shareEmail: true }).expect(200);
    const viewer = await login("eltern@dummy.test");
    const person = () => viewer.get("/organigramm").expect(200).then((r) => r.body.groups.find((g: any) => g.name === "Vorstand").functions[0].people[0]);
    expect(await person()).toMatchObject({ phone: null, email: null });
    const mine = (await e5.get("/me/contact").expect(200)).body;
    expect(mine.inGroups).toBe(true);
    await send(e5, "put", "/me/contact", { phone: "0171 0000000", sharePhone: true, shareEmail: false, shareInOrg: true }).expect(200);
    expect(await person()).toMatchObject({ phone: "+491710000000", email: null });
  });

  it("ohne Bezug zum Verein kein Organigramm", async () => {
    await loneUser("Niemand", "niemand@dummy.test");
    const n = await login("niemand@dummy.test");
    await n.get("/organigramm").expect(403);
  });
});

describe("M11: Saisonwechsel übernimmt Teamgruppen mit dem Trainerstab", () => {
  it("Gruppe, Funktionen, Rechte und laufende Mitglieder wandern ins neue Team", async () => {
    const admin = await login("admin@dummy.test");
    const [season] = await db.select().from(s.seasons).where(eq(s.seasons.clubId, ids.clubId));
    const next = (await send(admin, "post", "/seasons", { name: "2027/28", startDate: "2027-08-01", endDate: "2028-07-31" }).expect(201)).body;
    await send(admin, "post", `/seasons/${season!.id}/rollover`, {
      targetSeasonId: next.id,
      teams: [
        { fromTeamId: ids.u11, name: "U11", ageGroup: "U11", copyStaff: true },
        { fromTeamId: ids.u13, name: "U13", ageGroup: "U13", copyStaff: false },
      ],
      moves: [],
    }).expect(201);
    const [newU11] = await db.select().from(s.teams).where(eq(s.teams.previousTeamId, ids.u11));
    const [g] = await db.select().from(s.groups).where(eq(s.groups.teamId, newU11!.id));
    expect(g!.name).toBe("Betreuung U11");
    const fns = await db.select().from(s.groupFunctions).where(eq(s.groupFunctions.groupId, g!.id));
    expect(fns.map((f) => f.name)).toEqual(["Materialwart"]);
    const grants = await db.select().from(s.groupGrants).where(eq(s.groupGrants.groupId, g!.id));
    expect(grants.every((x) => x.functionId === fns[0]!.id)).toBe(true);
    const members = await db.select().from(s.groupMembers).where(eq(s.groupMembers.groupId, g!.id));
    expect(members.length).toBe(2);
    expect(members.find((m) => m.functionId === fns[0]!.id)).toBeTruthy();
  });
});

describe("M11: Datenbank sichert Mandantentrennung", () => {
  it("Teamgruppe mit Team aus anderem Verein scheitert am Fremdschlüssel", async () => {
    await expect(db.insert(s.groups).values({ clubId: ids.otherClubId, teamId: ids.u11, name: "Falsch" })).rejects.toThrow();
  });
  it("club_people zählt laufende, nicht beendete oder künftige Gruppen", async () => {
    const lone = await loneUser("Zukunft", "zukunft@dummy.test");
    const [g] = await db.select().from(s.groups).where(and(eq(s.groups.clubId, ids.clubId), eq(s.groups.name, "Vorstand")));
    await db.insert(s.groupMembers).values({ groupId: g!.id, userId: lone.id, validFrom: new Date(Date.now() + 86400_000) });
    expect(await personInClub(db, lone.id, ids.clubId)).toBe(false);
    await db.execute(sql`update group_members set valid_from = now() - interval '1 day' where user_id = ${lone.id}`);
    expect(await personInClub(db, lone.id, ids.clubId)).toBe(true);
  });
});

describe("QA M11 (15.12.): Amtszeiten mit Datum", () => {
  it("unmögliches Datum (31.02.) lehnt die API ab, statt es in den März zu schieben", async () => {
    const admin = await login("admin@dummy.test");
    const [g] = await db.select().from(s.groups).where(and(eq(s.groups.clubId, ids.clubId), eq(s.groups.name, "Vorstand")));
    const uid = await userId("eltern3@dummy.test");
    const r = await send(admin, "post", `/groups/${g!.id}/members`, { userId: uid, validFrom: "2027-02-31" }).expect(400);
    expect(JSON.stringify(r.body)).toMatch(/Datum/);
    const m = (await send(admin, "post", `/groups/${g!.id}/members`, { userId: uid, validFrom: "2027-02-28" }).expect(201)).body;
    await send(admin, "post", `/groups/${g!.id}/members/${m.id}/end`, { validTo: "2027-04-31" }).expect(400);
  });

  it("Amtszeit, die noch nicht begonnen hat, lässt sich nicht beenden: klare Meldung statt Datumsfehler", async () => {
    const admin = await login("admin@dummy.test");
    const [g] = await db.select().from(s.groups).where(and(eq(s.groups.clubId, ids.clubId), eq(s.groups.name, "Vorstand")));
    const uid = await userId("eltern4@dummy.test");
    const m = (await send(admin, "post", `/groups/${g!.id}/members`, { userId: uid, validFrom: "2099-01-01" }).expect(201)).body;
    const r = await send(admin, "post", `/groups/${g!.id}/members/${m.id}/end`, {}).expect(409);
    expect(r.body.message).toMatch(/noch nicht begonnen/);
  });

  it("laufende Amtszeit mit Ende vor dem Beginn: 400 mit passendem Text, nicht „noch nicht begonnen“", async () => {
    const admin = await login("admin@dummy.test");
    const [g] = await db.select().from(s.groups).where(and(eq(s.groups.clubId, ids.clubId), eq(s.groups.name, "Vorstand")));
    const uid = await userId("eltern5@dummy.test");
    const m = (await send(admin, "post", `/groups/${g!.id}/members`, { userId: uid, validFrom: "2026-01-10" }).expect(201)).body;
    const r = await send(admin, "post", `/groups/${g!.id}/members/${m.id}/end`, { validTo: "2026-01-05" }).expect(400);
    expect(JSON.stringify(r.body)).toMatch(/nach dem Beginn/);
    await send(admin, "post", `/groups/${g!.id}/members/${m.id}/end`, { validTo: "2026-02-01" }).expect(201);
  });
});
