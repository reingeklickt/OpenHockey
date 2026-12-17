import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { grantsOf, hasClubRelation, subgroupsSeen, visibleTeamIds, type ActorContext, type AnnouncementTarget } from "@openhockey/shared";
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
  const clubCond = hasClubRelation(actor) ? sql`(t.team_id is null and t.group_id is null and t.subgroup_id is null)` : sql`false`;
  // M14: Teilgruppe: Mitglied (eigener Spieler, Kind mit Planansicht) oder Teamsicht über ein Rechtebündel (wie canReadAnnouncement).
  const own = [...subgroupsSeen(actor, now)];
  const bundles = grantsOf(actor).filter((b) => b.actions.has("team:view"));
  const bundleTeams = [...new Set(bundles.map((b) => b.teamId).filter((x): x is string => x !== null))];
  const subByTeam = bundles.some((b) => b.teamId === null) ? sql`t.subgroup_id is not null`
    : bundleTeams.length ? sql`t.subgroup_id in (select sg.id from team_subgroups sg where sg.team_id in (${sql.join(bundleTeams.map((x) => sql`${x}`), sql`, `)}))` : sql`false`;
  const subCond = own.length ? sql`(t.subgroup_id in (${sql.join(own.map((x) => sql`${x}`), sql`, `)}) or ${subByTeam})` : subByTeam;
  return sql`(${s.announcements.clubId} = ${actor.clubId} and (${s.announcements.authorUserId} = ${actor.userId} or exists (
    select 1 from announcement_targets t where t.announcement_id = ${s.announcements.id} and (${teamCond} or ${groupCond} or ${subCond} or ${clubCond}))))`;
}

export interface TargetRow { teamId: string | null; groupId: string | null; teamName: string | null; groupName: string | null; groupTeamName: string | null;
  /** M14: Teilgruppe mit ihrem Team. */
  subgroupId: string | null; subgroupName: string | null; subgroupTeamId: string | null; subgroupTeamName: string | null }

export async function targetsOf(q: Q, ids: string[]): Promise<Map<string, TargetRow[]>> {
  const out = new Map<string, TargetRow[]>();
  if (!ids.length) return out;
  const rows = await q.select({
    announcementId: s.announcementTargets.announcementId, teamId: s.announcementTargets.teamId, groupId: s.announcementTargets.groupId,
    teamName: s.teams.name, groupName: s.groups.name, groupTeamName: sql<string | null>`(select tt.name from teams tt where tt.id = "groups"."team_id")`,
    subgroupId: s.announcementTargets.subgroupId, subgroupName: s.teamSubgroups.name, subgroupTeamId: s.teamSubgroups.teamId,
    subgroupTeamName: sql<string | null>`(select st.name from teams st where st.id = ${s.teamSubgroups.teamId})`,
  }).from(s.announcementTargets)
    .leftJoin(s.teamSubgroups, eq(s.teamSubgroups.id, s.announcementTargets.subgroupId))
    .leftJoin(s.teams, eq(s.teams.id, s.announcementTargets.teamId))
    .leftJoin(s.groups, eq(s.groups.id, s.announcementTargets.groupId))
    .where(inArray(s.announcementTargets.announcementId, ids)).orderBy(asc(s.teams.name), asc(s.groups.name));
  for (const { announcementId, ...r } of rows) out.set(announcementId, [...(out.get(announcementId) ?? []), r]);
  return out;
}

export const asTargets = (rows: TargetRow[]): AnnouncementTarget[] =>
  rows.map((r) => (r.teamId ? { teamId: r.teamId } : r.groupId ? { groupId: r.groupId }
    : r.subgroupId ? { subgroupId: r.subgroupId, subgroupTeamId: r.subgroupTeamId! } : { club: true as const }));

/** Kurzer Text für Mail, Push und Liste: „U11, U13“, „Vorstand“, „ganzer Verein“. */
export function targetLabel(rows: TargetRow[]): string {
  if (rows.some((r) => !r.teamId && !r.groupId && !r.subgroupId)) return "ganzer Verein";
  return rows.map((r) => r.teamName ?? (r.subgroupId ? `${r.subgroupTeamName ?? "?"}: ${r.subgroupName}` : r.groupTeamName ? `${r.groupTeamName}: ${r.groupName}` : r.groupName) ?? "?").join(", ");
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
    if ("subgroupId" in t) {
      // M14: Spieler der Teilgruppe, die jetzt im Team sind (ihre Eltern und Spielerkonten), dazu der Trainerstab des Teams.
      const members = new Set((await q.select({ id: s.teamSubgroupMembers.playerId }).from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, t.subgroupId))).map((x) => x.id));
      for (const r of await eventRecipients(q, t.subgroupTeamId, clubId, now, now)) {
        const kids = r.playerIds.map((id, i) => ({ id, name: r.children[i]! })).filter((k) => members.has(k.id));
        if (!kids.length) continue;
        users.add(r.userId);
        const list = playersByUser.get(r.userId) ?? [];
        kids.forEach((k) => { if (!list.some((x) => x.id === k.id)) list.push(k); });
        playersByUser.set(r.userId, list);
      }
      const staff = await q.select({ id: s.staffAssignments.userId }).from(s.staffAssignments).where(and(eq(s.staffAssignments.teamId, t.subgroupTeamId), staffActiveAt(now)));
      staff.forEach((x) => users.add(x.id));
    } else if ("teamId" in t) {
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
      isNull(s.announcementTargets.teamId), isNull(s.announcementTargets.groupId), isNull(s.announcementTargets.subgroupId))).limit(1);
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
