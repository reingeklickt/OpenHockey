import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { ADDRESS_RETENTION_DAYS, can, type Action, type ActorContext, type AddressFilter } from "@openhockey/shared";
import { clubToday, hasPurpose, isMinor, personInClub, schema as s, type Db, type Tx } from "@openhockey/db";
import { removeFromClub } from "./club-leave";
import { financeExport } from "./finance-retention";
import { releaseEntryInvitations, requestsOf, seesContact } from "./member-access";
import { likePattern, nameMatches } from "./person-list";

/** M27: gemeinsame Regeln des Adressbuchs für Schnittstelle, Suche, Auskunft, Löschlauf und Anonymisieren. */
const may = (a: ActorContext, action: Action) => can(a, action, { type: "club", clubId: a.clubId }, new Date());
/** Sieht die Person das Adressbuch? Pflegen schließt Sehen ein. */
export const seesMembers = (a: ActorContext) => a.modules.has("members") && (may(a, "member:view") || may(a, "member:manage"));
export const managesMembers = (a: ActorContext) => may(a, "member:manage");
/** Herunterladen ist ein eigenes Recht, aber nie ohne das Recht, die Liste zu sehen. */
export const exportsMembers = (a: ActorContext) => seesMembers(a) && may(a, "member:export");

/** Bedingung zu einem Filter der Liste (über `address_entries` und `address_entry_people`). `today`: Tag in der Zeitzone des Vereins. */
export function addressWhere(clubId: string, f: AddressFilter, today: string): SQL {
  const e = s.addressEntries;
  const membership = (cond: SQL) => sql`exists (select 1 from club_memberships m where m.entry_id = ${e.id} and ${cond})`;
  const running = sql`m.valid_from <= ${today} and (m.valid_to is null or m.valid_to >= ${today})`;
  const open = sql`(m.valid_to is null or m.valid_to >= ${today})`;
  const status: Record<AddressFilter["status"], SQL | undefined> = {
    members: membership(running),
    future: sql`${membership(sql`m.valid_from > ${today}`)} and not ${membership(running)}`,
    former: sql`${membership(sql`true`)} and not ${membership(open)}`,
    others: sql`not ${membership(sql`true`)}`,
    all: undefined,
  };
  return and(eq(e.clubId, clubId), status[f.status],
    f.typeId ? membership(sql`m.type_id = ${f.typeId} and ${f.status === "members" ? running : sql`true`}`) : undefined,
    f.areaId ? sql`exists (select 1 from membership_areas x where x.entry_id = ${e.id} and x.area_id = ${f.areaId} and (x.valid_to is null or x.valid_to >= ${today}))` : undefined,
    f.labelId ? sql`exists (select 1 from entry_labels x where x.entry_id = ${e.id} and x.label_id = ${f.labelId} and (x.until is null or x.until >= ${today}))` : undefined,
    f.q ? or(nameMatches(s.addressEntryPeople.name, f.q), sql`lower(${e.email}) like ${likePattern(f.q)} escape '\\'`, sql`lower(${e.city}) like ${likePattern(f.q)} escape '\\'`, eq(e.memberNumber, f.q)) : undefined)!;
}

/** Letzter Tag, an dem der Eintrag noch da ist, oder `null`, solange er einen Zweck hat. */
export const deletesOn = (inactiveSince: string | null) =>
  inactiveSince && new Date(Date.parse(inactiveSince) + (ADDRESS_RETENTION_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);

/** Einträge, die in diesem aufgegangen sind, auch über mehrere Stufen. Für Auskunft und Löschnachweis: In einer alten Sicherung stehen sie noch. */
export async function mergedEntryIds(q: Db | Tx, clubId: string, id: string): Promise<string[]> {
  const r = await q.execute<{ id: string }>(sql`with recursive gone(id) as (
    select l.subject->>'mergedEntryId' from audit_log l where l.club_id = ${clubId} and l.subject->>'op' = 'entry:merge' and l.subject->>'addressEntryId' = ${id}
    union select l.subject->>'mergedEntryId' from audit_log l join gone g on l.subject->>'addressEntryId' = g.id where l.club_id = ${clubId} and l.subject->>'op' = 'entry:merge'
  ) select id from gone`);
  return r.rows.map((x) => x.id);
}

/** Löschnachweise für die aufgegangenen Einträge: Nach dem Einspielen einer älteren Sicherung gehen sie mit. */
export async function eraseMerged(tx: Tx, clubId: string, actorId: string | null, id: string) {
  const gone = await mergedEntryIds(tx, clubId, id);
  if (gone.length) await tx.insert(s.auditLog).values(gone.map((addressEntryId) => ({ clubId, actorId, action: "privacy:erase", subject: { op: "address", addressEntryId } })));
}

/**
 * Nach dem Löschen eines Eintrags, auf jedem Weg: offene Einladungen zu ihm verfallen, Name und E-Mail der Einladung verschwinden aus dem
 * Protokoll, und ein Konto, das sonst nichts mit dem Verein verbindet, verlässt ihn wie beim Entfernen. `ids`: auch die aufgegangenen Einträge.
 */
export async function forgetEntry(tx: Tx, x: { id: string; clubId: string; userId: string | null }, now: Date) {
  const ids = [x.id, ...(await mergedEntryIds(tx, x.clubId, x.id))];
  await releaseEntryInvitations(tx, x.clubId, ids);
  await tx.update(s.auditLog).set({ subject: sql`${s.auditLog.subject} - 'name' - 'email'` })
    .where(and(eq(s.auditLog.clubId, x.clubId), inArray(s.auditLog.action, ["user:invite", "invitation:decline"]), inArray(sql`${s.auditLog.subject}->>'addressEntryId'`, ids)));
  if (x.userId && !(await personInClub(tx, x.userId, x.clubId))) await removeFromClub(tx, x.userId, x.clubId, now, { keepInvitations: true });
}

const HIDDEN = "hinterlegt, Auskunft über den Verein";

/**
 * Auskunft (Art. 15 DSGVO) zu Adresseinträgen einer Person. Andere Personen stehen nur mit Namen darin. `forParent` (F12): Dieses
 * Elternteil lädt sie für das Kind. Anschrift und Kontakt stehen dann nur darin, wenn es sie auch im Mitgliederbereich sieht (`seesContact`);
 * die Auskunft verriete sonst den Umzug eines getrennten Elternteils.
 */
export async function addressEntryExport(q: Db | Tx, where: SQL, forParent: string | null = null) {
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
    const guardians = await q.select({ name: s.addressEntryPeople.name }).from(s.entryGuardians)
      .innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, s.entryGuardians.guardianEntryId)).where(eq(s.entryGuardians.childEntryId, e.id));
    const guardianOf = await q.select({ name: s.addressEntryPeople.name }).from(s.entryGuardians)
      .innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, s.entryGuardians.childEntryId)).where(eq(s.entryGuardians.guardianEntryId, e.id));
    const keys = Object.keys(e.extra);
    const fields = keys.length ? await q.select({ id: s.entryFields.id, name: s.entryFields.name }).from(s.entryFields).where(and(eq(s.entryFields.clubId, e.clubId), inArray(s.entryFields.id, keys))) : [];
    const own = [e.id, ...(await mergedEntryIds(q, e.clubId, e.id))];
    const auditEvents = await q.select({ action: s.auditLog.action, at: s.auditLog.at }).from(s.auditLog)
      .where(and(eq(s.auditLog.clubId, e.clubId), or(inArray(sql`${s.auditLog.subject}->>'addressEntryId'`, own), sql`${s.auditLog.subject}->'addressEntryIds' ?| ${sql.param(own)}::text[]`))).orderBy(s.auditLog.at);
    const requests = (await requestsOf(q, e.id)).map(({ id: _, wanted, type, area, ...r }) => ({ ...r, wanted: { ...wanted, typeId: undefined, areaId: undefined, type: type ?? undefined, area: area ?? undefined } }));
    const consents = await q.select({ purpose: s.consentPurposes.name, text: s.entryConsents.text, textVersion: s.entryConsents.textVersion, bySelf: s.entryConsents.bySelf, grantedAt: s.entryConsents.grantedAt, revokedAt: s.entryConsents.revokedAt })
      .from(s.entryConsents).innerJoin(s.consentPurposes, eq(s.consentPurposes.id, s.entryConsents.purposeId)).where(eq(s.entryConsents.entryId, e.id)).orderBy(s.entryConsents.grantedAt);
    const applications = await q.select({ appliedAt: s.entryApplications.appliedAt, confirmations: s.entryApplications.confirmations, textVersion: s.entryApplications.textVersion, statutes: s.applicationTexts.statutes, privacy: s.applicationTexts.privacy })
      .from(s.entryApplications).innerJoin(s.applicationTexts, and(eq(s.applicationTexts.clubId, s.entryApplications.clubId), eq(s.applicationTexts.version, s.entryApplications.textVersion))).where(eq(s.entryApplications.entryId, e.id)).orderBy(s.entryApplications.appliedAt);
    const contact = { street: e.street, postalCode: e.postalCode, city: e.city, country: e.country, email: e.email, phone: e.phone };
    const finance = await financeExport(q, e.id, forParent !== null);
    out.push({
      club, name, birthDate, gender: e.gender, ...(forParent && !(await seesContact(q, e, forParent)) ? { address: HIDDEN } : contact), memberNumber: e.memberNumber,
      family, addressHidden: e.hideAddress, memberships, areas, labels, guardians: guardians.map((x) => x.name), guardianOf: guardianOf.map((x) => x.name),
      fields: fields.map((f) => ({ name: f.name, value: e.extra[f.id] })), requests, consents, applications, inactiveSince: e.inactiveSince, deletesOn: deletesOn(e.inactiveSince), finance, createdAt: e.createdAt, updatedAt: e.updatedAt, auditEvents,
    });
  }
  return out;
}

/**
 * Beim Anonymisieren eines Spielers: `keep` schreibt Name und Geburtsdatum an den Eintrag und löst die Verknüpfung (Mitgliedschaft bleibt),
 * sonst geht der Eintrag mit. Ergebnis für den Nachweis, `null` ohne Eintrag. Läuft vor dem Überschreiben des Spielers.
 */
export async function releaseEntryOfPlayer(tx: Tx, p: { id: string; firstName: string; lastName: string; birthDate: string }, keep: (entryId: string) => boolean): Promise<{ keptEntryId: string } | { addressEntryId: string } | null> {
  const [e] = await tx.select({ id: s.addressEntries.id, clubId: s.addressEntries.clubId, userId: s.addressEntries.userId }).from(s.addressEntries).where(eq(s.addressEntries.playerId, p.id)).for("update");
  if (!e) return null;
  if (!keep(e.id)) {
    await eraseMerged(tx, e.clubId, null, e.id);
    await tx.delete(s.addressEntries).where(eq(s.addressEntries.id, e.id));
    await forgetEntry(tx, e, new Date());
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
    const [row] = await tx.select({ id: e.id, clubId: e.clubId, userId: e.userId }).from(e).where(eq(e.id, id)).for("update");
    if (!row) return 0;
    const gone = await tx.delete(e).where(and(eq(e.id, id), sql`${e.inactiveSince} < ${today} - ${ADDRESS_RETENTION_DAYS}::int`, sql`not ${hasPurpose(e.id, today)}`)).returning({ id: e.id });
    if (gone.length) await forgetEntry(tx, row, now);
    return gone.length;
  });
  await db.delete(s.families).where(sql`not exists (select 1 from address_entries x where x.family_id = ${s.families.id})`);
  return { addressEntries, guardianLinks: guardianLinks.length };
}
