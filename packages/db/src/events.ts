import { and, eq, gt, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { activeModules, ageOn, ROLE_PERMISSIONS, STAFF_ROLES, type ModuleId } from "@openhockey/shared";
import type { Db } from "./client";
import type { Tx } from "./write";
import * as s from "./schema";
import { staffActiveAt } from "./staff";

type Q = Db | Tx;

/** Spieler, die zum Zeitpunkt `at` (oder irgendwann bis `until`, dann je Mitgliedschaft eine Zeile) im Team sind (ohne anonymisierte). */
export async function teamPlayersAt(q: Q, teamId: string, at: Date, until = at) {
  return q
    .select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, userId: s.players.userId, position: s.players.position })
    .from(s.teamMemberships)
    .innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
    .where(and(
      eq(s.teamMemberships.teamId, teamId),
      lte(s.teamMemberships.validFrom, until),
      or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, at)),
      isNull(s.players.anonymizedAt),
    ));
}

/** M14: Was die Regel „eingeladen“ über einen Termin wissen muss. `id` null = noch nicht angelegt (keine Nominierungen). */
export interface InviteEvent { id: string | null; teamId: string; subgroupId: string | null; startsAt: Date }

/**
 * M14: Regel „eingeladen“ als SQL-Bedingung (einzige Stelle; die reine Fassung `invitedBy` in packages/shared spiegelt sie,
 * ein Test vergleicht beide). Ein Spieler ist eingeladen, wenn er zum Terminbeginn im Team ist und
 * (a) „alle Termine“ gilt und der Termin keine Teilgruppe hat oder er in der Teilgruppe ist, oder (b) er nominiert ist.
 * Lädt der Termin nur Nominierte ein (`events.nominated_only`), zählt allein (b). Das liest die Bedingung selbst nach, damit keine Aufrufstelle es vergisst.
 * `ev` sind die Spalten des Termins als SQL (Tabelle `events` oder feste Werte), `player` die Spieler-ID als SQL.
 */
export function invitedSql(ev: { id: SQL; teamId: SQL; subgroupId: SQL; startsAt: SQL }, player: SQL): SQL {
  return sql`exists (select 1 from team_memberships im where im.player_id = ${player} and im.team_id = ${ev.teamId}
    and im.valid_from <= ${ev.startsAt} and (im.valid_to is null or im.valid_to > ${ev.startsAt})
    and ((im.events_scope = 'all' and not exists (select 1 from events ino where ino.id = ${ev.id} and ino.nominated_only) and (${ev.subgroupId} is null or exists (select 1 from team_subgroup_members isg where isg.subgroup_id = ${ev.subgroupId} and isg.player_id = ${player})))
      or exists (select 1 from event_nominations inom where inom.event_id = ${ev.id} and inom.player_id = ${player})))`;
}

/** Spalten eines festen Termins für `invitedSql`. */
export function inviteEventValues(ev: InviteEvent) {
  return { id: sql`${ev.id}::uuid`, teamId: sql`${ev.teamId}::uuid`, subgroupId: sql`${ev.subgroupId}::uuid`, startsAt: sql`${ev.startsAt.toISOString()}::timestamptz` };
}

/** Spalten der Tabelle `events` für `invitedSql` (in Abfragen über Termine). */
export const EVENT_COLUMNS = { id: sql`${s.events.id}`, teamId: sql`${s.events.teamId}`, subgroupId: sql`${s.events.subgroupId}`, startsAt: sql`${s.events.startsAt}` };

/** M14: Spieler, die zu diesem Termin eingeladen sind (gleiche Felder wie `teamPlayersAt`). */
export async function invitedPlayersAt(q: Q, ev: InviteEvent) {
  return q
    .select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, userId: s.players.userId, position: s.players.position })
    .from(s.players)
    .where(and(eq(s.players.clubId, sql`(select club_id from teams where id = ${ev.teamId}::uuid)`), isNull(s.players.anonymizedAt),
      invitedSql(inviteEventValues(ev), sql`${s.players.id}`)));
}

/** M14: Welche dieser Spieler zu welchen dieser Termine eingeladen sind, in einer Abfrage. Schlüssel `eventId:playerId`. */
export async function invitedPairs(q: Q, eventIds: readonly string[], playerIds: readonly string[]): Promise<Set<string>> {
  if (eventIds.length === 0 || playerIds.length === 0) return new Set();
  const r = await q.execute(sql`select e.id as event_id, pp.id as player_id from events e
    cross join unnest(array[${sql.join(playerIds.map((p) => sql`${p}::uuid`), sql`, `)}]) as pp(id)
    where e.id in (${sql.join(eventIds.map((e) => sql`${e}::uuid`), sql`, `)})
    and ${invitedSql({ id: sql`e.id`, teamId: sql`e.team_id`, subgroupId: sql`e.subgroup_id`, startsAt: sql`e.starts_at` }, sql`pp.id`)}`);
  return new Set((r.rows as { event_id: string; player_id: string }[]).map((x) => `${x.event_id}:${x.player_id}`));
}

/** M14: Ist der Spieler zu diesem Termin eingeladen? */
export async function isInvited(q: Q, ev: InviteEvent, playerId: string): Promise<boolean> {
  const r = await q.execute(sql`select ${invitedSql(inviteEventValues(ev), sql`${playerId}::uuid`)} as ok`);
  return !!(r.rows[0] as { ok?: boolean } | undefined)?.ok;
}

/**
 * M14: Zusagen und Mitfahrten zu kommenden, nicht abgesagten Terminen des Teams löschen, zu denen diese Spieler nicht mehr
 * eingeladen sind. Nach Änderungen, die die Einladung wegnehmen: Mitglieder einer Teilgruppe ändern, „alle Termine“ auf
 * „nur nominierte“. `subgroupId`: nur Termine dieser Teilgruppe. Läuft in der Transaktion des Aufrufers.
 */
export async function releaseUninvited(tx: Tx, teamId: string, playerIds: readonly string[], now: Date, subgroupId?: string): Promise<{ rsvps: number; rides: number }> {
  const ids = [...new Set(playerIds)];
  if (ids.length === 0) return { rsvps: 0, rides: 0 };
  const ev = { id: sql`e.id`, teamId: sql`e.team_id`, subgroupId: sql`e.subgroup_id`, startsAt: sql`e.starts_at` };
  const list = sql.join(ids.map((p) => sql`${p}::uuid`), sql`, `);
  const upcoming = sql`e.team_id = ${teamId}::uuid and e.starts_at > ${now.toISOString()}::timestamptz and e.status <> 'cancelled'${subgroupId ? sql` and e.subgroup_id = ${subgroupId}::uuid` : sql``}`;
  const r = await tx.execute(sql`delete from rsvps r using events e where r.event_id = e.id and ${upcoming}
    and r.player_id in (${list}) and not ${invitedSql(ev, sql`r.player_id`)}`);
  const c = await tx.execute(sql`delete from carpool_riders cr using carpools cp, events e where cr.carpool_id = cp.id and cp.event_id = e.id and ${upcoming}
    and cr.player_id in (${list}) and not ${invitedSql(ev, sql`cr.player_id`)}`);
  // M15: Plätze in der Aufstellung kommender Spiele fallen mit weg (sonst stünde ein nicht Eingeladener in der Aufstellung).
  await tx.execute(sql`delete from game_lineups gl using games g, events e where gl.game_id = g.id and g.event_id = e.id and ${upcoming}
    and gl.player_id in (${list}) and not ${invitedSql(ev, sql`gl.player_id`)}`);
  return { rsvps: r.rowCount ?? 0, rides: c.rowCount ?? 0 };
}

export async function playerTeamIdsAt(q: Q, playerId: string, at: Date): Promise<string[]> {
  const rows = await q.select({ teamId: s.teamMemberships.teamId }).from(s.teamMemberships).where(and(
    eq(s.teamMemberships.playerId, playerId),
    lte(s.teamMemberships.validFrom, at),
    or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, at)),
  ));
  return rows.map((r) => r.teamId);
}

/**
 * `notifyEmail`/`notifyPush`/`notifyReminders` sind die persönlichen Schalter; je Kanal entsteht nur dann eine Outbox-Zeile.
 * `playerIds` und `children` gehören paarweise zusammen (gleiche Reihenfolge): Filter laufen über die ID, Texte nutzen den Vornamen.
 */
export interface Recipient {
  userId: string; children: string[]; playerIds: string[]; notifyEmail: boolean; notifyPush: boolean; notifyReminders: boolean;
  /** M7: Das Konto ist das eigene Spielerkonto dieses Spielers (Texte sprechen ihn direkt an). */
  selfPlayerId?: string;
}

/** M7: Vorname des eigenen Spielers, wenn er unter den genannten Kindern ist (für "dich" statt des Namens). */
export function selfNameOf(r: Pick<Recipient, "children" | "playerIds" | "selfPlayerId">): string | undefined {
  if (!r.selfPlayerId) return undefined;
  const i = r.playerIds.indexOf(r.selfPlayerId);
  return i >= 0 ? r.children[i] : undefined;
}

/**
 * Wer über Terminänderungen im Team informiert wird: Eltern (aktive Verknüpfung, darf Plan sehen,
 * unter der Altersgrenze oder mit Opt-in) und Spieler mit eigenem Login. Beide Schalter (`notify_email`, `notify_push`) werden mitgeliefert, die Auswahl trifft `enqueueEventNotifications`.
 * Gleiche Regeln wie `visibleTeamIds()`; Trainer bekommen keine Mail zu Terminen ihres eigenen Teams.
 * Kinder werden je Konto über die Spieler-ID entdoppelt, nicht über den Vornamen (zwei Geschwister können gleich heißen).
 */
export async function eventRecipients(q: Q, teamId: string, clubId: string, at: Date, now = new Date(), exceptUserId?: string,
  /** M14: Termin, zu dem informiert wird: dann nur Eingeladene (Teilgruppe, Nominierung). Ohne: alle im Team (z. B. Mitteilungen). */
  event?: { id: string | null; subgroupId: string | null }): Promise<Recipient[]> {
  const [settings] = await q.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const limit = settings?.parentProxyAgeLimit ?? 16;
  const players = event ? await invitedPlayersAt(q, { id: event.id, subgroupId: event.subgroupId, teamId, startsAt: at }) : await teamPlayersAt(q, teamId, at);
  if (players.length === 0) return [];
  const byUser = new Map<string, Map<string, string>>();
  const add = (u: string, p: { id: string; firstName: string }) => {
    const kids = byUser.get(u) ?? new Map<string, string>();
    kids.set(p.id, p.firstName);
    byUser.set(u, kids);
  };
  const self = new Map<string, string>();
  for (const p of players) if (p.userId) { add(p.userId, p); self.set(p.userId, p.id); }
  const links = await q.select().from(s.parentPlayerLinks).where(and(
    inArray(s.parentPlayerLinks.playerId, players.map((p) => p.id)),
    eq(s.parentPlayerLinks.canViewSchedule, true),
    lte(s.parentPlayerLinks.validFrom, now),
    or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now)),
  ));
  for (const l of links) {
    const p = players.find((x) => x.id === l.playerId)!;
    if (ageOn(new Date(p.birthDate), now) < limit || l.playerOptIn) add(l.parentUserId, p);
  }
  const ids = [...byUser.keys()].filter((u) => u !== exceptUserId);
  if (ids.length === 0) return [];
  const users = await q.select({ id: s.users.id, notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders })
    .from(s.users).where(inArray(s.users.id, ids));
  return users.map((u) => {
    const kids = [...byUser.get(u.id)!.entries()];
    return { userId: u.id, playerIds: kids.map(([id]) => id), children: kids.map(([, name]) => name), notifyEmail: u.notifyEmail, notifyPush: u.notifyPush, notifyReminders: u.notifyReminders, selfPlayerId: self.get(u.id) };
  });
}

/**
 * Reiht je Empfänger und Kanal eine Outbox-Zeile ein: `email` bei `notify_email`, `push` bei `notify_push`
 * und mindestens einem Abo. Mit `pushEnabled: false` (keine VAPID-Schlüssel) entstehen keine Push-Zeilen.
 */
export async function enqueueEventNotifications(
  q: Tx, clubId: string, kind: "event_created" | "event_updated" | "event_cancelled" | "player_transferred" | "player_left",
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
    ...(r.notifyEmail ? [{ clubId, userId: r.userId, kind, channel: "email", payload: { ...payload, children: r.children, selfName: selfNameOf(r) } }] : []),
    ...(withSub.has(r.userId) ? [{ clubId, userId: r.userId, kind, channel: "push", payload: { ...payload, children: r.children, selfName: selfNameOf(r) } }] : []),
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
  const users = await q.select({ id: s.users.id, notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders })
    .from(s.users).where(inArray(s.users.id, [...ids]));
  return users.map((u) => ({ userId: u.id, playerIds: [p.id], children: [p.firstName], notifyEmail: u.notifyEmail, notifyPush: u.notifyPush, notifyReminders: u.notifyReminders,
    selfPlayerId: u.id === p.userId ? p.id : undefined }));
}

export interface Freed { rsvps: number; helpers: number; rides: number }

/**
 * Nimmt Spieler zum Zeitpunkt `effective` aus einem Team: Mitgliedschaft endet, künftige Zusagen, Helfereinträge
 * für das Kind und Mitfahrten zu Terminen dieses Teams ab `effective` werden freigegeben ("Neuverteilung").
 * Ein Weg für Teamwechsel, Austritt, Saisonwechsel und Anonymisieren. Läuft in der Transaktion des Aufrufers.
 * Wirft `ReleaseError`, wenn ein Spieler zum Zeitpunkt nicht im Team ist oder die Mitgliedschaft erst später beginnt.
 */
export async function releasePlayersFromTeam(tx: Tx, teamId: string, playerIds: string[], effective: Date, freeFrom = effective): Promise<Freed & { memberships: { playerId: string; roleInTeam: string; kind: "primary" | "secondary" | "guest"; eventsScope: "all" | "nominated" }[] }> {
  const ids = [...new Set(playerIds)];
  if (ids.length === 0) return { rsvps: 0, helpers: 0, rides: 0, memberships: [] };
  const ms = await tx.select().from(s.teamMemberships).where(and(
    inArray(s.teamMemberships.playerId, ids), eq(s.teamMemberships.teamId, teamId),
    lte(s.teamMemberships.validFrom, effective), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, effective)),
  )).for("update");
  for (const pid of ids) {
    const m = ms.find((x) => x.playerId === pid);
    if (!m) throw new ReleaseError("not_member", pid);
    if (m.validFrom >= effective) throw new ReleaseError("starts_later", pid);
  }
  await tx.update(s.teamMemberships).set({ validTo: effective }).where(inArray(s.teamMemberships.id, ms.map((m) => m.id)));

  const evs = (await tx.select({ id: s.events.id }).from(s.events)
    .where(and(eq(s.events.teamId, teamId), gte(s.events.startsAt, freeFrom)))).map((e) => e.id);
  let rsvps = 0, helpers = 0, rides = 0;
  if (evs.length) {
    rsvps = (await tx.delete(s.rsvps).where(and(inArray(s.rsvps.playerId, ids), inArray(s.rsvps.eventId, evs))).returning()).length;
    // M14: Nominierungen für Termine nach dem Wechsel enden mit.
    await tx.delete(s.eventNominations).where(and(inArray(s.eventNominations.playerId, ids), inArray(s.eventNominations.eventId, evs)));
    // M15: Plätze in Aufstellungen kommender Spiele des Teams ebenso.
    await tx.delete(s.gameLineups).where(and(inArray(s.gameLineups.playerId, ids),
      inArray(s.gameLineups.gameId, tx.select({ id: s.games.id }).from(s.games).where(inArray(s.games.eventId, evs)))));
    const tasks = (await tx.select({ id: s.helperTasks.id }).from(s.helperTasks).where(inArray(s.helperTasks.eventId, evs))).map((t) => t.id);
    if (tasks.length) {
      helpers = (await tx.delete(s.helperSignups)
        .where(and(inArray(s.helperSignups.forPlayerId, ids), inArray(s.helperSignups.taskId, tasks))).returning()).length;
    }
    const pools = (await tx.select({ id: s.carpools.id }).from(s.carpools).where(inArray(s.carpools.eventId, evs))).map((c) => c.id);
    if (pools.length) {
      rides = (await tx.delete(s.carpoolRiders)
        .where(and(inArray(s.carpoolRiders.playerId, ids), inArray(s.carpoolRiders.carpoolId, pools))).returning()).length;
    }
  }
  return { rsvps, helpers, rides, memberships: ms.map((m) => ({ playerId: m.playerId, roleInTeam: m.roleInTeam, kind: m.kind, eventsScope: m.eventsScope })) };
}

export class ReleaseError extends Error {
  constructor(public readonly reason: "not_member" | "starts_later", public readonly playerId: string) {
    super(reason === "not_member" ? "Das Kind ist zum Wirkungszeitpunkt nicht im Team" : "Wirkungszeitpunkt liegt vor dem Beginn der Mitgliedschaft");
  }
}

/**
 * Mails, die unabhängig von `notify_email` rausgehen (Einladungen, Hinweise an Admins). Nur Kanal Mail.
 * Die Zeile enthält nie einen Token: Links erzeugt der Worker erst beim Versand.
 */
export type SystemMailKind = "invite_new" | "invite_existing" | "invite_notice" | "erasure_request" | "consent_revoked" | "carpool_cancelled" | "helper_freed" | "age_limit_notice" | "mfa_changed" | "sensitive_grant" | "connection_failed" | "career_reminder" | "office_changed" | "office_secret_expires" | "office_calendar_failed" | "member_request_received" | "member_request_decided" | "finance_iban_changed" | "applications_waiting" | "applications_limit";
export const SYSTEM_MAIL_KINDS: ReadonlySet<string> = new Set<SystemMailKind>(["invite_new", "invite_existing", "invite_notice", "erasure_request", "consent_revoked", "carpool_cancelled", "helper_freed", "age_limit_notice", "mfa_changed", "sensitive_grant", "connection_failed", "career_reminder", "office_changed", "office_secret_expires", "office_calendar_failed", "member_request_received", "member_request_decided", "finance_iban_changed", "applications_waiting", "applications_limit"]);

/** Hinweise eines abschaltbaren Moduls. Ist es aus, entfallen sie: Der Link führte auf eine Seite ohne Dienst oder Fahrt. */
const KIND_MODULE: Readonly<Record<string, ModuleId>> = {
  reminder_helper: "duties", reminder_open: "duties", helper_removed: "duties", helper_task_deleted: "duties", helper_reopened: "duties",
  helper_taken: "duties", helper_takeover: "duties", helper_freed: "duties",
  carpool_deleted: "carpools", carpool_rider_removed: "carpools", carpool_cancelled: "carpools",
  applications_waiting: "member_applications",
};
async function moduleOff(q: Q, clubId: string, kind: string): Promise<boolean> {
  const id = KIND_MODULE[kind];
  return !!id && !activeModules(await q.select({ moduleId: s.clubModules.moduleId, enabled: s.clubModules.enabled }).from(s.clubModules).where(eq(s.clubModules.clubId, clubId))).has(id);
}

export async function enqueueSystemMail(q: Q, clubId: string, userIds: string[], kind: SystemMailKind, payload: Record<string, unknown> = {}) {
  const ids = [...new Set(userIds)];
  if (ids.length && !(await moduleOff(q, clubId, kind))) await q.insert(s.notifications).values(ids.map((userId) => ({ clubId, userId, kind, channel: "email", payload })));
}

/**
 * M27 Teil D: Mails zum Aufnahmeantrag an Personen ohne Konto (F7). Die Zeile nennt nur die Bestätigung; Adresse und Link holt der Worker beim Versand.
 * `confirm`: bitte bestätigen, `complete`: alle haben bestätigt, `decided`: angenommen oder abgelehnt.
 */
export type ApplicationMailKind = "application_confirm" | "application_complete" | "application_decided";
export async function enqueueApplicationMail(q: Q, clubId: string, confirmationIds: string[], kind: ApplicationMailKind) {
  if (confirmationIds.length) await q.insert(s.notifications).values(confirmationIds.map((confirmationId) => ({ clubId, confirmationId, kind, channel: "email", payload: {} })));
}

/** Aktive Admins eines Vereins (für Hinweise wie Löschanträge). */
export async function clubAdminIds(q: Q, clubId: string): Promise<string[]> {
  return (await q.select({ id: s.clubRoles.userId }).from(s.clubRoles).where(and(eq(s.clubRoles.clubId, clubId), eq(s.clubRoles.role, "admin")))).map((r) => r.id);
}

/** M11: Nur wer Dienste verwalten darf, bekommt Hinweise zu offenen oder frei gewordenen Diensten (Betreuer nicht). */
const HELPER_MANAGING_ROLES = STAFF_ROLES.filter((r) => ROLE_PERMISSIONS[r].actions.has("helper:manage"));

/** Trainerstab des Teams, der Dienste verwaltet; ohne ihn die Admins des Vereins, damit nichts unbemerkt offen bleibt. */
export async function staffOrAdminIds(q: Q, teamId: string, clubId: string, exceptUserId?: string): Promise<string[]> {
  const staff = [...new Set((await q.select({ id: s.staffAssignments.userId }).from(s.staffAssignments)
    .where(and(eq(s.staffAssignments.teamId, teamId), inArray(s.staffAssignments.role, HELPER_MANAGING_ROLES), staffActiveAt())))
    .map((x) => x.id))].filter((id) => id !== exceptUserId);
  if (staff.length) return staff;
  return [...new Set(await clubAdminIds(q, clubId))].filter((id) => id !== exceptUserId);
}

/** M5: Erinnerungen vor Terminen und Diensten. Folgen `notify_reminders` und danach `notify_email`/`notify_push`. */
export type ReminderKind = "reminder_rsvp" | "reminder_helper" | "reminder_open";
export const REMINDER_KINDS: readonly ReminderKind[] = ["reminder_rsvp", "reminder_helper", "reminder_open"];
/**
 * M5: Hinweise bei persönlicher Betroffenheit (Dienst, Fahrt). Keine Systemmails: sie folgen `notify_email`/`notify_push`
 * (wer Mails abbestellt hat, bekommt keine). Erinnerungen zusätzlich `notify_reminders`.
 */
export type UserNoticeKind = ReminderKind
  | "helper_removed" | "helper_task_deleted" | "helper_reopened" | "helper_taken" | "helper_takeover"
  | "carpool_deleted" | "carpool_rider_removed"
  /** M12: neue Mitteilung (Titel im Payload, Text nur in der Mail) und Erinnerung vor Fristende einer Abstimmung. */
  | "announcement" | "poll_reminder"
  /** v0.9.0 Teil D: Fragebogen offen und Erinnerung zur Hälfte der offenen Zeit (Titel nur in der Mail, nie im Push). */
  | "survey_open" | "survey_reminder"
  /** #49: Einwilligung zu Video für ein Kind unter 14 weggefallen, der Trainerstab prüft die Videos. */
  | "video_review";
export const isReminderKind = (kind: string): kind is ReminderKind => (REMINDER_KINDS as readonly string[]).includes(kind);

/**
 * Reiht Hinweise ein: je Eintrag und Kanal eine Zeile, nach den Schaltern des Kontos (Erinnerungen zusätzlich nach `notify_reminders`).
 * Push nur mit `pushEnabled` und mindestens einem Abo. Läuft in der Transaktion des Aufrufers.
 */
export async function enqueueUserNotices(
  q: Q, clubId: string, kind: UserNoticeKind, items: { userId: string; payload: Record<string, unknown> }[], opts: { pushEnabled?: boolean } = {},
): Promise<number> {
  if (items.length === 0 || (await moduleOff(q, clubId, kind))) return 0;
  const ids = [...new Set(items.map((i) => i.userId))];
  const users = await q.select({ id: s.users.id, notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders })
    .from(s.users).where(inArray(s.users.id, ids));
  const flags = new Map(users.map((u) => [u.id, u]));
  const reminder = isReminderKind(kind);
  let withSub = new Set<string>();
  const pushCandidates = opts.pushEnabled ? users.filter((u) => u.notifyPush && (!reminder || u.notifyReminders)).map((u) => u.id) : [];
  if (pushCandidates.length > 0) {
    const rows = await q.selectDistinct({ userId: s.pushSubscriptions.userId }).from(s.pushSubscriptions).where(inArray(s.pushSubscriptions.userId, pushCandidates));
    withSub = new Set(rows.map((r) => r.userId));
  }
  const rows = items.flatMap((i) => {
    const u = flags.get(i.userId);
    if (!u || (reminder && !u.notifyReminders)) return [];
    return [
      ...(u.notifyEmail ? [{ clubId, userId: i.userId, kind, channel: "email", payload: i.payload }] : []),
      ...(withSub.has(i.userId) ? [{ clubId, userId: i.userId, kind, channel: "push", payload: i.payload }] : []),
    ];
  });
  if (rows.length > 0) await q.insert(s.notifications).values(rows);
  return rows.length;
}

/** M10: ein geplanter Termin derselben Halle, der sich mit einem neuen Zeitraum überschneidet. */
export interface VenueConflict { eventId: string; teamId: string; teamName: string; type: string; startsAt: Date; endsAt: Date }

/**
 * M10: Überschneidungen in einer Halle. Prüft alle Zeiträume (z. B. eine Serie mit bis zu 52 Terminen) in einer Abfrage
 * gegen geplante Termine derselben Halle im Verein; abgesagte Termine zählen nicht. `excludeEventId`: der Termin selbst beim Ändern.
 * Bewusst nur eine Warnung (Teams teilen sich oft eine Eisfläche), darum kein Ausschlusszwang in der Datenbank.
 */
export async function venueConflicts(
  q: Q, clubId: string, venueId: string, ranges: { startsAt: Date; endsAt: Date }[], excludeEventId?: string,
): Promise<VenueConflict[]> {
  if (ranges.length === 0) return [];
  // Als Array-Literal übergeben: ein JS-Array würde drizzle in einzelne Parameter auffächern. ISO-Zeiten enthalten weder Komma noch Anführungszeichen.
  const starts = `{${ranges.map((r) => r.startsAt.toISOString()).join(",")}}`;
  const ends = `{${ranges.map((r) => r.endsAt.toISOString()).join(",")}}`;
  const rows = await q
    .selectDistinct({ eventId: s.events.id, teamId: s.events.teamId, teamName: s.teams.name, type: s.events.type, startsAt: s.events.startsAt, endsAt: s.events.endsAt })
    .from(s.events)
    .innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(and(
      eq(s.events.venueId, venueId),
      eq(s.teams.clubId, clubId),
      eq(s.events.status, "planned"),
      excludeEventId ? ne(s.events.id, excludeEventId) : undefined,
      sql`exists (select 1 from unnest(${starts}::timestamptz[], ${ends}::timestamptz[]) as r(s, e)
                  where tstzrange(${s.events.startsAt}, ${s.events.endsAt}, '[)') && tstzrange(r.s, r.e, '[)'))`,
    ));
  return rows.sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
}

/**
 * M14: Art einer neuen, offenen Zugehörigkeit ab `from`, wenn niemand sie angibt: Stammteam, solange kein Stammteam ab dann
 * läuft, sonst Zweitteam mit allen Terminen (so verhält sich ein zweites Team wie vor M14).
 */
export async function defaultMembershipKind(q: Q, playerId: string, from: Date): Promise<{ kind: "primary" | "secondary"; eventsScope: "all" }> {
  const [p] = await q.select({ id: s.teamMemberships.id }).from(s.teamMemberships).where(and(
    eq(s.teamMemberships.playerId, playerId), eq(s.teamMemberships.kind, "primary"),
    or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, from)),
  )).limit(1);
  return { kind: p ? "secondary" : "primary", eventsScope: "all" };
}
