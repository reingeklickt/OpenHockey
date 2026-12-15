import { and, eq, inArray, max, sql } from "drizzle-orm";
import { formerReviewDue, localDate } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

/**
 * M10: Ehemalige = Spieler mit mindestens einer Mitgliedschaft, aber keiner laufenden oder künftigen.
 * Liefert je Spieler den Tag (Vereinszeitzone), an dem die letzte Mitgliedschaft endete. Spieler ohne je ein Team fehlen.
 */
export async function formerSince(q: Db | Tx, playerIds: string[], now: Date, tz: string): Promise<Map<string, string>> {
  if (playerIds.length === 0) return new Map();
  const rows = await q.select({
    playerId: s.teamMemberships.playerId,
    lastEnd: max(s.teamMemberships.validTo),
    open: sql<number>`count(*) filter (where ${s.teamMemberships.validTo} is null or ${s.teamMemberships.validTo} > ${now})`.mapWith(Number),
  }).from(s.teamMemberships).where(inArray(s.teamMemberships.playerId, playerIds)).groupBy(s.teamMemberships.playerId);
  return new Map(rows.filter((r) => r.open === 0 && r.lastEnd).map((r) => [r.playerId, localDate(r.lastEnd!, tz)]));
}

/** Einstellung „zur Löschung fällig nach … Monaten“ (null = aus). */
export async function formerReviewMonths(q: Db | Tx, clubId: string): Promise<number | null> {
  const [cs] = await q.select({ m: s.clubSettings.formerReviewMonths }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return cs?.m ?? null;
}

/** Fälligkeit als Datum oder null, wenn kein Ehemaliger oder Frist aus. */
export const reviewDueOn = (since: string | undefined, months: number | null) => (since && months ? formerReviewDue(since, months) : null);

/** Laufende Leihe je Spieler (heute im Zeitraum), für Kader und Stammdaten. */
export async function currentLoans(q: Db | Tx, playerIds: string[], today: string) {
  if (playerIds.length === 0) return [];
  return q.select({ playerId: s.playerLoans.playerId, direction: s.playerLoans.direction, otherClub: s.playerLoans.otherClub, endsOn: s.playerLoans.endsOn })
    .from(s.playerLoans).where(and(inArray(s.playerLoans.playerId, playerIds), sql`${s.playerLoans.startsOn} <= ${today}`, sql`${s.playerLoans.endsOn} >= ${today}`));
}
