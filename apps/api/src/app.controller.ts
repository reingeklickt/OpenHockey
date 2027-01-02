import { Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { ageLimitDate, ageLimitSchema, ageOn, can, clubAppearanceSchema, deriveTint, LOCALES, mfaRequired, OFFICE_NAMES, toLocale, type OfficeProviderId, parentAccessSchema, visiblePlayerIds, type ActorContext, type TintSet } from "@openhockey/shared";
import { mfaEnforced, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import { CostlyRoute, IMAGE_LIMIT } from "./costly";
import type { Config } from "./config";
import { toClubLogo } from "./exercise-image";
import { parse, requireActor, uuidPipe } from "./http";
import { PASSWORD_ONLY_TEXT } from "./module-key";
import { ACCOUNT_ARCHIVE_DAYS } from "./retention";
import { managesMembers, seesMembers } from "./address-book";
import { banksFinance, managesFinance, seesFinance } from "./finance";
import { memberEntries, memberTodo } from "./member-access";
import { seesPartners } from "./partners.controller";
import { unreadCount } from "./announcement-access";
import { revokeOnlyChildren } from "./sensitive-consent";
import { hasAccessLog } from "./sensitive-log";
import { NotificationWorker } from "./notifications";
import { openableExtensions } from "./extensions.controller";
import type { InstalledExtension } from "./extensions";
import { CONFIG, DB, EXTENSIONS } from "./tokens";
import { roleSwitchState } from "./role-switch.controller";
import { sortTeams } from "./team-order";

export { APP_COMMIT, APP_VERSION, gitCommit } from "./version";
import { APP_COMMIT, APP_VERSION } from "./version";
/** Zeitlimit der Datenbankprüfung in `/health`. */
export const HEALTH_DB_TIMEOUT_MS = 2000;

/**
 * M8: Öffentlich (ohne Anmeldung) für Docker, `update.sh` und externe Überwachung. Prüft Datenbank und Worker-Takt.
 * Keine Fehlertexte und keine Hostnamen in der Antwort: der Pfad ist von außen erreichbar.
 */
@ApiTags("system")
@Controller()
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config,
    // Ausdrücklich per @Inject: die API läuft mit tsx (esbuild) ohne Typ-Metadaten, Vitest mit swc dagegen mit. Ohne Token wäre `worker` im Betrieb undefined.
    @Inject(NotificationWorker) private readonly worker: NotificationWorker,
  ) {}

  @Get("health")
  async health(@Res({ passthrough: true }) res: { status(code: number): unknown }) {
    const db = await this.dbOk() ? "ok" : "fail";
    const worker = this.worker.heartbeatOk() ? "ok" : "stale";
    if (db === "ok" && worker === "ok") return { status: "ok", version: APP_VERSION };
    res.status(503);
    return { status: "error", checks: { db, worker } };
  }

  /** Links und Version für die Fußzeile (auch auf Anmeldung und Einladung, daher ohne Anmeldung). `null`: nicht eingestellt. */
  @Get("instance")
  instance() {
    return { imprintUrl: this.cfg.IMPRINT_URL ?? null, privacyUrl: this.cfg.PRIVACY_URL ?? null, sourceUrl: this.cfg.SOURCE_URL, version: APP_VERSION, commit: APP_COMMIT };
  }

  private async dbOk(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), HEALTH_DB_TIMEOUT_MS); });
    try {
      return await Promise.race([this.db.execute(sql`select 1`).then(() => true as const), timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

@ApiTags("me")
@Controller()
@UseGuards(AuthGuard)
export class MeController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(EXTENSIONS) private readonly extensions: ReadonlyMap<string, InstalledExtension>) {}

  @Get("me")
  async me(@Req() req: any) {
    const a = req.actor;
    const now = new Date();
    const [row] = await this.db.select({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders, archivedAt: s.users.archivedAt, locale: s.users.locale }).from(s.users).where(eq(s.users.id, req.user.id));
    let club: { id: string; name: string; timezone: string; tint: TintSet; accents: string[]; logoVersion: number | null } | null = null;
    let teams: { id: string; name: string; canCreateEvents: boolean; canViewNames: boolean; canViewContacts: boolean; canPlanTraining: boolean; canRecordAttendance: boolean; canManageGames: boolean; canRecordGames: boolean; canViewTests: boolean; canManageTests: boolean; canViewSurveys: boolean; canManageSurveys: boolean; canViewWellness: boolean; canViewLoad: boolean; archived: boolean; areaName: string | null }[] = [];
    let all: { id: string; name: string; archivedAt: Date | null; areaName: string | null }[] = [];
    if (a) {
      const [c] = await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone, color: s.clubSettings.color, accents: s.clubSettings.accentColors, logoAt: s.clubLogos.updatedAt })
        .from(s.clubs).leftJoin(s.clubSettings, eq(s.clubSettings.clubId, s.clubs.id)).leftJoin(s.clubLogos, eq(s.clubLogos.clubId, s.clubs.id)).where(eq(s.clubs.id, a.clubId));
      // M9: Vereinsfarbe samt berechneter Text-Varianten; die Oberfläche setzt sie nur als CSS-Variablen.
      club = c ? { id: c.id, name: c.name, timezone: c.timezone, tint: deriveTint(c.color), accents: c.accents ?? [], logoVersion: c.logoAt?.getTime() ?? null } : null;
      // M14: Bereich mitgeben, damit Teamauswahlen nach Bereich gruppieren (Reihenfolge des Vereins, ohne Bereich zuletzt).
      all = sortTeams(await this.db.select({ id: s.teams.id, name: s.teams.name, archivedAt: s.teams.archivedAt, areaId: s.teams.areaId, areaName: s.areas.name, areaSort: s.areas.sort }).from(s.teams)
        .leftJoin(s.areas, eq(s.areas.id, s.teams.areaId)).where(eq(s.teams.clubId, a.clubId))).map(({ areaSort: _sort, ...t }) => t);
      teams = all
        .filter((t) => can(a, "event:view", { type: "event", clubId: a.clubId, teamId: t.id }, now))
        .map(({ archivedAt, ...t }) => ({
          ...t,
          canCreateEvents: can(a, "event:create", { type: "event", clubId: a.clubId, teamId: t.id }, now),
          // M9 Teil D: Kader und Start zeigen nur Teams, deren Namensliste die Person sehen darf; archivierte (alte Saison) ausblenden.
          canViewNames: can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // M10: Kontaktliste des Teams (Trainerstab, Verein, Spieler und Eltern im Team).
          canViewContacts: a.modules.has("contacts") && can(a, "contacts:view", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // M13: Training planen bzw. Anwesenheit bestätigen (Modul Training an).
          canPlanTraining: a.modules.has("training") && can(a, "training:plan", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canRecordAttendance: a.modules.has("training") && can(a, "attendance:record", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canViewAttendance: a.modules.has("training") && can(a, "attendance:view", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // M15 Teil C: Spieleübersicht und Spielplan (pflegen) bzw. erfassen.
          canManageGames: a.modules.has("games") && can(a, "game:manage", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canRecordGames: a.modules.has("games") && can(a, "game:record", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // M16 Teil B: Testtage sehen (Trainerstab, Kader, Admin) bzw. anlegen.
          canViewTests: a.modules.has("tests") && (["test:view", "test:record", "test:manage"] as const).some((x) => can(a, x, { type: "team", clubId: a.clubId, teamId: t.id }, now)),
          canManageTests: a.modules.has("tests") && can(a, "test:manage", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // v0.9.0 Teil D: Fragebögen des Teams auswerten bzw. anlegen.
          canViewSurveys: a.modules.has("surveys") && (["survey:view", "survey:manage"] as const).some((x) => can(a, x, { type: "team", clubId: a.clubId, teamId: t.id }, now)),
          canManageSurveys: a.modules.has("surveys") && can(a, "survey:manage", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // v0.9.0 Teil E: Wellness-Werte des Teams sehen (nur Cheftrainer und Co-Trainer oder ausdrücklich vergeben).
          canViewWellness: a.modules.has("wellness") && can(a, "wellness:view", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canViewLoad: a.modules.has("load") && can(a, "load:view", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          // v0.9.0 Teil J: Gesundheit (Details nur mit health:record, Spielfähigkeit mit health:status).
          canRecordHealth: a.modules.has("health") && can(a, "health:record", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canViewHealthStatus: a.modules.has("health") && (["health:record", "health:status"] as const).some((x) => can(a, x, { type: "team", clubId: a.clubId, teamId: t.id }, now)),
          // v0.9.0 Teil K–M: Videos des Teams ansehen, markieren bzw. hochladen.
          canViewVideo: a.modules.has("video") && can(a, "video:view", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canAnnotateVideo: a.modules.has("video") && can(a, "video:annotate", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canManageVideo: a.modules.has("video") && can(a, "video:manage", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          canManageAssessments: a.modules.has("assessments") && can(a, "assessment:manage", { type: "team", clubId: a.clubId, teamId: t.id }, now),
          archived: !!archivedAt && archivedAt <= now,
        }));
    }
    const kidIds = a ? [...visiblePlayerIds(a, now)] : [];
    const kids = kidIds.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players).where(inArray(s.players.id, kidIds)) : [];
    const clubRows = req.clubs.length
      ? await this.db.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs).where(inArray(s.clubs.id, req.clubs))
      : [];
    return {
      user: { id: req.user.id, name: req.user.name, email: req.user.email, notifyEmail: row?.notifyEmail ?? true, notifyPush: row?.notifyPush ?? true, notifyReminders: row?.notifyReminders ?? true,
        // Mehrsprachigkeit: Sprache des Kontos (unbekannte Werte als Deutsch), die Web-App richtet ihr Cookie danach aus.
        locale: toLocale(row?.locale),
        // Austritt: ab wann das Konto ohne Verein deaktiviert (anonymisiert) wird; null, solange es zu einem Verein gehört.
        deactivateAt: row?.archivedAt ? new Date(row.archivedAt.getTime() + ACCOUNT_ARCHIVE_DAYS * 24 * 3600_000).toISOString() : null },
      clubIds: req.clubs,
      clubs: clubRows,
      activeClubId: a?.clubId ?? null,
      club,
      teams,
      canTransfer: !!a?.modules.has("transfers") && all.some((t) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: t.id }, now)),
      /** #324: zweiter Faktor. `missing`: Pflicht in diesem Verein, aber noch nicht eingerichtet; die betroffenen Rechte ruhen. */
      mfa: { enabled: !!req.user.twoFactorEnabled, required: !!a && mfaEnforced() && mfaRequired(a), missing: !!a?.mfaMissing && mfaRequired(a) },
      /** M26: angemeldet mit dem Vereinskonto; gilt nur für diesen Verein und endet fest. */
      office: req.office ? { provider: OFFICE_NAMES[req.office.provider as OfficeProviderId] ?? req.office.provider, expiresAt: req.office.expiresAt } : null,
      roleSwitch: this.cfg.TEST_ROLE_SWITCH ? await roleSwitchState(this.db, req) : null,
      isAdmin: !!a && can(a, "user:invite", { type: "club", clubId: a.clubId }, now),
      // M4: Stammdaten (Spieler/Kader) und Saisons/Teams; die Oberfläche blendet danach ein, der Server prüft weiter alles.
      canManagePlayers: !!a && can(a, "player:manage", { type: "club", clubId: a.clubId }, now),
      canManageTeams: !!a && can(a, "team:manage", { type: "club", clubId: a.clubId }, now),
      clubRoles: a?.clubRoles ?? [],
      /** M11: aktive Module des Vereins (Navigation blendet danach ein; der Server prüft selbst). */
      modules: a ? [...a.modules] : [],
      /** M11: laufende Gruppen der Person (Organigramm, Herkunft von Rechten). */
      groupIds: a?.groupIds ?? [],
      canManageGroups: !!a && a.modules.has("groups") && can(a, "group:manage", { type: "club", clubId: a.clubId }, now),
      // M15 Teil C: Wertekatalog der Statistik pflegen.
      canManageMetrics: !!a && a.modules.has("games") && can(a, "metric:manage", { type: "club", clubId: a.clubId }, now),
      // #93: Maßnahmen über mehrere Teams anlegen und pflegen.
      canManageMeasures: !!a && a.modules.has("measures") && can(a, "measure:manage", { type: "club", clubId: a.clubId }, now),
      // M22: Partner des Vereins mit Ansprechpersonen und Absprachen.
      canViewPartners: !!a && seesPartners(a),
      // M27: Adressbuch des Vereins.
      canViewMembers: !!a && seesMembers(a),
      // M29: Finanzen des Vereins.
      canViewFinance: !!a && seesFinance(a), canManageFinance: !!a && managesFinance(a), canBankFinance: !!a && banksFinance(a),
      // M27 Teil C: eigene Angaben unter „Mein Konto“; für die Geschäftsstelle offene Anträge und neue Änderungen von Mitgliedern.
      hasMembership: !!a?.modules.has("member_area") && (await memberEntries(this.db, a)).length > 0,
      memberTodo: a && managesMembers(a) ? await memberTodo(this.db, a.clubId, a.modules) : 0,
      /** #93: kommende Maßnahmen, an denen die Person selbst oder ein eigener Spieler teilnimmt (Navigation für Spieler und Eltern). */
      upcomingMeasures: a && a.modules.has("measures") ? await upcomingMeasureCount(this.db, a, now) : 0,
      /** #56: Gibt es Erweiterungen mit einer Seite für diese Person? */
      hasExtensions: !!a && (await openableExtensions(this.db, this.extensions, a)).length > 0,
      canViewOrg: !!a && a.modules.has("groups") && can(a, "org:view", { type: "club", clubId: a.clubId }, now),
      /** M12: ungelesene Mitteilungen (Zahl in der Navigation); null, wenn das Modul aus ist. */
      unreadAnnouncements: a && a.modules.has("announcements") ? await unreadCount(this.db, a, now) : null,
      staff: a?.staff ?? [],
      children: kidIds,
      /** Kinder ab der Altersgrenze, für die noch eine eigene Einwilligung läuft (nur Widerruf, Zugang unter „Mein Konto“). */
      revokeOnly: a ? (await revokeOnlyChildren(this.db, a, now)).map((c) => ({ id: c.id, purposes: c.given.map((g) => g.purpose) })) : [],
      /** Vornamen der eigenen Kinder bzw. des eigenen Spielers (für Auskunft und Einwilligung). */
      kids,
      /** #325: Es gibt Lesezugriffe auf sensible Daten der eigenen Spieler (auch aus Bereichen, die jetzt aus sind). */
      hasAccessLog: !!a && (await hasAccessLog(this.db, kidIds)),
    };
  }

  /**
   * M7: Eltern-Zugriff aus Sicht des Spielers. Ab der Altersgrenze sehen und antworten Eltern nur mit seiner Zustimmung.
   * Vorher darf er schon zustimmen (dann gibt es am Stichtag keine Lücke). Ohne eigenes Spielerkonto: `player: null`.
   */
  @Get("me/parent-access")
  async parentAccess(@Req() req: any) {
    const a = requireActor(req);
    if (!a.ownPlayer) return { player: null, parents: [] };
    const now = new Date();
    const [p] = await this.db.select().from(s.players).where(eq(s.players.id, a.ownPlayer.playerId));
    const links = await this.db.select({ id: s.parentPlayerLinks.id, optIn: s.parentPlayerLinks.playerOptIn, name: s.users.name })
      .from(s.parentPlayerLinks).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId))
      .where(and(eq(s.parentPlayerLinks.playerId, p!.id), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
    const birth = new Date(p!.birthDate);
    return {
      player: { firstName: p!.firstName, limit: a.parentProxyAgeLimit, limitDate: ageLimitDate(birth, a.parentProxyAgeLimit), overLimit: ageOn(birth, now) >= a.parentProxyAgeLimit },
      parents: links.map((l) => ({ linkId: l.id, name: l.name, optIn: l.optIn })),
    };
  }

  @Patch("me/parent-access/:linkId")
  async setParentAccess(@Param("linkId", uuidPipe()) linkId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    // Nur der Spieler selbst. Für alle anderen gibt es diese Verknüpfung nicht (kein Hinweis, ob sie existiert).
    if (!a.ownPlayer || !can(a, "parent_access:decide", { type: "player", clubId: a.clubId, playerId: a.ownPlayer.playerId, teamIds: [] }, now)) throw new NotFoundException();
    const { optIn } = parse(parentAccessSchema, body);
    const [link] = await this.db.select().from(s.parentPlayerLinks)
      .where(and(eq(s.parentPlayerLinks.id, linkId), eq(s.parentPlayerLinks.playerId, a.ownPlayer.playerId), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
    if (!link) throw new NotFoundException();
    await writeWithAudit(this.db, a, "parent_access:decide", { playerId: a.ownPlayer.playerId, linkId, optIn }, (tx) =>
      tx.update(s.parentPlayerLinks).set({ playerOptIn: optIn }).where(eq(s.parentPlayerLinks.id, linkId)));
    return { linkId, optIn };
  }

  /** Eigene Einstellung, kein Vereinsdatum: nur die eigene Zeile, kein Audit nötig. */
  @Patch("me/settings")
  async settings(@Body() body: unknown, @Req() req: any) {
    const input = parse(z.object({ notifyEmail: z.boolean().optional(), notifyPush: z.boolean().optional(), notifyReminders: z.boolean().optional(), locale: z.enum(LOCALES).optional() })
      .refine((v) => v.notifyEmail !== undefined || v.notifyPush !== undefined || v.notifyReminders !== undefined || v.locale !== undefined, "Mindestens ein Schalter"), body);
    // M26: Nur die Sprache. Was das Konto über alle Vereine benachrichtigt, ändert man mit dem Passwort.
    if (req.office && (input.notifyEmail ?? input.notifyPush ?? input.notifyReminders) !== undefined) throw new ForbiddenException(PASSWORD_ONLY_TEXT);
    const set = {
      ...(input.notifyEmail !== undefined && { notifyEmail: input.notifyEmail }),
      ...(input.notifyPush !== undefined && { notifyPush: input.notifyPush }),
      ...(input.notifyReminders !== undefined && { notifyReminders: input.notifyReminders }),
      ...(input.locale !== undefined && { locale: input.locale }),
    };
    const [row] = await this.db.update(s.users).set(set).where(eq(s.users.id, req.user.id))
      .returning({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders, locale: s.users.locale });
    return row;
  }
}

/** M5: Vorlaufzeiten der Erinnerungen je Verein (Stunden, 0 = aus). Lesen alle im Verein, ändern nur mit `club:settings`. */
export const reminderSettingsSchema = z.object({
  rsvpHours: z.number().int().min(0).max(336),
  helperHours: z.number().int().min(0).max(336),
  openHours: z.number().int().min(0).max(336),
}).strict();

@ApiTags("club")
@Controller()
@UseGuards(AuthGuard)
export class ClubRemindersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("club/reminders")
  async get(@Req() req: any) {
    const a = requireActor(req);
    const [cs] = await this.db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    return {
      rsvpHours: cs?.reminderRsvpHours ?? 48, helperHours: cs?.reminderHelperHours ?? 24, openHours: cs?.reminderOpenHours ?? 72,
      canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()),
    };
  }

  @Put("club/reminders")
  async set(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(reminderSettingsSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "reminders", ...v }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      const [cs] = await tx.update(s.clubSettings).set({ reminderRsvpHours: v.rsvpHours, reminderHelperHours: v.helperHours, reminderOpenHours: v.openHours })
        .where(eq(s.clubSettings.clubId, a.clubId)).returning();
      return { rsvpHours: cs!.reminderRsvpHours, helperHours: cs!.reminderHelperHours, openHours: cs!.reminderOpenHours, canEdit: true };
    });
  }

  // ---------- M9: Vereinsfarbe, 31.12.: Akzentfarben und Logo ----------

  private async readAppearance(clubId: string) {
    const [c] = await this.db.select({ color: s.clubSettings.color, accents: s.clubSettings.accentColors, logoAt: s.clubLogos.updatedAt })
      .from(s.clubs).leftJoin(s.clubSettings, eq(s.clubSettings.clubId, s.clubs.id)).leftJoin(s.clubLogos, eq(s.clubLogos.clubId, s.clubs.id)).where(eq(s.clubs.id, clubId));
    const color = c?.color ?? null;
    return { color, accents: c?.accents ?? [], tint: deriveTint(color), logoVersion: c?.logoAt?.getTime() ?? null };
  }

  private requireClubSettings(req: SignedInRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  @Get("club/appearance")
  async appearance(@Req() req: any) {
    const a = requireActor(req);
    return { ...(await this.readAppearance(a.clubId)), canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  /** `color: null` setzt auf die Standardfarbe zurück, ohne `accents` bleiben die Akzente. Nur geprüfte Hexwerte, sonst 400. */
  @Put("club/appearance")
  async setAppearance(@Body() body: unknown, @Req() req: any) {
    const a = this.requireClubSettings(req);
    const v = parse(clubAppearanceSchema, body);
    const color = v.color ? v.color.toUpperCase() : null;
    const accents = v.accents?.map((c) => c.toUpperCase());
    await writeWithAudit(this.db, a, "club:settings", { op: "appearance", color, ...(accents && { accents }) }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      await tx.update(s.clubSettings).set({ color, ...(accents && { accentColors: accents }) }).where(eq(s.clubSettings.clubId, a.clubId));
    });
    return { ...(await this.readAppearance(a.clubId)), canEdit: true };
  }

  /** Logo hochladen (rohe Bytes, höchstens 5 MB; `setup.ts` begrenzt vor dem Lesen). Ersetzt ein vorhandenes. */
  @Put("club/logo")
  @CostlyRoute(IMAGE_LIMIT)
  async putLogo(@Req() req: SignedInRequest & { body: unknown }) {
    const a = this.requireClubSettings(req);
    const img = await toClubLogo(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    const updatedAt = new Date();
    await writeWithAudit(this.db, a, "club:settings", { op: "logo" }, (tx) =>
      tx.insert(s.clubLogos).values({ clubId: a.clubId, ...img, updatedAt }).onConflictDoUpdate({ target: s.clubLogos.clubId, set: { ...img, updatedAt } }));
    return { logoVersion: updatedAt.getTime() };
  }

  @Delete("club/logo")
  async deleteLogo(@Req() req: SignedInRequest) {
    const a = this.requireClubSettings(req);
    await writeWithAudit(this.db, a, "club:settings", { op: "logo_delete" }, (tx) => tx.delete(s.clubLogos).where(eq(s.clubLogos.clubId, a.clubId)));
    return { logoVersion: null };
  }

  /**
   * Logo ausliefern, nur an Personen dieses Vereins. Der Verein steht in der Adresse statt im Header, weil ein `<img>` keinen
   * Header mitschickt. `private`: nie in geteilten Zwischenspeichern; `?v=` wechselt mit jedem neuen Logo.
   */
  @Get("clubs/:clubId/logo")
  async logo(@Param("clubId", uuidPipe()) clubId: string, @Req() req: SignedInRequest, @Res() res: Response) {
    if (!req.clubs.includes(clubId)) throw new NotFoundException();
    const [img] = await this.db.select().from(s.clubLogos).where(eq(s.clubLogos.clubId, clubId));
    if (!img) throw new NotFoundException();
    res.setHeader("Content-Type", img.mime);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(img.bytes);
  }

  // ---------- M7: Altersgrenze der Eltern-Stellvertretung ----------

  @Get("club/age-limit")
  async ageLimit(@Req() req: any) {
    const a = requireActor(req);
    return { limit: a.parentProxyAgeLimit, canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  /**
   * Vorschau vor dem Senken: Spieler, deren Eltern dadurch sofort keinen Zugriff mehr hätten (mindestens ein aktiver
   * Elternteil ohne Opt-in). Gleiche Altersrechnung wie die Rechte (`ageOn`), kein eigener SQL-Vergleich.
   */
  @Get("club/age-limit/preview")
  async ageLimitPreview(@Query("limit") raw: string, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const { limit } = parse(ageLimitSchema, { limit: Number(raw) });
    return { limit, losing: await this.losingAccess(a.clubId, a.parentProxyAgeLimit, limit) };
  }

  @Put("club/age-limit")
  async setAgeLimit(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const { limit } = parse(ageLimitSchema, body);
    const losing = await this.losingAccess(a.clubId, a.parentProxyAgeLimit, limit);
    return writeWithAudit(this.db, a, "club:settings", { op: "age-limit", from: a.parentProxyAgeLimit, limit, losing }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      await tx.update(s.clubSettings).set({ parentProxyAgeLimit: limit }).where(eq(s.clubSettings.clubId, a.clubId));
      return { limit, canEdit: true, losing };
    });
  }

  private async losingAccess(clubId: string, from: number, to: number): Promise<number> {
    if (to >= from) return 0;
    const now = new Date();
    const rows = await this.db.select({ playerId: s.players.id, birthDate: s.players.birthDate })
      .from(s.parentPlayerLinks).innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId))
      .where(and(eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt), eq(s.parentPlayerLinks.playerOptIn, false),
        lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
    const hit = new Set(rows.filter((r) => { const age = ageOn(new Date(r.birthDate), now); return age >= to && age < from; }).map((r) => r.playerId));
    return hit.size;
  }
}

/** #93: Zahl der kommenden Maßnahmen mit eigener Teilnahme (als Person oder über eigene Spieler und Kinder). */
async function upcomingMeasureCount(db: Db, a: ActorContext, now: Date): Promise<number> {
  const players = [...visiblePlayerIds(a, now)];
  const [r] = await db.select({ n: sql<number>`count(distinct ${s.measures.id})::int` }).from(s.measureParticipants)
    .innerJoin(s.measures, eq(s.measures.id, s.measureParticipants.measureId))
    .where(and(eq(s.measures.clubId, a.clubId), gte(s.measures.endsOn, now.toISOString().slice(0, 10)),
      or(eq(s.measureParticipants.userId, a.userId), players.length ? inArray(s.measureParticipants.playerId, players) : undefined)));
  return r?.n ?? 0;
}
