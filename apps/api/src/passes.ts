import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { passHint, passStatus } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

const columns = { id: s.playerPasses.id, association: s.playerPasses.association, number: s.playerPasses.number, validFrom: s.playerPasses.validFrom, validTo: s.playerPasses.validTo };

/** Pass mit diesem Verband und dieser Nummer im Verein; Groß- und Kleinschreibung zählen nicht (wie der eindeutige Index). */
export async function findPass(q: Db | Tx, clubId: string, v: { association: string; number: string }) {
  const [row] = await q.select({ ...columns, playerId: s.playerPasses.playerId }).from(s.playerPasses).where(and(eq(s.playerPasses.clubId, clubId),
    sql`lower(${s.playerPasses.association}) = lower(${v.association})`, sql`lower(${s.playerPasses.number}) = lower(${v.number})`));
  return row;
}

/**
 * Sperrt den Spieler vor dem Eintragen eines Passes. Läuft gerade das Anonymisieren, wartet die Abfrage darauf und meldet
 * danach `false`: Zu einem gelöschten Spieler darf keine Passnummer mehr entstehen.
 */
export async function holdPlayer(tx: Tx, playerId: string): Promise<boolean> {
  const rows = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, playerId), isNull(s.players.anonymizedAt))).for("share");
  return rows.length > 0;
}

/** Pässe eines Spielers mit gerechnetem Stand am Tag `today`. */
export async function passesOf(q: Db | Tx, playerId: string, today: string) {
  const rows = await q.select(columns).from(s.playerPasses).where(eq(s.playerPasses.playerId, playerId)).orderBy(asc(s.playerPasses.association), asc(s.playerPasses.number));
  return rows.map((p) => ({ ...p, status: passStatus(p, today) }));
}

/** Schon benutzte Verbände zur Auswahl, damit nicht Kürzel und voller Name nebeneinander stehen. */
export async function passAssociations(q: Db | Tx, clubId: string): Promise<string[]> {
  const rows = await q.select({ name: sql<string>`min(${s.playerPasses.association})` }).from(s.playerPasses).where(eq(s.playerPasses.clubId, clubId))
    .groupBy(sql`lower(${s.playerPasses.association})`).orderBy(sql`1`).limit(50);
  return rows.map((r) => r.name);
}

/** Hinweis „kein Pass“ bzw. „abgelaufen“ je Spieler eines Kaders. Hat im Kader niemand einen Pass, pflegt das Team keine: dann kein Hinweis. */
export async function passHints(q: Db | Tx, playerIds: string[], today: string): Promise<Map<string, "missing" | "expired">> {
  const rows = playerIds.length ? await q.select({ playerId: s.playerPasses.playerId, validFrom: s.playerPasses.validFrom, validTo: s.playerPasses.validTo })
    .from(s.playerPasses).where(inArray(s.playerPasses.playerId, playerIds)) : [];
  const out = new Map<string, "missing" | "expired">();
  if (rows.length) for (const id of playerIds) {
    const hint = passHint(rows.filter((r) => r.playerId === id), today);
    if (hint) out.set(id, hint);
  }
  return out;
}
