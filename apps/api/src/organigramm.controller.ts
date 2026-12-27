import { Controller, ForbiddenException, Get, Inject, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { can, visibleTeamIds, type ActorContext } from "@openhockey/shared";
import { schema as s, staffActiveAt, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { requireActor } from "./http";
import { RequiresModule } from "./module-key";
import { publicPartners } from "./partners.controller";
import { DB } from "./tokens";

/**
 * M11 Teil C: Organigramm „Wer ist wer“. Zeigt Gruppen des Vereins und der laufenden Teams mit Funktionen und laufenden Mitgliedern.
 * Sichtbarkeit je Gruppe: `club` alle im Verein, `team` alle mit Bezug zum Team, `group` nur Mitglieder (und wer Gruppen pflegt).
 * Kontaktwege nur, wenn die Person sie freigegeben UND „auch in Wer ist wer zeigen“ eingeschaltet hat (eigene Einwilligung, M11).
 */
/** Sieht die Person diese Gruppe in „Wer ist wer“? Eine Stelle für Organigramm und Suche (M12). */
export function orgGroupVisible(
  a: ActorContext, g: { id: string; teamId: string | null; visibility: string }, teamArchivedAt: Date | null,
  teamsSeen: Set<string> | "all", manager: boolean, now: Date,
): boolean {
  if (teamArchivedAt && teamArchivedAt <= now) return false; // Gruppen alter Saisons gehören nicht mehr ins aktuelle Organigramm
  if (manager || a.groupIds.includes(g.id)) return true;
  if (g.visibility === "club") return true;
  if (g.visibility === "team") return g.teamId !== null && (teamsSeen === "all" || teamsSeen.has(g.teamId));
  return false;
}

@ApiTags("groups")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("groups")
export class OrganigrammController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Trainerstab der laufenden Teams, die die Person sieht (wie im Kader): Name, Rolle, Aufgabe. Kontakt nur mit Freigabe für „Wer ist wer“. */
  private async staffOf(clubId: string, teamsSeen: Set<string> | "all", now: Date) {
    const rows = await this.db
      .select({ teamId: s.teams.id, teamName: s.teams.name, areaName: s.areas.name, archivedAt: s.teams.archivedAt, userId: s.users.id, name: s.users.name, email: s.users.email, role: s.staffAssignments.role, title: s.staffAssignments.title,
        phone: s.personProfiles.phone, sharePhone: s.personProfiles.sharePhone, shareEmail: s.personProfiles.shareEmail, shareInOrg: s.personProfiles.shareInOrg })
      .from(s.staffAssignments).innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId)).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId))
      .leftJoin(s.areas, eq(s.areas.id, s.teams.areaId))
      .leftJoin(s.personProfiles, and(eq(s.personProfiles.userId, s.users.id), eq(s.personProfiles.clubId, clubId)))
      // M14: Teams nach Bereich (Reihenfolge des Vereins, ohne Bereich zuletzt), dann nach Name.
      .where(and(eq(s.teams.clubId, clubId), staffActiveAt(now))).orderBy(sql`${s.areas.sort} nulls last`, asc(s.areas.name), asc(s.teams.name), asc(s.users.name));
    const byTeam = new Map<string, { teamId: string; teamName: string; areaName: string | null; staff: { userId: string; name: string; role: string; title: string | null; phone: string | null; email: string | null }[] }>();
    for (const r of rows) {
      if (r.archivedAt && r.archivedAt <= now) continue;
      if (teamsSeen !== "all" && !teamsSeen.has(r.teamId)) continue;
      const t = byTeam.get(r.teamId) ?? { teamId: r.teamId, teamName: r.teamName, areaName: r.areaName, staff: [] };
      t.staff.push({ userId: r.userId, name: r.name, role: r.role, title: r.title,
        phone: r.shareInOrg && r.sharePhone ? r.phone : null, email: r.shareInOrg && r.shareEmail ? r.email : null });
      byTeam.set(r.teamId, t);
    }
    return [...byTeam.values()];
  }

  @Get("organigramm")
  async organigramm(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "org:view", { type: "club", clubId: a.clubId }, now)) throw new ForbiddenException();
    const manager = can(a, "group:manage", { type: "club", clubId: a.clubId }, now);
    const teamsSeen = visibleTeamIds(a, now);
    const rows = await this.db.select({ g: s.groups, teamName: s.teams.name, archivedAt: s.teams.archivedAt, areaName: s.areas.name })
      .from(s.groups).leftJoin(s.teams, eq(s.teams.id, s.groups.teamId)).leftJoin(s.areas, eq(s.areas.id, s.groups.areaId))
      .where(eq(s.groups.clubId, a.clubId)).orderBy(asc(s.groups.sort), asc(s.groups.name));
    const visible = rows.filter(({ g, archivedAt }) => orgGroupVisible(a, g, archivedAt, teamsSeen, manager, now));
    const staff = await this.staffOf(a.clubId, teamsSeen, now);
    const partners = await publicPartners(this.db, a, now);
    if (visible.length === 0) return { groups: [], teams: staff, partners };
    const ids = visible.map((x) => x.g.id);
    const fns = await this.db.select().from(s.groupFunctions).where(inArray(s.groupFunctions.groupId, ids)).orderBy(asc(s.groupFunctions.sort), asc(s.groupFunctions.name));
    const members = await this.db
      .select({ groupId: s.groupMembers.groupId, functionId: s.groupMembers.functionId, userId: s.users.id, name: s.users.name, email: s.users.email,
        phone: s.personProfiles.phone, sharePhone: s.personProfiles.sharePhone, shareEmail: s.personProfiles.shareEmail, shareInOrg: s.personProfiles.shareInOrg })
      .from(s.groupMembers).innerJoin(s.users, eq(s.users.id, s.groupMembers.userId))
      .leftJoin(s.personProfiles, and(eq(s.personProfiles.userId, s.groupMembers.userId), eq(s.personProfiles.clubId, a.clubId)))
      .where(and(inArray(s.groupMembers.groupId, ids), lte(s.groupMembers.validFrom, now), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now))))
      .orderBy(asc(s.users.name));
    const person = (m: (typeof members)[number]) => ({
      userId: m.userId, name: m.name,
      phone: m.shareInOrg && m.sharePhone ? m.phone : null,
      email: m.shareInOrg && m.shareEmail ? m.email : null,
    });
    return {
      teams: staff, partners,
      groups: visible.map(({ g, teamName, areaName }) => {
        const own = members.filter((m) => m.groupId === g.id);
        const groupFns = fns.filter((f) => f.groupId === g.id);
        return {
          id: g.id, name: g.name, description: g.description, teamId: g.teamId, teamName, areaId: g.areaId, areaName, visibility: g.visibility,
          functions: [
            ...groupFns.map((f) => ({ id: f.id, name: f.name, people: own.filter((m) => m.functionId === f.id).map(person) })),
            // Mitglieder ohne Funktion zuletzt, ohne Überschrift.
            { id: null, name: null, people: own.filter((m) => m.functionId === null).map(person) },
          ].filter((f) => f.people.length > 0),
        };
      }),
    };
  }
}
