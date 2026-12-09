import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { ageOn } from "@openhockey/shared";
import type { Db } from "./client";
import type { Tx } from "./write";
import * as s from "./schema";

type Q = Db | Tx;

/** Spieler, die zum Zeitpunkt `at` im Team sind (Spielerzeile ohne anonymisierte). */
export async function teamPlayersAt(q: Q, teamId: string, at: Date) {
  return q
    .select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, userId: s.players.userId })
    .from(s.teamMemberships)
    .innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
    .where(and(
      eq(s.teamMemberships.teamId, teamId),
      lte(s.teamMemberships.validFrom, at),
      or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, at)),
      isNull(s.players.anonymizedAt),
    ));
}

export async function playerTeamIdsAt(q: Q, playerId: string, at: Date): Promise<string[]> {
  const rows = await q.select({ teamId: s.teamMemberships.teamId }).from(s.teamMemberships).where(and(
    eq(s.teamMemberships.playerId, playerId),
    lte(s.teamMemberships.validFrom, at),
    or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, at)),
  ));
  return rows.map((r) => r.teamId);
}

/** `notifyEmail`/`notifyPush` sind die persönlichen Schalter; je Kanal entsteht nur dann eine Outbox-Zeile. */
export interface Recipient { userId: string; children: string[]; notifyEmail: boolean; notifyPush: boolean }

/**
 * Wer über Terminänderungen im Team informiert wird: Eltern (aktive Verknüpfung, darf Plan sehen,
 * unter der Altersgrenze oder mit Opt-in) und Spieler mit eigenem Login. Beide Schalter (`notify_email`, `notify_push`) werden mitgeliefert, die Auswahl trifft `enqueueEventNotifications`.
 * Gleiche Regeln wie `visibleTeamIds()`; Trainer bekommen keine Mail zu Terminen ihres eigenen Teams.
 */
export async function eventRecipients(q: Q, teamId: string, clubId: string, at: Date, now = new Date(), exceptUserId?: string): Promise<Recipient[]> {
  const [settings] = await q.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const limit = settings?.parentProxyAgeLimit ?? 16;
  const players = await teamPlayersAt(q, teamId, at);
  if (players.length === 0) return [];
  const byUser = new Map<string, string[]>();
  const add = (u: string, name: string) => byUser.set(u, [...(byUser.get(u) ?? []), name]);
  for (const p of players) if (p.userId) add(p.userId, p.firstName);
  const links = await q.select().from(s.parentPlayerLinks).where(and(
    inArray(s.parentPlayerLinks.playerId, players.map((p) => p.id)),
    eq(s.parentPlayerLinks.canViewSchedule, true),
    lte(s.parentPlayerLinks.validFrom, now),
    or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now)),
  ));
  for (const l of links) {
    const p = players.find((x) => x.id === l.playerId)!;
    if (ageOn(new Date(p.birthDate), now) < limit || l.playerOptIn) add(l.parentUserId, p.firstName);
  }
  const ids = [...byUser.keys()].filter((u) => u !== exceptUserId);
  if (ids.length === 0) return [];
  const users = await q.select({ id: s.users.id, notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush }).from(s.users).where(inArray(s.users.id, ids));
  return users.map((u) => ({ userId: u.id, children: [...new Set(byUser.get(u.id)!)], notifyEmail: u.notifyEmail, notifyPush: u.notifyPush }));
}

/**
 * Reiht je Empfänger und Kanal eine Outbox-Zeile ein: `email` bei `notify_email`, `push` bei `notify_push`
 * und mindestens einem Abo. Mit `pushEnabled: false` (keine VAPID-Schlüssel) entstehen keine Push-Zeilen.
 */
export async function enqueueEventNotifications(
  q: Tx, clubId: string, kind: "event_created" | "event_updated" | "event_cancelled" | "player_transferred",
  recipients: Recipient[], payload: Record<string, unknown>, opts: { pushEnabled?: boolean } = {},
) {
  if (recipients.length === 0) return;
  let withSub = new Set<string>();
  const pushCandidates = opts.pushEnabled ? recipients.filter((r) => r.notifyPush).map((r) => r.userId) : [];
  if (pushCandidates.length > 0) {
    const rows = await q.selectDistinct({ userId: s.pushSubscriptions.userId }).from(s.pushSubscriptions).where(inArray(s.pushSubscriptions.userId, pushCandidates));
    withSub = new Set(rows.map((r) => r.userId));
  }
  const rows = recipients.flatMap((r) => [
    ...(r.notifyEmail ? [{ clubId, userId: r.userId, kind, channel: "email", payload: { ...payload, children: r.children } }] : []),
    ...(withSub.has(r.userId) ? [{ clubId, userId: r.userId, kind, channel: "push", payload: { ...payload, children: r.children } }] : []),
  ]);
  if (rows.length > 0) await q.insert(s.notifications).values(rows);
}

/** Eltern (aktive Verknüpfung, darf Plan sehen, unter Altersgrenze oder mit Opt-in) und der Spieler selbst, mit beiden Schaltern. */
export async function playerRecipients(q: Q, playerId: string, clubId: string, now = new Date()): Promise<Recipient[]> {
  const [settings] = await q.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const limit = settings?.parentProxyAgeLimit ?? 16;
  const [p] = await q.select().from(s.players).where(eq(s.players.id, playerId));
  if (!p || p.anonymizedAt) return [];
  const ids = new Set<string>();
  if (p.userId) ids.add(p.userId);
  const links = await q.select().from(s.parentPlayerLinks).where(and(
    eq(s.parentPlayerLinks.playerId, playerId),
    eq(s.parentPlayerLinks.canViewSchedule, true),
    lte(s.parentPlayerLinks.validFrom, now),
    or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now)),
  ));
  for (const l of links) if (ageOn(new Date(p.birthDate), now) < limit || l.playerOptIn) ids.add(l.parentUserId);
  if (ids.size === 0) return [];
  const users = await q.select({ id: s.users.id, notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush }).from(s.users).where(inArray(s.users.id, [...ids]));
  return users.map((u) => ({ userId: u.id, children: [p.firstName], notifyEmail: u.notifyEmail, notifyPush: u.notifyPush }));
}
