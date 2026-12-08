import { and, eq, inArray } from "drizzle-orm";
import type { ActorContext, Membership } from "@openhockey/shared";
import type { Db } from "./client";
import * as s from "./schema";

/** Lädt den Rechte-Kontext einmal pro Anfrage. Kein Cache. */
export async function loadActorContext(db: Db, userId: string, clubId: string): Promise<ActorContext> {
  const [settings] = await db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const roles = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.userId, userId), eq(s.clubRoles.clubId, clubId)));
  const staff = await db
    .select({ teamId: s.staffAssignments.teamId, role: s.staffAssignments.role })
    .from(s.staffAssignments)
    .innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId))
    .where(and(eq(s.staffAssignments.userId, userId), eq(s.teams.clubId, clubId)));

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

  const ms = await membershipsFor([...links.map((l) => l.player.id), ...own.map((p) => p.id)]);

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
  };
}
