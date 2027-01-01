import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { can, entryFieldValue, type ActorContext } from "@openhockey/shared";
import { isMinor, schema as s, type Db, type Tx } from "@openhockey/db";
import { invalidInput, pgCode } from "./http";

/** M27: Bausteine zum Schreiben im Adressbuch, immer in der Transaktion des Aufrufers. Formular, Import, Sammeländerung und Zusammenführen nutzen dieselben. */
type Entry = typeof s.addressEntries.$inferSelect;
type Extra = Record<string, string | number | boolean | null>;
const e = s.addressEntries, v = s.addressEntryPeople;
export const NO_PURPOSE = "Wofür ist die Adresse gespeichert? Bitte Mitgliedschaft, Kennzeichen oder Kind angeben.";

/** Spieler verknüpfen oder deren Namen ändern: Der Kader gehört nicht zum Adressbuch. */
export function mayPlayers(a: ActorContext) { return can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date()); }

/** Eintrag des Vereins; mit `lock` in der Transaktion gesperrt, damit Prüfung und Änderung zusammenpassen. */
export async function entryRow(q: Db | Tx, a: ActorContext, id: string, lock = false): Promise<Entry> {
  const query = q.select().from(e).where(and(eq(e.id, id), eq(e.clubId, a.clubId)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new NotFoundException();
  return row;
}

export function dbError(err: unknown): never {
  const code = pgCode(err);
  if (code === "23P01") throw new ConflictException("Die Zeiträume überschneiden sich. Bitte zuerst den laufenden Zeitraum beenden.");
  if (code === "23514") throw invalidInput("Das Ende liegt vor dem Beginn");
  if (code === "23505") {
    const c = (err as { constraint?: string; cause?: { constraint?: string } });
    const name = c.constraint ?? c.cause?.constraint ?? "";
    if (name.includes("number")) throw new ConflictException("Diese Mitgliedsnummer ist schon vergeben");
    if (name.includes("player")) throw new ConflictException("Für diesen Athleten gibt es schon einen Eintrag");
    throw new ConflictException("Einen Athleten mit gleichem Namen und Geburtsdatum gibt es schon");
  }
  throw err;
}

export async function assertPlayer(tx: Tx, a: ActorContext, playerId: string) {
  if (!mayPlayers(a)) throw new ForbiddenException();
  const [p] = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt))).for("share");
  if (!p) throw new NotFoundException();
}

/**
 * Name oder Geburtsdatum ändern. Ergebnis: was am Eintrag zu setzen ist. F1: Bei einem verknüpften Spieler ist er die Quelle; ohne `player:manage`
 * ließen sich hier sonst Altersklassen und Einwilligungsgrenzen verschieben.
 */
export async function writePerson(tx: Tx, a: ActorContext, x: Entry, person: { firstName?: string; lastName?: string; birthDate?: string | null }) {
  if (!x.playerId) return person;
  if (!mayPlayers(a)) throw new ForbiddenException();
  const { birthDate: born, ...names } = person;
  if (born === null) throw invalidInput("Ein Athlet braucht ein Geburtsdatum");
  await tx.update(s.players).set({ ...names, ...(born ? { birthDate: born } : {}) }).where(eq(s.players.id, x.playerId)).catch((err) => dbError(err));
  await tx.insert(s.auditLog).values({ clubId: a.clubId, actorId: a.userId, action: "player:manage", subject: { op: "update", playerId: x.playerId, fields: Object.keys(person) } });
  return {};
}

/** Endet mit `day` die letzte Mitgliedschaft, enden auch laufende Abteilungen an diesem Tag; spätere fallen weg. */
export async function endAreas(tx: Tx, entryId: string, day: string) {
  const m = s.clubMemberships, x = s.membershipAreas;
  const [later] = await tx.select({ id: m.id }).from(m).where(and(eq(m.entryId, entryId), or(isNull(m.validTo), sql`${m.validTo} > ${day}`))).limit(1);
  if (later) return;
  await tx.delete(x).where(and(eq(x.entryId, entryId), sql`${x.validFrom} > ${day}`));
  await tx.update(x).set({ validTo: day }).where(and(eq(x.entryId, entryId), or(isNull(x.validTo), sql`${x.validTo} > ${day}`)));
}

/** Eine archivierte Mitgliedsart bleibt an vorhandenen Zeiträumen, neue bekommen sie nicht mehr. */
export async function assertType(tx: Tx, a: ActorContext, typeId: string, currentMembership?: string) {
  const [t] = await tx.select().from(s.membershipTypes).where(and(eq(s.membershipTypes.id, typeId), eq(s.membershipTypes.clubId, a.clubId)));
  if (!t) throw new NotFoundException();
  if (!t.archivedAt) return;
  const [has] = currentMembership ? await tx.select({ typeId: s.clubMemberships.typeId }).from(s.clubMemberships).where(eq(s.clubMemberships.id, currentMembership)) : [];
  if (has?.typeId !== typeId) throw invalidInput("Diese Mitgliedsart ist archiviert");
}

export async function insertMembership(tx: Tx, a: ActorContext, entryId: string, input: { typeId: string; validFrom: string; validTo?: string | null }) {
  await assertType(tx, a, input.typeId);
  const [m] = await tx.insert(s.clubMemberships).values({ clubId: a.clubId, entryId, ...input }).returning({ id: s.clubMemberships.id }).catch((err) => dbError(err));
  const [x] = await tx.select({ memberNumber: e.memberNumber }).from(e).where(eq(e.id, entryId));
  if (!x!.memberNumber) await assignNumber(tx, a, entryId);
  return m!;
}

/** Nächste freie Nummer unter Zeilensperre; Nummern aus der alten Kartei werden übersprungen. */
export async function assignNumber(tx: Tx, a: ActorContext, entryId: string) {
  await tx.insert(s.memberSettings).values({ clubId: a.clubId }).onConflictDoNothing();
  const [set] = await tx.select().from(s.memberSettings).where(eq(s.memberSettings.clubId, a.clubId)).for("update");
  let n = set!.nextNumber;
  const taken = async (x: number) => (await tx.select({ id: e.id }).from(e).where(and(eq(e.clubId, a.clubId), eq(e.memberNumber, String(x))))).length > 0;
  while (await taken(n)) n++;
  await tx.update(e).set({ memberNumber: String(n) }).where(eq(e.id, entryId)).catch((err) => dbError(err));
  await tx.update(s.memberSettings).set({ nextNumber: n + 1 }).where(eq(s.memberSettings.clubId, a.clubId));
}

export async function insertArea(tx: Tx, a: ActorContext, entryId: string, input: { areaId: string; validFrom: string; validTo?: string | null }) {
  const [area] = await tx.select({ archivedAt: s.areas.archivedAt }).from(s.areas).where(and(eq(s.areas.id, input.areaId), eq(s.areas.clubId, a.clubId)));
  if (!area) throw new NotFoundException();
  if (area.archivedAt) throw invalidInput("Diese Abteilung ist archiviert");
  const [row] = await tx.insert(s.membershipAreas).values({ clubId: a.clubId, entryId, ...input }).returning({ id: s.membershipAreas.id }).catch((err) => dbError(err));
  return row!;
}

export async function setLabels(tx: Tx, a: ActorContext, entryId: string, labels: { labelId: string; until: string | null }[]) {
  const known = labels.length ? await tx.select({ id: s.addressLabels.id, archivedAt: s.addressLabels.archivedAt }).from(s.addressLabels)
    .where(and(eq(s.addressLabels.clubId, a.clubId), inArray(s.addressLabels.id, labels.map((l) => l.labelId)))) : [];
  if (known.length !== labels.length) throw new NotFoundException();
  const before = new Set((await tx.select({ id: s.entryLabels.labelId }).from(s.entryLabels).where(eq(s.entryLabels.entryId, entryId))).map((l) => l.id));
  if (known.some((l) => l.archivedAt && !before.has(l.id))) throw invalidInput("Dieses Kennzeichen ist archiviert");
  await tx.delete(s.entryLabels).where(eq(s.entryLabels.entryId, entryId));
  if (labels.length) await tx.insert(s.entryLabels).values(labels.map((l) => ({ clubId: a.clubId, entryId, ...l })));
}

/** Eigene Felder gegen den Katalog prüfen. `null` entfernt einen Wert. */
export async function extraFor(tx: Tx, a: ActorContext, extra: Extra) {
  const ids = Object.keys(extra);
  const fields = ids.length ? await tx.select().from(s.entryFields).where(and(eq(s.entryFields.clubId, a.clubId), inArray(s.entryFields.id, ids))) : [];
  const set: Record<string, string | number | boolean> = {}, remove: string[] = [];
  for (const [id, raw] of Object.entries(extra)) {
    const f = fields.find((x) => x.id === id);
    if (!f) throw new NotFoundException();
    if (raw === null || raw === "") { remove.push(id); continue; }
    const value = entryFieldValue(f, raw);
    if (value === undefined) throw invalidInput(`${f.name}: Ungültiger Wert`);
    set[id] = value;
  }
  return { set, remove };
}

/** Nimmt den Eintrag in die Familie von `withId` auf; gibt es noch keine, entsteht sie mit deren Nachnamen. */
export async function joinFamily(tx: Tx, a: ActorContext, id: string, withId: string) {
  if (withId === id) throw invalidInput("Bitte eine andere Person wählen");
  const other = await entryRow(tx, a, withId, true);
  if (other.kind !== "person") throw invalidInput("Diese Angabe gibt es nur bei Personen");
  const before = (await entryRow(tx, a, id)).familyId;
  let familyId = other.familyId;
  if (!familyId) {
    const [p] = await tx.select({ lastName: v.lastName }).from(v).where(eq(v.id, withId));
    [{ id: familyId }] = await tx.insert(s.families).values({ clubId: a.clubId, name: p!.lastName! }).returning({ id: s.families.id }) as [{ id: string }];
    await tx.update(e).set({ familyId }).where(eq(e.id, withId));
  }
  if (before === familyId) return;
  await tx.update(e).set({ familyId }).where(eq(e.id, id));
  await dropSmallFamily(tx, before);
}

export async function leaveFamily(tx: Tx, id: string, familyId: string | null) {
  await tx.update(e).set({ familyId: null }).where(eq(e.id, id));
  await dropSmallFamily(tx, familyId);
}

/** Eine Familie mit höchstens einer Person ist keine mehr. */
export async function dropSmallFamily(tx: Tx, familyId: string | null) {
  if (!familyId) return;
  const left = await tx.select({ id: e.id }).from(e).where(eq(e.familyId, familyId)).limit(2);
  if (left.length < 2) await tx.delete(s.families).where(eq(s.families.id, familyId));
}

export async function addGuardian(tx: Tx, a: ActorContext, childId: string, guardianId: string, today: string) {
  if (childId === guardianId) throw invalidInput("Bitte eine andere Person wählen");
  for (const id of [childId, guardianId]) if ((await entryRow(tx, a, id)).kind !== "person") throw invalidInput("Diese Angabe gibt es nur bei Personen");
  await tx.insert(s.entryGuardians).values({ clubId: a.clubId, childEntryId: childId, guardianEntryId: guardianId }).onConflictDoNothing();
  await assertChild(tx, childId, today);
}

/** Sorgeberechtigte gibt es nur bei Personen unter 18 mit Geburtsdatum; sonst wüsste der Löschlauf nicht, wann die Verknüpfung endet. */
export async function assertChild(tx: Tx, childId: string, today: string) {
  const [x] = await tx.select({ minor: sql<boolean | null>`${isMinor(v.birthDate, today)}` }).from(v)
    .where(and(eq(v.id, childId), sql`exists (select 1 from entry_guardians g where g.child_entry_id = ${v.id})`));
  if (x && x.minor !== true) throw invalidInput("Sorgeberechtigte gibt es nur bei Personen unter 18 mit Geburtsdatum");
}
