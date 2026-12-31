import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException,
  Param, Patch, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, count, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import {
  ageLimitDate, ageOn, can, defaultEventsScope, localDate, localToUtc, memberAddSchema, memberUpdateSchema, PLAYER_ACCOUNT_MIN_AGE, memberEndSchema, playerSchema, playerUpdateSchema, seasonSchema, seasonUpdateSchema,
  areaSchema, areaUpdateSchema, hasClubRelation, staffAddSchema, staffEndSchema, staffTitleSchema, teamSchema, teamUpdateSchema, type Action, type ActorContext, type License,
} from "@openhockey/shared";
import {
  addStaffEntry, defaultMembershipKind, enqueueEventNotifications, playerRecipients, releasePlayersFromTeam, ReleaseError, releaseUninvited, schema as s, staffNotEndedAt, writeWithAudit, type Db,
} from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { clubTimezone } from "./event-access";
import { isUuid, parse, pgCode, requireActor, uuidPipe } from "./http";
import { CONFIG, DB } from "./tokens";
import { sortTeams } from "./team-order";
import { csvHash, IMPORT_MAX_BYTES, parsePlayerCsv } from "./csv-import";
import { invitePerson } from "./admin.controller";
import { personInClub, removeFromClub } from "./club-leave";
import { AGE_NOTICE_DAYS } from "./reminders";
import { careerHolders, validReminder } from "./career-reminder";
import { currentLoans, formerReviewMonths, formerSince, reviewDueOn } from "./former";
import { z } from "zod";

const importSchema = z.object({ seasonId: z.string().uuid(), csv: z.string().max(IMPORT_MAX_BYTES + 1024), hash: z.string().regex(/^[0-9a-f]{64}$/).optional() });

/** Mitgliedschaften dürfen höchstens so weit in der Zukunft beginnen oder enden. */
const MAX_AHEAD_MS = 400 * 86400_000;

/** Saisonstart (Mitternacht in der Vereinszeitzone) als UTC-Zeitpunkt. */
export const seasonStartUtc = (startDate: string, tz: string) => localToUtc(`${startDate}T00:00`, tz);

/** Fachliche Datenbankfehler in klare Antworten übersetzen. */
export function mapDbError(e: unknown): never {
  const code = pgCode(e);
  if (code === "23P01") {
    const err = e as { constraint?: string; cause?: { constraint?: string } };
    if ((err?.constraint ?? err?.cause?.constraint) === "team_memberships_one_primary") throw new ConflictException("Das Kind hat in diesem Zeitraum schon ein Stammteam. Bitte als Zweitteam oder Gast eintragen.");
    throw new ConflictException("Überschneidung: Zeitraum ist schon belegt");
  }
  if (code === "23505") {
    const err = e as { constraint?: string; cause?: { constraint?: string } };
    if ((err?.constraint ?? err?.cause?.constraint) === "seasons_club_name_uq") throw new ConflictException("Eine Saison mit diesem Namen gibt es schon. Bitte einen anderen Namen wählen.");
    if ((err?.constraint ?? err?.cause?.constraint) === "areas_club_name_uq") throw new ConflictException("Eine Abteilung mit diesem Namen gibt es schon.");
    throw new ConflictException("Gibt es schon");
  }
  if (code === "23514") throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Ende muss nach dem Beginn liegen"] });
  throw e;
}

/**
 * Stammdaten (M4): Saisons, Teams, Trainerstab, Spieler, Kader. Admin pflegt Saisons und Teams,
 * Kaderverantwortliche pflegen Spieler und Kader. Teams werden nie gelöscht, nur archiviert.
 */
@ApiTags("stammdaten")
@Controller()
@UseGuards(AuthGuard)
export class ClubDataController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private need(req: any, action: Action): ActorContext {
    const a = requireActor(req);
    if (!can(a, action, { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  private async season(id: string, clubId: string) {
    const [row] = await this.db.select().from(s.seasons).where(and(eq(s.seasons.id, id), eq(s.seasons.clubId, clubId)));
    if (!row) throw new NotFoundException();
    return row;
  }

  private async team(id: string, clubId: string) {
    const [row] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, id), eq(s.teams.clubId, clubId)));
    if (!row) throw new NotFoundException();
    return row;
  }

  private async player(id: string, clubId: string) {
    const [row] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt)));
    if (!row) throw new NotFoundException();
    return row;
  }

  // ---------- Saisons ----------

  @Get("seasons")
  async seasons(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, now) && !can(a, "season:manage", { type: "club", clubId: a.clubId }, now)) throw new ForbiddenException();
    return this.db.select().from(s.seasons).where(eq(s.seasons.clubId, a.clubId)).orderBy(asc(s.seasons.startDate));
  }

  @Post("seasons")
  async createSeason(@Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "season:manage");
    const input = parse(seasonSchema, body);
    try {
      return await writeWithAudit(this.db, a, "season:manage", { op: "create", ...input }, async (tx) =>
        (await tx.insert(s.seasons).values({ clubId: a.clubId, ...input }).returning())[0]!);
    } catch (e) { mapDbError(e); }
  }

  @Patch("seasons/:id")
  async updateSeason(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "season:manage");
    await this.season(id, a.clubId);
    const input = parse(seasonUpdateSchema, body);
    try {
      return await writeWithAudit(this.db, a, "season:manage", { op: "update", seasonId: id, ...input }, async (tx) =>
        (await tx.update(s.seasons).set(input).where(eq(s.seasons.id, id)).returning())[0]!);
    } catch (e) { mapDbError(e); }
  }

  // ---------- Teams und Trainerstab ----------

  /** M14: Bereich prüfen (gehört zum Verein, nicht archiviert). */
  private async openArea(id: string | null | undefined, clubId: string) {
    if (!id) return;
    const [row] = await this.db.select().from(s.areas).where(and(eq(s.areas.id, id), eq(s.areas.clubId, clubId)));
    if (!row) throw new NotFoundException("Abteilung nicht gefunden");
    if (row.archivedAt) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Die Abteilung ist archiviert"] });
  }

  /** Teams einer Saison (Standard: alle) mit Kadergröße und Trainerstab (laufend, geplant, beendet). */
  @Get("teams")
  async teams(@Query("seasonId") seasonId: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, now) && !can(a, "team:manage", { type: "club", clubId: a.clubId }, now)) throw new ForbiddenException();
    if (seasonId !== undefined && !isUuid(seasonId)) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Ungültige ID"] });
    const teams = sortTeams(await this.db.select().from(s.teams)
      .where(and(eq(s.teams.clubId, a.clubId), seasonId ? eq(s.teams.seasonId, seasonId) : undefined)));
    if (teams.length === 0) return [];
    const ids = teams.map((t) => t.id);
    const sizes = await this.db.select({ teamId: s.teamMemberships.teamId, n: count() }).from(s.teamMemberships)
      .innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(inArray(s.teamMemberships.teamId, ids), lte(s.teamMemberships.validFrom, now),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)), isNull(s.players.anonymizedAt)))
      .groupBy(s.teamMemberships.teamId);
    const staff = await this.db.select({
      id: s.staffAssignments.id, teamId: s.staffAssignments.teamId, userId: s.users.id, name: s.users.name, role: s.staffAssignments.role,
      title: s.staffAssignments.title, validFrom: s.staffAssignments.validFrom, validTo: s.staffAssignments.validTo, licenses: s.personProfiles.licenses,
    })
      .from(s.staffAssignments).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId))
      .leftJoin(s.personProfiles, and(eq(s.personProfiles.userId, s.staffAssignments.userId), eq(s.personProfiles.clubId, a.clubId)))
      .where(inArray(s.staffAssignments.teamId, ids)).orderBy(asc(s.staffAssignments.validFrom));
    // M10: Lizenzen sehen nur Admins (team:manage), Kaderverantwortliche nicht.
    const seeLicenses = can(a, "team:manage", { type: "club", clubId: a.clubId }, now);
    const entry = ({ id, userId, name, role, title, validFrom, validTo, licenses }: (typeof staff)[number]) =>
      ({ id, userId, name, role, title, validFrom, validTo, ...(seeLicenses && { licenses: (licenses ?? []) as License[] }) });
    // M14: offene Einladungen mit Trainerstab-Funktion erscheinen als „eingeladen“ (aus den Einladungen, keine zweite Speicherung).
    const invites = seeLicenses ? await this.db.select({ name: s.clubInvitations.name, grants: s.clubInvitations.grants }).from(s.clubInvitations)
      .where(and(eq(s.clubInvitations.clubId, a.clubId), gt(s.clubInvitations.expiresAt, now))) : [];
    const invited = invites.flatMap((i) => ((i.grants as { staff?: { teamId: string; role: string; validTo?: string | null }[] }).staff ?? []).filter((x) => !x.validTo || new Date(x.validTo) > now).map((x) => ({ name: i.name, teamId: x.teamId, role: x.role })));
    return teams.map((t) => {
      const mine = staff.filter((x) => x.teamId === t.id);
      return {
        ...t, archived: !!t.archivedAt && t.archivedAt <= now,
        playerCount: sizes.find((x) => x.teamId === t.id)?.n ?? 0,
        // M14: `staff` bleibt „läuft jetzt“ (wie bisher), geplante und beendete Einträge kommen getrennt dazu.
        staff: mine.filter((x) => x.validFrom <= now && (!x.validTo || x.validTo > now)).map(entry),
        staffPlanned: mine.filter((x) => x.validFrom > now).map(entry),
        staffPast: mine.filter((x) => x.validTo && x.validTo <= now).map(entry).reverse(),
        staffInvited: invited.filter((x) => x.teamId === t.id).map(({ name, role }) => ({ name, role })),
      };
    });
  }

  @Post("teams")
  async createTeam(@Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    const input = parse(teamSchema, body);
    await this.season(input.seasonId, a.clubId);
    await this.openArea(input.areaId, a.clubId);
    return writeWithAudit(this.db, a, "team:manage", { op: "create", ...input }, async (tx) =>
      (await tx.insert(s.teams).values({ clubId: a.clubId, ...input }).returning())[0]!);
  }

  @Patch("teams/:id")
  async updateTeam(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    const team = await this.team(id, a.clubId);
    const input = parse(teamUpdateSchema, body);
    if (input.areaId !== team.areaId) await this.openArea(input.areaId, a.clubId);
    const { archived, ...rest } = input;
    const set: Partial<typeof s.teams.$inferInsert> = { ...rest };
    // Archivieren gilt sofort (oder bleibt beim früheren Zeitpunkt), Reaktivieren hebt es auf.
    if (archived === true) set.archivedAt = team.archivedAt && team.archivedAt <= new Date() ? team.archivedAt : new Date();
    if (archived === false) set.archivedAt = null;
    if (Object.keys(set).length === 0) return team;
    return writeWithAudit(this.db, a, "team:manage", { op: "update", teamId: id, ...input }, async (tx) =>
      (await tx.update(s.teams).set(set).where(eq(s.teams.id, id)).returning())[0]!);
  }

  /** Kalendertag (Vereinszeit, 0 Uhr) als Zeitpunkt; `next` = Beginn des Folgetags (für „bis einschließlich“). */
  private async dayStart(day: string, clubId: string, next = false) {
    const tz = await clubTimezone(this.db, clubId);
    if (!next) return localToUtc(`${day}T00:00`, tz);
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return localToUtc(`${d.toISOString().slice(0, 10)}T00:00`, tz);
  }

  /** M14: Person in den Trainerstab aufnehmen, auf Wunsch mit Beginn (auch künftig = geplant) und Ende. */
  @Put("teams/:id/staff")
  async addStaff(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    await this.team(id, a.clubId);
    const input = parse(staffAddSchema, body);
    // Nur Personen, die der Verein schon kennt (sonst: einladen). Keine Existenzhinweise auf fremde Konten.
    if (!(await personInClub(this.db, input.userId, a.clubId))) throw new NotFoundException("Person nicht gefunden. Neue Personen bitte einladen.");
    const validFrom = input.from ? await this.dayStart(input.from, a.clubId) : new Date();
    const validTo = input.to ? await this.dayStart(input.to, a.clubId, true) : null;
    if (validFrom.getTime() - Date.now() > MAX_AHEAD_MS) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Beginn liegt zu weit in der Zukunft"] });
    if (validTo && validTo <= new Date()) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Ende liegt in der Vergangenheit"] });
    const added = await writeWithAudit(this.db, a, "team:manage", { op: "staff:add", teamId: id, ...input }, (tx) =>
      addStaffEntry(tx, { teamId: id, userId: input.userId, role: input.role, title: input.title, validFrom, validTo })).catch(mapDbError);
    // Ohne Datum bleibt „schon da“ wie bisher ein stilles OK, mit Datum ist eine Überschneidung ein Konflikt.
    if (!added && (input.from || input.to)) throw new ConflictException("Überschneidung: In diesem Zeitraum hat die Person die Funktion schon");
    return { ok: true };
  }

  /** M10: Funktion im Team (Freitext) setzen oder entfernen. M14: gilt für laufende und geplante Einträge. */
  @Patch("teams/:id/staff/:userId")
  async staffTitle(@Param("id", uuidPipe()) id: string, @Param("userId", uuidPipe()) userId: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    await this.team(id, a.clubId);
    const { title } = parse(staffTitleSchema, body);
    return writeWithAudit(this.db, a, "team:manage", { op: "staff:title", teamId: id, userId, title }, async (tx) => {
      const rows = await tx.update(s.staffAssignments).set({ title })
        .where(and(eq(s.staffAssignments.teamId, id), eq(s.staffAssignments.userId, userId), staffNotEndedAt())).returning();
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true, title };
    });
  }

  /**
   * M14: Aus dem Trainerstab herausnehmen = beenden statt löschen (Historie bleibt). Laufende Einträge enden sofort oder
   * zum Ende des Tages `at`, geplante Einträge, die dann noch nicht begonnen haben, fallen weg.
   */
  @Delete("teams/:id/staff")
  async removeStaff(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    await this.team(id, a.clubId);
    const input = parse(staffEndSchema, body);
    const now = new Date();
    const end = input.at ? await this.dayStart(input.at, a.clubId, true) : now;
    if (end < now) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Ende liegt in der Vergangenheit"] });
    // 404 in der Transaktion: ohne Treffer bleibt auch kein Audit-Eintrag.
    await writeWithAudit(this.db, a, "team:manage", { op: "staff:remove", teamId: id, ...input }, async (tx) => {
      const mine = and(eq(s.staffAssignments.teamId, id), eq(s.staffAssignments.userId, input.userId), eq(s.staffAssignments.role, input.role));
      const dropped = await tx.delete(s.staffAssignments).where(and(mine, gt(s.staffAssignments.validFrom, end))).returning();
      const ended = await tx.update(s.staffAssignments).set({ validTo: end })
        .where(and(mine, lte(s.staffAssignments.validFrom, end), or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, end)))).returning();
      if (dropped.length + ended.length === 0) throw new NotFoundException();
      // War das der letzte Bezug zum Verein, endet alles Übrige wie beim Entfernen (Dienste, Fahrten, Kalender-Abo, Einladung).
      if (end <= now && !(await personInClub(tx, input.userId, a.clubId))) await removeFromClub(tx, input.userId, a.clubId, now);
    }).catch(mapDbError);
    return { ok: true };
  }

  /** M14: Einzelnen Eintrag löschen (Tippfehler, geplanter Eintrag). Laufende Einträge werden beendet, nicht gelöscht. */
  @Delete("teams/:id/staff-entries/:entryId")
  async deleteStaffEntry(@Param("id", uuidPipe()) id: string, @Param("entryId", uuidPipe()) entryId: string, @Req() req: any) {
    const a = this.need(req, "team:manage");
    await this.team(id, a.clubId);
    const now = new Date();
    await writeWithAudit(this.db, a, "team:manage", { op: "staff:delete", teamId: id, entryId }, async (tx) => {
      const [row] = await tx.select().from(s.staffAssignments).where(and(eq(s.staffAssignments.id, entryId), eq(s.staffAssignments.teamId, id)));
      if (!row) throw new NotFoundException();
      if (row.validFrom <= now && (!row.validTo || row.validTo > now)) throw new ConflictException("Läuft gerade. Bitte erst beenden.");
      await tx.delete(s.staffAssignments).where(eq(s.staffAssignments.id, entryId));
    });
    return { ok: true };
  }

  // ---------- Bereiche (M14) ----------

  /** Bereiche des Vereins (z. B. Nachwuchs, Leistung). Lesen darf jede Person mit Bezug zum Verein (für Gruppierung). */
  @Get("areas")
  async areas(@Req() req: any) {
    const a = requireActor(req);
    if (!hasClubRelation(a)) throw new ForbiddenException();
    const now = new Date();
    const rows = await this.db.select().from(s.areas).where(eq(s.areas.clubId, a.clubId)).orderBy(asc(s.areas.sort), asc(s.areas.name));
    return rows.map((r) => ({ id: r.id, name: r.name, sort: r.sort, archived: !!r.archivedAt && r.archivedAt <= now }));
  }

  @Post("areas")
  async createArea(@Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    const input = parse(areaSchema, body);
    try {
      return await writeWithAudit(this.db, a, "team:manage", { op: "area:create", ...input }, async (tx) => {
        const [c] = await tx.select({ n: count() }).from(s.areas).where(eq(s.areas.clubId, a.clubId));
        return (await tx.insert(s.areas).values({ clubId: a.clubId, name: input.name, sort: (Number(c?.n ?? 0) + 1) * 10 }).returning())[0]!;
      });
    } catch (e) { mapDbError(e); }
  }

  @Patch("areas/:id")
  async updateArea(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "team:manage");
    const [area] = await this.db.select().from(s.areas).where(and(eq(s.areas.id, id), eq(s.areas.clubId, a.clubId)));
    if (!area) throw new NotFoundException();
    const { archived, ...rest } = parse(areaUpdateSchema, body);
    const set: Partial<typeof s.areas.$inferInsert> = { ...rest };
    if (archived === true) set.archivedAt = area.archivedAt ?? new Date();
    if (archived === false) set.archivedAt = null;
    if (Object.keys(set).length === 0) return area;
    try {
      return await writeWithAudit(this.db, a, "team:manage", { op: "area:update", areaId: id, ...rest, archived }, async (tx) =>
        (await tx.update(s.areas).set(set).where(eq(s.areas.id, id)).returning())[0]!);
    } catch (e) { mapDbError(e); }
  }

  // ---------- Spieler ----------

  /** Spieler des Vereins mit aktuellen Teams, Zahl verknüpfter Eltern und Einwilligungsstand. */
  @Get("players")
  async players(@Req() req: any) {
    const a = this.need(req, "player:manage");
    const now = new Date();
    const players = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, careerRemindedAt: s.players.careerRemindedAt, hasLogin: sql<boolean>`${s.players.userId} is not null` })
      .from(s.players).where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt))).orderBy(asc(s.players.lastName), asc(s.players.firstName));
    if (players.length === 0) return { players: [], consentRequired: false, formerReviewMonths: await formerReviewMonths(this.db, a.clubId) };
    const ids = players.map((p) => p.id);
    const ms = await this.db.select({ playerId: s.teamMemberships.playerId, teamId: s.teamMemberships.teamId, validFrom: s.teamMemberships.validFrom, validTo: s.teamMemberships.validTo,
      kind: s.teamMemberships.kind, eventsScope: s.teamMemberships.eventsScope, position: s.teamMemberships.position })
      .from(s.teamMemberships).where(and(inArray(s.teamMemberships.playerId, ids), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
    const parents = await this.db.select({ playerId: s.parentPlayerLinks.playerId, n: count() }).from(s.parentPlayerLinks)
      .where(and(inArray(s.parentPlayerLinks.playerId, ids), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))))
      .groupBy(s.parentPlayerLinks.playerId);
    // Löschanträge (ohne Wiederholungen). Anonymisierte Spieler stehen nicht in der Liste, ein Antrag hier ist also noch offen.
    // Ein vom Admin abgelehnter Antrag (privacy:erase mit op "decline") ist erledigt; nur Anträge danach zählen.
    const erasure = (await this.db.execute<{ player_id: string; at: Date }>(sql`
      select r.subject->>'playerId' as player_id, min(r.at) as at from ${s.auditLog} r
      where r.club_id = ${a.clubId} and r.action = 'privacy:request' and not (r.subject ? 'repeat')
        and r.subject->>'playerId' in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
        and r.at > coalesce((select max(d.at) from ${s.auditLog} d where d.club_id = r.club_id and d.action = 'privacy:erase'
          and d.subject->>'op' = 'decline' and d.subject->>'playerId' = r.subject->>'playerId'), 'epoch')
      group by 1`)).rows.map((r) => ({ playerId: r.player_id, at: r.at }));
    const [settings] = await this.db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    // M7: Spielerkonten. E-Mail nur für Admins (sie legen Konten an), Kaderverantwortliche sehen nur den Status.
    const isAdmin = can(a, "user:invite", { type: "club", clubId: a.clubId }, now);
    const linked = await this.db.select({ playerId: s.players.id, email: s.users.email, hasPw: sql<boolean>`exists (select 1 from ${s.accounts} where ${s.accounts.userId} = ${s.users.id} and ${s.accounts.password} is not null)` })
      .from(s.players).innerJoin(s.users, eq(s.users.id, s.players.userId)).where(and(inArray(s.players.id, ids), isNotNull(s.players.userId)));
    const invited = new Set((await this.db.select({ pid: sql<string>`${s.clubInvitations.grants}->>'playerSelfId'` }).from(s.clubInvitations)
      .where(and(eq(s.clubInvitations.clubId, a.clubId), gt(s.clubInvitations.expiresAt, now), sql`${s.clubInvitations.grants} ? 'playerSelfId'`))).map((r) => r.pid));
    const limit = settings?.parentProxyAgeLimit ?? 16;
    const tz = (await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId)))[0]?.tz ?? "Europe/Berlin";
    const today = localDate(now, tz);
    const soon = new Date(Date.parse(`${today}T00:00:00Z`) + AGE_NOTICE_DAYS * 86400_000).toISOString().slice(0, 10);
    const consentRequired = !!settings?.consentText;
    const consented = consentRequired
      ? new Set((await this.db.select({ playerId: s.consents.playerId }).from(s.consents)
        .where(and(inArray(s.consents.playerId, ids), eq(s.consents.purpose, "teamorga"), isNull(s.consents.revokedAt), eq(s.consents.textVersion, settings!.consentVersion)))).map((r) => r.playerId))
      : new Set<string>();
    // M10: Ehemalige (ohne laufendes oder künftiges Team), Hinweis „zur Löschung fällig“ und laufende Leihe.
    const former = await formerSince(this.db, ids, now, tz);
    const months = await formerReviewMonths(this.db, a.clubId);
    const loans = await currentLoans(this.db, ids, today);
    // M24: Vor dem Anonymisieren sehen, ob die Familie an die Karrieredatei erinnert wurde und sie selbst laden kann. Nur wer anonymisieren darf.
    const holders = can(a, "privacy:erase", { type: "player", clubId: a.clubId, playerId: "", teamIds: [] }, now) ? await careerHolders(this.db, a.clubId, ids, now) : null;
    return {
      consentRequired,
      formerReviewMonths: months,
      players: players.map(({ careerRemindedAt, ...p }) => ({
        ...p,
        career: holders && { remindedAt: validReminder(careerRemindedAt, former.get(p.id), tz)?.toISOString() ?? null, reachable: holders.has(p.id) },
        formerSince: former.get(p.id) ?? null,
        reviewDueOn: reviewDueOn(former.get(p.id), months),
        loan: loans.find((l) => l.playerId === p.id) ?? null,
        // aktuelle und künftige Mitgliedschaften (z. B. nach dem Saisonwechsel)
        memberships: ms.filter((m) => m.playerId === p.id).map(({ teamId, validFrom, validTo, kind, eventsScope, position }) => ({ teamId, validFrom, validTo, current: validFrom <= now, kind, eventsScope, position })),
        parentCount: parents.find((x) => x.playerId === p.id)?.n ?? 0,
        consent: consentRequired ? consented.has(p.id) : null,
        erasureRequestedAt: erasure.find((x) => x.playerId === p.id)?.at ?? null,
        ...((): Record<string, unknown> => {
          const l = linked.find((x) => x.playerId === p.id);
          const birth = new Date(p.birthDate);
          const limitDate = ageLimitDate(birth, limit);
          return {
            account: l ? { status: l.hasPw ? "active" : "invited", email: isAdmin ? l.email : null } : invited.has(p.id) ? { status: "pending", email: null } : null,
            canHaveAccount: ageOn(birth, now) >= PLAYER_ACCOUNT_MIN_AGE,
            ageLimitDate: limitDate,
            // Stichtag in den nächsten 30 Tagen und noch kein Konto: am Stichtag könnte niemand mehr zusagen.
            ageLimitSoon: !l && limitDate > today && limitDate <= soon,
            // Stichtag erreicht und kein Konto: Eltern sehen den Spieler nicht mehr, niemand kann zusagen.
            // Nur mit Team (aktuell oder künftig): Ehemalige ohne Team brauchen keinen Hinweis.
            ageLimitReached: !l && limitDate <= today && ms.some((m) => m.playerId === p.id),
          };
        })(),
      })),
    };
  }

  @Post("players")
  async createPlayer(@Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "player:manage");
    const input = parse(playerSchema, body);
    const team = input.teamId ? await this.team(input.teamId, a.clubId) : null;
    const from = team ? await this.defaultFrom(team, a.clubId) : null;
    try {
      return await writeWithAudit(this.db, a, "player:manage", { op: "create", teamId: input.teamId ?? null }, async (tx) => {
        const [p] = await tx.insert(s.players).values({ clubId: a.clubId, firstName: input.firstName, lastName: input.lastName, birthDate: input.birthDate }).returning();
        if (team) await tx.insert(s.teamMemberships).values({ playerId: p!.id, teamId: team.id, validFrom: from! });
        return p!;
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Einen Spieler mit gleichem Namen und Geburtsdatum gibt es schon");
      mapDbError(e);
    }
  }

  @Patch("players/:id")
  async updatePlayer(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "player:manage");
    await this.player(id, a.clubId);
    const input = parse(playerUpdateSchema, body);
    if (Object.keys(input).length === 0) return this.player(id, a.clubId);
    try {
      // Namen stehen nicht im Audit (Datensparsamkeit), nur welche Felder sich geändert haben.
      return await writeWithAudit(this.db, a, "player:manage", { op: "update", playerId: id, fields: Object.keys(input) }, async (tx) =>
        (await tx.update(s.players).set(input).where(eq(s.players.id, id)).returning())[0]!);
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Einen Spieler mit gleichem Namen und Geburtsdatum gibt es schon");
      mapDbError(e);
    }
  }

  // ---------- Kader ----------

  /** Standardbeginn einer Aufnahme: jetzt, oder der Saisonstart, wenn die Saison noch nicht begonnen hat. */
  /**
   * M7: Spielerkonto trennen (z. B. falsche E-Mail). Nur Admin, wie das Anlegen. Opt-ins zurück auf aus: sie hat die
   * Person gegeben, die gerade getrennt wird. Das Konto selbst bleibt bestehen.
   */
  @Post("players/:id/account/unlink")
  async unlinkAccount(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = this.need(req, "user:invite");
    const p = await this.player(id, a.clubId);
    if (!p.userId) throw new NotFoundException("Der Spieler hat kein Konto.");
    await writeWithAudit(this.db, a, "user:invite", { op: "player-account:unlink", playerId: id, userId: p.userId }, async (tx) => {
      const done = await tx.update(s.players).set({ userId: null }).where(and(eq(s.players.id, id), eq(s.players.userId, p.userId!))).returning({ id: s.players.id });
      if (done.length === 0) throw new ConflictException("Das wurde zwischenzeitlich geändert, bitte neu laden.");
      await tx.update(s.parentPlayerLinks).set({ playerOptIn: false }).where(eq(s.parentPlayerLinks.playerId, id));
      // Kalender-Abo nur löschen, wenn die Person sonst keinen Bezug zum Verein hat (z. B. nicht auch Elternteil oder Trainer ist).
      if (!(await personInClub(tx, p.userId!, a.clubId))) await tx.delete(s.calendarFeeds).where(and(eq(s.calendarFeeds.userId, p.userId!), eq(s.calendarFeeds.clubId, a.clubId)));
    });
    return { ok: true };
  }

  private async defaultFrom(team: typeof s.teams.$inferSelect, clubId: string) {
    const [season] = await this.db.select().from(s.seasons).where(eq(s.seasons.id, team.seasonId));
    const start = seasonStartUtc(season!.startDate, await clubTimezone(this.db, clubId));
    const now = new Date();
    return start > now ? start : now;
  }

  @Post("teams/:id/members")
  async addMember(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "squad:manage");
    const team = await this.team(id, a.clubId);
    const input = parse(memberAddSchema, body);
    await this.player(input.playerId, a.clubId);
    const from = input.from ?? await this.defaultFrom(team, a.clubId);
    if (from.getTime() > Date.now() + MAX_AHEAD_MS) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Beginn liegt zu weit in der Zukunft"] });
    if (team.archivedAt && from >= team.archivedAt) throw new ConflictException("Das Team ist ab diesem Zeitpunkt archiviert (Saison beendet)");
    try {
      // Doppelspielrecht: ein Spieler darf in mehreren Teams sein, im selben Team aber nicht überlappend (Ausschlusszwang).
      // M14: ohne Angabe Stammteam, wenn noch keins läuft, sonst Zweitteam mit allen Terminen (wie bisher sichtbar).
      return await writeWithAudit(this.db, a, "squad:manage", { op: "add", teamId: id, playerId: input.playerId, from, kind: input.kind ?? null }, async (tx) => {
        const def = await defaultMembershipKind(tx, input.playerId, from);
        const kind = input.kind ?? def.kind;
        const eventsScope = input.eventsScope ?? (input.kind ? defaultEventsScope(kind) : def.eventsScope);
        return (await tx.insert(s.teamMemberships).values({ playerId: input.playerId, teamId: id, validFrom: from, kind, eventsScope, position: input.position ?? null }).returning())[0]!;
      });
    } catch (e) {
      const c = (e as { constraint?: string; cause?: { constraint?: string } });
      if (pgCode(e) === "23P01" && (c?.constraint ?? c?.cause?.constraint) !== "team_memberships_one_primary") throw new ConflictException("Das Kind ist in diesem Zeitraum schon im Team");
      mapDbError(e);
    }
  }

  /** M14: Art (Stamm-/Zweitteam/Gast), Termine (alle/nur nominierte) oder Position der laufenden bzw. geplanten Zugehörigkeit ändern. */
  @Patch("teams/:id/members/:playerId")
  async updateMember(@Param("id", uuidPipe()) id: string, @Param("playerId", uuidPipe()) playerId: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "squad:manage");
    await this.team(id, a.clubId);
    await this.player(playerId, a.clubId);
    const input = parse(memberUpdateSchema, body);
    const now = new Date();
    const [m] = await this.db.select().from(s.teamMemberships).where(and(eq(s.teamMemberships.teamId, id), eq(s.teamMemberships.playerId, playerId),
      or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)))).orderBy(asc(s.teamMemberships.validFrom)).limit(1);
    if (!m) throw new NotFoundException("Das Kind ist nicht (mehr) im Team");
    const set: Partial<typeof s.teamMemberships.$inferInsert> = {};
    if (input.kind !== undefined) set.kind = input.kind;
    if (input.eventsScope !== undefined) set.eventsScope = input.eventsScope;
    else if (input.kind !== undefined && input.kind !== m.kind) set.eventsScope = defaultEventsScope(input.kind);
    if (input.position !== undefined) set.position = input.position;
    if (Object.keys(set).length === 0) return m;
    try {
      return await writeWithAudit(this.db, a, "squad:manage", { op: "update", teamId: id, playerId, ...set }, async (tx) => {
        const row = (await tx.update(s.teamMemberships).set(set).where(eq(s.teamMemberships.id, m.id)).returning())[0]!;
        // Von „alle Termine“ auf „nur nominierte“: Zusagen und Mitfahrten zu kommenden Terminen ohne Nominierung fallen weg.
        if (m.eventsScope === "all" && row.eventsScope === "nominated") await releaseUninvited(tx, id, [playerId], now);
        return row;
      });
    } catch (e) { mapDbError(e); }
  }

  /** Austritt aus einem Team: Mitgliedschaft endet, künftige Zusagen, Dienste und Mitfahrten werden frei, Eltern bekommen Bescheid. */
  @Post("teams/:id/members/:playerId/end")
  async endMember(@Param("id", uuidPipe()) id: string, @Param("playerId", uuidPipe()) playerId: string, @Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "squad:manage");
    const team = await this.team(id, a.clubId);
    await this.player(playerId, a.clubId);
    const input = parse(memberEndSchema, body ?? {});
    const now = new Date();
    const at = input.at ?? now;
    if (at.getTime() < now.getTime() - 60_000) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Austritt liegt in der Vergangenheit"] });
    if (at.getTime() > now.getTime() + MAX_AHEAD_MS) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Austritt liegt zu weit in der Zukunft"] });
    const tz = await clubTimezone(this.db, a.clubId);
    return writeWithAudit(this.db, a, "squad:manage", { op: "end", teamId: id, playerId, at }, async (tx) => {
      let freed;
      try { freed = await releasePlayersFromTeam(tx, id, [playerId], at); } catch (e) {
        if (e instanceof ReleaseError) throw new ConflictException(e.message);
        throw e;
      }
      const { rsvps, helpers, rides } = freed;
      const recipients = await playerRecipients(tx, playerId, a.clubId, now);
      await enqueueEventNotifications(tx, a.clubId, "player_left", recipients, {
        teamName: team.name, type: "training", startsAt: at.toISOString(), location: "", timezone: tz, effectiveAt: at.toISOString(), freed: { rsvps, helpers, rides },
      }, { pushEnabled: pushEnabled(this.cfg) });
      return { ok: true, freed: { rsvps, helpers, rides } };
    });
  }

  // ---------- CSV-Import ----------

  /** Prüft die Datei gegen die Datenbank. Schreibt nichts. Gleiche Logik für Vorschau und Import. */
  private async planImport(a: ActorContext, body: unknown) {
    const input = parse(importSchema, body);
    await this.season(input.seasonId, a.clubId);
    const { rows, errors } = parsePlayerCsv(input.csv);
    const now = new Date();
    const teams = (await this.db.select().from(s.teams).where(and(eq(s.teams.clubId, a.clubId), eq(s.teams.seasonId, input.seasonId))))
      .filter((t) => !t.archivedAt || t.archivedAt > now);
    const byName = new Map<string, typeof teams>();
    for (const t of teams) byName.set(t.name.toLowerCase(), [...(byName.get(t.name.toLowerCase()) ?? []), t]);
    const existing = new Set((await this.db.select({ f: s.players.firstName, l: s.players.lastName, b: s.players.birthDate }).from(s.players)
      .where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)))).map((p) => `${p.f.toLowerCase()}|${p.l.toLowerCase()}|${p.b}`));
    const plan = rows.map((r) => {
      const match = r.team ? byName.get(r.team.toLowerCase()) ?? [] : [];
      let message: string | undefined;
      if (r.team && match.length === 0) message = `Team "${r.team}" gibt es in dieser Saison nicht (oder es ist archiviert)`;
      if (match.length > 1) message = `Team "${r.team}" ist nicht eindeutig`;
      if (message) { errors.push({ line: r.line, message }); return { ...r, teamId: null as string | null, status: "error" as const }; }
      const exists = existing.has(`${r.firstName.toLowerCase()}|${r.lastName.toLowerCase()}|${r.birthDate}`);
      return { ...r, teamId: match[0]?.id ?? null, status: exists ? "exists" as const : "new" as const };
    });
    errors.sort((x, y) => x.line - y.line);
    return { input, plan, errors, teams };
  }

  @Post("players/import/preview")
  async importPreview(@Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "player:manage");
    const { input, plan, errors } = await this.planImport(a, body);
    return {
      hash: csvHash(input.csv), ok: errors.length === 0, errors,
      counts: { new: plan.filter((r) => r.status === "new").length, exists: plan.filter((r) => r.status === "exists").length, invites: new Set(plan.filter((r) => r.status === "new").flatMap((r) => r.parents.map((p) => p.email))).size },
      rows: plan.map(({ line, firstName, lastName, birthDate, team, parents, status }) => ({ line, firstName, lastName, birthDate, team, parents: parents.map((p) => p.email), status })),
    };
  }

  /** Alles oder nichts: nur mit fehlerfreier Vorschau derselben Datei (Hash). Vorhandene Spieler werden übersprungen. */
  @Post("players/import")
  async importCommit(@Body() body: unknown, @Req() req: any) {
    const a = this.need(req, "player:manage");
    const { input, plan, errors, teams } = await this.planImport(a, body);
    if (!input.hash || input.hash !== csvHash(input.csv)) throw new ConflictException("Die Datei hat sich seit der Vorschau geändert. Bitte erneut prüfen.");
    if (errors.length) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: errors.slice(0, 20).map((e) => `Zeile ${e.line}: ${e.message}`) });
    const todo = plan.filter((r) => r.status === "new");
    const fromByTeam = new Map<string, Date>();
    for (const t of teams) fromByTeam.set(t.id, await this.defaultFrom(t, a.clubId));
    try {
      return await writeWithAudit(this.db, a, "player:manage", { op: "import", count: todo.length, seasonId: input.seasonId }, async (tx) => {
        if (todo.length === 0) return { created: 0, skipped: plan.length, invited: 0 };
        const created = await tx.insert(s.players).values(todo.map((r) => ({ clubId: a.clubId, firstName: r.firstName, lastName: r.lastName, birthDate: r.birthDate }))).returning({ id: s.players.id });
        const ms = todo.map((r, i) => ({ r, id: created[i]!.id })).filter((x) => x.r.teamId);
        if (ms.length) await tx.insert(s.teamMemberships).values(ms.map((x) => ({ playerId: x.id, teamId: x.r.teamId!, validFrom: fromByTeam.get(x.r.teamId!)! })));
        // Eltern je E-Mail bündeln (Geschwister): eine Einladung mit allen Kindern.
        const byEmail = new Map<string, { name: string; players: string[] }>();
        todo.forEach((r, i) => { for (const p of r.parents) { const e = byEmail.get(p.email) ?? { name: p.name, players: [] }; e.players.push(created[i]!.id); byEmail.set(p.email, e); } });
        for (const [email, v] of byEmail) await invitePerson(tx, a.clubId, a.userId, { email, name: v.name, staff: [], parentOfPlayerIds: v.players });
        return { created: todo.length, skipped: plan.length - todo.length, invited: byEmail.size };
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Ein Spieler wurde inzwischen angelegt. Bitte erneut prüfen.");
      throw e;
    }
  }
}
