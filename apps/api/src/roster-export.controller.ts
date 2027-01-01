import { Controller, ForbiddenException, Get, Inject, NotFoundException, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import {
  can, localDate, ROSTER_FIELD_HEADERS, ROSTER_FIELD_HEADERS_EN, ROSTER_FIELDS, ROSTER_VALUE_LABELS, rosterExportQuerySchema,
  type ActorContext, type RosterFieldKey, type RosterFieldNeed,
} from "@openhockey/shared";
import { schema as s, staffActiveAt, teamPlayersAt, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { CostlyRoute, DOWNLOAD_LIMIT } from "./costly";
import { csvCell } from "./csv-import";
import { clubTimezone } from "./event-access";
import { parse, requireActor } from "./http";
import { requestLocale } from "./i18n-filter";
import { DB } from "./tokens";
import { z } from "zod";

const optionsQuery = z.object({ teamId: z.string().uuid().optional(), areaId: z.string().uuid().optional() }).strict()
  .refine((q) => (q.teamId ? 1 : 0) + (q.areaId ? 1 : 0) === 1, { message: "Genau ein Team oder eine Abteilung angeben", path: ["teamId"] });

type Team = { id: string; name: string };

/**
 * #95: Kader- und Personenliste eines Teams oder einer Abteilung als CSV mit frei gewählten Feldern.
 * Jedes Feld braucht ein Recht (packages/shared/src/roster-export.ts), geprüft für jedes Team der Liste. Bei einer Abteilung zählen
 * nur die laufenden Teams, deren Kader die Person sehen darf. Jeder Export steht im Protokoll (wer, welche Teams, welche Felder).
 */
@ApiTags("export")
@Controller("roster-export")
@UseGuards(AuthGuard)
export class RosterExportController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Teams der Liste und welche Felder die Person dafür wählen darf. */
  @Get("options")
  async options(@Query() query: unknown, @Req() req: any) {
    const a = requireActor(req);
    const q = parse(optionsQuery, query);
    const now = new Date();
    const teams = await this.teamsOf(a, q, now);
    const may = this.may(a, teams, now);
    return {
      teams,
      fields: ROSTER_FIELDS.map((f) => ({ key: f.key, part: f.part, allowed: may[f.need] })),
    };
  }

  @Get()
  @CostlyRoute(DOWNLOAD_LIMIT)
  async export(@Query() query: unknown, @Req() req: any) {
    const a = requireActor(req);
    const q = parse(rosterExportQuerySchema, query);
    const now = new Date();
    const teams = await this.teamsOf(a, q, now);
    const may = this.may(a, teams, now);
    const fields = q.fields.map((k) => ROSTER_FIELDS.find((f) => f.key === k)!);
    if (fields.some((f) => !may[f.need])) throw new ForbiddenException("Dieses Feld darfst du für diese Liste nicht exportieren");
    const locale = requestLocale(req);
    const tz = await clubTimezone(this.db, a.clubId);
    const playerFields: RosterFieldKey[] = fields.filter((f) => f.part === "player").map((f) => f.key);
    const staffFields: RosterFieldKey[] = fields.filter((f) => f.part === "staff").map((f) => f.key);

    const rows: (string | number | null)[][] = [];
    const both = playerFields.length > 0 && staffFields.length > 0;
    const keys: RosterFieldKey[] = [...playerFields, ...staffFields];
    const header = keys.map((k) => (locale === "en" ? ROSTER_FIELD_HEADERS_EN : ROSTER_FIELD_HEADERS)[k]);
    const L = ROSTER_VALUE_LABELS[locale === "en" ? "en" : "de"];
    let count = 0;
    for (const team of teams) {
      if (playerFields.length) {
        for (const r of await this.playerRows(a, team, playerFields, now, tz, L)) {
          rows.push([...(both ? [locale === "en" ? "Athlete" : "Athlet"] : []), ...keys.map((k) => (playerFields.includes(k) ? r[k] ?? null : null))]);
          count++;
        }
      }
      if (staffFields.length) {
        for (const r of await this.staffRows(a, team, staffFields, now, tz, L)) {
          rows.push([...(both ? [locale === "en" ? "Staff" : "Trainerstab"] : []), ...keys.map((k) => (staffFields.includes(k) ? r[k] ?? null : null))]);
          count++;
        }
      }
    }
    // Wer wann welche Felder welcher Teams exportiert hat. Löschung mit dem übrigen Protokoll (retention.ts, 12 Monate).
    await this.db.insert(s.auditLog).values({ clubId: a.clubId, actorId: a.userId, action: "roster:export", subject: { teamIds: teams.map((t) => t.id), fields: keys, rows: count } });
    const lines = [[...(both ? [locale === "en" ? "Group" : "Gruppe"] : []), ...header], ...rows].map((r) => r.map((x) => csvCell(x)).join(";"));
    const name = teams.length === 1 ? teams[0]!.name : q.areaId ? "abteilung" : "liste";
    const safe = name.toLowerCase().replace(/[^a-z0-9äöüß-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "liste";
    return { filename: `kader-${safe}-${localDate(now, tz)}.csv`, csv: `\uFEFF${lines.join("\r\n")}\r\n`, rows: count };
  }

  /** Teams der Liste: ein Team oder alle laufenden Teams einer Abteilung, nur mit Sicht auf den Kader (sonst 404). */
  private async teamsOf(a: ActorContext, q: { teamId?: string; areaId?: string }, now: Date): Promise<Team[]> {
    const where = q.teamId ? eq(s.teams.id, q.teamId) : eq(s.teams.areaId, q.areaId!);
    const all = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams)
      .where(and(where, eq(s.teams.clubId, a.clubId), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now)))).orderBy(asc(s.teams.name));
    const seen = all.filter((t) => can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId: t.id }, now));
    if (!seen.length) throw new NotFoundException();
    return seen;
  }

  private may(a: ActorContext, teams: Team[], now: Date): Record<RosterFieldNeed, boolean> {
    return {
      team: true,
      manage: can(a, "player:manage", { type: "club", clubId: a.clubId }, now),
      contacts: a.modules.has("contacts") && teams.every((t) => can(a, "contacts:view", { type: "team", clubId: a.clubId, teamId: t.id }, now)),
    };
  }

  /** Nur Freigegebenes, wie in der Kontaktliste: Telefon bzw. E-Mail mit Freigabe. */
  private async sharedOf(clubId: string, users: { id: string; name: string; email: string }[]) {
    const ids = users.map((u) => u.id);
    const profiles = ids.length ? await this.db.select().from(s.personProfiles).where(and(eq(s.personProfiles.clubId, clubId), inArray(s.personProfiles.userId, ids))) : [];
    return (u: { id: string; name: string; email: string }, withName: boolean) => {
      const p = profiles.find((x) => x.userId === u.id);
      const parts = [p?.sharePhone && p.phone ? p.phone : null, p?.shareEmail ? u.email : null].filter(Boolean);
      return parts.length ? `${withName ? `${u.name}: ` : ""}${parts.join(", ")}` : null;
    };
  }

  private async playerRows(a: ActorContext, team: Team, fields: RosterFieldKey[], now: Date, tz: string, L: (typeof ROSTER_VALUE_LABELS)["de" | "en"]) {
    const players = (await teamPlayersAt(this.db, team.id, now)).sort((x, y) => x.lastName.localeCompare(y.lastName, "de") || x.firstName.localeCompare(y.firstName, "de"));
    const ids = players.map((p) => p.id);
    if (!ids.length) return [];
    const ms = await this.db.select({ playerId: s.teamMemberships.playerId, kind: s.teamMemberships.kind, position: s.teamMemberships.position }).from(s.teamMemberships)
      .where(and(eq(s.teamMemberships.teamId, team.id), inArray(s.teamMemberships.playerId, ids), lte(s.teamMemberships.validFrom, now), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
    const numbers = await this.db.select({ playerId: s.playerNumbers.playerId, number: s.playerNumbers.number }).from(s.playerNumbers)
      .where(and(eq(s.playerNumbers.teamId, team.id), inArray(s.playerNumbers.playerId, ids)));
    const subs = fields.includes("subgroups") ? await this.db.select({ playerId: s.teamSubgroupMembers.playerId, name: s.teamSubgroups.name }).from(s.teamSubgroupMembers)
      .innerJoin(s.teamSubgroups, eq(s.teamSubgroups.id, s.teamSubgroupMembers.subgroupId))
      .where(and(eq(s.teamSubgroups.teamId, team.id), inArray(s.teamSubgroupMembers.playerId, ids))).orderBy(asc(s.teamSubgroups.sort), asc(s.teamSubgroups.name)) : [];
    const needParents = fields.some((k) => k === "parents" || k === "parent_emails" || k === "shared_contacts");
    const parents = needParents ? await this.db.select({ playerId: s.parentPlayerLinks.playerId, id: s.users.id, name: s.users.name, email: s.users.email })
      .from(s.parentPlayerLinks).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId))
      .where(and(inArray(s.parentPlayerLinks.playerId, ids), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))))
      .orderBy(asc(s.users.name)) : [];
    const selfIds = players.map((p) => p.userId).filter((x): x is string => !!x);
    const selfUsers = selfIds.length && fields.some((k) => k === "player_email" || k === "shared_contacts")
      ? await this.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(inArray(s.users.id, selfIds)) : [];
    const shared = fields.includes("shared_contacts") ? await this.sharedOf(a.clubId, [...parents, ...selfUsers]) : null;
    return players.map((p) => {
      const m = ms.find((x) => x.playerId === p.id);
      const pos = m?.position ?? p.position;
      const self = selfUsers.find((u) => u.id === p.userId);
      const ps = parents.filter((x) => x.playerId === p.id);
      const row: Partial<Record<RosterFieldKey, string | number | null>> = {
        team: team.name, last_name: p.lastName, first_name: p.firstName,
        number: numbers.find((n) => n.playerId === p.id)?.number ?? null,
        position: pos ? L.position[pos] : null,
        kind: L.kind[m?.kind ?? "primary"],
        subgroups: subs.filter((x) => x.playerId === p.id).map((x) => x.name).join(", ") || null,
        birth_year: p.birthDate ? Number(String(p.birthDate).slice(0, 4)) : null,
        birth_date: p.birthDate ? String(p.birthDate).slice(0, 10) : null,
        player_email: self?.email ?? null,
        parents: ps.map((x) => x.name).join(", ") || null,
        parent_emails: ps.map((x) => x.email).join(", ") || null,
        shared_contacts: shared ? [self ? shared(self, true) : null, ...ps.map((x) => shared(x, true))].filter(Boolean).join(" | ") || null : null,
      };
      return row;
    });
  }

  private async staffRows(a: ActorContext, team: Team, fields: RosterFieldKey[], now: Date, tz: string, L: (typeof ROSTER_VALUE_LABELS)["de" | "en"]) {
    const rows = await this.db.select({ id: s.users.id, name: s.users.name, email: s.users.email, role: s.staffAssignments.role, title: s.staffAssignments.title, validFrom: s.staffAssignments.validFrom })
      .from(s.staffAssignments).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId))
      .where(and(eq(s.staffAssignments.teamId, team.id), staffActiveAt(now))).orderBy(asc(s.users.name));
    const shared = fields.includes("staff_shared_contacts") ? await this.sharedOf(a.clubId, rows) : null;
    return rows.map((r) => ({
      staff_team: team.name, staff_name: r.name, staff_role: L.role[r.role], staff_title: r.title ?? null,
      staff_since: r.validFrom ? localDate(r.validFrom, tz) : null,
      staff_email: r.email, staff_shared_contacts: shared ? shared(r, false) : null,
    } as Partial<Record<RosterFieldKey, string | number | null>>));
  }
}
