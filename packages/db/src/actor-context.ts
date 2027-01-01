import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { activeModules, isGrantable, MFA_MODULES, teamsWithAction, type Action, type ActorContext, type GroupGrant, type Membership, type ModuleId } from "@openhockey/shared";
import type { Db } from "./client";
import type { Tx } from "./write";
import * as s from "./schema";
import { staffActiveAt } from "./staff";

/**
 * #324: Gilt die Pflicht zum zweiten Faktor? `MFA_ENFORCE=0` schaltet sie nur für Entwicklung und Tests ab, im Betrieb wirkt der Wert nicht.
 */
export const mfaEnforced = (env: NodeJS.ProcessEnv = process.env) => env.NODE_ENV === "production" || env.MFA_ENFORCE !== "0";

/**
 * Lädt den Rechte-Kontext einmal pro Anfrage. Kein Cache.
 * `ignoreMfa` nur, wo keine Anmeldung dahintersteht und keine sensiblen Daten herauskommen (Kalender-Abo, wer bekommt eine Nachricht).
 */
export async function loadActorContext(db: Db | Tx, userId: string, clubId: string, opts: { ignoreMfa?: boolean } = {}): Promise<ActorContext> {
  const [settings] = await db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const roles = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.userId, userId), eq(s.clubRoles.clubId, clubId)));
  const staff = await db
    .select({ teamId: s.staffAssignments.teamId, role: s.staffAssignments.role })
    .from(s.staffAssignments)
    .innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId))
    .where(and(eq(s.staffAssignments.userId, userId), eq(s.teams.clubId, clubId), staffActiveAt()));

  const membershipsFor = async (playerIds: string[]) => {
    const map = new Map<string, Membership[]>();
    if (playerIds.length === 0) return map;
    const rows = await db.select().from(s.teamMemberships).where(inArray(s.teamMemberships.playerId, playerIds));
    for (const r of rows) {
      const list = map.get(r.playerId) ?? [];
      list.push({ teamId: r.teamId, validFrom: r.validFrom, validTo: r.validTo });
      map.set(r.playerId, list);
    }
    return map;
  };

  const links = await db
    .select({ link: s.parentPlayerLinks, player: s.players })
    .from(s.parentPlayerLinks)
    .innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId))
    .where(and(eq(s.parentPlayerLinks.parentUserId, userId), eq(s.players.clubId, clubId)));
  const own = await db.select().from(s.players).where(and(eq(s.players.userId, userId), eq(s.players.clubId, clubId)));

  const modules = await loadModules(db, clubId);
  const { groupIds, groupGrants } = await loadGroupGrants(db, userId, clubId, modules.has("groups"));
  const memberEntryIds = modules.has("member_area") ? (await db.select({ id: s.memberRelations.entryId }).from(s.memberRelations)
    .where(and(eq(s.memberRelations.userId, userId), eq(s.memberRelations.clubId, clubId)))).map((r) => r.id) : [];
  const [account] = await db.select({ mfa: s.users.twoFactorEnabled }).from(s.users).where(eq(s.users.id, userId));

  const ms = await membershipsFor([...links.map((l) => l.player.id), ...own.map((p) => p.id)]);
  // M14: Teilgruppen der eigenen Spieler und Kinder (für Mitteilungen an Teilgruppen).
  const actorPlayerIds = [...links.map((l) => l.player.id), ...own.map((p) => p.id)];
  const playerSubgroups = actorPlayerIds.length
    ? await db.select({ playerId: s.teamSubgroupMembers.playerId, subgroupId: s.teamSubgroupMembers.subgroupId }).from(s.teamSubgroupMembers)
      .where(inArray(s.teamSubgroupMembers.playerId, actorPlayerIds))
    : [];

  return {
    userId,
    clubId,
    clubRoles: roles.map((r) => r.role),
    staff,
    children: links.map(({ link, player }) => ({
      playerId: player.id,
      birthDate: new Date(player.birthDate),
      validFrom: link.validFrom,
      validTo: link.validTo,
      canViewSchedule: link.canViewSchedule,
      canRsvp: link.canRsvp,
      canViewHelperTasks: link.canViewHelperTasks,
      canViewInjuryNotice: link.canViewInjuryNotice,
      playerOptIn: link.playerOptIn,
      memberships: ms.get(player.id) ?? [],
    })),
    ownPlayer: own[0] ? { playerId: own[0].id, memberships: ms.get(own[0].id) ?? [] } : null,
    parentProxyAgeLimit: settings?.parentProxyAgeLimit ?? 16,
    groupGrants,
    groupIds,
    memberEntryIds,
    modules,
    playerSubgroups,
    mfaMissing: !opts.ignoreMfa && mfaEnforced() && !account?.mfa && MFA_MODULES.some((m) => modules.has(m)),
  };
}

/**
 * Wer `action` in diesem Team hat, über den Trainerstab oder über eine Gruppe (Rechte wie bei der Anmeldung geprüft).
 * Admins nur, wenn ihre Rolle das Recht enthält.
 */
export async function actionHolderIds(db: Db | Tx, clubId: string, teamId: string, action: Action, now = new Date()): Promise<string[]> {
  const staff = await db.selectDistinct({ id: s.staffAssignments.userId }).from(s.staffAssignments).where(and(eq(s.staffAssignments.teamId, teamId), staffActiveAt(now)));
  const members = await db.selectDistinct({ id: s.groupMembers.userId }).from(s.groupGrants).innerJoin(s.groups, eq(s.groups.id, s.groupGrants.groupId))
    .innerJoin(s.groupMembers, eq(s.groupMembers.groupId, s.groups.id)).where(and(eq(s.groups.clubId, clubId), eq(s.groupGrants.action, action)));
  const out: string[] = [];
  for (const id of new Set([...staff, ...members].map((r) => r.id))) {
    const teams = teamsWithAction(await loadActorContext(db, id, clubId, { ignoreMfa: true }), action);
    if (teams === "all" || teams.has(teamId)) out.push(id);
  }
  return out;
}

/** M11: aktive Module des Vereins (gespeicherte Schalter plus Standard aus dem Katalog). */
export async function loadModules(db: Db | Tx, clubId: string): Promise<Set<ModuleId>> {
  const rows = await db.select({ moduleId: s.clubModules.moduleId, enabled: s.clubModules.enabled }).from(s.clubModules).where(eq(s.clubModules.clubId, clubId));
  return activeModules(rows);
}

/**
 * M11: laufende Gruppenmitgliedschaften und ihre Rechte. Bündel der Gruppe (function_id NULL) gelten für alle Mitglieder,
 * Bündel einer Funktion nur für Mitglieder mit dieser Funktion. Nicht vergebbare Aktionen werden verworfen (zweite Sicherung).
 * Modul „groups“ aus: Mitgliedschaften zählen weiter zum Verein, geben aber keine Rechte.
 */
async function loadGroupGrants(db: Db | Tx, userId: string, clubId: string, groupsOn: boolean, now = new Date()) {
  const mems = await db
    .select({ groupId: s.groupMembers.groupId, functionId: s.groupMembers.functionId, teamId: s.groups.teamId, areaId: s.groups.areaId })
    .from(s.groupMembers).innerJoin(s.groups, eq(s.groups.id, s.groupMembers.groupId))
    .where(and(eq(s.groupMembers.userId, userId), eq(s.groups.clubId, clubId), lte(s.groupMembers.validFrom, now),
      or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now))));
  const groupIds = [...new Set(mems.map((m) => m.groupId))];
  if (!groupsOn || groupIds.length === 0) return { groupIds, groupGrants: [] as GroupGrant[] };
  const grants = await db.select().from(s.groupGrants).where(inArray(s.groupGrants.groupId, groupIds));
  const byGroup = new Map<string, GroupGrant>();
  for (const m of mems) {
    const g = byGroup.get(m.groupId) ?? { groupId: m.groupId, teamId: m.teamId, actions: new Set<Action>() };
    for (const x of grants) {
      if (x.groupId !== m.groupId || !isGrantable(x.action)) continue;
      if (x.functionId === null || x.functionId === m.functionId) (g.actions as Set<Action>).add(x.action);
    }
    byGroup.set(m.groupId, g);
  }
  // M14: Bereichsgruppe = dieselben Rechte in jedem Team des Bereichs (auch später angelegten). Aufgelöst hier, damit
  // grantsOf/can()/visibleTeamIds unverändert nur Team- oder Vereinsbündel kennen. Ohne Teams im Bereich: keine Rechte.
  const areaIds = [...new Set(mems.filter((m) => m.areaId).map((m) => m.areaId!))];
  const out: GroupGrant[] = [];
  const areaTeams = areaIds.length
    ? await db.select({ id: s.teams.id, areaId: s.teams.areaId }).from(s.teams).where(and(eq(s.teams.clubId, clubId), inArray(s.teams.areaId, areaIds)))
    : [];
  for (const m of new Map(mems.map((x) => [x.groupId, x])).values()) {
    const g = byGroup.get(m.groupId)!;
    if (g.actions.size === 0) continue;
    if (m.areaId) for (const t of areaTeams) { if (t.areaId === m.areaId) out.push({ groupId: g.groupId, teamId: t.id, actions: g.actions }); }
    else out.push(g);
  }
  return { groupIds, groupGrants: out };
}
