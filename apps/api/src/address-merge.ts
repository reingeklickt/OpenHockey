import { ConflictException, ForbiddenException } from "@nestjs/common";
import { eq, inArray, sql } from "drizzle-orm";
import { can, exportFieldId, mergeRanges, type ActorContext, type DayRange, type MergeField } from "@openhockey/shared";
import { schema as s, type Tx } from "@openhockey/db";
import { assertChild, dbError, dropSmallFamily, entryRow, mayPlayers } from "./address-write";
import { invalidInput } from "./http";

const e = s.addressEntries;
type Entry = typeof e.$inferSelect;

/**
 * M27 Teil B: `dropId` geht in `keepId` auf. Was beim behaltenen Eintrag leer ist, kommt vom anderen; bei Widerspruch gilt der behaltene, außer
 * für Felder in `take`. Zeiträume, Kennzeichen, Familie, Sorgeberechtigte, Spieler und Konto ziehen mit um. Der Aufrufer schreibt den Nachweis.
 */
export async function mergeEntries(tx: Tx, a: ActorContext, input: { keepId: string; dropId: string; take: string[] }, today: string) {
  // Immer in derselben Reihenfolge sperren, sonst warten zwei gleichzeitige Läufe aufeinander.
  for (const id of [input.keepId, input.dropId].sort()) await entryRow(tx, a, id, true);
  const keep = await entryRow(tx, a, input.keepId), drop = await entryRow(tx, a, input.dropId);
  if (keep.kind !== drop.kind) throw invalidInput("Person und Organisation lassen sich nicht zusammenführen");
  if (keep.playerId && drop.playerId) throw new ConflictException("Beide Einträge gehören zu verschiedenen Athleten. Sind es dieselben, bitte zuerst den doppelten Athleten klären und die Verknüpfung lösen.");
  if (keep.userId && drop.userId) throw new ConflictException("An beiden Einträgen hängt ein eigenes Konto. Sie lassen sich nicht zusammenführen.");
  // Einen Spieler an einen anderen Eintrag hängen darf nur, wer auch verknüpfen darf.
  if (drop.playerId && !mayPlayers(a)) throw new ForbiddenException();

  // Teil C (F6): Das Konto bekäme Zugang zu allem, was im zusammengeführten Eintrag steht. Wem ein Konto gehört, entscheiden nur Admins.
  if ((keep.userId ?? drop.userId) && !can(a, "user:invite", { type: "club", clubId: a.clubId }, new Date())) {
    throw new ForbiddenException("An einem der Einträge hängt ein Konto. Zusammenführen kann sie nur ein Admin.");
  }

  const takes = (f: MergeField) => input.take.includes(f);
  const one = <K extends "birthDate" | "gender" | "email" | "phone" | "memberNumber">(k: K): Entry[K] => (takes(k) ? drop[k] ?? keep[k] : keep[k] ?? drop[k]);
  const hasAddress = (x: Entry) => !!(x.street || x.postalCode || x.city);
  const address = (takes("address") && hasAddress(drop)) || !hasAddress(keep) ? drop : keep;
  const playerId = keep.playerId ?? drop.playerId;
  const name = takes("name") ? drop : keep;
  // Name und Geburtsdatum stehen beim Spieler, wenn einer verknüpft ist (CHECK der Tabelle).
  const person = keep.kind === "organization" ? { orgName: name.orgName } : playerId ? { firstName: null, lastName: null, birthDate: null } : { firstName: name.firstName, lastName: name.lastName, birthDate: one("birthDate") };
  const taken = new Set(input.take.map(exportFieldId).filter((x) => x !== null));
  const extra = { ...drop.extra, ...Object.fromEntries(Object.entries(keep.extra).filter(([id]) => !(taken.has(id) && drop.extra[id] !== undefined))) };

  await mergePeriods(tx, a, keep.id, drop.id);
  await mergeLabels(tx, keep.id, drop.id);
  await mergeGuardians(tx, keep.id, drop.id);
  await mergeMemberArea(tx, keep.id, drop.id);
  // M29: Zahler und Empfänger gehören ab jetzt zum behaltenen Eintrag, sonst gälten sie mit dem Löschen als gesperrt.
  await tx.update(s.financeParties).set({ entryId: keep.id }).where(eq(s.financeParties.entryId, drop.id));
  // Erst löschen: Nummer, Spieler und Konto gibt es je Verein nur einmal.
  await tx.delete(e).where(eq(e.id, drop.id));
  await tx.update(e).set({
    ...person, playerId, userId: keep.userId ?? drop.userId, gender: one("gender"), email: one("email"), phone: one("phone"), memberNumber: one("memberNumber"),
    street: address.street, postalCode: address.postalCode, city: address.city, country: address.country, extra, familyId: keep.familyId ?? drop.familyId,
    // Im Zweifel verborgen: Hat jemand die Anschrift geschützt, darf das Zusammenführen sie nicht öffnen.
    hideAddress: keep.hideAddress || drop.hideAddress,
    inactiveSince: keep.inactiveSince && drop.inactiveSince ? [keep.inactiveSince, drop.inactiveSince].sort()[1]! : null,
    selfChangedAt: keep.selfChangedAt ?? drop.selfChangedAt,
    createdAt: new Date(Math.min(+keep.createdAt, +drop.createdAt)), updatedAt: new Date(), updatedBySelf: false,
  }).where(eq(e.id, keep.id)).catch((err) => dbError(err));
  await dropSmallFamily(tx, keep.familyId);
  if (drop.familyId !== keep.familyId) await dropSmallFamily(tx, drop.familyId);
  await assertChild(tx, keep.id, today);
  for (const c of await tx.select({ id: s.entryGuardians.childEntryId }).from(s.entryGuardians).where(eq(s.entryGuardians.guardianEntryId, keep.id))) await assertChild(tx, c.id, today);
}

async function mergePeriods(tx: Tx, a: ActorContext, keepId: string, dropId: string) {
  const { clubId } = a, m = s.clubMemberships, x = s.membershipAreas;
  const ms = await tx.select({ entryId: m.entryId, key: m.typeId, from: m.validFrom, to: m.validTo }).from(m).where(inArray(m.entryId, [keepId, dropId]));
  const as = await tx.select({ entryId: x.entryId, key: x.areaId, from: x.validFrom, to: x.validTo }).from(x).where(inArray(x.entryId, [keepId, dropId]));
  const of = (rows: typeof ms, id: string): DayRange[] => rows.filter((r) => r.entryId === id).map(({ key, from, to }) => ({ key, from, to }));
  const row = (r: DayRange) => ({ clubId, entryId: keepId, validFrom: r.from, validTo: r.to });
  if (ms.some((r) => r.entryId === dropId)) {
    const next = mergeRanges(of(ms, keepId), of(ms, dropId), true);
    await tx.delete(m).where(inArray(m.entryId, [keepId, dropId]));
    await tx.insert(m).values(next.map((r) => ({ ...row(r), typeId: r.key })));
  }
  if (as.some((r) => r.entryId === dropId)) {
    const next = mergeRanges(of(as, keepId), of(as, dropId), false);
    await tx.delete(x).where(inArray(x.entryId, [keepId, dropId]));
    await tx.insert(x).values(next.map((r) => ({ ...row(r), areaId: r.key })));
  }
}

/** Kennzeichen beider Einträge; gilt eines an beiden, zählt das spätere Ende (leer = ohne Ende). */
async function mergeLabels(tx: Tx, keepId: string, dropId: string) {
  await tx.execute(sql`insert into entry_labels (club_id, entry_id, label_id, until) select club_id, ${keepId}::uuid, label_id, until from entry_labels where entry_id = ${dropId}
    on conflict (entry_id, label_id) do update set until = case when entry_labels.until is null or excluded.until is null then null else greatest(entry_labels.until, excluded.until) end`);
}

/** Anträge, Einwilligungen und der Nachweis der Aufnahme ziehen mit; was es beim behaltenen Eintrag offen bzw. laufend schon gibt, geht mit dem anderen. */
async function mergeMemberArea(tx: Tx, keepId: string, dropId: string) {
  await tx.update(s.entryApplications).set({ entryId: keepId }).where(eq(s.entryApplications.entryId, dropId));
  await tx.execute(sql`update member_requests r set entry_id = ${keepId} where r.entry_id = ${dropId} and not (r.status = 'open' and exists (select 1 from member_requests k
    where k.entry_id = ${keepId} and k.status = 'open' and k.kind = r.kind and k.wanted->>'areaId' is not distinct from r.wanted->>'areaId'))`);
  await tx.execute(sql`update entry_consents c set entry_id = ${keepId} where c.entry_id = ${dropId} and not (c.revoked_at is null and exists (select 1 from entry_consents k
    where k.entry_id = ${keepId} and k.revoked_at is null and k.purpose_id = c.purpose_id and k.by_self = c.by_self))`);
}

async function mergeGuardians(tx: Tx, keepId: string, dropId: string) {
  await tx.execute(sql`insert into entry_guardians (club_id, child_entry_id, guardian_entry_id)
    select club_id, case when child_entry_id = ${dropId} then ${keepId}::uuid else child_entry_id end, case when guardian_entry_id = ${dropId} then ${keepId}::uuid else guardian_entry_id end
    from entry_guardians where (child_entry_id = ${dropId} and guardian_entry_id <> ${keepId}) or (guardian_entry_id = ${dropId} and child_entry_id <> ${keepId}) on conflict do nothing`);
}
