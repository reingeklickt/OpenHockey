import { BadRequestException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { and, count, eq, gt, inArray, isNull, lte, notExists, or, sql } from "drizzle-orm";
import { z } from "zod";
import { ADMIN_AUDIT_CATEGORIES, can, isSwitchable, localDate, MFA_MODULES, MODULE_IDS, type ActorContext, type AdminAuditCategory } from "@openhockey/shared";
import { mfaEnforced, schema as s, staffActiveAt, type Db } from "@openhockey/db";
import { managesMembers, seesMembers } from "./address-book";
import { CostlyRoute, DOWNLOAD_LIMIT } from "./costly";
import { adminAudit, auditCursor } from "./admin-audit";
import { describePeople, FAILED_MAIL_WINDOW_MS } from "./admin.controller";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import { personInClub } from "./club-leave";
import { openErasureRequests } from "./erasure-requests";
import { formerReviewMonths, formerSince, reviewDueOn } from "./former";
import { parse, requireActor, uuidPipe } from "./http";
import { memberTodo } from "./member-access";
import { memberSummary } from "./person-list";
import { requestLocale } from "./i18n-filter";
import { AUDIT_RETENTION_DAYS, PROOF_RETENTION_YEARS } from "./retention";
import { csvCell } from "./csv-import";
import { DB } from "./tokens";

const auditQuery = z.object({
  category: z.enum(ADMIN_AUDIT_CATEGORIES as [AdminAuditCategory, ...AdminAuditCategory[]]).optional(),
  cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

/** Obergrenze der Protokolldatei; ein Verein kommt in zwölf Monaten nicht annähernd dorthin. */
const EXPORT_MAX = 50_000;
const EXPORT_HEADERS = {
  de: ["Zeitpunkt (UTC)", "Wer", "Aktion", "Vorgang", "Person", "Athlet", "Team", "Gruppe", "Objekt", "Modul", "Eingeschaltet", "Rolle", "Anzahl", "Nummer"],
  en: ["Time (UTC)", "Who", "Action", "Operation", "Person", "Athlete", "Team", "Group", "Object", "Module", "Switched on", "Role", "Count", "ID"],
};

/** Verwaltung des Vereins (docs/Verwaltung-Plan.md): Übersicht, Protokoll und die Seite einer Person. Nur lesend, nur Admins. */
@ApiTags("admin")
@Controller("admin")
@UseGuards(AuthGuard)
export class AdminCenterController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private admin(req: SignedInRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "user:invite", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  /** Was im Verein zu erledigen ist, dazu Zahlen. Nur Anzahlen: Wer betroffen ist, zeigt die Seite dahinter. */
  @Get("status")
  async status(@Req() req: SignedInRequest) {
    const a = this.admin(req);
    const now = new Date();
    const n = async (q: PromiseLike<{ n: number }[]>) => (await q)[0]?.n ?? 0;
    const activeTeam = and(eq(s.teams.clubId, a.clubId), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now)));
    const people = await memberSummary(this.db, a.clubId);
    const players = (await this.db.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)))).map((p) => p.id);
    const months = await formerReviewMonths(this.db, a.clubId);
    const [club] = await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
    const today = localDate(now, club!.tz);
    const former = months ? await formerSince(this.db, players, now, club!.tz) : new Map<string, string>();
    const sensitive = MFA_MODULES.filter((m) => a.modules.has(m));
    const mfaRequired = mfaEnforced() && sensitive.length > 0;
    const withoutTwoFactor = await n(this.db.select({ n: count() }).from(s.clubRoles).innerJoin(s.users, eq(s.users.id, s.clubRoles.userId))
      .where(and(eq(s.clubRoles.clubId, a.clubId), eq(s.clubRoles.role, "admin"), eq(s.users.twoFactorEnabled, false))));
    const [settings] = await this.db.select({ consentText: s.clubSettings.consentText }).from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    return {
      todo: {
        failedMails: await n(this.db.select({ n: count() }).from(s.notifications).where(and(eq(s.notifications.clubId, a.clubId), eq(s.notifications.channel, "email"),
          eq(s.notifications.status, "failed"), gt(s.notifications.createdAt, new Date(now.getTime() - FAILED_MAIL_WINDOW_MS))))),
        erasureRequests: (await openErasureRequests(this.db, a.clubId)).length,
        transfers: !a.modules.has("transfers") ? 0 : await n(this.db.select({ n: count() }).from(s.transferRequests).innerJoin(s.players, eq(s.players.id, s.transferRequests.playerId))
          .where(and(eq(s.players.clubId, a.clubId), eq(s.transferRequests.status, "requested")))),
        // Dieselbe Zahl wie am Menüeintrag „Mitglieder“.
        memberRequests: managesMembers(a) ? await memberTodo(this.db, a.clubId, a.modules) : 0,
        expiredInvitations: await n(this.db.select({ n: count() }).from(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, a.clubId), lte(s.clubInvitations.expiresAt, now)))),
        teamsWithoutStaff: await n(this.db.select({ n: count() }).from(s.teams).where(and(activeTeam,
          notExists(this.db.select({ x: sql`1` }).from(s.staffAssignments).where(and(eq(s.staffAssignments.teamId, s.teams.id), staffActiveAt(now))))))),
        reviewDue: [...former.values()].filter((since) => { const due = reviewDueOn(since, months); return !!due && due <= today; }).length,
        // Ohne zweiten Faktor ruht die Admin-Rolle dieser Personen, solange ein Modul mit sensiblen Daten an ist.
        adminsWithoutTwoFactor: mfaRequired ? withoutTwoFactor : 0,
        singleAdmin: people.byRole.admin === 1 ? 1 : 0,
      },
      people: { total: people.total, invited: people.invited }, teams: await n(this.db.select({ n: count() }).from(s.teams).where(activeTeam)), players: players.length,
      modules: { on: MODULE_IDS.filter((m) => isSwitchable(m) && a.modules.has(m)).length, all: MODULE_IDS.filter(isSwitchable).length },
      // Stand für „Datenschutz und Sicherheit“: nur, was der Server wirklich weiß, keine Aussage zur Rechtslage.
      privacy: { consentText: !!settings?.consentText, formerReviewMonths: months, auditDays: AUDIT_RETENTION_DAYS, auditProofYears: PROOF_RETENTION_YEARS, sensitiveModules: sensitive, twoFactorRequired: mfaRequired, admins: people.byRole.admin, adminsWithoutTwoFactor: withoutTwoFactor },
    };
  }

  /** Protokoll der Verwaltung, neueste zuerst. */
  @Get("audit")
  async audit(@Req() req: SignedInRequest, @Query() query: Record<string, unknown> = {}) {
    const a = this.admin(req);
    const f = parse(auditQuery, query ?? {});
    const cursor = f.cursor ? auditCursor(f.cursor) : null;
    if (f.cursor && !cursor) throw new BadRequestException("Ungültiger Cursor");
    return adminAudit(this.db, a.clubId, { category: f.category, members: seesMembers(a), cursor, limit: f.limit });
  }

  /** Protokoll als CSV, z. B. für eine Prüfung. Der Abruf steht selbst im Protokoll. */
  @Get("audit/export")
  @CostlyRoute(DOWNLOAD_LIMIT)
  async exportAudit(@Req() req: SignedInRequest, @Res() res: Response, @Query() query: Record<string, unknown> = {}) {
    const a = this.admin(req);
    const { category } = parse(auditQuery.pick({ category: true }), query ?? {});
    const rows: string[] = [EXPORT_HEADERS[requestLocale(req) === "en" ? "en" : "de"].map((h) => csvCell(h)).join(";")];
    let cursor: ReturnType<typeof auditCursor> = null;
    do {
      const page = await adminAudit(this.db, a.clubId, { category, members: seesMembers(a), cursor, limit: 500 });
      for (const e of page.entries) {
        rows.push([e.at, e.actor, e.action, e.op, e.person?.name, e.player, e.team, e.group, e.object, e.module, e.enabled === null ? null : e.enabled ? 1 : 0, e.role, e.count, e.id].map((x) => csvCell(x ?? null)).join(";"));
      }
      cursor = page.nextCursor ? auditCursor(page.nextCursor) : null;
    } while (cursor && rows.length <= EXPORT_MAX);
    if (cursor) throw new BadRequestException("Das Protokoll ist zu lang für eine Datei. Bitte einen Bereich auswählen.");
    await this.db.insert(s.auditLog).values({ clubId: a.clubId, actorId: a.userId, action: "audit:export", subject: { rows: rows.length - 1, category: category ?? null } });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="openhockey-protokoll-${localDate(new Date(), "UTC")}.csv"`);
    res.send(`\uFEFF${rows.join("\r\n")}\r\n`);
  }

  /** Eine Person des Vereins mit Rollen, Teams, Gruppen und den letzten Änderungen an ihr. */
  @Get("users/:id")
  async person(@Param("id", uuidPipe()) id: string, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    if (!(await personInClub(this.db, id, a.clubId))) throw new NotFoundException();
    const [person] = await describePeople(this.db, a.clubId, [id]);
    if (!person) throw new NotFoundException();
    const now = new Date();
    const teamIds = [...new Set(person.staff.map((x) => x.teamId))];
    const teams = teamIds.length ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, teamIds)) : [];
    const groups = a.modules.has("groups")
      ? await this.db.select({ id: s.groups.id, name: s.groups.name, function: s.groupFunctions.name }).from(s.groupMembers)
        .innerJoin(s.groups, eq(s.groups.id, s.groupMembers.groupId)).leftJoin(s.groupFunctions, eq(s.groupFunctions.id, s.groupMembers.functionId))
        .where(and(eq(s.groups.clubId, a.clubId), eq(s.groupMembers.userId, id), lte(s.groupMembers.validFrom, now), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now))))
      : [];
    return { person, teams, groups, changes: (await adminAudit(this.db, a.clubId, { userId: id, limit: 10 })).entries };
  }
}
