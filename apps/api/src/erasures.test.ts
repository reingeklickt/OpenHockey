import "reflect-metadata";
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createDb, runMigrations, schema as s, seedDummy } from "@openhockey/db";
import { applyErasures, ErasureListError, main, parseErasures } from "./erasures-apply";
import { anonymizeAccount, anonymizePlayer } from "./privacy.controller";

// Alte (laufende) Datenbank und die daraus eingespielte Sicherung: gleiche IDs, danach laufen sie auseinander.
const base = process.env.TEST_DATABASE_URL ?? "postgres://oh:oh@localhost:5432/x";
const url = (name: string) => base.replace(/\/[^/]+$/, `/${name}`);
const OLD = "openhockey_erasures_old", BACKUP = "openhockey_erasures_backup";
const EXPORT = readFileSync(new URL("../../../scripts/erasures-export.sql", import.meta.url), "utf8");
const at = new Date("2026-12-20T10:00:00.123Z");
let old: ReturnType<typeof createDb>, backup: ReturnType<typeof createDb>;
let ids: Awaited<ReturnType<typeof seedDummy>>;
const pid: Record<string, string> = {};
let parent: string, parent2: string, loner: string, recordGone: string, recordKept: string, assessmentGone: string, assessmentKept: string, entryGone: string, entryKept: string, sectionGone: string, sectionKept: string;
const consent: Record<string, string> = {};

const exportList = async () => ((await old.pool.query(EXPORT)) as unknown as { rows: object[] }[])
  .flatMap((r) => (Array.isArray(r.rows) ? r.rows.map((x) => { const v = Object.values(x)[0]; return typeof v === "string" ? v : JSON.stringify(v); }) : [])).join("\n");
const player = async (db: typeof old.db, id: string) => (await db.select().from(s.players).where(eq(s.players.id, id)))[0]!;
const healthOf = (id: string) => backup.db.select().from(s.healthRecords).where(eq(s.healthRecords.playerId, id));

beforeAll(async () => {
  const admin = createDb(url("postgres"));
  for (const n of [OLD, BACKUP]) await admin.pool.query(`drop database if exists ${n} with (force)`);
  await admin.pool.query(`create database ${OLD}`);
  await runMigrations(url(OLD));
  old = createDb(url(OLD));
  ids = await seedDummy(old.db);
  for (const n of ["Anna", "Ben", "Carla", "David", "Emil", "Finn"]) pid[n] = (await old.db.select().from(s.players).where(and(eq(s.players.firstName, n), eq(s.players.clubId, ids.clubId))))[0]!.id;
  const [a, b, c, f] = await old.db.insert(s.users).values([
    { name: "Eva Eltern", email: "eva@dummy.test", emailVerified: true }, { name: "Udo Eltern", email: "udo@dummy.test", emailVerified: true },
    { name: "Ohne Verein", email: "ohne@dummy.test", emailVerified: true }, { name: "Finn", email: "finn@dummy.test", emailVerified: true },
  ]).returning();
  parent = a!.id; parent2 = b!.id; loner = c!.id;
  const from = new Date("2026-01-01T00:00:00Z");
  for (const n of ["Carla", "David"]) for (const u of [parent, parent2]) await old.db.insert(s.parentPlayerLinks).values({ clubId: ids.clubId, playerId: pid[n]!, parentUserId: u, validFrom: from } as any);
  const give = async (key: string, playerId: string, user: string, purpose: string) => {
    consent[key] = (await old.db.insert(s.consents).values({ playerId, guardianUserId: user, purpose, textVersion: 1, grantedAt: from }).returning())[0]!.id;
  };
  await give("carla", pid.Carla!, parent, "health");
  await give("david1", pid.David!, parent, "health");
  await give("david2", pid.David!, parent2, "health");
  await give("orga", pid.Emil!, parent, "teamorga");
  const rec = async (playerId: string) => (await old.db.insert(s.healthRecords).values({ clubId: ids.clubId, playerId, kind: "injury", title: "Knie", occurredOn: "2026-11-01" }).returning())[0]!.id;
  await rec(pid.Carla!);
  // Finn (15, eigenes Konto): er und ein Elternteil haben zugestimmt. Das Elternteil widerruft und löscht danach sein Konto.
  await old.db.update(s.players).set({ userId: f!.id, birthDate: "2011-05-01" }).where(eq(s.players.id, pid.Finn!));
  await old.db.insert(s.parentPlayerLinks).values({ clubId: ids.clubId, playerId: pid.Finn!, parentUserId: parent, validFrom: from } as any);
  await give("finn", pid.Finn!, parent, "health"); await give("finnSelf", pid.Finn!, f!.id, "health");
  await rec(pid.Finn!);
  const assess = async (goals: string) => (await old.db.insert(s.assessments).values({ clubId: ids.clubId, playerId: pid.David!, teamId: ids.u11, heldOn: "2026-11-01", goals }).returning())[0]!.id;
  assessmentGone = await assess("weg"); assessmentKept = await assess("bleibt");
  const honour = async (title: string) => (await old.db.insert(s.careerEntries).values({ playerId: pid.David!, kind: "honour", title, enteredBy: "family" }).returning())[0]!.id;
  entryGone = await honour("weg"); entryKept = await honour("bleibt");
  const section = async (club: string) => (await old.db.insert(s.careerSections).values({
    clubId: ids.clubId, playerId: pid.David!, sectionId: club, clubName: club, updatedOnSource: from,
    content: { id: crypto.randomUUID(), club, updatedAt: from.toISOString(), stations: [], metrics: {}, seasonStats: [], tests: [], honours: [] },
  }).returning())[0]!.id;
  sectionGone = await section("weg"); sectionKept = await section("bleibt");
  recordGone = await rec(pid.David!); recordKept = await rec(pid.David!);
  await old.db.insert(s.sessions).values({ userId: parent2, token: "alt", expiresAt: new Date("2030-01-01") });
  await old.db.insert(s.verifications).values({ identifier: "reset-password:alt", value: parent2, expiresAt: new Date("2030-01-01") });
  await old.db.insert(s.notifications).values({ clubId: ids.clubId, userId: parent2, kind: "event_created", payload: {} });
  // #446: Gustav hat eine ältere Version vor der Sicherung anonymisiert, die Notiz am entschiedenen Antrag blieb stehen. Emil ist aktiv.
  const [gustav] = await old.db.insert(s.players).values({ clubId: ids.clubId, firstName: "Gelöscht", lastName: "", birthDate: "2014-01-01", anonymizedAt: from }).returning();
  pid.Gustav = gustav!.id;
  for (const n of ["Gustav", "Emil"]) await old.db.insert(s.transferRequests).values({ playerId: pid[n]!, fromTeamId: ids.u11, toTeamId: ids.u13, requestedBy: parent2, status: "approved", decidedAt: from, note: `${n} wechselt` });
  // #456: Von Gustav blieb auch die E-Mail der früheren Einladung zum eigenen Konto im Protokoll.
  for (const n of ["Gustav", "Emil"]) await old.db.insert(s.auditLog).values({ clubId: ids.clubId, action: "user:invite", subject: { email: `${n.toLowerCase()}@dummy.test`, playerSelfId: pid[n] }, at: from });
  await old.pool.end();
  await admin.pool.query(`create database ${BACKUP} template ${OLD}`); // die „Sicherung“
  await admin.pool.end();
  old = createDb(url(OLD)); backup = createDb(url(BACKUP));

  // Seit der Sicherung: Anna einzeln, Ben per Massenaktion gelöscht, Konto gelöscht, Widerrufe, Eintrag gelöscht. Emils Antrag abgelehnt.
  const audit = (action: string, subject: object, actorId: string | null = null) => old.db.insert(s.auditLog).values({ clubId: ids.clubId, actorId, action, subject, at });
  await old.db.transaction(async (tx) => { await anonymizePlayer(tx, pid.Anna!, null, at); await anonymizePlayer(tx, pid.Ben!, null, at); });
  await audit("privacy:erase", { playerId: pid.Anna });
  await audit("privacy:erase", { op: "bulk", players: [pid.Ben] });
  await audit("privacy:erase", { playerId: pid.Emil, op: "decline" });
  await old.db.update(s.consents).set({ revokedAt: at }).where(inArray(s.consents.id, [consent.carla!, consent.david1!, consent.orga!, consent.finn!]));
  await old.db.delete(s.healthRecords).where(eq(s.healthRecords.id, recordGone));
  await audit("health:record", { playerId: pid.David, op: "delete", recordId: recordGone });
  await audit("health:record", { playerId: pid.David, op: "status", status: "out" });
  await old.db.delete(s.assessments).where(eq(s.assessments.id, assessmentGone));
  await audit("assessment:manage", { playerId: pid.David, op: "assessment:delete", assessmentId: assessmentGone });
  await audit("assessment:manage", { playerId: pid.David, op: "assessment:update", assessmentId: assessmentKept, shared: true });
  await old.db.delete(s.careerEntries).where(eq(s.careerEntries.id, entryGone));
  await audit("career:edit", { playerId: pid.David, op: "entry:remove", entryId: entryGone });
  await audit("career:edit", { playerId: pid.David, op: "entry:add", kind: "honour" });
  await old.db.delete(s.careerSections).where(eq(s.careerSections.id, sectionGone));
  await audit("career:edit", { playerId: pid.David, op: "section:remove", careerSectionId: sectionGone });
  await audit("career:edit", { playerId: pid.David, op: "import", confirmed: [] });
  // Ein Konto ohne Verein hinterlässt keine Zeile im Audit-Log.
  await old.db.transaction(async (tx) => { await anonymizeAccount(tx, parent, new Date(at.getTime() + 60_000)); await anonymizeAccount(tx, loner, at); });
  // Löschende Person ist erst nach der Sicherung dazugekommen: der Verweis fehlt dort.
  const [neu] = await old.db.insert(s.users).values({ name: "Neu", email: "neu@dummy.test", emailVerified: true }).returning();
  await audit("account:delete", { userId: parent }, neu!.id);
});

describe("Löschungen überstehen eine Wiederherstellung", () => {
  it("Liste enthält nur IDs und Zeitpunkte, keine abgelehnten Anträge und keine Werte", async () => {
    const list = await exportList();
    const of = (type: string) => parseErasures(list).filter((e) => e.type === type).map((e) => e.id).sort();
    expect(of("audit")).toHaveLength(7);
    expect(of("player")).toEqual([pid.Anna, pid.Ben, pid.Gustav].sort());
    expect(of("account")).toEqual([parent, loner].sort());
    expect(of("consent")).toEqual([consent.carla, consent.david1, consent.orga, consent.finn].sort());
    expect(list).not.toMatch(/decline|status|Anna|dummy\.test|Knie/);
  });

  it("holt alles nach, mit ursprünglichem Zeitpunkt, und ändert beim zweiten Lauf nichts mehr", async () => {
    const list = await exportList();
    // Zwei Listen (abgebrochener Versuch plus neuer) werden aneinandergehängt.
    expect(await applyErasures(backup.db, `${list}\n${list}\n`)).toEqual({ players: 2, accounts: 2, consents: 4, healthRecords: 1, assessments: 1, careerEntries: 1, careerSections: 1, addressEntries: 0, transferNotes: 1, invitationNames: 1, applications: 0 });
    for (const n of ["Anna", "Ben"]) expect(await player(backup.db, pid[n]!)).toMatchObject({ firstName: "Gelöscht", anonymizedAt: at });
    expect((await player(backup.db, pid.Emil!)).firstName).toBe("Emil");
    expect((await backup.db.select().from(s.users).where(eq(s.users.id, parent)))[0]).toMatchObject({ name: "Gelöschtes Konto", email: `deleted+${parent}@invalid` });
    expect((await backup.db.select().from(s.users).where(eq(s.users.id, loner)))[0]!.name).toBe("Gelöschtes Konto");
    // Finn: der Widerruf wirkt wie damals, obwohl das Konto des Elternteils danach gelöscht wurde.
    expect(await healthOf(pid.Finn!)).toEqual([]);
    // Carla: einzige Einwilligung widerrufen, Einträge weg. David: der andere Elternteil stimmt weiter zu, nur der gelöschte Eintrag fehlt.
    expect(await healthOf(pid.Carla!)).toEqual([]);
    expect((await healthOf(pid.David!)).map((r) => r.id)).toEqual([recordKept]);
    expect((await backup.db.select().from(s.assessments).where(eq(s.assessments.playerId, pid.David!))).map((x) => x.id)).toEqual([assessmentKept]);
    expect((await backup.db.select().from(s.careerEntries).where(eq(s.careerEntries.playerId, pid.David!))).map((x) => x.id)).toEqual([entryKept]);
    expect((await backup.db.select().from(s.careerSections).where(eq(s.careerSections.playerId, pid.David!))).map((x) => x.id)).toEqual([sectionKept]);
    const cs = await backup.db.select().from(s.consents).where(inArray(s.consents.id, Object.values(consent)));
    expect(cs.find((c) => c.id === consent.carla)!.revokedAt).toEqual(at);
    expect(cs.find((c) => c.id === consent.orga)!.revokedAt).toEqual(at);
    expect(cs.find((c) => c.id === consent.david2)!.revokedAt).toBeNull();
    const proofs = await backup.db.select().from(s.auditLog).where(inArray(s.auditLog.action, ["privacy:erase", "account:delete", "health:record", "assessment:manage", "career:edit"]));
    expect(proofs).toHaveLength(7);
    expect(proofs.every((p) => p.at.getTime() === at.getTime())).toBe(true);
    expect(proofs.find((p) => p.action === "account:delete")!.actorId).toBeNull();
    expect(await applyErasures(backup.db, list)).toEqual({ players: 0, accounts: 0, consents: 0, healthRecords: 0, assessments: 0, careerEntries: 0, careerSections: 0, addressEntries: 0, transferNotes: 0, invitationNames: 0, applications: 0 });
  });

  it("#446: Notiz eines schon in der Sicherung anonymisierten Athleten ist vor dem Start der App weg, mit und ohne Löschliste", async () => {
    const notes = async () => Object.fromEntries((await backup.db.select().from(s.transferRequests).where(inArray(s.transferRequests.playerId, [pid.Gustav!, pid.Emil!]))).map((r) => [r.playerId, [r.status, r.note]]));
    const clean = { [pid.Gustav!]: ["approved", null], [pid.Emil!]: ["approved", "Emil wechselt"] };
    expect(await notes()).toEqual(clean);
    await backup.db.update(s.transferRequests).set({ note: "Gustav wechselt" }).where(eq(s.transferRequests.playerId, pid.Gustav!));
    const lines: string[] = [];
    expect(await main(null, { DATABASE_URL: url(BACKUP) }, (l) => lines.push(l))).toBe(0);
    expect(await notes()).toEqual(clean);
    expect(lines.join()).toContain("1 Notiz"); expect(lines.join()).not.toContain("Gustav");
  });

  it("#456: Einladung eines schon in der Sicherung anonymisierten Athleten nennt vor dem Start der App keine E-Mail mehr, mit und ohne Löschliste", async () => {
    const invites = () => backup.db.select().from(s.auditLog).where(and(eq(s.auditLog.action, "user:invite"), inArray(sql`${s.auditLog.subject}->>'playerSelfId'`, [pid.Gustav!, pid.Emil!])));
    const of = async (n: string) => (await invites()).find((r) => (r.subject as { playerSelfId: string }).playerSelfId === pid[n])!;
    expect((await of("Gustav")).subject).toEqual({ playerSelfId: pid.Gustav });
    expect((await of("Emil")).subject).toEqual({ email: "emil@dummy.test", playerSelfId: pid.Emil });
    const at = (await of("Gustav")).at;
    await backup.db.update(s.auditLog).set({ subject: { email: "gustav@dummy.test", name: "Gustav Alt", playerSelfId: pid.Gustav } }).where(eq(s.auditLog.id, (await of("Gustav")).id));
    const lines: string[] = [];
    expect(await main(null, { DATABASE_URL: url(BACKUP) }, (l) => lines.push(l))).toBe(0);
    expect(await of("Gustav")).toMatchObject({ at, subject: { playerSelfId: pid.Gustav } });
    expect((await of("Gustav")).subject).not.toHaveProperty("email");
    expect((await of("Emil")).subject).toHaveProperty("email");
    expect(lines.join()).toContain("1 Einladung"); expect(lines.join()).not.toMatch(/gustav/i);
  });

  it("alte Anmeldungen, Links und offene Mails leben nicht wieder auf", async () => {
    expect(await backup.db.select().from(s.sessions)).toEqual([]);
    expect(await backup.db.select().from(s.verifications)).toEqual([]);
    expect(await backup.db.select().from(s.notifications).where(eq(s.notifications.status, "pending"))).toEqual([]);
  });

  it("abgeschnittene, leere oder ungültige Liste bricht ab, ohne etwas zu ändern", async () => {
    const list = await exportList();
    for (const bad of ["", list.split("\n").slice(0, -1).join("\n"), `${list}\n{"type":"begin"}`, `{"type":"begin"}\n{"type":"audit"}\n{"type":"end"}`, "kein json"]) {
      expect(() => parseErasures(bad)).toThrow(ErasureListError);
    }
    const lines: string[] = [];
    expect(await main("", { DATABASE_URL: url(BACKUP) }, (l) => lines.push(l))).toBe(1);
    expect(lines.join()).toMatch(/unvollständig/);
  });

  it("ohne Löschliste: Anmeldungen, Passwort-Links und wartende Mails der Sicherung gelten trotzdem nicht mehr", async () => {
    const [u] = await backup.db.select().from(s.users).limit(1);
    const expiresAt = new Date(Date.now() + 86_400_000);
    await backup.db.insert(s.sessions).values({ userId: u!.id, token: "alt", expiresAt });
    await backup.db.insert(s.verifications).values({ identifier: "reset-password:alt", value: u!.id, expiresAt });
    expect(await main(null, { DATABASE_URL: url(BACKUP) }, () => {})).toBe(0);
    expect(await backup.db.select().from(s.sessions)).toEqual([]);
    expect(await backup.db.select().from(s.verifications)).toEqual([]);
  });
});
