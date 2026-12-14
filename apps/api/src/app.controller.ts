import { Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { ageLimitDate, ageLimitSchema, ageOn, can, parentAccessSchema, visiblePlayerIds } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import type { Config } from "./config";
import { parse, requireActor, uuidPipe } from "./http";
import { NotificationWorker } from "./notifications";
import { CONFIG, DB } from "./tokens";

/** Version aus der Datei `VERSION` im Wurzelverzeichnis (pflegt der Release-Ablauf), einmal beim Start gelesen. */
export const APP_VERSION = (() => {
  try { return readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim() || "unbekannt"; } catch { return "unbekannt"; }
})();
/** Git-Commit (Kurzhash) als Entwicklungshilfe: `GIT_COMMIT` (beim Docker-Build gesetzt), sonst `git rev-parse` im Repo, sonst `null`. */
export function gitCommit(env: string | undefined = process.env.GIT_COMMIT): string | null {
  const ok = (v: string | undefined) => (v && /^[0-9a-f]{7,40}$/i.test(v.trim()) ? v.trim().slice(0, 7).toLowerCase() : null);
  if (env?.trim()) return ok(env);
  try {
    return ok(execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: new URL(".", import.meta.url), stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).toString());
  } catch { return null; }
}
export const APP_COMMIT = gitCommit();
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
    return { imprintUrl: this.cfg.IMPRINT_URL ?? null, privacyUrl: this.cfg.PRIVACY_URL ?? null, version: APP_VERSION, commit: APP_COMMIT };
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
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("me")
  async me(@Req() req: any) {
    const a = req.actor;
    const now = new Date();
    const [row] = await this.db.select({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders }).from(s.users).where(eq(s.users.id, req.user.id));
    let club: { id: string; name: string; timezone: string } | null = null;
    let teams: { id: string; name: string; canCreateEvents: boolean }[] = [];
    let all: { id: string; name: string }[] = [];
    if (a) {
      const [c] = await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
      club = c ?? null;
      all = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(eq(s.teams.clubId, a.clubId));
      teams = all
        .filter((t) => can(a, "event:view", { type: "event", clubId: a.clubId, teamId: t.id }, now))
        .map((t) => ({ ...t, canCreateEvents: can(a, "event:create", { type: "event", clubId: a.clubId, teamId: t.id }, now) }));
    }
    const kidIds = a ? [...visiblePlayerIds(a, now)] : [];
    const kids = kidIds.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players).where(inArray(s.players.id, kidIds)) : [];
    const clubRows = req.clubs.length
      ? await this.db.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs).where(inArray(s.clubs.id, req.clubs))
      : [];
    return {
      user: { id: req.user.id, name: req.user.name, email: req.user.email, notifyEmail: row?.notifyEmail ?? true, notifyPush: row?.notifyPush ?? true, notifyReminders: row?.notifyReminders ?? true },
      clubIds: req.clubs,
      clubs: clubRows,
      activeClubId: a?.clubId ?? null,
      club,
      teams,
      canTransfer: !!a && all.some((t) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: t.id }, now)),
      isAdmin: !!a && can(a, "user:invite", { type: "club", clubId: a.clubId }, now),
      // M4: Stammdaten (Spieler/Kader) und Saisons/Teams; die Oberfläche blendet danach ein, der Server prüft weiter alles.
      canManagePlayers: !!a && can(a, "player:manage", { type: "club", clubId: a.clubId }, now),
      canManageTeams: !!a && can(a, "team:manage", { type: "club", clubId: a.clubId }, now),
      clubRoles: a?.clubRoles ?? [],
      staff: a?.staff ?? [],
      children: kidIds,
      /** Vornamen der eigenen Kinder bzw. des eigenen Spielers (für Auskunft und Einwilligung). */
      kids,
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
    const input = parse(z.object({ notifyEmail: z.boolean().optional(), notifyPush: z.boolean().optional(), notifyReminders: z.boolean().optional() })
      .refine((v) => v.notifyEmail !== undefined || v.notifyPush !== undefined || v.notifyReminders !== undefined, "Mindestens ein Schalter"), body);
    const set = {
      ...(input.notifyEmail !== undefined && { notifyEmail: input.notifyEmail }),
      ...(input.notifyPush !== undefined && { notifyPush: input.notifyPush }),
      ...(input.notifyReminders !== undefined && { notifyReminders: input.notifyReminders }),
    };
    const [row] = await this.db.update(s.users).set(set).where(eq(s.users.id, req.user.id))
      .returning({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush, notifyReminders: s.users.notifyReminders });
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
