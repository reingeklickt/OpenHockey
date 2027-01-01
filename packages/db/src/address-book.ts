import { sql, type SQL } from "drizzle-orm";
import { addressLabels, membershipTypes } from "./schema";
import type { Tx } from "./write";

/** Heutiger Tag in der Zeitzone des Vereins. `clubId`: Spalte oder Wert. */
export const clubToday = (clubId: SQL | unknown, now: Date): SQL => sql`(SELECT (${now}::timestamptz AT TIME ZONE cz.timezone)::date FROM clubs cz WHERE cz.id = ${clubId})`;

/** Unter 18 am Tag `today`, gezählt wie `ageOn` (wer am 29. Februar geboren ist, wird am 1. März volljährig). */
export const isMinor = (birthDate: SQL | unknown, today: SQL | string): SQL => sql`(date_part('year', age(${today}::date, ${birthDate})) < 18)`;

/**
 * M27: die eine Regel, ob ein Adresseintrag einen Zweck hat (Art. 5 Abs. 1 lit. b DSGVO). Anlegen und Löschlauf nutzen dieselbe:
 * laufende oder künftige Mitgliedschaft, laufendes Kennzeichen, oder Kind unter 18 mit laufender oder künftiger Mitgliedschaft.
 * `entryId` und `clubId`: Ausdrücke für den geprüften Eintrag, `today`: Tag in der Zeitzone des Vereins.
 */
export const hasPurpose = (entryId: SQL | unknown, today: SQL | string): SQL => sql`(
  EXISTS (SELECT 1 FROM club_memberships pm WHERE pm.entry_id = ${entryId} AND (pm.valid_to IS NULL OR pm.valid_to >= ${today}::date))
  OR EXISTS (SELECT 1 FROM entry_labels pl WHERE pl.entry_id = ${entryId} AND (pl.until IS NULL OR pl.until >= ${today}::date))
  OR EXISTS (SELECT 1 FROM entry_guardians pg JOIN address_entry_people pc ON pc.id = pg.child_entry_id JOIN club_memberships cm ON cm.entry_id = pg.child_entry_id
    WHERE pg.guardian_entry_id = ${entryId} AND ${isMinor(sql`pc.birth_date`, today)} AND (cm.valid_to IS NULL OR cm.valid_to >= ${today}::date)))`;

/** Ist der Mitgliederbereich im Verein an? Dieselbe Bedingung steht im View `club_people` (Migration 0070). */
export const MEMBER_AREA_ON = (clubId: SQL): SQL => sql`(select count(*) from club_modules cm where cm.club_id = ${clubId} and cm.module_id in ('members', 'member_area') and cm.enabled) = 2`;

const DEFAULT_TYPES = ["Aktiv", "Passiv", "Ehrenmitglied", "Fördermitglied"];
const DEFAULT_LABELS = ["Spender", "Sponsor", "Lieferant"];

/** Startwerte beim ersten Einschalten des Moduls. Hat der Verein schon eigene, passiert nichts. */
export async function seedAddressBook(tx: Tx, clubId: string) {
  for (const [table, names] of [[membershipTypes, DEFAULT_TYPES], [addressLabels, DEFAULT_LABELS]] as const) {
    const has = await tx.execute(sql`select 1 from ${table} where club_id = ${clubId} limit 1`);
    if (!has.rows.length) await tx.insert(table).values(names.map((name, i) => ({ clubId, name, sort: (i + 1) * 10 }))).onConflictDoNothing();
  }
}
