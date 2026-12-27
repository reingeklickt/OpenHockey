import { NotFoundException } from "@nestjs/common";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { enqueueUserNotices, loadActorContext, playerRecipients, schema as s, selfNameOf, type Tx } from "@openhockey/db";
import { clubTimezone, loadEventFor, noticeBase, noticeWorthy } from "./event-access";

/**
 * M5: Eltern (und Spieler mit Login) der betroffenen Kinder, je Konto mit den Vornamen seiner Kinder. Ohne die handelnde Person:
 * wer selbst austrägt, weiß Bescheid. Gleiche Empfängerregeln wie bei Terminmails (`playerRecipients`).
 */
export async function riderNotices(tx: Tx, clubId: string, riders: { playerId: string }[], exceptUserId: string, now: Date, base: Record<string, unknown>) {
  const byUser = new Map<string, string[]>();
  const selfName = new Map<string, string>();
  for (const r of riders) {
    const rec = await playerRecipients(tx, r.playerId, clubId, now);
    if (rec.some((x) => x.userId === exceptUserId)) continue; // die Familie selbst hat gehandelt
    for (const x of rec) {
      byUser.set(x.userId, [...(byUser.get(x.userId) ?? []), ...x.children]);
      const me = selfNameOf(x);
      if (me) selfName.set(x.userId, me);
    }
  }
  return [...byUser].map(([userId, children]) => ({ userId, payload: { ...base, children, selfName: selfName.get(userId) } }));
}

/**
 * Sieht eine Person den Termin nach einer Änderung des Kreises (nur Nominierte, Teilgruppe, Nominierung zurückgenommen) nicht mehr,
 * könnte sie ihre Fahrt oder ihren Dienst weder ansehen noch absagen. Deshalb entfallen beide, und alle Betroffenen erfahren es:
 * die fahrende Person, die Familien der verbliebenen Mitfahrer und die für einen Dienst eingetragene Person.
 * Aufruf nach der Änderung, in derselben Transaktion. Vergangene und abgesagte Termine bleiben, wie sie waren.
 */
export async function releaseWithoutAccess(tx: Tx, event: typeof s.events.$inferSelect, team: { id: string; clubId: string; name: string }, actorId: string, now: Date, push: { pushEnabled: boolean }) {
  if (!noticeWorthy(event, now)) return { rides: 0, duties: 0 };
  const pools = await tx.select().from(s.carpools).where(eq(s.carpools.eventId, event.id));
  // Dienste ohne Kind (Trainerstab, Gruppen) hängen nicht an einer Einladung.
  const duties = await tx.select({ taskId: s.helperTasks.id, kind: s.helperTasks.kind, userId: s.helperSignups.userId }).from(s.helperSignups)
    .innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId)).where(and(eq(s.helperTasks.eventId, event.id), isNotNull(s.helperSignups.forPlayerId)));
  const blind = new Set<string>();
  for (const userId of new Set([...pools.map((p) => p.driverUserId), ...duties.map((d) => d.userId)])) {
    try { await loadEventFor(tx, event.id, await loadActorContext(tx, userId, team.clubId, { ignoreMfa: true })); } catch (e) {
      if (!(e instanceof NotFoundException)) throw e;
      blind.add(userId);
    }
  }
  const lostPools = pools.filter((p) => blind.has(p.driverUserId)), lostDuties = duties.filter((d) => blind.has(d.userId));
  if (lostPools.length === 0 && lostDuties.length === 0) return { rides: 0, duties: 0 };
  const base = noticeBase(event, team, await clubTimezone(tx, team.clubId));
  for (const pool of lostPools) {
    const riders = await tx.select({ playerId: s.carpoolRiders.playerId }).from(s.carpoolRiders).where(eq(s.carpoolRiders.carpoolId, pool.id));
    const ride = { ...base, departurePlace: pool.departurePlace, departsAt: pool.departsAt.toISOString() };
    const items: Parameters<typeof enqueueUserNotices>[3] = (await riderNotices(tx, team.clubId, riders, actorId, now, ride)).filter((i) => i.userId !== pool.driverUserId);
    items.push({ userId: pool.driverUserId, payload: { ...ride, forDriver: true, withoutAccess: true } });
    await enqueueUserNotices(tx, team.clubId, "carpool_deleted", items, push);
  }
  if (lostPools.length) await tx.delete(s.carpools).where(inArray(s.carpools.id, lostPools.map((p) => p.id)));
  for (const d of lostDuties) {
    await tx.delete(s.helperSignups).where(and(eq(s.helperSignups.taskId, d.taskId), eq(s.helperSignups.userId, d.userId)));
    await enqueueUserNotices(tx, team.clubId, "helper_removed", [{ userId: d.userId, payload: { ...base, taskKind: d.kind, withoutAccess: true } }], push);
  }
  return { rides: lostPools.length, duties: lostDuties.length };
}
