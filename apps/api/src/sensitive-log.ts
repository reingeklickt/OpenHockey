import { desc, eq, inArray, sql } from "drizzle-orm";
import { can, localDate, type ActorContext } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { clubTimezone } from "./event-access";

type Q = Db | Tx;
type SensitiveLogPurpose = "wellness" | "load" | "fitness:csv";
type SensitiveLogView = "team" | "player" | "survey" | "export";

/** Handelt die Person als Betroffene (eigener Spieler, Kind mit Stellvertretung)? Dann ist es kein Lesezugriff des Vereins. */
export const actsForPlayer = (a: ActorContext, playerId: string, now: Date) =>
  a.ownPlayer?.playerId === playerId || can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId, teamIds: [] }, now);

/**
 * #325: Lesezugriff auf Wellness, Belastung oder Fitnessdaten festhalten, bevor die Werte in die Antwort gehen. Schlägt das fehl, bricht
 * die Anfrage ab und es gibt keine Werte. `playerIds`: nur Spieler, von denen Werte in der Antwort stehen; doppelte und die eigenen
 * Kinder fallen heraus. Ein weiterer Zugriff am selben Tag erhöht die Anzahl.
 */
export async function logSensitiveAccess(q: Q, a: ActorContext, purpose: SensitiveLogPurpose, view: SensitiveLogView, playerIds: readonly string[], now: Date) {
  await insertAccess(q, { clubId: a.clubId, userId: a.userId }, purpose, view, playerIds.filter((id) => !actsForPlayer(a, id, now)), now);
}

/** Auskunft über den Server (`player:export`): Zeile ohne Person. */
export async function logServerExport(q: Q, clubId: string, purpose: SensitiveLogPurpose, playerId: string, now: Date) {
  await insertAccess(q, { clubId, userId: null }, purpose, "export", [playerId], now);
}

async function insertAccess(q: Q, who: { clubId: string; userId: string | null }, purpose: SensitiveLogPurpose, view: SensitiveLogView, playerIds: readonly string[], now: Date) {
  // Feste Reihenfolge: Zwei gleichzeitige Abrufe desselben Teams sperren die Zeilen sonst über Kreuz.
  const ids = [...new Set(playerIds)].sort();
  if (!ids.length) return;
  const day = localDate(now, await clubTimezone(q, who.clubId));
  const l = s.sensitiveAccessLog;
  await q.insert(l).values(ids.map((playerId) => ({ clubId: who.clubId, playerId, actorUserId: who.userId, purpose, view, day, at: now })))
    .onConflictDoUpdate({ target: [l.actorUserId, l.playerId, l.purpose, l.view, l.day], set: { count: sql`${l.count} + 1`, at: sql`greatest(${l.at}, excluded.at)` } });
}

/** Gibt es zu einem dieser Spieler Lesezugriffe? Dann bleibt „Wer hat gelesen“ sichtbar, auch wenn der Verein die Bereiche wieder ausschaltet. */
export async function hasAccessLog(q: Q, playerIds: string[]): Promise<boolean> {
  if (!playerIds.length) return false;
  const found = await Promise.all([s.sensitiveAccessLog, s.healthAccessLog, s.vitalAccessLog].map((t) => q.select({ id: t.playerId }).from(t).where(inArray(t.playerId, playerIds)).limit(1)));
  return found.some((r) => r.length > 0);
}

export interface AccessEntry { area: "wellness" | "load" | "fitness" | "health" | "vital"; action: string; at: Date; count: number; by: string | null }
const LOG_LIMIT = 200;

/** Alle Lesezugriffe auf sensible Daten eines Spielers aus den drei Protokollen, neueste zuerst (für die betroffene Person). */
export async function accessLogOf(q: Q, playerId: string): Promise<AccessEntry[]> {
  const { sensitiveAccessLog: l, healthAccessLog: h, vitalAccessLog: v, users: u } = s;
  const [values, health, vital] = await Promise.all([
    q.select({ purpose: l.purpose, action: l.view, at: l.at, count: l.count, by: u.name }).from(l).leftJoin(u, eq(u.id, l.actorUserId)).where(eq(l.playerId, playerId)).orderBy(desc(l.at)).limit(LOG_LIMIT),
    q.select({ action: h.action, at: h.at, by: u.name }).from(h).leftJoin(u, eq(u.id, h.actorUserId)).where(eq(h.playerId, playerId)).orderBy(desc(h.at)).limit(LOG_LIMIT),
    q.select({ action: v.action, at: v.at, by: u.name }).from(v).leftJoin(u, eq(u.id, v.actorUserId)).where(eq(v.playerId, playerId)).orderBy(desc(v.at)).limit(LOG_LIMIT),
  ]);
  return [
    ...values.map(({ purpose, ...r }) => ({ ...r, area: purpose === "fitness:csv" ? "fitness" as const : purpose as "wellness" | "load" })),
    ...health.map((r) => ({ ...r, area: "health" as const, count: 1 })),
    ...vital.map((r) => ({ ...r, area: "vital" as const, count: 1 })),
  ].sort((x, y) => y.at.getTime() - x.at.getTime()).slice(0, LOG_LIMIT);
}
