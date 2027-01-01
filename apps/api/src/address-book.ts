import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { ADDRESS_RETENTION_DAYS, can, type Action, type ActorContext } from "@openhockey/shared";
import { clubToday, hasPurpose, isMinor, schema as s, type Db, type Tx } from "@openhockey/db";

/** M27: gemeinsame Regeln des Adressbuchs für Schnittstelle, Suche, Auskunft, Löschlauf und Anonymisieren. */
const may = (a: ActorContext, action: Action) => can(a, action, { type: "club", clubId: a.clubId }, new Date());
/** Sieht die Person das Adressbuch? Pflegen schließt Sehen ein. */
export const seesMembers = (a: ActorContext) => a.modules.has("members") && (may(a, "member:view") || may(a, "member:manage"));
export const managesMembers = (a: ActorContext) => may(a, "member:manage");

/** Letzter Tag, an dem der Eintrag noch da ist, oder `null`, solange er einen Zweck hat. */
export const deletesOn = (inactiveSince: string | null) =>
  inactiveSince && new Date(Date.parse(inactiveSince) + (ADDRESS_RETENTION_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);

const HIDDEN = "hinterlegt, Auskunft über den Verein";

/**
 * Auskunft (Art. 15 DSGVO) zu Adresseinträgen einer Person. Andere Personen stehen nur mit Namen darin. `forParent` (F12): Ein Elternteil lädt
 * sie für das Kind. Ist die Anschrift verborgen oder haben die Sorgeberechtigten nicht alle dieselbe, steht statt Anschrift und Kontakt
 * ein Hinweis: Sonst verriete die Auskunft den Umzug eines getrennten Elternteils.
 */
export async function addressEntryExport(q: Db | Tx, where: SQL, forParent = false) {
  const rows = await q.select({ e: s.addressEntries, club: s.clubs.name, name: s.addressEntryPeople.name, birthDate: s.addressEntryPeople.birthDate, family: s.families.name })
    .from(s.addressEntries).innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, s.addressEntries.id)).innerJoin(s.clubs, eq(s.clubs.id, s.addressEntries.clubId))
    .leftJoin(s.families, eq(s.families.id, s.addressEntries.familyId)).where(where);
  const out = [];
  for (const { e, club, name, birthDate, family } of rows) {
    const memberships = await q.select({ type: s.membershipTypes.name, from: s.clubMemberships.validFrom, to: s.clubMemberships.validTo }).from(s.clubMemberships)
      .innerJoin(s.membershipTypes, eq(s.membershipTypes.id, s.clubMemberships.typeId)).where(eq(s.clubMemberships.entryId, e.id)).orderBy(s.clubMemberships.validFrom);
    const areas = await q.select({ area: s.areas.name, from: s.membershipAreas.validFrom, to: s.membershipAreas.validTo }).from(s.membershipAreas)
      .innerJoin(s.areas, eq(s.areas.id, s.membershipAreas.areaId)).where(eq(s.membershipAreas.entryId, e.id)).orderBy(s.membershipAreas.validFrom);
    const labels = await q.select({ label: s.addressLabels.name, until: s.entryLabels.until }).from(s.entryLabels)
      .innerJoin(s.addressLabels, eq(s.addressLabels.id, s.entryLabels.labelId)).where(eq(s.entryLabels.entryId, e.id));
    const g = s.addressEntries;
    const guardians = await q.select({ name: s.addressEntryPeople.name, home: sql<string>`lower(concat_ws('|', ${g.street}, ${g.postalCode}, ${g.city}, ${g.country}))` }).from(s.entryGuardians)
      .innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, s.entryGuardians.guardianEntryId)).innerJoin(g, eq(g.id, s.entryGuardians.guardianEntryId)).where(eq(s.entryGuardians.childEntryId, e.id));
    const guardianOf = await q.select({ name: s.addressEntryPeople.name }).from(s.entryGuardians)
      .innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, s.entryGuardians.childEntryId)).where(eq(s.entryGuardians.guardianEntryId, e.id));
    const keys = Object.keys(e.extra);
    const fields = keys.length ? await q.select({ id: s.entryFields.id, name: s.entryFields.name }).from(s.entryFields).where(and(eq(s.entryFields.clubId, e.clubId), inArray(s.entryFields.id, keys))) : [];
    const auditEvents = await q.select({ action: s.auditLog.action, at: s.auditLog.at }).from(s.auditLog)
      .where(and(eq(s.auditLog.clubId, e.clubId), sql`${s.auditLog.subject}->>'addressEntryId' = ${e.id}`)).orderBy(s.auditLog.at);
    const hidden = forParent && (e.hideAddress || new Set(guardians.map((x) => x.home)).size > 1);
    const contact = { street: e.street, postalCode: e.postalCode, city: e.city, country: e.country, email: e.email, phone: e.phone };
    out.push({
      club, name, birthDate, gender: e.gender, ...(hidden ? { address: HIDDEN } : contact), memberNumber: e.memberNumber,
      family, addressHidden: e.hideAddress, memberships, areas, labels, guardians: guardians.map((x) => x.name), guardianOf: guardianOf.map((x) => x.name),
      fields: fields.map((f) => ({ name: f.name, value: e.extra[f.id] })), inactiveSince: e.inactiveSince, deletesOn: deletesOn(e.inactiveSince), createdAt: e.createdAt, updatedAt: e.updatedAt, auditEvents,
    });
  }
  return out;
}

/**
 * Beim Anonymisieren eines Spielers: `keep` schreibt Name und Geburtsdatum an den Eintrag und löst die Verknüpfung (Mitgliedschaft bleibt),
 * sonst geht der Eintrag mit. Ergebnis für den Nachweis, `null` ohne Eintrag. Läuft vor dem Überschreiben des Spielers.
 */
export async function releaseEntryOfPlayer(tx: Tx, p: { id: string; firstName: string; lastName: string; birthDate: string }, keep: (entryId: string) => boolean): Promise<{ keptEntryId: string } | { addressEntryId: string } | null> {
  const [e] = await tx.select({ id: s.addressEntries.id }).from(s.addressEntries).where(eq(s.addressEntries.playerId, p.id)).for("update");
  if (!e) return null;
  if (!keep(e.id)) {
    await tx.delete(s.addressEntries).where(eq(s.addressEntries.id, e.id));
    return { addressEntryId: e.id };
  }
  await tx.update(s.addressEntries).set({ playerId: null, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate }).where(eq(s.addressEntries.id, e.id));
  return { keptEntryId: e.id };
}

/**
 * Löschlauf des Adressbuchs (Plan Abschnitt 6), unabhängig davon, ob das Modul an ist. Die Frist beginnt an dem Tag, an dem der Lauf das Ende
 * des Zwecks feststellt, nie an einem alten Datum: Sonst verschwände ein früheres Mitglied sofort, sobald sein Kennzeichen „Sponsor“ entfällt.
 */
export async function runAddressRetention(db: Db, now: Date): Promise<{ addressEntries: number; guardianLinks: number }> {
  const e = s.addressEntries;
  const today = clubToday(e.clubId, now);
  // Gesetzliche Vertretung endet am 18. Geburtstag.
  const guardianLinks = await db.delete(s.entryGuardians).where(sql`exists (select 1 from address_entry_people c where c.id = ${s.entryGuardians.childEntryId}
    and not ${isMinor(sql`c.birth_date`, clubToday(s.entryGuardians.clubId, now))})`).returning({ id: s.entryGuardians.childEntryId });
  await db.update(e).set({ inactiveSince: null }).where(and(sql`${e.inactiveSince} is not null`, hasPurpose(e.id, today)));
  await db.update(e).set({ inactiveSince: today }).where(and(sql`${e.inactiveSince} is null`, sql`not ${hasPurpose(e.id, today)}`));
  // Felder „mit dem Austritt löschen“, auch wenn sie jemand danach noch einmal ausfüllt.
  const exit = sql`(select coalesce(array_agg(f.id::text), '{}') from entry_fields f where f.club_id = ${e.clubId} and f.delete_at_exit)`;
  await db.update(e).set({ extra: sql`${e.extra} - ${exit}` }).where(and(sql`${e.inactiveSince} is not null`, sql`${e.extra} ?| ${exit}`));
  const due = await db.select({ id: e.id }).from(e).where(sql`${e.inactiveSince} < ${today} - ${ADDRESS_RETENTION_DAYS}::int`);
  let addressEntries = 0;
  for (const { id } of due) addressEntries += await db.transaction(async (tx) => {
    // Erst sperren, dann prüfen: Eine gerade eingetragene Mitgliedschaft wartet auf diese Sperre oder ist hier schon sichtbar.
    const [row] = await tx.select({ clubId: e.clubId }).from(e).where(eq(e.id, id)).for("update");
    if (!row) return 0;
    return (await tx.delete(e).where(and(eq(e.id, id), sql`${e.inactiveSince} < ${today} - ${ADDRESS_RETENTION_DAYS}::int`, sql`not ${hasPurpose(e.id, today)}`)).returning({ id: e.id })).length;
  });
  await db.delete(s.families).where(sql`not exists (select 1 from address_entries x where x.family_id = ${s.families.id})`);
  return { addressEntries, guardianLinks: guardianLinks.length };
}
