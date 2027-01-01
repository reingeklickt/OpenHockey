import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type express from "express";
import {
  ageOn, can, clipWindow, cutHlsPlaylist, GAME_EVENT_BUTTON, gameEventVideoMs, mayGrantAs, teamIdsOf, VIDEO_BUTTON_LABELS, VIDEO_BUTTON_TEMPLATE, VIDEO_PURPOSE,
  videoButtonPatchSchema, videoButtonSchema, videoClipSchema, videoDrawingSchema, videoCommentSchema, videoCreateSchema, videoGameImportSchema, videoMarkerPatchSchema,
  videoMarkerSchema, videoPatchSchema, videoPlaylistSchema, videoSettingsSchema, videoShareSchema, visiblePlayerIds,
  VIDEO_ANALYSIS_STEP_MS, VIDEO_CONSENT_AGE, VIDEO_DEFAULT_QUOTA_GB, VIDEO_DEFAULT_RETENTION_MONTHS, VIDEO_MAX_RETENTION_MONTHS, VIDEO_TOKEN_TTL_MS,
  type Action, type ActorContext,
} from "@openhockey/shared";
import { schema as s, teamPlayersAt, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { requestLocale } from "./i18n-filter";
import { RequiresModule } from "./module-key";
import { consentStates, insertConsent, mayRevokeOwnConsent, revokeOnlyChildren, revokeOwnConsent, shownConsentText } from "./sensitive-consent";
import { CONFIG, DB, VIDEO_STORAGE } from "./tokens";
import { sortTeams } from "./team-order";
import { HLS_FILE, type VideoStorage } from "./video-storage";
import { closeVideoReviews, filmedAtOf, isLocked, notLocked, openReviewsOf, openVideoReviewsWithNotice, uploadedAtOf } from "./video-reviews";
import { signVideoToken, verifyVideoToken } from "./video-token";
import { VIDEO_UPLOAD_PATH } from "./video-upload";

type Q = Db | Tx;
type Video = typeof s.videos.$inferSelect;
type Clip = typeof s.videoClips.$inferSelect;
type ActorRequest = Parameters<typeof requireActor>[0];
const GB = 1024 ** 3;

/** Ab wann ein Video gelöscht wird: Monate nach dem Hochladen (Tag in UTC). */
export function videoDeleteAfter(now: Date, months: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, now.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

/** Belegter Speicher eines Vereins: Größe der Originale aller Videos (umgewandelt ist es meist weniger). */
export async function usedVideoBytes(q: Q, clubId: string): Promise<number> {
  const [r] = await q.select({ n: sql<string>`coalesce(sum(${s.videos.bytes}), 0)` }).from(s.videos).where(eq(s.videos.clubId, clubId));
  return Number(r?.n ?? 0);
}

async function videoSettings(q: Q, clubId: string) {
  const [r] = await q.select({ quotaGb: s.clubSettings.videoQuotaGb, retentionMonths: s.clubSettings.videoRetentionMonths, analysis: s.clubSettings.videoAnalysis }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return { quotaGb: r?.quotaGb ?? VIDEO_DEFAULT_QUOTA_GB, retentionMonths: Math.min(r?.retentionMonths ?? VIDEO_DEFAULT_RETENTION_MONTHS, VIDEO_MAX_RETENTION_MONTHS), analysis: r?.analysis ?? false };
}

/** Wer was sieht: Teams des eigenen Spielers und der Kinder, laufende Gruppen, eigene Spieler und Kinder. */
function audience(a: ActorContext, now: Date) {
  const players = visiblePlayerIds(a, now);
  const teams = new Set<string>(a.staff.map((x) => x.teamId));
  if (a.ownPlayer) for (const t of teamIdsOf(a.ownPlayer.memberships, now)) teams.add(t);
  for (const c of a.children) if (players.has(c.playerId)) for (const t of teamIdsOf(c.memberships, now)) teams.add(t);
  return { teams, groups: new Set(a.groupIds), players };
}

/** Laufende Freigaben an die Person (über Team, Gruppe oder eigenen Spieler bzw. Kind). */
async function sharesFor(q: Q, a: ActorContext, now: Date) {
  const au = audience(a, now);
  const conds = [
    au.teams.size ? and(eq(s.videoShares.targetType, "team"), inArray(s.videoShares.targetId, [...au.teams])) : undefined,
    au.groups.size ? and(eq(s.videoShares.targetType, "group"), inArray(s.videoShares.targetId, [...au.groups])) : undefined,
    au.players.size ? and(eq(s.videoShares.targetType, "player"), inArray(s.videoShares.targetId, [...au.players])) : undefined,
  ].filter((c) => c !== undefined);
  if (!conds.length) return [];
  return q.select().from(s.videoShares).where(and(eq(s.videoShares.clubId, a.clubId), isNull(s.videoShares.revokedAt), or(...conds)));
}

/** Offene Prüfungen eines Videos: Namen nur für die, die entscheiden; alle anderen erfahren nur, ob es gesperrt ist. */
function reviewState(open: Awaited<ReturnType<typeof openReviewsOf>>, manage: boolean, now: Date) {
  const locked = open.some((r) => r.dueAt <= now);
  return manage ? { locked, reviews: open.map((r) => ({ playerId: r.playerId, name: r.anonymizedAt ? null : `${r.firstName} ${r.lastName}`.trim(), dueAt: r.dueAt })) } : { locked };
}

/** Nach der Löschfrist sieht niemand das Video mehr, auch wenn der Löschlauf (`retention.ts`) die Dateien noch nicht löschen konnte. */
const today = (now: Date) => now.toISOString().slice(0, 10);
const notExpired = (now: Date) => gte(s.videos.deleteAfter, today(now));

/**
 * v0.9.0 Teil K–M Video I (Modul `video`, Standard aus, #50–#53). Trainerstab mit `video:view` sieht alle Videos seines Teams,
 * `video:annotate` markiert, schneidet und teilt, `video:manage` lädt hoch und löscht. Alle anderen sehen nur, was mit ihnen,
 * ihrem Team oder ihrer Gruppe geteilt ist; ein geteilter Clip liefert nur seine eigenen Abschnitte aus.
 */
@ApiTags("video")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("video")
export class VideoController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(VIDEO_STORAGE) private readonly storage: VideoStorage) {}

  private team(a: ActorContext, teamId: string) { return { type: "team" as const, clubId: a.clubId, teamId }; }
  private may(a: ActorContext, action: Action, teamId: string, now = new Date()) { return can(a, action, this.team(a, teamId), now); }
  private must(a: ActorContext, action: Action, teamId: string) { if (!this.may(a, action, teamId)) throw new NotFoundException(); }

  /** Hat die Person das Recht in irgendeinem Team des Vereins (Knopfleiste, Einstellungen)? */
  private async anyTeam(a: ActorContext, action: Action) {
    const teams = await this.db.select({ id: s.teams.id }).from(s.teams).where(eq(s.teams.clubId, a.clubId));
    return teams.some((t) => this.may(a, action, t.id));
  }

  private async video(a: ActorContext, id: string): Promise<Video> {
    const [v] = await this.db.select().from(s.videos).where(and(eq(s.videos.id, id), eq(s.videos.clubId, a.clubId)));
    if (!v) throw new NotFoundException();
    return v;
  }
  private async clip(a: ActorContext, id: string): Promise<Clip & { teamId: string }> {
    const [c] = await this.db.select({ c: s.videoClips, teamId: s.videos.teamId }).from(s.videoClips).innerJoin(s.videos, eq(s.videos.id, s.videoClips.videoId))
      .where(and(eq(s.videoClips.id, id), eq(s.videoClips.clubId, a.clubId)));
    if (!c) throw new NotFoundException();
    return { ...c.c, teamId: c.teamId };
  }

  /** Was die Person an einem Video sehen darf: alles (Trainerstab oder ganzes Video geteilt) oder nur bestimmte Clips. */
  private async watchAccess(a: ActorContext, v: Video, now: Date): Promise<{ full: boolean; staff: boolean; clipIds: Set<string> }> {
    if (v.deleteAfter < today(now)) return { full: false, staff: false, clipIds: new Set() };
    // #49: Gesperrt nach einem Widerruf unter 14 sehen es nur noch die, die darüber entscheiden.
    if (!this.may(a, "video:manage", v.teamId, now) && await isLocked(this.db, v.id, now)) return { full: false, staff: false, clipIds: new Set() };
    if (this.may(a, "video:view", v.teamId, now)) return { full: true, staff: true, clipIds: new Set() };
    const shares = await sharesFor(this.db, a, now);
    if (shares.some((x) => x.objectType === "video" && x.objectId === v.id)) return { full: true, staff: false, clipIds: new Set() };
    const clipIds = new Set(shares.filter((x) => x.objectType === "clip" && x.videoId === v.id).map((x) => x.objectId));
    const lists = shares.filter((x) => x.objectType === "playlist").map((x) => x.objectId);
    if (lists.length) {
      const items = await this.db.select({ clipId: s.videoPlaylistItems.clipId }).from(s.videoPlaylistItems).innerJoin(s.videoClips, eq(s.videoClips.id, s.videoPlaylistItems.clipId))
        .where(and(inArray(s.videoPlaylistItems.playlistId, lists), eq(s.videoClips.videoId, v.id)));
      for (const i of items) clipIds.add(i.clipId);
    }
    return { full: false, staff: false, clipIds };
  }

  private async consentOk(clubId: string, playerIds: readonly string[], now: Date) {
    if (!playerIds.length) return new Set<string>();
    const ps = await this.db.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players)
      .where(and(inArray(s.players.id, [...playerIds]), eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt)));
    const st = await consentStates(this.db, clubId, ps, VIDEO_PURPOSE, now, true);
    return new Set([...st].filter(([, x]) => x === "ok").map(([k]) => k));
  }

  /** Spieler für Marker: müssen im Team sein und eingewilligt haben. */
  private async checkPlayers(a: ActorContext, teamId: string, ids: readonly string[], now: Date) {
    if (!ids.length) return [];
    const team = new Set((await teamPlayersAt(this.db, teamId, now)).map((p) => p.id));
    if (ids.some((id) => !team.has(id))) throw invalidInput("Athlet gehört nicht zum Team");
    const ok = await this.consentOk(a.clubId, ids, now);
    if (ids.some((id) => !ok.has(id))) throw new ForbiddenException("Ohne Einwilligung zu Video-Aufnahmen kann der Athlet nicht markiert werden.");
    return [...new Set(ids)];
  }

  // ---------- Videos (Teil K) ----------

  @Get("teams/:teamId/videos")
  async list(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    this.must(a, "video:view", teamId);
    const now = new Date();
    const rows = await this.db.select({ v: s.videos, game: { id: s.games.id, opponent: s.games.opponent } }).from(s.videos).leftJoin(s.games, eq(s.games.id, s.videos.gameId))
      .where(and(eq(s.videos.teamId, teamId), eq(s.videos.clubId, a.clubId))).orderBy(desc(s.videos.createdAt));
    const manage = this.may(a, "video:manage", teamId);
    const reviews = await openReviewsOf(this.db, a.clubId, eq(s.videos.teamId, teamId));
    const st = await videoSettings(this.db, a.clubId);
    const used = await usedVideoBytes(this.db, a.clubId);
    // QA 21.12.: games.starts_at ist meist leer (es gilt der Termin), also die Zeit des Termins nehmen, sonst fehlt das Datum.
    const gameStart = sql<Date>`coalesce(${s.games.startsAt}, ${s.events.startsAt})`.mapWith(s.events.startsAt);
    const games = manage ? await this.db.select({ id: s.games.id, opponent: s.games.opponent, startsAt: gameStart }).from(s.games)
      .innerJoin(s.events, eq(s.events.id, s.games.eventId))
      .where(and(eq(s.games.teamId, teamId), eq(s.games.clubId, a.clubId))).orderBy(desc(gameStart)).limit(50) : [];
    return {
      canManage: manage, canAnnotate: this.may(a, "video:annotate", teamId),
      quotaBytes: st.quotaGb * GB, usedBytes: used, games,
      videos: rows.map(({ v, game }) => ({ id: v.id, ...reviewState(reviews.filter((r) => r.videoId === v.id), manage, now), title: v.title, status: v.status, bytes: v.bytes, durationMs: v.durationMs, createdAt: v.createdAt, deleteAfter: v.deleteAfter, expired: v.deleteAfter < today(now), game: game?.id ? game : null, error: v.status === "failed" ? v.error : null })),
    };
  }

  /** Video anlegen (Größe gegen das Kontingent geprüft), danach per tus hochladen. */
  @Post("teams/:teamId/videos")
  async create(@Param("teamId", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.must(a, "video:manage", teamId);
    const v = parse(videoCreateSchema, body);
    const now = new Date();
    let filmedAt = now;
    let old: Video | null = null;
    /** Kinder, um die es bei der geschnittenen Fassung geht: Sie sind darin nicht mehr zu erkennen. */
    let cutOut: string[] = [];
    if (v.replaces) {
      old = await this.video(a, v.replaces.videoId);
      if (old.teamId !== teamId || old.deleteAfter < today(now)) throw new NotFoundException();
      const [g] = old.gameId ? await this.db.select({ game: s.games.startsAt, event: s.events.startsAt }).from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId)).where(eq(s.games.id, old.gameId)) : [];
      filmedAt = filmedAtOf(old, g?.game ?? null, g?.event ?? null);
      const known = await this.db.select({ id: s.videoReviews.playerId, decidedAt: s.videoReviews.decidedAt }).from(s.videoReviews).where(eq(s.videoReviews.videoId, old.id));
      const open = known.filter((r) => !r.decidedAt).map((r) => r.id);
      // Nur für die Kinder, die die Person gesehen und bestätigt hat: Kam inzwischen ein Widerruf dazu, muss sie auch dieses Kind prüfen.
      if (!open.length || open.length !== new Set(v.replaces.cutOut).size || open.some((x) => !v.replaces!.cutOut.includes(x))) throw new ConflictException("Bei diesem Video hat sich geändert, für wen die Einwilligung fehlt. Bitte die Seite neu laden.");
      cutOut = known.map((r) => r.id);
    } else if (v.gameId) {
      const [g] = await this.db.select({ startsAt: s.games.startsAt, eventStartsAt: s.events.startsAt }).from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId))
        .where(and(eq(s.games.id, v.gameId), eq(s.games.teamId, teamId), eq(s.games.clubId, a.clubId)));
      if (!g) throw invalidInput("Spiel gehört nicht zum Team");
      const played = g.startsAt ?? g.eventStartsAt;
      if (played < now) filmedAt = played;
    }
    // Rechtsprüfung 21.12.: Bei Spielern unter 14 trägt das berechtigte Interesse die Aufnahme nicht, dann braucht jeder von ihnen die Einwilligung.
    // Es zählt das Alter am Spieltag. Wer das Team seitdem verlassen hat, ist trotzdem im Bild.
    const filmed = new Map([...await teamPlayersAt(this.db, teamId, old ? uploadedAtOf(old) : now), ...await teamPlayersAt(this.db, teamId, filmedAt)].map((p) => [p.id, p]));
    const young = [...filmed.values()].filter((p) => !cutOut.includes(p.id) && ageOn(new Date(p.birthDate), filmedAt) < VIDEO_CONSENT_AGE);
    if (young.length) {
      const ok = await this.consentOk(a.clubId, young.map((p) => p.id), now);
      const missing = young.filter((p) => !ok.has(p.id)).map((p) => `${p.firstName} ${p.lastName}`.trim()).sort((x, y) => x.localeCompare(y, "de"));
      if (missing.length) throw new BadRequestException({ message: "Athleten unter 14 Jahren dürfen nur mit Einwilligung gefilmt werden. Die Einwilligung fehlt bei", details: missing });
    }
    const row = await writeWithAudit(this.db, a, "video:manage", { teamId, op: "create", bytes: v.bytes, ...(old ? { replaces: old.id } : {}) }, async (tx) => {
      // Sperre je Verein, damit zwei gleichzeitige Uploads das Kontingent nicht gemeinsam überschreiten.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`video-quota:${a.clubId}`}))`);
      const st = await videoSettings(tx, a.clubId);
      if ((await usedVideoBytes(tx, a.clubId)) + v.bytes > st.quotaGb * GB) throw new ConflictException("Der Video-Speicher des Vereins ist voll. Bitte alte Videos löschen oder das Kontingent erhöhen.");
      const id = crypto.randomUUID();
      const [r] = await tx.insert(s.videos).values({ id, clubId: a.clubId, teamId, gameId: old ? old.gameId : v.gameId ?? null, title: v.title, bytes: v.bytes, storageKey: id, createdBy: a.userId, filmedAt, originalCreatedAt: old && uploadedAtOf(old),
        // Die Frist läuft ab der ursprünglichen Aufnahme weiter.
        deleteAfter: old?.deleteAfter ?? videoDeleteAfter(now, st.retentionMonths) }).returning();
      if (cutOut.length) await tx.insert(s.videoReviews).values(cutOut.map((playerId) => ({ videoId: id, clubId: a.clubId, playerId, dueAt: now, decidedAt: now, decidedBy: a.userId })));
      return r!;
    });
    return { id: row.id, uploadUrl: `/api${VIDEO_UPLOAD_PATH}`, deleteAfter: row.deleteAfter };
  }

  @Get("videos/:id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const v = await this.video(a, id);
    const acc = await this.watchAccess(a, v, now);
    if (!acc.full && !acc.clipIds.size) throw new NotFoundException();
    const clips = await this.db.select().from(s.videoClips).where(eq(s.videoClips.videoId, id)).orderBy(asc(s.videoClips.startMs));
    const shownClips = acc.full ? clips : clips.filter((c) => acc.clipIds.has(c.id));
    // #54: Zeichnungen an Stellen, die die Person sehen darf (ganzes Video oder innerhalb eines geteilten Clips).
    const drawings = (await this.db.select().from(s.videoDrawings).where(eq(s.videoDrawings.videoId, id)).orderBy(asc(s.videoDrawings.atMs)))
      .filter((d) => acc.full || shownClips.some((c) => d.atMs >= c.startMs && d.atMs <= c.endMs));
    const manage = this.may(a, "video:manage", v.teamId, now);
    const base = {
      id: v.id, ...reviewState(manage ? await openReviewsOf(this.db, a.clubId, eq(s.videos.id, id)) : [], manage, now), teamId: v.teamId, title: v.title, status: v.status, durationMs: v.durationMs, createdAt: v.createdAt, deleteAfter: v.deleteAfter, gameId: v.gameId,
      full: acc.full, canManage: manage, canAnnotate: this.may(a, "video:annotate", v.teamId, now),
      clips: shownClips.map((c) => ({ id: c.id, title: c.title, startMs: c.startMs, endMs: c.endMs, markerId: c.markerId })),
      drawings: drawings.map((d) => ({ id: d.id, title: d.title, atMs: d.atMs, shapes: d.shapes, mine: d.createdBy === a.userId })),
    };
    if (!acc.staff) return base;
    const markers = await this.db.select().from(s.videoMarkers).where(eq(s.videoMarkers.videoId, id)).orderBy(asc(s.videoMarkers.atMs));
    const mp = markers.length ? await this.db.select({ markerId: s.videoMarkerPlayers.markerId, playerId: s.videoMarkerPlayers.playerId, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.videoMarkerPlayers).innerJoin(s.players, eq(s.players.id, s.videoMarkerPlayers.playerId)).where(inArray(s.videoMarkerPlayers.markerId, markers.map((m) => m.id))) : [];
    const shares = await this.sharesOf(a.clubId, [{ type: "video", id }, ...clips.map((c) => ({ type: "clip" as const, id: c.id }))]);
    const players = (await teamPlayersAt(this.db, v.teamId, now)).sort((x, y) => x.firstName.localeCompare(y.firstName, "de"));
    const consent = await this.consentOk(a.clubId, players.map((p) => p.id), now);
    const groups = await this.db.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(and(eq(s.groups.clubId, a.clubId), eq(s.groups.teamId, v.teamId))).orderBy(asc(s.groups.name));
    return {
      ...base,
      markers: markers.map((m) => ({ id: m.id, atMs: m.atMs, buttonId: m.buttonId, note: m.note, fromGame: !!m.gameEventId, players: mp.filter((x) => x.markerId === m.id).map((x) => ({ id: x.playerId, name: `${x.firstName} ${x.lastName}`.trim() })) })),
      buttons: await this.buttons(a.clubId, requestLocale(req)),
      shares,
      players: players.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`.trim(), consent: consent.has(p.id) })),
      groups,
    };
  }

  @Patch("videos/:id")
  async rename(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = await this.video(a, id);
    this.must(a, "video:manage", v.teamId);
    const p = parse(videoPatchSchema, body);
    await writeWithAudit(this.db, a, "video:manage", { videoId: id, op: "rename" }, (tx) => tx.update(s.videos).set({ title: p.title }).where(eq(s.videos.id, id)));
    return { ok: true };
  }

  /** Löschen: Zeilen (Marker, Clips, Freigaben fallen mit) und Dateien. */
  @Delete("videos/:id")
  @HttpCode(200)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const v = await this.video(a, id);
    this.must(a, "video:manage", v.teamId);
    // Erst die Dateien: Scheitert der Speicher, bleibt das Video in der Liste und lässt sich erneut löschen.
    await this.storage.remove(id);
    await writeWithAudit(this.db, a, "video:manage", { videoId: id, op: "delete" }, async (tx) => {
      await tx.delete(s.videoShares).where(and(eq(s.videoShares.objectType, "clip"), inArray(s.videoShares.objectId, tx.select({ id: s.videoClips.id }).from(s.videoClips).where(eq(s.videoClips.videoId, id)))));
      await tx.delete(s.videos).where(eq(s.videos.id, id));
    });
    return { ok: true };
  }

  /** #49: Der Trainerstab hat das Video geprüft, das Kind ist darin nicht zu erkennen. Ersetzen geht über `replaces`, sonst löschen. */
  @Put("videos/:id/reviews/:playerId")
  @HttpCode(200)
  async decideReview(@Param("id", uuidPipe()) id: string, @Param("playerId", uuidPipe()) playerId: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const v = await this.video(a, id);
    this.must(a, "video:manage", v.teamId);
    await writeWithAudit(this.db, a, "video:manage", { videoId: id, playerId, op: "review-not-visible" }, async (tx) => {
      const done = await tx.update(s.videoReviews).set({ decidedAt: new Date(), decidedBy: a.userId }).where(and(eq(s.videoReviews.videoId, id), eq(s.videoReviews.playerId, playerId), isNull(s.videoReviews.decidedAt))).returning({ id: s.videoReviews.videoId });
      if (!done.length) throw new NotFoundException();
    });
    return { ok: true };
  }

  /** Abspiel-Link (1 Stunde) für das ganze Video oder einen Clip; bei Clips nur dessen Abschnitte. */
  @Post("videos/:id/play")
  @HttpCode(200)
  async play(@Param("id", uuidPipe()) id: string, @Body() body: any, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const v = await this.video(a, id);
    if (v.status !== "ready") throw new ConflictException("Das Video ist noch nicht fertig umgewandelt.");
    const acc = await this.watchAccess(a, v, now);
    const clipId = typeof body?.clipId === "string" ? body.clipId : null;
    let range: { s: number; t: number } | undefined;
    if (clipId) {
      const [c] = await this.db.select().from(s.videoClips).where(and(eq(s.videoClips.id, clipId), eq(s.videoClips.videoId, id)));
      if (!c || (!acc.full && !acc.clipIds.has(c.id))) throw new NotFoundException();
      range = { s: c.startMs, t: c.endMs };
    } else if (!acc.full) throw new NotFoundException();
    const token = signVideoToken(this.cfg.APP_SECRET, { v: id, u: a.userId, ...range, ...(this.may(a, "video:manage", v.teamId, now) ? { m: true as const } : {}) }, now.getTime());
    let offsetMs = 0;
    if (range) {
      const pl = await this.storage.readText(id, "720p/index.m3u8");
      offsetMs = pl ? range.s - cutHlsPlaylist(pl, range.s, range.t).firstStartMs : 0;
    }
    return { src: `/api/video-files/${token}/master.m3u8`, poster: `/api/video-files/${token}/poster.jpg`, offsetMs, startMs: range?.s ?? 0, endMs: range?.t ?? v.durationMs };
  }

  // ---------- Automatische Erkennung (#55 Video III, docs/Video-Analyse.md) ----------

  /** Nur Trainerstab mit `video:view`, auch wenn das Video geteilt ist; ohne Analyse-Dienst oder Schalter des Vereins gibt es sie nicht. */
  private async analysisVideo(a: ActorContext, id: string, action: "video:view" | "video:annotate") {
    const v = await this.video(a, id);
    this.must(a, action, v.teamId);
    const now = new Date();
    if (v.deleteAfter < today(now) || (!this.may(a, "video:manage", v.teamId, now) && await isLocked(this.db, id, now))) throw new NotFoundException();
    return { v, enabled: !!this.cfg.VIDEO_ANALYSIS_URL && (await videoSettings(this.db, a.clubId)).analysis };
  }

  @Get("videos/:id/analysis")
  async analysis(@Param("id", uuidPipe()) id: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const { v, enabled } = await this.analysisVideo(a, id, "video:view");
    if (!enabled) return { enabled, canStart: false, analysis: null };
    const [r] = await this.db.select().from(s.videoAnalyses).where(eq(s.videoAnalyses.videoId, id));
    return {
      enabled, canStart: v.status === "ready" && this.may(a, "video:annotate", v.teamId),
      analysis: r ? { status: r.status, model: r.model, labels: r.labels, stepMs: r.stepMs, width: r.width, height: r.height, done: r.done, total: Math.ceil((v.durationMs ?? 0) / r.stepMs), frames: r.frames } : null,
    };
  }

  /** Erkennung anfordern; nach einem Fehlschlag oder einem fertigen Ergebnis beginnt sie neu. */
  @Post("videos/:id/analysis")
  @HttpCode(200)
  async startAnalysis(@Param("id", uuidPipe()) id: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const { v, enabled } = await this.analysisVideo(a, id, "video:annotate");
    if (!enabled) throw new NotFoundException();
    if (v.status !== "ready") throw new ConflictException("Das Video ist noch nicht fertig umgewandelt.");
    await writeWithAudit(this.db, a, "video:annotate", { videoId: id, op: "analysis" }, async (tx) => {
      const gone = await tx.delete(s.videoAnalyses).where(and(eq(s.videoAnalyses.videoId, id), inArray(s.videoAnalyses.status, ["ready", "failed"]))).returning({ id: s.videoAnalyses.videoId });
      const made = await tx.insert(s.videoAnalyses).values({ videoId: id, clubId: a.clubId, stepMs: VIDEO_ANALYSIS_STEP_MS, requestedBy: a.userId }).onConflictDoNothing().returning({ id: s.videoAnalyses.videoId });
      if (!gone.length && !made.length) throw new ConflictException("Die Erkennung läuft schon.");
    });
    return { ok: true };
  }

  /** Abbrechen oder Ergebnis löschen. */
  @Delete("videos/:id/analysis")
  @HttpCode(200)
  async removeAnalysis(@Param("id", uuidPipe()) id: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    await this.analysisVideo(a, id, "video:annotate");
    await writeWithAudit(this.db, a, "video:annotate", { videoId: id, op: "analysis-delete" }, (tx) => tx.delete(s.videoAnalyses).where(eq(s.videoAnalyses.videoId, id)));
    return { ok: true };
  }

  // ---------- Knopfleiste und Einstellungen ----------

  /** Knopfleiste des Vereins; fehlt sie, kommt die Vorlage in der Sprache der Person dazu. */
  private async buttons(clubId: string, locale: "de" | "en", withArchived = false) {
    const has = await this.db.select({ id: s.videoButtons.id }).from(s.videoButtons).where(eq(s.videoButtons.clubId, clubId)).limit(1);
    if (!has.length) {
      await this.db.insert(s.videoButtons).values(VIDEO_BUTTON_TEMPLATE.map((b, i) => ({ clubId, key: b.key, label: VIDEO_BUTTON_LABELS[locale][b.key], color: b.color, leadMs: b.leadMs, lagMs: b.lagMs, sort: i })))
        .onConflictDoNothing();
    }
    const rows = await this.db.select().from(s.videoButtons).where(and(eq(s.videoButtons.clubId, clubId), withArchived ? undefined : isNull(s.videoButtons.archivedAt))).orderBy(asc(s.videoButtons.sort), asc(s.videoButtons.label));
    return rows.map((b) => ({ id: b.id, key: b.key, label: b.label, color: b.color, leadMs: b.leadMs, lagMs: b.lagMs, archived: !!b.archivedAt }));
  }

  @Get("video-settings")
  async settings(@Req() req: any) {
    const a = requireActor(req);
    const canEdit = can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());
    const canButtons = await this.anyTeam(a, "video:manage");
    if (!canEdit && !canButtons) throw new NotFoundException();
    const st = await videoSettings(this.db, a.clubId);
    return { ...st, analysisAvailable: !!this.cfg.VIDEO_ANALYSIS_URL, usedBytes: await usedVideoBytes(this.db, a.clubId), canEdit, canButtons, buttons: canButtons ? await this.buttons(a.clubId, requestLocale(req), true) : [] };
  }

  @Put("video-settings")
  async saveSettings(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(videoSettingsSchema, body);
    if (v.analysis && !this.cfg.VIDEO_ANALYSIS_URL) throw new ConflictException("Auf diesem Server ist kein Analyse-Dienst eingerichtet.");
    const set = { videoQuotaGb: v.quotaGb, videoRetentionMonths: v.retentionMonths, ...(v.analysis === undefined ? {} : { videoAnalysis: v.analysis }) };
    await writeWithAudit(this.db, a, "club:settings", { op: "video-settings", ...v }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId, ...set }).onConflictDoUpdate({ target: s.clubSettings.clubId, set });
      // #55: Ausschalten löscht Aufträge und Ergebnisse; sie lassen sich jederzeit neu berechnen.
      if (v.analysis === false) await tx.delete(s.videoAnalyses).where(eq(s.videoAnalyses.clubId, a.clubId));
    });
    return v;
  }

  @Post("video-buttons")
  async addButton(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!(await this.anyTeam(a, "video:manage"))) throw new ForbiddenException();
    const v = parse(videoButtonSchema, body);
    const [r] = await writeWithAudit(this.db, a, "video:manage", { op: "button" }, async (tx) => {
      const [m] = await tx.select({ n: sql<number>`coalesce(max(${s.videoButtons.sort}), -1)::int` }).from(s.videoButtons).where(eq(s.videoButtons.clubId, a.clubId));
      return tx.insert(s.videoButtons).values({ clubId: a.clubId, ...v, sort: (m?.n ?? -1) + 1 }).returning();
    });
    return { id: r!.id };
  }

  @Patch("video-buttons/:id")
  async patchButton(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!(await this.anyTeam(a, "video:manage"))) throw new ForbiddenException();
    const { archived, ...v } = parse(videoButtonPatchSchema, body);
    const done = await writeWithAudit(this.db, a, "video:manage", { op: "button", buttonId: id }, (tx) => tx.update(s.videoButtons)
      .set({ ...v, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) }).where(and(eq(s.videoButtons.id, id), eq(s.videoButtons.clubId, a.clubId))).returning({ id: s.videoButtons.id }));
    if (!done.length) throw new NotFoundException();
    return { ok: true };
  }

  // ---------- Marker (Teil L) ----------

  @Post("videos/:id/markers")
  async addMarker(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const v = await this.video(a, id);
    this.must(a, "video:annotate", v.teamId);
    const m = parse(videoMarkerSchema, body);
    const [b] = await this.db.select({ id: s.videoButtons.id }).from(s.videoButtons).where(and(eq(s.videoButtons.id, m.buttonId), eq(s.videoButtons.clubId, a.clubId), isNull(s.videoButtons.archivedAt)));
    if (!b) throw invalidInput("Unbekannter Knopf");
    if (v.durationMs !== null && m.atMs > v.durationMs) throw invalidInput("Die Stelle liegt hinter dem Ende des Videos");
    const players = await this.checkPlayers(a, v.teamId, m.playerIds, now);
    const r = await writeWithAudit(this.db, a, "video:annotate", { videoId: id, op: "marker" }, async (tx) => {
      const [row] = await tx.insert(s.videoMarkers).values({ videoId: id, clubId: a.clubId, buttonId: m.buttonId, atMs: m.atMs, note: m.note, createdBy: a.userId }).returning();
      if (players.length) await tx.insert(s.videoMarkerPlayers).values(players.map((playerId) => ({ markerId: row!.id, playerId, clubId: a.clubId })));
      return row!;
    });
    return { id: r.id };
  }

  private async marker(a: ActorContext, id: string) {
    const [m] = await this.db.select({ m: s.videoMarkers, teamId: s.videos.teamId, durationMs: s.videos.durationMs }).from(s.videoMarkers).innerJoin(s.videos, eq(s.videos.id, s.videoMarkers.videoId))
      .where(and(eq(s.videoMarkers.id, id), eq(s.videoMarkers.clubId, a.clubId)));
    if (!m) throw new NotFoundException();
    this.must(a, "video:annotate", m.teamId);
    return m;
  }

  @Patch("video-markers/:id")
  async patchMarker(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const m = await this.marker(a, id);
    const p = parse(videoMarkerPatchSchema, body);
    if (p.atMs !== undefined && m.durationMs !== null && p.atMs > m.durationMs) throw invalidInput("Die Stelle liegt hinter dem Ende des Videos");
    const players = p.playerIds ? await this.checkPlayers(a, m.teamId, p.playerIds, now) : null;
    await writeWithAudit(this.db, a, "video:annotate", { markerId: id, op: "marker" }, async (tx) => {
      if (p.atMs !== undefined || p.note !== undefined) await tx.update(s.videoMarkers).set({ ...(p.atMs !== undefined ? { atMs: p.atMs } : {}), ...(p.note !== undefined ? { note: p.note } : {}) }).where(eq(s.videoMarkers.id, id));
      if (players) {
        await tx.delete(s.videoMarkerPlayers).where(eq(s.videoMarkerPlayers.markerId, id));
        if (players.length) await tx.insert(s.videoMarkerPlayers).values(players.map((playerId) => ({ markerId: id, playerId, clubId: a.clubId })));
      }
    });
    return { ok: true };
  }

  @Delete("video-markers/:id")
  @HttpCode(200)
  async deleteMarker(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    await this.marker(a, id);
    await writeWithAudit(this.db, a, "video:annotate", { markerId: id, op: "delete-marker" }, (tx) => tx.delete(s.videoMarkers).where(eq(s.videoMarkers.id, id)));
    return { ok: true };
  }

  /**
   * Marker aus dem Spielbericht: Tore, Schüsse, Bullys und Strafen mit Spielzeit werden mit dem Abschnittsbeginn im Video verrechnet.
   * Wiederholbar (gleiches Ereignis = gleicher Marker, Stelle wird neu berechnet). Spieler nur mit Einwilligung.
   */
  @Post("videos/:id/markers/from-game")
  @HttpCode(200)
  async fromGame(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const v = await this.video(a, id);
    this.must(a, "video:annotate", v.teamId);
    if (!v.gameId) throw invalidInput("Das Video gehört zu keinem Spiel");
    const p = parse(videoGameImportSchema, body);
    const buttons = await this.buttons(a.clubId, requestLocale(req), true);
    const byKey = new Map(buttons.filter((b) => b.key).map((b) => [b.key!, b.id]));
    const events = await this.db.select().from(s.gameEvents).where(and(eq(s.gameEvents.gameId, v.gameId), eq(s.gameEvents.clubId, a.clubId), isNull(s.gameEvents.deletedAt), inArray(s.gameEvents.type, Object.keys(GAME_EVENT_BUTTON))));
    const evPlayers = events.length ? await this.db.select().from(s.gameEventPlayers).where(inArray(s.gameEventPlayers.eventId, events.map((e) => e.id))) : [];
    const ok = await this.consentOk(a.clubId, [...new Set(evPlayers.map((x) => x.playerId))], now);
    let created = 0;
    let skipped = 0;
    await writeWithAudit(this.db, a, "video:annotate", { videoId: id, op: "from-game" }, async (tx) => {
      for (const e of events) {
        const at = gameEventVideoMs(e.period, e.clockSec, p.periodStartsMs);
        const buttonId = byKey.get(GAME_EVENT_BUTTON[e.type]!);
        if (at === null || !buttonId || (v.durationMs !== null && at > v.durationMs)) { skipped++; continue; }
        const [m] = await tx.insert(s.videoMarkers).values({ videoId: id, clubId: a.clubId, buttonId, atMs: at, gameEventId: e.id, createdBy: a.userId })
          .onConflictDoUpdate({ target: [s.videoMarkers.videoId, s.videoMarkers.gameEventId], set: { atMs: at } }).returning({ id: s.videoMarkers.id });
        await tx.delete(s.videoMarkerPlayers).where(eq(s.videoMarkerPlayers.markerId, m!.id));
        const ps = [...new Set(evPlayers.filter((x) => x.eventId === e.id && ok.has(x.playerId)).map((x) => x.playerId))];
        if (ps.length) await tx.insert(s.videoMarkerPlayers).values(ps.map((playerId) => ({ markerId: m!.id, playerId, clubId: a.clubId })));
        created++;
      }
    });
    return { markers: created, skipped };
  }

  // ---------- Zeichnungen im Standbild (#54 Video II) ----------

  @Post("videos/:id/drawings")
  async addDrawing(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = await this.video(a, id);
    this.must(a, "video:annotate", v.teamId);
    const d = parse(videoDrawingSchema, body);
    if (v.durationMs !== null && d.atMs > v.durationMs) throw invalidInput("Die Stelle liegt hinter dem Ende des Videos");
    const [r] = await writeWithAudit(this.db, a, "video:annotate", { videoId: id, op: "drawing" }, (tx) => tx.insert(s.videoDrawings)
      .values({ videoId: id, clubId: a.clubId, title: d.title, atMs: d.atMs, shapes: d.shapes, createdBy: a.userId }).returning());
    return { id: r!.id };
  }

  @Delete("video-drawings/:id")
  @HttpCode(200)
  async deleteDrawing(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const [d] = await this.db.select({ id: s.videoDrawings.id, teamId: s.videos.teamId }).from(s.videoDrawings).innerJoin(s.videos, eq(s.videos.id, s.videoDrawings.videoId))
      .where(and(eq(s.videoDrawings.id, id), eq(s.videoDrawings.clubId, a.clubId)));
    if (!d) throw new NotFoundException();
    this.must(a, "video:annotate", d.teamId);
    await writeWithAudit(this.db, a, "video:annotate", { drawingId: id, op: "drawing:delete" }, (tx) => tx.delete(s.videoDrawings).where(eq(s.videoDrawings.id, id)));
    return { ok: true };
  }

  // ---------- Clips und Kommentare (Teil M) ----------

  @Post("videos/:id/clips")
  async addClip(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = await this.video(a, id);
    this.must(a, "video:annotate", v.teamId);
    const c = parse(videoClipSchema, body);
    if (v.durationMs !== null && c.startMs >= v.durationMs) throw invalidInput("Der Clip liegt hinter dem Ende des Videos");
    if (c.markerId) {
      const [m] = await this.db.select({ id: s.videoMarkers.id }).from(s.videoMarkers).where(and(eq(s.videoMarkers.id, c.markerId), eq(s.videoMarkers.videoId, id)));
      if (!m) throw invalidInput("Marker gehört nicht zum Video");
    }
    const endMs = v.durationMs !== null ? Math.min(c.endMs, v.durationMs) : c.endMs;
    const [r] = await writeWithAudit(this.db, a, "video:annotate", { videoId: id, op: "clip" }, (tx) => tx.insert(s.videoClips)
      .values({ videoId: id, clubId: a.clubId, title: c.title, startMs: c.startMs, endMs, markerId: c.markerId ?? null, createdBy: a.userId }).returning());
    return { id: r!.id };
  }

  /** Clip aus einem Marker mit Vor- und Nachlauf des Knopfs. */
  @Post("video-markers/:id/clip")
  async clipFromMarker(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const m = await this.marker(a, id);
    const [b] = await this.db.select().from(s.videoButtons).where(eq(s.videoButtons.id, m.m.buttonId));
    const w = clipWindow(m.m.atMs, b?.leadMs ?? 5000, b?.lagMs ?? 5000, m.durationMs);
    // Zweimal „Clip daraus“ legt keinen zweiten gleichen Clip an: derselbe Marker mit demselben Fenster liefert den vorhandenen.
    const [same] = await this.db.select({ id: s.videoClips.id }).from(s.videoClips)
      .where(and(eq(s.videoClips.markerId, id), eq(s.videoClips.videoId, m.m.videoId), eq(s.videoClips.startMs, w.startMs), eq(s.videoClips.endMs, w.endMs))).limit(1);
    if (same) return { id: same.id, ...w, existing: true };
    const title = [b?.label, m.m.note].filter(Boolean).join(": ") || "Clip";
    const [r] = await writeWithAudit(this.db, a, "video:annotate", { markerId: id, op: "clip" }, (tx) => tx.insert(s.videoClips)
      .values({ videoId: m.m.videoId, clubId: a.clubId, title: title.slice(0, 120), ...w, markerId: id, createdBy: a.userId }).returning());
    return { id: r!.id, ...w };
  }

  @Delete("video-clips/:id")
  @HttpCode(200)
  async deleteClip(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const c = await this.clip(a, id);
    this.must(a, "video:annotate", c.teamId);
    await writeWithAudit(this.db, a, "video:annotate", { clipId: id, op: "delete-clip" }, async (tx) => {
      await tx.delete(s.videoShares).where(and(eq(s.videoShares.objectType, "clip"), eq(s.videoShares.objectId, id)));
      await tx.delete(s.videoClips).where(eq(s.videoClips.id, id));
    });
    return { ok: true };
  }

  private async clipAccess(a: ActorContext, id: string, now: Date) {
    const c = await this.clip(a, id);
    const [v] = await this.db.select().from(s.videos).where(eq(s.videos.id, c.videoId));
    const acc = await this.watchAccess(a, v!, now);
    if (!acc.full && !acc.clipIds.has(id)) throw new NotFoundException();
    return { c, v: v!, acc };
  }

  @Get("video-clips/:id")
  async clipDetail(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { c, v, acc } = await this.clipAccess(a, id, new Date());
    const comments = await this.db.select({ id: s.videoComments.id, body: s.videoComments.body, atMs: s.videoComments.atMs, createdAt: s.videoComments.createdAt, authorId: s.videoComments.authorUserId, author: s.users.name })
      .from(s.videoComments).leftJoin(s.users, eq(s.users.id, s.videoComments.authorUserId)).where(eq(s.videoComments.clipId, id)).orderBy(asc(s.videoComments.createdAt));
    const annotate = this.may(a, "video:annotate", v.teamId);
    return {
      id: c.id, title: c.title, startMs: c.startMs, endMs: c.endMs, video: { id: v.id, title: v.title, status: v.status }, canAnnotate: annotate, staff: acc.staff,
      comments: comments.map((x) => ({ id: x.id, body: x.body, atMs: x.atMs, createdAt: x.createdAt, author: x.author ?? null, mine: x.authorId === a.userId, canDelete: x.authorId === a.userId || annotate })),
    };
  }

  /** Kommentar: wer den Clip sehen darf (auch Spieler und Eltern mit Freigabe), z. B. für Rückfragen. */
  @Post("video-clips/:id/comments")
  async comment(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { c } = await this.clipAccess(a, id, new Date());
    const v = parse(videoCommentSchema, body);
    if (v.atMs != null && v.atMs > c.endMs - c.startMs) throw invalidInput("Die Stelle liegt hinter dem Ende des Clips");
    const [r] = await this.db.insert(s.videoComments).values({ clipId: id, clubId: a.clubId, authorUserId: a.userId, atMs: v.atMs ?? null, body: v.body }).returning();
    return { id: r!.id };
  }

  @Delete("video-comments/:id")
  @HttpCode(200)
  async deleteComment(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const [x] = await this.db.select({ c: s.videoComments, teamId: s.videos.teamId }).from(s.videoComments).innerJoin(s.videoClips, eq(s.videoClips.id, s.videoComments.clipId))
      .innerJoin(s.videos, eq(s.videos.id, s.videoClips.videoId)).where(and(eq(s.videoComments.id, id), eq(s.videoComments.clubId, a.clubId)));
    if (!x || (x.c.authorUserId !== a.userId && !this.may(a, "video:annotate", x.teamId))) throw new NotFoundException();
    await this.db.delete(s.videoComments).where(eq(s.videoComments.id, id));
    return { ok: true };
  }

  // ---------- Playlists (Teil M) ----------

  @Get("teams/:teamId/video-playlists")
  async playlists(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    this.must(a, "video:view", teamId);
    const rows = await this.db.select({ id: s.videoPlaylists.id, title: s.videoPlaylists.title, createdAt: s.videoPlaylists.createdAt, n: sql<number>`(select count(*)::int from video_playlist_items i where i.playlist_id = ${s.videoPlaylists.id})` })
      .from(s.videoPlaylists).where(and(eq(s.videoPlaylists.teamId, teamId), eq(s.videoPlaylists.clubId, a.clubId))).orderBy(desc(s.videoPlaylists.createdAt));
    return { canAnnotate: this.may(a, "video:annotate", teamId), playlists: rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.createdAt, clips: r.n })) };
  }

  private async teamClips(a: ActorContext, teamId: string, ids: readonly string[]) {
    if (!ids.length) return;
    const rows = await this.db.select({ id: s.videoClips.id }).from(s.videoClips).innerJoin(s.videos, eq(s.videos.id, s.videoClips.videoId))
      .where(and(inArray(s.videoClips.id, [...ids]), eq(s.videos.teamId, teamId), eq(s.videoClips.clubId, a.clubId)));
    if (rows.length !== new Set(ids).size) throw invalidInput("Clip gehört nicht zum Team");
  }

  private async writeItems(tx: Tx, clubId: string, playlistId: string, clipIds: readonly string[]) {
    await tx.delete(s.videoPlaylistItems).where(eq(s.videoPlaylistItems.playlistId, playlistId));
    const ids = [...new Set(clipIds)];
    if (ids.length) await tx.insert(s.videoPlaylistItems).values(ids.map((clipId, sort) => ({ playlistId, clipId, clubId, sort })));
  }

  @Post("teams/:teamId/video-playlists")
  async addPlaylist(@Param("teamId", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.must(a, "video:annotate", teamId);
    const v = parse(videoPlaylistSchema, body);
    await this.teamClips(a, teamId, v.clipIds);
    const id = await writeWithAudit(this.db, a, "video:annotate", { teamId, op: "playlist" }, async (tx) => {
      const [r] = await tx.insert(s.videoPlaylists).values({ clubId: a.clubId, teamId, title: v.title, createdBy: a.userId }).returning();
      await this.writeItems(tx, a.clubId, r!.id, v.clipIds);
      return r!.id;
    });
    return { id };
  }

  private async playlist(a: ActorContext, id: string) {
    const [p] = await this.db.select().from(s.videoPlaylists).where(and(eq(s.videoPlaylists.id, id), eq(s.videoPlaylists.clubId, a.clubId)));
    if (!p) throw new NotFoundException();
    return p;
  }

  @Get("video-playlists/:id")
  async playlistDetail(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const p = await this.playlist(a, id);
    const staff = this.may(a, "video:view", p.teamId, now);
    if (!staff && !(await sharesFor(this.db, a, now)).some((x) => x.objectType === "playlist" && x.objectId === id)) throw new NotFoundException();
    const items = await this.db.select({ id: s.videoClips.id, title: s.videoClips.title, startMs: s.videoClips.startMs, endMs: s.videoClips.endMs, videoId: s.videos.id, videoTitle: s.videos.title, status: s.videos.status })
      .from(s.videoPlaylistItems).innerJoin(s.videoClips, eq(s.videoClips.id, s.videoPlaylistItems.clipId)).innerJoin(s.videos, eq(s.videos.id, s.videoClips.videoId))
      .where(and(eq(s.videoPlaylistItems.playlistId, id), notExpired(now), this.may(a, "video:manage", p.teamId, now) ? undefined : notLocked(now))).orderBy(asc(s.videoPlaylistItems.sort));
    const annotate = this.may(a, "video:annotate", p.teamId, now);
    return {
      id: p.id, teamId: p.teamId, title: p.title, canAnnotate: annotate, items,
      ...(annotate ? { shares: await this.sharesOf(a.clubId, [{ type: "playlist", id }]) } : {}),
    };
  }

  @Put("video-playlists/:id")
  async savePlaylist(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const p = await this.playlist(a, id);
    this.must(a, "video:annotate", p.teamId);
    const v = parse(videoPlaylistSchema, body);
    await this.teamClips(a, p.teamId, v.clipIds);
    await writeWithAudit(this.db, a, "video:annotate", { playlistId: id, op: "playlist" }, async (tx) => {
      await tx.update(s.videoPlaylists).set({ title: v.title }).where(eq(s.videoPlaylists.id, id));
      await this.writeItems(tx, a.clubId, id, v.clipIds);
    });
    return { ok: true };
  }

  @Delete("video-playlists/:id")
  @HttpCode(200)
  async deletePlaylist(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const p = await this.playlist(a, id);
    this.must(a, "video:annotate", p.teamId);
    await writeWithAudit(this.db, a, "video:annotate", { playlistId: id, op: "delete-playlist" }, (tx) => tx.delete(s.videoPlaylists).where(eq(s.videoPlaylists.id, id)));
    return { ok: true };
  }

  // ---------- Teilen (Teil M) ----------

  /** Freigaben zu Objekten mit Namen des Ziels (Protokoll: auch zurückgenommene). */
  private async sharesOf(clubId: string, objs: { type: "video" | "clip" | "playlist"; id: string }[]) {
    if (!objs.length) return [];
    const rows = await this.db.select({ sh: s.videoShares, by: s.users.name }).from(s.videoShares).leftJoin(s.users, eq(s.users.id, s.videoShares.sharedBy))
      .where(and(eq(s.videoShares.clubId, clubId), or(...objs.map((o) => and(eq(s.videoShares.objectType, o.type), eq(s.videoShares.objectId, o.id)))))).orderBy(desc(s.videoShares.sharedAt));
    const ids = (t: string) => rows.filter((r) => r.sh.targetType === t).map((r) => r.sh.targetId);
    const teams = ids("team").length ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, ids("team"))) : [];
    const groups = ids("group").length ? await this.db.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(inArray(s.groups.id, ids("group"))) : [];
    const players = ids("player").length ? await this.db.select({ id: s.players.id, name: sql<string>`${s.players.firstName} || ' ' || ${s.players.lastName}` }).from(s.players).where(inArray(s.players.id, ids("player"))) : [];
    const name = new Map([...teams, ...groups, ...players].map((x) => [x.id, x.name]));
    return rows.map(({ sh, by }) => ({ id: sh.id, objectType: sh.objectType, objectId: sh.objectId, targetType: sh.targetType, targetId: sh.targetId, targetName: name.get(sh.targetId) ?? null, sharedBy: by ?? null, sharedAt: sh.sharedAt, revokedAt: sh.revokedAt }));
  }

  @Post("video-shares")
  async share(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const v = parse(videoShareSchema, body);
    let teamId: string;
    let videoId: string | null = null;
    let playlistId: string | null = null;
    if (v.objectType === "video") { const x = await this.video(a, v.objectId); teamId = x.teamId; videoId = x.id; }
    else if (v.objectType === "clip") { const x = await this.clip(a, v.objectId); teamId = x.teamId; videoId = x.videoId; }
    else { const x = await this.playlist(a, v.objectId); teamId = x.teamId; playlistId = x.id; }
    this.must(a, "video:annotate", teamId);
    if (videoId && await isLocked(this.db, videoId, now)) throw new ConflictException("Das Video ist gesperrt, bis die offene Prüfung entschieden ist.");
    if (v.targetType === "team" && v.targetId !== teamId) throw invalidInput("Teilen nur mit dem eigenen Team");
    if (v.targetType === "group") {
      // Rechtsprüfung 21.12.: Zweck ist die Analyse im Team, deshalb nur Gruppen dieses Teams (z. B. Teilgruppen, Trainerstab).
      const [g] = await this.db.select({ id: s.groups.id }).from(s.groups).where(and(eq(s.groups.id, v.targetId), eq(s.groups.clubId, a.clubId), eq(s.groups.teamId, teamId)));
      if (!g) throw invalidInput("Teilen nur mit Gruppen dieses Teams");
    }
    if (v.targetType === "player") {
      const team = new Set((await teamPlayersAt(this.db, teamId, now)).map((p) => p.id));
      if (!team.has(v.targetId)) throw invalidInput("Athlet gehört nicht zum Team");
      if (!(await this.consentOk(a.clubId, [v.targetId], now)).has(v.targetId)) throw new ForbiddenException("Ohne Einwilligung zu Video-Aufnahmen wird nichts persönlich geteilt.");
    }
    const [dup] = await this.db.select({ id: s.videoShares.id }).from(s.videoShares).where(and(eq(s.videoShares.objectType, v.objectType), eq(s.videoShares.objectId, v.objectId),
      eq(s.videoShares.targetType, v.targetType), eq(s.videoShares.targetId, v.targetId), isNull(s.videoShares.revokedAt)));
    if (dup) return { id: dup.id };
    const [r] = await writeWithAudit(this.db, a, "video:annotate", { op: "share", ...v }, (tx) => tx.insert(s.videoShares)
      .values({ clubId: a.clubId, ...v, videoId, playlistId, sharedBy: a.userId }).returning());
    return { id: r!.id };
  }

  /** Zurücknehmen: Zeile bleibt mit Zeitpunkt (Protokoll der Freigaben). */
  @Delete("video-shares/:id")
  @HttpCode(200)
  async unshare(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const [sh] = await this.db.select().from(s.videoShares).where(and(eq(s.videoShares.id, id), eq(s.videoShares.clubId, a.clubId)));
    if (!sh) throw new NotFoundException();
    const teamId = sh.objectType === "playlist" ? (await this.playlist(a, sh.objectId)).teamId : (await this.video(a, sh.videoId!)).teamId;
    this.must(a, "video:annotate", teamId);
    await writeWithAudit(this.db, a, "video:annotate", { op: "unshare", shareId: id }, (tx) => tx.update(s.videoShares).set({ revokedAt: new Date(), revokedBy: a.userId }).where(and(eq(s.videoShares.id, id), isNull(s.videoShares.revokedAt))));
    return { ok: true };
  }

  /** Was mit mir (Team, Gruppe, eigener Spieler, Kind) geteilt ist, dazu die Teams mit `video:view`. */
  @Get("me/videos")
  async mine(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const shares = await sharesFor(this.db, a, now);
    const ids = (t: string) => [...new Set(shares.filter((x) => x.objectType === t).map((x) => x.objectId))];
    const videos = ids("video").length ? await this.db.select({ id: s.videos.id, title: s.videos.title, status: s.videos.status, createdAt: s.videos.createdAt }).from(s.videos)
      .where(and(inArray(s.videos.id, ids("video")), eq(s.videos.status, "ready"), notExpired(now), notLocked(now))).orderBy(desc(s.videos.createdAt)) : [];
    const clips = ids("clip").length ? await this.db.select({ id: s.videoClips.id, title: s.videoClips.title, videoId: s.videos.id, videoTitle: s.videos.title, startMs: s.videoClips.startMs, endMs: s.videoClips.endMs })
      .from(s.videoClips).innerJoin(s.videos, eq(s.videos.id, s.videoClips.videoId)).where(and(inArray(s.videoClips.id, ids("clip")), eq(s.videos.status, "ready"), notExpired(now), notLocked(now))) : [];
    const playlists = ids("playlist").length ? await this.db.select({ id: s.videoPlaylists.id, title: s.videoPlaylists.title }).from(s.videoPlaylists).where(inArray(s.videoPlaylists.id, ids("playlist"))) : [];
    const teams = sortTeams(await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(eq(s.teams.clubId, a.clubId), isNull(s.teams.archivedAt))));
    return { teams: teams.filter((t) => this.may(a, "video:view", t.id, now)), videos, clips, playlists };
  }

  // ---------- Einwilligung (eigener Spieler, Kinder) ----------

  private role(a: ActorContext, playerId: string, now: Date): "own" | "parent" | null {
    if (a.ownPlayer?.playerId === playerId) return "own";
    return can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId, teamIds: [] }, now) ? "parent" : null;
  }

  @Get("me/video-consents")
  async consents(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const ids = [...visiblePlayerIds(a, now)].filter((id) => this.role(a, id, now) !== null);
    const players = ids.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName, birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.players).where(and(inArray(s.players.id, ids), isNull(s.players.anonymizedAt))) : [];
    const given = players.length ? await this.db.select({ playerId: s.consents.playerId }).from(s.consents)
      .where(and(inArray(s.consents.playerId, players.map((p) => p.id)), eq(s.consents.purpose, VIDEO_PURPOSE), eq(s.consents.guardianUserId, a.userId), isNull(s.consents.revokedAt))) : [];
    const st = await consentStates(this.db, a.clubId, players, VIDEO_PURPOSE, now, true);
    // Ab der Altersgrenze: eine früher gegebene Einwilligung bleibt widerrufbar, sonst nichts.
    const only = (await revokeOnlyChildren(this.db, a, now)).filter((p) => p.given.some((g) => g.purpose === VIDEO_PURPOSE));
    return {
      players: [...players.map((p) => {
        const role = this.role(a, p.id, now)!;
        return { playerId: p.id, firstName: p.firstName, self: role === "own", state: st.get(p.id), mine: given.some((g) => g.playerId === p.id), canGrant: mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now) };
      }), ...only.map((p) => ({ playerId: p.id, firstName: p.firstName, self: false, mine: true, canGrant: false, revokeOnly: true }))],
    };
  }

  @Put("me/video-consents/:playerId")
  @HttpCode(200)
  async grant(@Param("playerId", uuidPipe()) playerId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const role = this.role(a, playerId, now);
    if (!role) throw new NotFoundException();
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    if (!mayGrantAs({ birthDate: new Date(p.birthDate) }, role, now)) throw new ForbiddenException("Volljährige Athleten willigen selbst ein.");
    const textVersion = shownConsentText(body, VIDEO_PURPOSE);
    await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "grant", purpose: VIDEO_PURPOSE }, async (tx) => {
      // Dieselbe Sperre wie beim Widerruf und im stündlichen Lauf (`reviewEndedConsents`).
      await tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.id, playerId)).for("update");
      await insertConsent(tx, a.userId, playerId, VIDEO_PURPOSE, textVersion, now);
      if ((await consentStates(tx, a.clubId, [p], VIDEO_PURPOSE, now, true)).get(p.id) === "ok") await closeVideoReviews(tx, a.clubId, playerId);
    });
    return { state: (await consentStates(this.db, a.clubId, [p], VIDEO_PURPOSE, now, true)).get(p.id) };
  }

  /** Widerruf: Markierungen des Spielers werden gelöscht, persönliche Freigaben zurückgenommen. Teamvideos bleiben; war das Kind beim Dreh unter 14, prüft sie der Trainerstab (`video-reviews.ts`). */
  @Delete("me/video-consents/:playerId")
  @HttpCode(200)
  async revoke(@Param("playerId", uuidPipe()) playerId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (await mayRevokeOwnConsent(this.db, a, playerId, VIDEO_PURPOSE, now)) {
      await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose: VIDEO_PURPOSE }, async (tx) => {
        if (!await revokeOwnConsent(tx, a, playerId, VIDEO_PURPOSE, now)) return;
        await removeVideoMarks(tx, a.clubId, playerId, now);
        await openVideoReviewsWithNotice(tx, a.clubId, playerId, now, { pushEnabled: pushEnabled(this.cfg) });
      });
      return { ok: true }; // keine Anzahl: das Elternteil darf die Markierungen nicht mehr sehen
    }
    if (!this.role(a, playerId, now)) throw new NotFoundException();
    const removed = await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke", purpose: VIDEO_PURPOSE }, async (tx) => {
      const { ended, ...rest } = await revokeVideoConsent(tx, a.clubId, playerId, now);
      if (ended) await openVideoReviewsWithNotice(tx, a.clubId, playerId, now, { pushEnabled: pushEnabled(this.cfg) });
      return rest;
    });
    return removed;
  }
}

/** Widerruf: Einwilligungen enden, Markierungen weg, persönliche Freigaben zurückgenommen. */
export async function revokeVideoConsent(tx: Tx, clubId: string, playerId: string, now: Date) {
  const ended = await tx.update(s.consents).set({ revokedAt: now }).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, VIDEO_PURPOSE), isNull(s.consents.revokedAt))).returning({ id: s.consents.id });
  return { ended: ended.length > 0, ...await removeVideoMarks(tx, clubId, playerId, now) };
}

/** Markierungen des Spielers löschen, persönliche Freigaben zurücknehmen; Einwilligungen bleiben unverändert. */
export async function removeVideoMarks(tx: Tx, clubId: string, playerId: string, now: Date) {
  const markers = (await tx.delete(s.videoMarkerPlayers).where(and(eq(s.videoMarkerPlayers.playerId, playerId), eq(s.videoMarkerPlayers.clubId, clubId))).returning({ m: s.videoMarkerPlayers.markerId })).length;
  const shares = (await tx.update(s.videoShares).set({ revokedAt: now }).where(and(eq(s.videoShares.targetType, "player"), eq(s.videoShares.targetId, playerId), isNull(s.videoShares.revokedAt))).returning({ id: s.videoShares.id })).length;
  return { markers, shares };
}

/**
 * Auslieferung der HLS-Dateien. Ohne Sitzungsprüfung (der Player lädt Abschnitte selbst), dafür nur mit gültigem Abspiel-Link;
 * Dateinamen aus fester Liste, bei Clips nur die Abschnitte im Zeitfenster. Nie öffentlich zwischenspeichern.
 */
@ApiTags("video")
@Controller()
export class VideoFilesController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(VIDEO_STORAGE) private readonly storage: VideoStorage) {}

  @Get("video-files/:token/*file")
  async file(@Param("token") token: string, @Param("file") file: string | string[], @Res() res: express.Response) {
    const name = Array.isArray(file) ? file.join("/") : String(file ?? "");
    const p = verifyVideoToken(this.cfg.APP_SECRET, token);
    if (!p || !HLS_FILE.test(name)) throw new NotFoundException();
    const [v] = await this.db.select({ status: s.videos.status, clubId: s.videos.clubId }).from(s.videos).where(and(eq(s.videos.id, p.v), notExpired(new Date())));
    if (!v || v.status !== "ready") throw new NotFoundException();
    // #49: Die Sperre trifft auch Links, die vorher ausgestellt wurden.
    if (!p.m && await isLocked(this.db, p.v, new Date())) throw new NotFoundException();
    const mod = await this.db.select({ enabled: s.clubModules.enabled }).from(s.clubModules).where(and(eq(s.clubModules.clubId, v.clubId), eq(s.clubModules.moduleId, "video")));
    if (!mod[0]?.enabled) throw new NotFoundException();
    res.setHeader("Cache-Control", "private, max-age=" + VIDEO_TOKEN_TTL_MS / 1000);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const ranged = p.s !== undefined && p.t !== undefined;
    const variant = /^(720p|360p)\//.exec(name)?.[1];
    if (ranged && variant && (name.endsWith(".m3u8") || name.endsWith(".ts"))) {
      const pl = await this.storage.readText(p.v, `${variant}/index.m3u8`);
      if (!pl) throw new NotFoundException();
      const cut = cutHlsPlaylist(pl, p.s!, p.t!);
      if (name.endsWith(".m3u8")) return void res.type("application/vnd.apple.mpegurl").send(cut.text);
      if (!cut.segments.has(name.slice(variant.length + 1))) throw new NotFoundException();
    }
    const f = await this.storage.open(p.v, name);
    if (!f) throw new NotFoundException();
    res.type(name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : name.endsWith(".ts") ? "video/mp2t" : "image/jpeg");
    res.setHeader("Content-Length", String(f.size));
    f.stream.on("error", () => res.destroy());
    f.stream.pipe(res);
  }
}

