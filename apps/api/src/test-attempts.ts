import { and, eq, inArray, sql } from "drizzle-orm";
import { schema as s, type Db, type Tx } from "@openhockey/db";

/**
 * #454: Der Stand (`revision`) eines Versuchs zählt auch über das Leeren hinweg weiter. Nach dem Leeren steht er in `test_attempt_clears`,
 * ohne Messwert und ohne Person, die geleert hat; mit dem nächsten Wert wandert er zurück in die Zeile des Versuchs. Ein nie belegtes Feld hat
 * Stand 0. So passt eine alte Eingabe weder zu einem neuen Wert noch zu einem geleerten Feld.
 */
type Slot = { testDayId: string; playerId: string; metricId: string; attempt: number };
const c = s.testAttemptClears;
const slotKey = (x: Slot) => `${x.testDayId}|${x.playerId}|${x.metricId}|${x.attempt}`;
const at = (x: Slot) => and(eq(c.testDayId, x.testDayId), eq(c.playerId, x.playerId), eq(c.metricId, x.metricId), eq(c.attempt, x.attempt));

/** Geleerte Versuche eines Testtags mit ihrem Stand. Steht (nach einem Rückweg auf eine ältere Version) doch ein Wert da, gilt der. */
export const clearedAttempts = (q: Db | Tx, testDayId: string) =>
  q.select({ playerId: c.playerId, metricId: c.metricId, attempt: c.attempt, revision: c.revision }).from(c)
    .where(and(eq(c.testDayId, testDayId), sql`not exists (select 1 from measurements m where m.test_day_id = ${c.testDayId} and m.player_id = ${c.playerId} and m.metric_id = ${c.metricId} and m.attempt = ${c.attempt})`));

/** Stand eines Feldes ohne Wert; `0`, wenn nie etwas darin stand. Der Aufrufer hält die Sperre auf den Testtag. */
export async function clearedRevision(tx: Tx, x: Slot): Promise<number> {
  return (await tx.select({ r: c.revision }).from(c).where(at(x)))[0]?.r ?? 0;
}

/** Leert einen Versuch und merkt sich nur den nächsten Stand. Ein Merker kann schon da sein, wenn zwischendurch eine ältere Version lief; er zählt weiter. */
export async function clearAttempt(tx: Tx, row: Slot & { id: string; clubId: string; revision: number }): Promise<number> {
  await tx.delete(s.measurements).where(eq(s.measurements.id, row.id));
  const [left] = await tx.insert(c).values({ clubId: row.clubId, testDayId: row.testDayId, playerId: row.playerId, metricId: row.metricId, attempt: row.attempt, revision: row.revision + 1 })
    .onConflictDoUpdate({ target: [c.testDayId, c.playerId, c.metricId, c.attempt], set: { revision: sql`greatest(${c.revision}, excluded.revision - 1) + 1` } }).returning({ revision: c.revision });
  return left!.revision;
}

/** Ergänzt bei neuen Versuchen den Stand nach dem letzten Leeren und löst die Merker auf. Vor dem Einfügen in `measurements` aufrufen. */
export async function withRevisions<T extends Slot>(tx: Tx, rows: T[]): Promise<(T & { revision: number })[]> {
  const days = [...new Set(rows.map((r) => r.testDayId))];
  const old = new Map((days.length ? await tx.select().from(c).where(inArray(c.testDayId, days)) : []).map((r) => [slotKey(r), r]));
  for (const r of rows) if (old.has(slotKey(r))) await tx.delete(c).where(at(r));
  return rows.map((r) => ({ ...r, revision: (old.get(slotKey(r))?.revision ?? 0) + 1 }));
}
