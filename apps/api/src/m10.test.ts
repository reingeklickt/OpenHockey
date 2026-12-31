import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { and, eq } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { localToUtc } from "@openhockey/shared";
import { appModule } from "./app.module";
import { loadConfig } from "./config";
import { setupApp } from "./setup";

const DB = "openhockey_m10_test";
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



const pid = async (first: string) => (await db.select().from(s.players).where(and(eq(s.players.clubId, ids.clubId), eq(s.players.firstName, first))))[0]!.id;
let anna: string, ben: string, paul: string;
beforeAll(async () => { anna = await pid("Anna"); ben = await pid("Ben"); paul = await pid("Paul"); });

describe("M10 Teil A: sportliche Angaben", () => {
  it("Trainer setzt Position und Schusshand für sein Team, nicht für ein fremdes Team; Profil zeigt sie", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "patch", `/players/${anna}/sport`, { position: "defense", shoots: "left" }).expect(200);
    const prof = (await coach.get(`/players/${anna}/profile`).expect(200)).body;
    expect(prof.sport).toMatchObject({ position: "defense", shoots: "left", heightCm: null });
    expect(prof.edit).toMatchObject({ sport: true, selfFields: [], bodyMetrics: false });
    // Paul ist in der U13: Trainer der U11 sieht ihn nicht
    await send(coach, "patch", `/players/${paul}/sport`, { position: "forward" }).expect(404);
    // Ungültige Werte, leere Änderung, unbekannte Felder
    await send(coach, "patch", `/players/${anna}/sport`, { position: "keeper" }).expect(400);
    await send(coach, "patch", `/players/${anna}/sport`, {}).expect(400);
    await send(coach, "patch", `/players/${anna}/sport`, { firstName: "X" }).expect(400);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "profile:sport"));
    expect(audit.length).toBeGreaterThan(0);
  });

  it("Größe und Gewicht nur bei eingeschaltetem Vereinsschalter; Ausschalten löscht die Werte", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 150 }).expect(400);
    await send(coach, "put", "/club/profile-settings", { bodyMetricsEnabled: true, selfEditFields: [] }).expect(403);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: false, selfEditFields: ["body"] }).expect(400);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: true, selfEditFields: [] }).expect(200);
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 300 }).expect(400);
    await send(coach, "patch", `/players/${anna}/sport`, { heightCm: 152, weightKg: 41 }).expect(200);
    expect((await coach.get(`/players/${anna}/profile`).expect(200)).body.sport).toMatchObject({ heightCm: 152, weightKg: 41 });
    // Eltern sehen die Werte ihres Kindes
    expect((await (await login("eltern@dummy.test")).get(`/players/${anna}/profile`).expect(200)).body.sport).toMatchObject({ heightCm: 152 });
    const off = (await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: false, selfEditFields: [] }).expect(200)).body;
    expect(off.cleared).toBe(1);
    const [row] = await db.select().from(s.players).where(eq(s.players.id, anna));
    expect(row).toMatchObject({ heightCm: null, weightKg: null, position: "defense" });
  });

  it("Selbstpflege: Eltern nur mit Freigabe des Vereins und nur freigegebene Felder; nie für fremde Kinder", async () => {
    const parent = await login("eltern@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(parent, "patch", `/players/${anna}/sport`, { shoots: "right" }).expect(403);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: true, selfEditFields: ["shoots", "body"] }).expect(200);
    expect((await parent.get(`/players/${anna}/profile`).expect(200)).body.edit).toMatchObject({ sport: false, selfFields: ["shoots", "body"] });
    await send(parent, "patch", `/players/${anna}/sport`, { shoots: "right", heightCm: 153 }).expect(200);
    await send(parent, "patch", `/players/${anna}/sport`, { position: "goalie" }).expect(403);
    await send(parent, "patch", `/players/${ben}/sport`, { shoots: "right" }).expect(404);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "profile:self"));
    expect(audit.length).toBe(1);
    // Trainer sehen keine Selbstpflege-Felder, sie dürfen ohnehin alles
    expect((await (await login("trainer@dummy.test")).get(`/players/${anna}/profile`).expect(200)).body.edit.selfFields).toEqual([]);
    await send(admin, "put", "/club/profile-settings", { bodyMetricsEnabled: false, selfEditFields: [] }).expect(200);
  });

  it("Rückennummern: eindeutig im Team, nur für Spieler im Team, im Kader und Profil sichtbar", async () => {
    const coach = await login("trainer@dummy.test");
    await send(coach, "put", `/teams/${ids.u11}/numbers/${anna}`, { number: 7 }).expect(200);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${anna}`, { number: 9 }).expect(200);
    const dup = await send(coach, "put", `/teams/${ids.u11}/numbers/${ben}`, { number: 9 }).expect(409);
    expect(dup.body.message).toContain("9");
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ben}`, { number: 100 }).expect(400);
    // Paul ist nicht in der U11, U13 sieht der Trainer nicht
    await send(coach, "put", `/teams/${ids.u11}/numbers/${paul}`, { number: 3 }).expect(404);
    await send(coach, "put", `/teams/${ids.u13}/numbers/${paul}`, { number: 3 }).expect(404);
    // Eltern dürfen keine Nummern vergeben (sehen den Kader nicht)
    await send(await login("eltern@dummy.test"), "put", `/teams/${ids.u11}/numbers/${anna}`, { number: 5 }).expect(404);
    // Kaderverantwortliche dürfen in allen Teams
    await send(await login("kader@dummy.test"), "put", `/teams/${ids.u13}/numbers/${paul}`, { number: 9 }).expect(200);
    const ov = (await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body;
    expect(ov.players.find((p: any) => p.id === anna)).toMatchObject({ number: 9, position: "defense" });
    const prof = (await coach.get(`/players/${anna}/profile`).expect(200)).body;
    expect(prof.sport.numbers).toEqual([{ teamId: ids.u11, teamName: "U11 A", number: 9 }]);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${anna}`, { number: null }).expect(200);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ben}`, { number: 9 }).expect(200);
  });

  it("Rückennummer eines Spielers, der das Team verlassen hat, wird wieder frei", async () => {
    const coach = await login("trainer@dummy.test");
    const jonas = await pid("Jonas"), ida = await pid("Ida");
    await send(coach, "put", `/teams/${ids.u11}/numbers/${jonas}`, { number: 44 }).expect(200);
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ida}`, { number: 44 }).expect(409);
    const ended = new Date(Date.now() - 1000);
    await db.update(s.teamMemberships).set({ validTo: ended }).where(and(eq(s.teamMemberships.playerId, jonas), eq(s.teamMemberships.teamId, ids.u11)));
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ida}`, { number: 44 }).expect(200);
    expect(await db.select().from(s.playerNumbers).where(eq(s.playerNumbers.playerId, jonas))).toHaveLength(0);
    await db.update(s.teamMemberships).set({ validTo: null }).where(and(eq(s.teamMemberships.playerId, jonas), eq(s.teamMemberships.teamId, ids.u11)));
    await send(coach, "put", `/teams/${ids.u11}/numbers/${ida}`, { number: null }).expect(200);
  });

  it("Auskunft enthält die Angaben, Anonymisieren entfernt sie samt Nummern", async () => {
    const admin = await login("admin@dummy.test");
    const exp = (await admin.get(`/players/${ben}/export`).expect(200));
    const data = JSON.parse(exp.text);
    expect(data.jerseyNumbers).toEqual([{ team: "U11 A", number: 9 }]);
    expect(data.player).toHaveProperty("position");
    await db.update(s.players).set({ position: "goalie", shoots: "left" }).where(eq(s.players.id, ben));
    await send(admin, "post", `/players/${ben}/anonymize`).expect(201);
    const [row] = await db.select().from(s.players).where(eq(s.players.id, ben));
    expect(row).toMatchObject({ position: null, shoots: null, heightCm: null, weightKg: null });
    expect(await db.select().from(s.playerNumbers).where(eq(s.playerNumbers.playerId, ben))).toEqual([]);
  });

  it("fremder Verein: alles 404", async () => {
    const [other] = await db.insert(s.players).values({ clubId: ids.otherClubId, firstName: "Fremd", lastName: "B", birthDate: "2015-01-01" }).returning();
    const admin = await login("admin@dummy.test");
    await send(admin, "patch", `/players/${other!.id}/sport`, { position: "forward" }).expect(404);
    await send(admin, "put", `/teams/${ids.u11}/numbers/${other!.id}`, { number: 1 }).expect(404);
  });
});

describe("M10 Teil B: Trainerstab und Kontaktliste", () => {
  const uid = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0]!.id;

  it("eigene Kontaktdaten: Nummer wird geprüft und vereinheitlicht, Standard nichts freigegeben", async () => {
    const parent = await login("eltern@dummy.test");
    expect((await parent.get("/me/contact").expect(200)).body).toMatchObject({ phone: null, sharePhone: false, shareEmail: false, isStaff: false });
    await send(parent, "put", "/me/contact", { phone: "12", sharePhone: false, shareEmail: false }).expect(400);
    await send(parent, "put", "/me/contact", { phone: null, sharePhone: true, shareEmail: false }).expect(400);
    const r = (await send(parent, "put", "/me/contact", { phone: "0171 0000000", sharePhone: false, shareEmail: false }).expect(200)).body;
    expect(r.phone).toBe("+491710000000");
    // Eltern haben keine Lizenzen
    await send(parent, "put", "/me/licenses", { licenses: [{ name: "C-Lizenz" }] }).expect(403);
  });

  it("Kontaktliste: nur Freigegebenes, Familien erst mit Freigabe, Trainerstab immer mit Funktion", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const parent = await login("eltern@dummy.test");
    await send(admin, "patch", `/teams/${ids.u11}/staff/${await uid("trainer@dummy.test")}`, { title: "Cheftrainer und Torwarttrainer" }).expect(200);
    await send(coach, "patch", `/teams/${ids.u11}/staff/${await uid("trainer@dummy.test")}`, { title: "X" }).expect(403);
    await send(coach, "put", "/me/contact", { phone: "+49 30 0000000", sharePhone: true, shareEmail: false }).expect(200);

    let list = (await parent.get(`/teams/${ids.u11}/contacts`).expect(200)).body;
    const tom = list.staff.find((x: any) => x.name === "Tom Trainer");
    expect(tom).toMatchObject({ title: "Cheftrainer und Torwarttrainer", phone: "+49300000000", email: null, roles: ["head_coach"] });
    expect(list.staff.find((x: any) => x.name === "Maria Manager")).toMatchObject({ phone: null, email: null });
    // Petra hat eine Nummer, aber nichts freigegeben: nicht in der Liste
    expect(JSON.stringify(list)).not.toContain("+491710000000");
    expect(list.families.some((f: any) => f.parents.some((p: any) => p.name === "Petra Elternteil"))).toBe(false);

    await send(parent, "put", "/me/contact", { phone: "0171 0000000", sharePhone: true, shareEmail: true }).expect(200);
    list = (await coach.get(`/teams/${ids.u11}/contacts`).expect(200)).body;
    const fam = list.families.find((f: any) => f.playerId === anna);
    expect(fam).toMatchObject({ player: "Anna M.", self: null, parents: [{ name: "Petra Elternteil", phone: "+491710000000", email: "eltern@dummy.test" }] });
    expect(list.families).toHaveLength(1);
    expect(list.mine).toEqual({ sharePhone: true, shareEmail: false });
  });

  it("wer sieht die Liste: Team ja, fremdes Team und fremder Verein nein", async () => {
    // Ben ist anonymisiert: eltern1 hat keinen Bezug mehr zum Verein (kein Vereinskontext, 403)
    await (await login("eltern1@dummy.test")).get(`/teams/${ids.u11}/contacts`).expect(403);
    await (await login("trainer@dummy.test")).get(`/teams/${ids.u13}/contacts`).expect(404);
    await (await login("eltern2@dummy.test")).get(`/teams/${ids.u11}/contacts`).expect(200);
    await (await login("eltern@dummy.test")).get(`/teams/${ids.u13}/contacts`).expect(200); // Paul ist in der U13
    await (await login("kader@dummy.test")).get(`/teams/${ids.u13}/contacts`).expect(200);
    const me = (await (await login("eltern2@dummy.test")).get("/me").expect(200)).body;
    expect(me.teams.find((t: any) => t.id === ids.u11).canViewContacts).toBe(true);
  });

  it("Lizenzen: Person selbst und Admin, im Team nicht sichtbar; Auskunft enthält Kontaktdaten", async () => {
    const coach = await login("trainer@dummy.test");
    const tomId = await uid("trainer@dummy.test");
    await send(coach, "put", "/me/licenses", { licenses: [{ name: "C-Lizenz Leistungssport", validUntil: "2027-06-30" }] }).expect(200);
    await send(coach, "put", "/me/licenses", { licenses: [{ name: "x", validUntil: "2027-13-01" }] }).expect(400);
    expect((await (await login("admin@dummy.test")).get(`/users/${tomId}/licenses`).expect(200)).body.licenses).toEqual([{ name: "C-Lizenz Leistungssport", validUntil: "2027-06-30" }]);
    await coach.get(`/users/${tomId}/licenses`).expect(404);
    expect(JSON.stringify((await (await login("eltern@dummy.test")).get(`/teams/${ids.u11}/contacts`).expect(200)).body)).not.toContain("Lizenz");
    const exp = JSON.parse((await coach.get("/me/export").expect(200)).text);
    expect(exp.contacts[0]).toMatchObject({ phone: "+49300000000", sharePhone: true, licenses: [{ name: "C-Lizenz Leistungssport" }] });
  });

  it("Austritt aus dem Verein löscht Kontaktdaten des Vereins", async () => {
    const admin = await login("admin@dummy.test");
    const petra = await uid("eltern@dummy.test");
    await send(admin, "post", `/admin/users/${petra}/remove`).expect(201);
    expect(await db.select().from(s.personProfiles).where(eq(s.personProfiles.userId, petra))).toEqual([]);
  });
});

describe("M10 Teil C: Ehemalige und Leihe", () => {
  it("Leihe: nur Kader/Admin tragen ein, Überschneidung 409, Profil und Kader zeigen die laufende Leihe", async () => {
    const kader = await login("kader@dummy.test");
    const coach = await login("trainer@dummy.test");
    const today = new Date().toISOString().slice(0, 10);
    const later = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
    await send(coach, "post", `/players/${anna}/loans`, { direction: "in", otherClub: "EV Beispiel", startsOn: today, endsOn: later }).expect(403);
    await send(kader, "post", `/players/${anna}/loans`, { direction: "in", otherClub: "EV Beispiel", startsOn: later, endsOn: today }).expect(400);
    const loan = (await send(kader, "post", `/players/${anna}/loans`, { direction: "in", otherClub: "EV Beispiel", startsOn: today, endsOn: later }).expect(201)).body;
    await send(kader, "post", `/players/${anna}/loans`, { direction: "out", otherClub: "SC Anders", startsOn: later, endsOn: later }).expect(409);
    const prof = (await coach.get(`/players/${anna}/profile`).expect(200)).body;
    expect(prof.loans).toEqual([expect.objectContaining({ direction: "in", otherClub: "EV Beispiel" })]);
    expect(prof.formerSince).toBeNull();
    const ov = (await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body;
    expect(ov.players.find((p: any) => p.id === anna).loan).toMatchObject({ direction: "in", otherClub: "EV Beispiel" });
    const exp = JSON.parse((await (await login("admin@dummy.test")).get(`/players/${anna}/export`).expect(200)).text);
    expect(exp.loans).toHaveLength(1);
    await send(kader, "delete", `/players/${anna}/loans/${loan.id}`).expect(200);
    await send(kader, "delete", `/players/${anna}/loans/${loan.id}`).expect(404);
  });

  it("Ehemalige: ehemalig seit, Historie, Hinweis nach Vereinsfrist, gesammelt anonymisieren nur für Ehemalige", async () => {
    const admin = await login("admin@dummy.test");
    const kader = await login("kader@dummy.test");
    const carla = await pid("Carla");
    // Carla verlässt das Team vor drei Jahren (Mitgliedschaft direkt in der Datenbank zurückdatiert)
    await db.update(s.teamMemberships).set({ validFrom: new Date("2022-08-01T00:00:00Z"), validTo: new Date("2023-06-30T10:00:00Z") }).where(eq(s.teamMemberships.playerId, carla));
    let list = (await kader.get("/players").expect(200)).body;
    expect(list.formerReviewMonths).toBeNull();
    expect(list.players.find((p: any) => p.id === carla)).toMatchObject({ formerSince: "2023-06-30", reviewDueOn: null });
    expect(list.players.find((p: any) => p.id === anna).formerSince).toBeNull();

    await send(kader, "put", "/club/former-review", { months: 24 }).expect(403);
    await send(admin, "put", "/club/former-review", { months: 3 }).expect(400);
    await send(admin, "put", "/club/former-review", { months: 24 }).expect(200);
    list = (await kader.get("/players").expect(200)).body;
    expect(list.players.find((p: any) => p.id === carla).reviewDueOn).toBe("2025-06-30");
    const prof = (await admin.get(`/players/${carla}/profile`).expect(200)).body;
    expect(prof.formerSince).toBe("2023-06-30");
    expect(prof.manage.history).toEqual([expect.objectContaining({ team: "U11 A" })]);
    expect(prof.manage.reviewDueOn).toBe("2025-06-30");
    // Trainer der U11 sieht Ehemalige nicht mehr
    await (await login("trainer@dummy.test")).get(`/players/${carla}/profile`).expect(404);

    await send(kader, "post", "/players/anonymize-bulk", { playerIds: [carla] }).expect(403);
    await send(admin, "post", "/players/anonymize-bulk", { playerIds: [carla, anna] }).expect(409);
    expect((await db.select().from(s.players).where(eq(s.players.id, carla)))[0]!.anonymizedAt).toBeNull();
    expect((await send(admin, "post", "/players/anonymize-bulk", { playerIds: [carla] }).expect(201)).body).toEqual({ anonymized: 1 });
    expect((await db.select().from(s.players).where(eq(s.players.id, carla)))[0]).toMatchObject({ firstName: "Gelöscht" });
    await send(admin, "post", "/players/anonymize-bulk", { playerIds: [carla] }).expect(404);
    await send(admin, "put", "/club/former-review", { months: null }).expect(200);
  });
});

describe("M10 Teil D: Hallen", () => {
  const day = (d: number, h: number) => { const t = new Date(); t.setUTCDate(t.getUTCDate() + d); t.setUTCHours(h, 0, 0, 0); return t.toISOString(); };
  let eis: string;

  it("nur Admin pflegt Hallen; Namen sind im Verein eindeutig; alle im Verein sehen die Liste", async () => {
    const admin = await login("admin@dummy.test");
    await send(await login("trainer@dummy.test"), "post", "/venues", { name: "Eishalle Nord" }).expect(403);
    eis = (await send(admin, "post", "/venues", { name: "Eishalle Nord", kind: "ice", address: "Nordweg 1" }).expect(201)).body.id;
    await send(admin, "post", "/venues", { name: "eishalle nord" }).expect(409);
    await send(admin, "post", "/venues", { name: "" }).expect(400);
    const list = (await (await login("eltern4@dummy.test")).get("/venues").expect(200)).body;
    expect(list).toMatchObject({ canManage: false, seesOccupancy: false });
    expect(list.venues.map((v: any) => v.name)).toContain("Eishalle Nord");
    expect((await db.select().from(s.auditLog).where(eq(s.auditLog.action, "venue:manage"))).length).toBeGreaterThan(0);
  });

  it("Termin mit Halle: Ort = Hallenname; Überschneidung → 409 mit Terminen, allowConflict legt trotzdem an", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const a = (await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: day(10, 16), endsAt: day(10, 18), venueId: eis }).expect(201)).body;
    expect(a[0]).toMatchObject({ location: "Eishalle Nord", venueId: eis });
    // U13 überschneidet sich (17–19 Uhr): Warnung mit Team und Zeit
    const c = await send(admin, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: day(10, 17), endsAt: day(10, 19), venueId: eis }).expect(409);
    expect(c.body).toMatchObject({ code: "VENUE_WARNING", total: 1 });
    expect(c.body.conflicts[0]).toMatchObject({ teamName: "U11 A", type: "training" });
    // direkt anschließend (18–19) ist keine Überschneidung
    await send(admin, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: day(10, 18), endsAt: day(10, 19), venueId: eis }).expect(201);
    const ok = (await send(admin, "post", `/teams/${ids.u13}/events`, { type: "game", startsAt: day(10, 17), endsAt: day(10, 19), venueId: eis, allowConflict: true }).expect(201)).body;
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "event:create"));
    expect(audit.some((x) => (x.subject as any).venueConflicts === 2)).toBe(true);
    // abgesagte Termine zählen nicht
    await send(admin, "post", `/events/${ok[0].id}/cancel`).expect(201);
    // ohne Ort und Halle: 400
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: day(11, 16), endsAt: day(11, 18) }).expect(400);
  });

  it("Serie: ein kollidierender Termin → 409, keiner wird angelegt", async () => {
    const coach = await login("trainer@dummy.test");
    const before = (await db.select().from(s.events).where(eq(s.events.teamId, ids.u11))).length;
    // Serie ab drei Wochen vorher trifft in Woche 4 den Termin an Tag 10 (Tag -11 + 21 = Tag 10)
    const r = await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: day(-11 + 7, 16), endsAt: day(-11 + 7, 17), venueId: eis, weeklyCount: 6 }).expect(409);
    expect(r.body.total).toBeGreaterThan(0);
    expect((await db.select().from(s.events).where(eq(s.events.teamId, ids.u11))).length).toBe(before);
  });

  it("Ändern: Halle wählen prüft Überschneidung; archivierte Halle nicht neu wählbar, bestehender Verweis bleibt", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    const [e] = (await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: day(10, 17), endsAt: day(10, 18), location: "Turnhalle" }).expect(201)).body;
    const r = await send(coach, "patch", `/events/${e.id}`, { venueId: eis }).expect(409);
    expect(r.body.code).toBe("VENUE_WARNING");
    // eigener Termin zählt nicht als Überschneidung beim Verschieben
    await send(coach, "patch", `/events/${e.id}`, { startsAt: day(12, 8), endsAt: day(12, 9) }).expect(200);
    const upd = (await send(coach, "patch", `/events/${e.id}`, { venueId: eis }).expect(200)).body;
    expect(upd).toMatchObject({ venueId: eis, location: "Eishalle Nord" });
    await send(coach, "patch", `/events/${e.id}`, { startsAt: day(12, 8), endsAt: day(12, 10) }).expect(200);
    await send(admin, "patch", `/venues/${eis}`, { archived: true }).expect(200);
    await send(coach, "patch", `/events/${e.id}`, { note: "weiter in der alten Halle" }).expect(200);
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: day(20, 16), endsAt: day(20, 17), venueId: eis }).expect(400);
    expect((await admin.get("/venues").expect(200)).body.venues.some((v: any) => v.id === eis)).toBe(false);
    expect((await admin.get("/venues?archived=1").expect(200)).body.venues.find((v: any) => v.id === eis)).toMatchObject({ archived: true });
    await send(admin, "patch", `/venues/${eis}`, { archived: false }).expect(200);
    await send(coach, "patch", `/events/${e.id}`, { venueId: null, location: "Turnhalle" }).expect(200);
  });

  it("Belegung und Hallenfilter: Stab sieht alle Teams, Eltern nur ihre; fremder Verein 404", async () => {
    const coach = await login("trainer@dummy.test");
    const parent = await login("eltern4@dummy.test");
    const from = day(9, 0), to = day(14, 0);
    const occ = (await coach.get(`/venues/${eis}/occupancy?from=${from}&to=${to}`).expect(200)).body;
    expect(occ.events.map((e: any) => e.teamName).sort()).toEqual(["U11 A", "U13 A"]) // abgesagtes Spiel und verlegter Termin ohne Halle fehlen;
    expect(occ.events[0]).not.toHaveProperty("rsvps");
    await parent.get(`/venues/${eis}/occupancy?from=${from}&to=${to}`).expect(403);
    await coach.get(`/venues/${eis}/occupancy?from=${from}&to=${day(100, 0)}`).expect(400);
    const cal = (await coach.get(`/events?from=${from}&to=${to}&venue=${eis}`).expect(200)).body.events;
    expect(cal.some((e: any) => e.teamName === "U13 A" && e.visible === false)).toBe(true);
    expect(cal.every((e: any) => e.venueName === "Eishalle Nord")).toBe(true);
    const pc = (await parent.get(`/events?from=${from}&to=${to}&venue=${eis}`).expect(200)).body.events;
    expect(pc.every((e: any) => e.visible)).toBe(true);
    expect(pc.some((e: any) => e.teamName === "U13 A")).toBe(false);
    const [other] = await db.insert(s.venues).values({ clubId: ids.otherClubId, name: "Fremdhalle" }).returning();
    await coach.get(`/venues/${other!.id}/occupancy?from=${from}&to=${to}`).expect(404);
    await coach.get(`/events?from=${from}&to=${to}&venue=${other!.id}`).expect(404);
    await send(await login("admin@dummy.test"), "patch", `/venues/${other!.id}`, { name: "X" }).expect(404);
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: day(30, 16), endsAt: day(30, 17), venueId: other!.id }).expect(400);
  });
});

describe("M10 Teil E: Eiszeit-Kontingente", () => {
  // Dienstag in drei Wochen (Vereinszeit Europe/Berlin)
  const tuesday = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 21); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
  const at = (hm: string) => localToUtc(`${tuesday}T${hm}`, "Europe/Berlin").toISOString();
  let halle: string, slot: string;

  it("nur Admin legt Blöcke an; Team muss zum Verein gehören; Stab sieht sie, Eltern nicht", async () => {
    const admin = await login("admin@dummy.test");
    const coach = await login("trainer@dummy.test");
    halle = (await send(admin, "post", "/venues", { name: "Eisstadion West" }).expect(201)).body.id;
    const body = { teamId: ids.u11, weekday: 2, startsAt: "17:00", endsAt: "18:30", validFrom: "2026-01-01" };
    await send(coach, "post", `/venues/${halle}/slots`, body).expect(403);
    await send(admin, "post", `/venues/${halle}/slots`, { ...body, endsAt: "16:00" }).expect(400);
    await send(admin, "post", `/venues/${halle}/slots`, { ...body, teamId: "00000000-0000-4000-8000-000000000000" }).expect(400);
    slot = (await send(admin, "post", `/venues/${halle}/slots`, body).expect(201)).body.id;
    const list = (await coach.get(`/venues/${halle}/slots`).expect(200)).body.slots;
    expect(list).toEqual([expect.objectContaining({ teamName: "U11 A", weekday: 2, startsAt: "17:00", endsAt: "18:30", venueName: "Eisstadion West" })]);
    await (await login("eltern4@dummy.test")).get(`/venues/${halle}/slots`).expect(403);
    const ov = (await coach.get(`/teams/${ids.u11}/overview`).expect(200)).body;
    expect(ov.iceSlots).toHaveLength(1);
  });

  it("Termin im eigenen Block ohne Warnung, außerhalb oder im fremden Block mit Warnung; Halle ohne Blöcke warnt nicht", async () => {
    const coach = await login("trainer@dummy.test");
    const admin = await login("admin@dummy.test");
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: at("17:00"), endsAt: at("18:00"), venueId: halle }).expect(201);
    const r = await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: at("19:00"), endsAt: at("20:00"), venueId: halle }).expect(409);
    expect(r.body).toMatchObject({ code: "VENUE_WARNING", outsideSlots: 1, total: 0 });
    // U13 im Block der U11: Überschneidung mit dem U11-Termin und außerhalb der eigenen Eiszeit
    const u13 = await send(admin, "post", `/teams/${ids.u13}/events`, { type: "training", startsAt: at("17:30"), endsAt: at("18:30"), venueId: halle }).expect(409);
    expect(u13.body).toMatchObject({ outsideSlots: 1, total: 1 });
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: at("19:00"), endsAt: at("20:00"), venueId: halle, allowConflict: true }).expect(201);
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.action, "event:create"));
    expect(audit.some((x) => (x.subject as any).outsideIceSlots === 1)).toBe(true);
    const ohne = (await send(admin, "post", "/venues", { name: "Turnhalle Ost", kind: "hall" }).expect(201)).body.id;
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: at("10:00"), endsAt: at("11:00"), venueId: ohne }).expect(201);
  });

  it("Block ändern und löschen; fremder Verein 404", async () => {
    const admin = await login("admin@dummy.test");
    await send(admin, "put", `/venues/${halle}/slots/${slot}`, { teamId: ids.u11, weekday: 2, startsAt: "16:00", endsAt: "20:00", validFrom: "2026-01-01" }).expect(200);
    const coach = await login("trainer@dummy.test");
    await send(coach, "post", `/teams/${ids.u11}/events`, { type: "training", startsAt: at("16:00"), endsAt: at("16:45"), venueId: halle }).expect(201);
    const [other] = await db.insert(s.venues).values({ clubId: ids.otherClubId, name: "Fremdstadion" }).returning();
    await send(admin, "post", `/venues/${other!.id}/slots`, { teamId: ids.u11, weekday: 2, startsAt: "16:00", endsAt: "20:00", validFrom: "2026-01-01" }).expect(404);
    await send(admin, "delete", `/venues/${other!.id}/slots/${slot}`).expect(404);
    await send(admin, "delete", `/venues/${halle}/slots/${slot}`).expect(200);
    await send(admin, "delete", `/venues/${halle}/slots/${slot}`).expect(404);
  });
});
