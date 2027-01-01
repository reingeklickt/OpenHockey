import { ConflictException } from "@nestjs/common";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  ageOn, consentValid, guardianSeesAddress, hasClubRelation, localDate, memberRights, MEMBER_REQUEST_RETENTION_DAYS, PLAYER_ACCOUNT_MIN_AGE, type ActorContext, type MemberAccess,
} from "@openhockey/shared";
import { isMinor, loadActorContext, loadModules, schema as s, type Db, type Tx } from "@openhockey/db";
import { clubTimezone } from "./event-access";
import { invalidInput, pgCode } from "./http";

type Q = Db | Tx;
type Entry = typeof s.addressEntries.$inferSelect;
const e = s.addressEntries, v = s.addressEntryPeople;
/** Elternteil mit laufender Verknüpfung zum Athleten des Eintrags. */
const parentLink = (userId: SQL | string) => sql`exists (select 1 from parent_player_links l where l.player_id = ${e.playerId} and l.parent_user_id = ${userId} and l.valid_from <= now() and (l.valid_to is null or l.valid_to > now()))`;
const ownPlayer = (userId: string) => sql`exists (select 1 from players p where p.id = ${e.playerId} and p.user_id = ${userId})`;
const byEntry = (userId: string) => sql`exists (select 1 from entry_guardians g join address_entries ge on ge.id = g.guardian_entry_id where g.child_entry_id = ${e.id} and ge.user_id = ${userId})`;

export interface MemberEntry { entry: Entry; name: string; firstName: string; lastName: string; birthDate: string | null; access: MemberAccess; rights: ReturnType<typeof memberRights> }

/**
 * M27 Teil C: Einträge, die dieses Konto im Mitgliederbereich sieht: der eigene (über das Konto am Eintrag oder das eigene Athletenkonto) und
 * die der Kinder unter 18 (als sorgeberechtigte Person am Eintrag oder mit laufender Eltern-Verknüpfung zum Athleten). Eigener zuerst.
 */
export async function memberEntries(q: Q, a: Pick<ActorContext, "userId" | "clubId" | "parentProxyAgeLimit">, entryId?: string): Promise<MemberEntry[]> {
  const today = localDate(new Date(), await clubTimezone(q, a.clubId));
  const self = sql<boolean>`(${e.userId} is not distinct from ${a.userId} or ${ownPlayer(a.userId)})`;
  const rows = await q.select({ entry: e, name: v.name, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate, self }).from(e).innerJoin(v, eq(v.id, e.id))
    .where(and(eq(e.clubId, a.clubId), eq(e.kind, "person"), entryId ? eq(e.id, entryId) : undefined,
      or(self, sql`(${isMinor(v.birthDate, today)} and (${byEntry(a.userId)} or ${parentLink(a.userId)}))`)))
    .orderBy(desc(self), asc(v.birthDate), asc(e.id));
  return Promise.all(rows.map(async ({ self: own, ...r }) => {
    const age = r.birthDate ? ageOn(new Date(r.birthDate), new Date(today)) : null;
    const access: MemberAccess = { as: own ? "self" : "guardian", age, ageLimit: a.parentProxyAgeLimit, contactHidden: !own && !(await seesContact(q, r.entry, a.userId)) };
    return { ...r, firstName: r.firstName!, lastName: r.lastName!, access, rights: memberRights(access) };
  }));
}

/** F12: Darf dieses Elternteil Anschrift und Kontakt des Kindes sehen? Gilt im Mitgliederbereich und in der Auskunft. */
export async function seesContact(q: Q, child: Entry, userId: string): Promise<boolean> {
  const guardians = await q.select({ userId: e.userId, street: e.street, postalCode: e.postalCode, city: e.city, country: e.country }).from(s.entryGuardians)
    .innerJoin(e, eq(e.id, s.entryGuardians.guardianEntryId)).where(eq(s.entryGuardians.childEntryId, child.id));
  const mine = guardians.find((g) => g.userId === userId) ?? null;
  const links = child.playerId ? await q.select({ userId: s.parentPlayerLinks.parentUserId }).from(s.parentPlayerLinks)
    .where(and(eq(s.parentPlayerLinks.playerId, child.playerId), or(isNull(s.parentPlayerLinks.validTo), sql`${s.parentPlayerLinks.validTo} > now()`))) : [];
  // Elternteile ohne Eintrag als sorgeberechtigte Person: Ihre Anschrift kennt der Verein nicht. Dann zählt nur, ob das Kind bei mir gemeldet ist.
  const unknown = links.filter((l) => l.userId !== userId && !guardians.some((g) => g.userId === l.userId)).map(() => null);
  return guardianSeesAddress(child, mine, [...guardians.filter((g) => g !== mine), ...unknown]);
}

/** Zwecke des Vereins mit dem Stand an diesem Eintrag. Archivierte nur, solange eine Einwilligung dazu läuft (sie bleibt widerrufbar). */
export async function consentsOf(q: Q, clubId: string, entry: Entry, age: number | null, ageLimit: number) {
  const purposes = await q.select().from(s.consentPurposes).where(eq(s.consentPurposes.clubId, clubId)).orderBy(asc(s.consentPurposes.sort), asc(s.consentPurposes.name));
  if (!purposes.length) return [];
  const running = await q.select().from(s.entryConsents).where(and(eq(s.entryConsents.entryId, entry.id), isNull(s.entryConsents.revokedAt)));
  const [p] = entry.playerId ? await q.select({ userId: s.players.userId }).from(s.players).where(eq(s.players.id, entry.playerId)) : [];
  const ownAccount = !!(entry.userId ?? p?.userId);
  return purposes.flatMap((x) => {
    const rows = running.filter((r) => r.purposeId === x.id);
    if (x.archivedAt && !rows.length) return [];
    const side = (bySelf: boolean) => { const r = rows.find((y) => y.bySelf === bySelf); return r ? { at: r.grantedAt, version: r.textVersion, text: r.text } : null; };
    const self = side(true), guardian = side(false);
    return [{ id: x.id, name: x.name, text: x.text, version: x.version, archived: x.archivedAt !== null, self, guardian, valid: consentValid({ self: !!self, guardian: !!guardian }, age, ageLimit, ownAccount) }];
  });
}

/** Anträge zu einem Eintrag, offene und die der letzten 90 Tage. Ohne Namen der entscheidenden Person. */
export async function requestsOf(q: Q, entryId: string) {
  const r = s.memberRequests;
  return q.select({ id: r.id, kind: r.kind, wanted: r.wanted, createdAt: r.createdAt, status: r.status, decidedAt: r.decidedAt, effectiveOn: r.effectiveOn, note: r.note, type: s.membershipTypes.name, area: s.areas.name })
    .from(r).leftJoin(s.membershipTypes, sql`${s.membershipTypes.id}::text = ${r.wanted}->>'typeId'`).leftJoin(s.areas, sql`${s.areas.id}::text = ${r.wanted}->>'areaId'`)
    .where(and(eq(r.entryId, entryId), or(eq(r.status, "open"), gte(r.decidedAt, new Date(Date.now() - MEMBER_REQUEST_RETENTION_DAYS * 86_400_000))))).orderBy(desc(r.createdAt));
}

/**
 * Bleibt nach dem Ende dieser Mitgliedschaft jemandem der Zugang zum Verein, etwa als Athlet im Kader oder Elternteil? Dann räumt der
 * Löschlauf nicht auf, und die Geschäftsstelle soll es beim Austritt wissen.
 */
export async function keepsAccess(q: Q, entry: Entry): Promise<boolean> {
  const ids = (await q.execute<{ id: string }>(sql`select user_id as id from address_entries where id = ${entry.id} and user_id is not null
    union select p.user_id from players p where p.id = ${entry.playerId} and p.user_id is not null
    union select l.parent_user_id from parent_player_links l where l.player_id = ${entry.playerId} and (l.valid_to is null or l.valid_to > now())
    union select g.user_id from entry_guardians x join address_entries g on g.id = x.guardian_entry_id where x.child_entry_id = ${entry.id} and g.user_id is not null`)).rows;
  for (const { id } of ids) {
    const ctx = await loadActorContext(q, id, entry.clubId, { ignoreMfa: true });
    if (hasClubRelation({ ...ctx, memberEntryIds: ctx.memberEntryIds.filter((x) => x !== entry.id) })) return true;
  }
  return false;
}

/**
 * Prüft, ob am Eintrag ein Konto hängen darf: beim Einladen und noch einmal beim Bestätigen, weil sich bis dahin alles ändern kann (F6). Zugang gibt
 * nur eine laufende Mitgliedschaft, die eigene oder die eines Kindes unter 18.
 */
export async function assertLinkable(q: Q, clubId: string, entryId: string, lock = false): Promise<{ entry: Entry; name: string }> {
  const query = q.select().from(e).where(and(eq(e.id, entryId), eq(e.clubId, clubId)));
  const [entry] = lock ? await query.for("update") : await query;
  if (!entry) throw new ConflictException("Den Eintrag im Adressbuch gibt es nicht mehr. Bitte den Verein um eine neue Einladung.");
  if (!(await loadModules(q, clubId)).has("member_area")) throw new ConflictException("Der Mitgliederbereich ist im Verein ausgeschaltet.");
  if (entry.kind !== "person") throw invalidInput("Diese Angabe gibt es nur bei Personen");
  if (entry.playerId) throw new ConflictException("Diese Person ist als Athlet verknüpft. Bitte unter „Personen“ das Athletenkonto einladen oder die Eltern; die Mitgliedschaft erscheint dort von selbst.");
  const today = localDate(new Date(), await clubTimezone(q, clubId));
  const running = sql`m.valid_from <= ${today}::date and (m.valid_to is null or m.valid_to >= ${today}::date)`;
  // Spalten der View ausgeschrieben: Bei nur einer Tabelle lässt Drizzle ihren Namen weg, und `id` meinte die innere Tabelle.
  const [p] = await q.select({
    name: v.name, birthDate: v.birthDate, member: sql<boolean>`exists (select 1 from club_memberships m where m.entry_id = address_entry_people.id and ${running})`,
    guardian: sql<boolean>`exists (select 1 from entry_guardians g join address_entry_people c on c.id = g.child_entry_id join club_memberships m on m.entry_id = c.id
      where g.guardian_entry_id = address_entry_people.id and ${isMinor(sql`c.birth_date`, today)} and ${running})`,
  }).from(v).where(eq(v.id, entryId));
  if (!p!.member && !p!.guardian) throw new ConflictException("Ein Konto gibt es nur mit laufender Mitgliedschaft oder für Sorgeberechtigte eines Mitglieds unter 18.");
  if (p!.birthDate && ageOn(new Date(p!.birthDate), new Date(today)) < PLAYER_ACCOUNT_MIN_AGE) throw invalidInput(`Ein eigenes Konto gibt es erst ab ${PLAYER_ACCOUNT_MIN_AGE} Jahren. Bitte die Sorgeberechtigten einladen.`);
  return { entry, name: p!.name };
}

/** Hängt das Konto an den Eintrag. Einziger Weg, der `user_id` setzt; läuft nur über eine Einladung (`applyGrants`). */
export async function linkEntryAccount(tx: Tx, clubId: string, userId: string, entryId: string) {
  const { entry } = await assertLinkable(tx, clubId, entryId, true);
  if (entry.userId === userId) return;
  if (entry.userId) throw new ConflictException("An diesem Eintrag hängt schon ein anderes Konto.");
  await tx.update(e).set({ userId }).where(eq(e.id, entryId)).catch((err) => {
    if (pgCode(err) === "23505") throw new ConflictException("Dieses Konto hängt schon an einem anderen Eintrag im Adressbuch.");
    throw err;
  });
}

/**
 * Nimmt den Eintrag aus allen offenen Einladungen: vor einer neuen Einladung (die alte ging vielleicht an eine falsche E-Mail, und wer zuerst
 * bestätigt, bekäme den Zugang) und beim Löschen. Eine Einladung, die sonst nichts enthält, verfällt.
 */
export async function releaseEntryInvitations(tx: Tx, clubId: string, entryIds: string[]) {
  const i = s.clubInvitations;
  const open = await tx.select({ id: i.id, grants: i.grants }).from(i).where(and(eq(i.clubId, clubId), inArray(sql`${i.grants}->>'addressEntryId'`, entryIds))).for("update");
  for (const { id, grants } of open) {
    const { addressEntryId: _, ...rest } = grants as Record<string, unknown>;
    if (hasOtherGrants(rest)) await tx.update(i).set({ grants: rest as never }).where(eq(i.id, id));
    else await tx.delete(i).where(eq(i.id, id));
  }
}
/** Enthält die Einladung außer dem Eintrag im Adressbuch noch etwas (Rolle, Team, Kind, Gruppe …)? */
export const hasOtherGrants = (grants: object) => Object.entries(grants).some(([k, x]) => k !== "addressEntryId" && (Array.isArray(x) ? x.length > 0 : !!x));

/** Aufnahmeanträge, Anträge und ungesehene Änderungen von Mitgliedern, als Zahl am Menüeintrag. Nur aus Bereichen, die an sind. */
export async function memberTodo(q: Q, clubId: string, modules: ReadonlySet<string>): Promise<number> {
  const area = modules.has("member_area"), applications = modules.has("member_applications");
  if (!area && !applications) return 0;
  const r = await q.execute<{ n: number }>(sql`select ((select count(*) from member_requests where ${area} and club_id = ${clubId} and status = 'open')
    + (select count(*) from address_entries where ${area} and club_id = ${clubId} and self_changed_at is not null)
    + (select count(*) from member_applications where ${applications} and club_id = ${clubId} and status = 'open'))::int as n`);
  return r.rows[0]!.n;
}

export const typeNames = (q: Q, clubId: string) => q.select({ id: s.membershipTypes.id, name: s.membershipTypes.name }).from(s.membershipTypes)
  .where(and(eq(s.membershipTypes.clubId, clubId), isNull(s.membershipTypes.archivedAt))).orderBy(asc(s.membershipTypes.sort), asc(s.membershipTypes.name));
export const areaNames = (q: Q, clubId: string) => q.select({ id: s.areas.id, name: s.areas.name }).from(s.areas)
  .where(and(eq(s.areas.clubId, clubId), isNull(s.areas.archivedAt))).orderBy(asc(s.areas.sort), asc(s.areas.name));
export const ownFields = (q: Q, clubId: string, ids?: string[]) => q.select().from(s.entryFields)
  .where(and(eq(s.entryFields.clubId, clubId), eq(s.entryFields.selfVisible, true), isNull(s.entryFields.archivedAt), ids ? inArray(s.entryFields.id, ids) : undefined)).orderBy(asc(s.entryFields.sort), asc(s.entryFields.name));
