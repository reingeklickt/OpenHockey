import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { hasClubRelation, visibleTeamIds, type ActorContext, type AnnouncementTarget } from "@openhockey/shared";
import { clubPeopleIds, eventRecipients, groupMemberIds, staffActiveAt, schema as s, type Db, type Tx } from "@openhockey/db";

type Q = Db | Tx;

/**
 * M12: Die SQL-Fassung von `canReadAnnouncement` (packages/shared/src/permissions.ts) für Listen und Suche.
 * Gleiche Regel: Absender, Team wie Termine (`visibleTeamIds`), laufende Gruppenmitgliedschaft, Verein bei jedem Bezug.
 * `m12.test.ts` prüft, dass beide für dieselben Personen gleich entscheiden.
 */
export function readableWhere(actor: ActorContext, now: Date): SQL {
  const teams = visibleTeamIds(actor, now);
  const teamCond = teams === "all" ? sql`t.team_id is not null` : teams.size ? sql`t.team_id in (${sql.join([...teams].map((x) => sql`${x}`), sql`, `)})` : sql`false`;
  const groupCond = actor.groupIds.length ? sql`t.group_id in (${sql.join(actor.groupIds.map((x) => sql`${x}`), sql`, `)})` : sql`false`;
  const clubCond = hasClubRelation(actor) ? sql`(t.team_id is null and t.group_id is null)` : sql`false`;
  return sql`(${s.announcements.clubId} = ${actor.clubId} and (${s.announcements.authorUserId} = ${actor.userId} or exists (
    select 1 from announcement_targets t where t.announcement_id = ${s.announcements.id} and (${teamCond} or ${groupCond} or ${clubCond}))))`;
}

export interface TargetRow { teamId: string | null; groupId: string | null; teamName: string | null; groupName: string | null; groupTeamName: string | null }

export async function targetsOf(q: Q, ids: string[]): Promise<Map<string, TargetRow[]>> {
  const out = new Map<string, TargetRow[]>();
  if (!ids.length) return out;
  const rows = await q.select({
    announcementId: s.announcementTargets.announcementId, teamId: s.announcementTargets.teamId, groupId: s.announcementTargets.groupId,
    teamName: s.teams.name, groupName: s.groups.name, groupTeamName: sql<string | null>`(select tt.name from teams tt where tt.id = "groups"."team_id")`,
  }).from(s.announcementTargets)
    .leftJoin(s.teams, eq(s.teams.id, s.announcementTargets.teamId))
    .leftJoin(s.groups, eq(s.groups.id, s.announcementTargets.groupId))
    .where(inArray(s.announcementTargets.announcementId, ids)).orderBy(asc(s.teams.name), asc(s.groups.name));
  for (const { announcementId, ...r } of rows) out.set(announcementId, [...(out.get(announcementId) ?? []), r]);
  return out;
}

export const asTargets = (rows: TargetRow[]): AnnouncementTarget[] =>
  rows.map((r) => (r.teamId ? { teamId: r.teamId } : r.groupId ? { groupId: r.groupId } : { club: true as const }));

/** Kurzer Text für Mail, Push und Liste: „U11, U13“, „Vorstand“, „ganzer Verein“. */
export function targetLabel(rows: TargetRow[]): string {
  if (rows.some((r) => !r.teamId && !r.groupId)) return "ganzer Verein";
  return rows.map((r) => r.teamName ?? (r.groupTeamName ? `${r.groupTeamName}: ${r.groupName}` : r.groupName) ?? "?").join(", ");
}

/**
 * Empfänger (Konten) einer Mitteilung jetzt, ohne Absender. Team: Eltern mit Plan-Recht und Spielerkonten wie bei Terminen
 * (`eventRecipients`) plus Trainerstab des Teams; Gruppe: laufende Mitglieder; Verein: alle mit Bezug (`club_people`).
 * Wird beim Senden (Versand) und beim Öffnen (Gelesen „x von y“) gleich berechnet.
 * `playersByUser`: bei Teamzielen die Spieler je Konto (für Erinnerungen „für Ben“).
 */
export async function recipientsOf(q: Q, clubId: string, targets: AnnouncementTarget[], now: Date, exceptUserId: string | null) {
  const users = new Set<string>();
  const playersByUser = new Map<string, { id: string; name: string }[]>();
  for (const t of targets) {
    if ("teamId" in t) {
      for (const r of await eventRecipients(q, t.teamId, clubId, now, now)) {
        users.add(r.userId);
        const list = playersByUser.get(r.userId) ?? [];
        r.playerIds.forEach((id, i) => { if (!list.some((x) => x.id === id)) list.push({ id, name: r.children[i]! }); });
        playersByUser.set(r.userId, list);
      }
      const staff = await q.select({ id: s.staffAssignments.userId }).from(s.staffAssignments).where(and(eq(s.staffAssignments.teamId, t.teamId), staffActiveAt(now)));
      staff.forEach((x) => users.add(x.id));
    } else if ("groupId" in t) {
      (await groupMemberIds(q, t.groupId, clubId, now)).forEach((id) => users.add(id));
    } else {
      (await clubPeopleIds(q, clubId)).forEach((id) => users.add(id));
    }
  }
  if (exceptUserId) users.delete(exceptUserId);
  // Gelöschte Konten (anonymisiert) bekommen nichts.
  const ids = [...users];
  const alive = ids.length ? (await q.select({ id: s.users.id }).from(s.users).where(and(inArray(s.users.id, ids), sql`${s.users.email} not like 'deleted+%@invalid'`))).map((x) => x.id) : [];
  return { userIds: alive, playersByUser };
}

/** Mitteilungen mit Vereinsziel, die dieser Absender in den letzten `ms` geschickt hat (Schutz gegen Doppelsenden). */
export async function recentClubWide(q: Q, clubId: string, authorId: string, since: Date) {
  const r = await q.select({ id: s.announcements.id }).from(s.announcements)
    .innerJoin(s.announcementTargets, eq(s.announcementTargets.announcementId, s.announcements.id))
    .where(and(eq(s.announcements.clubId, clubId), eq(s.announcements.authorUserId, authorId), sql`${s.announcements.createdAt} > ${since}`,
      isNull(s.announcementTargets.teamId), isNull(s.announcementTargets.groupId))).limit(1);
  return r.length > 0;
}

/** Zahl ungelesener Mitteilungen (Navigation, `/me`). Eigene zählen nicht. */
export async function unreadCount(q: Q, actor: ActorContext, now: Date): Promise<number> {
  const [r] = await q.select({ n: sql<number>`count(*)::int` }).from(s.announcements).where(and(
    readableWhere(actor, now),
    sql`${s.announcements.authorUserId} is distinct from ${actor.userId}`,
    sql`not exists (select 1 from announcement_reads r where r.announcement_id = ${s.announcements.id} and r.user_id = ${actor.userId})`,
  ));
  return r?.n ?? 0;
}
