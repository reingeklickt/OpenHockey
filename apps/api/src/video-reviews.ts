import { and, eq, exists, gt, gte, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import { ageOn, VIDEO_CONSENT_AGE, VIDEO_MAX_RETENTION_MONTHS, VIDEO_PURPOSE, VIDEO_REVIEW_DAYS } from "@openhockey/shared";
import { actionHolderIds, clubAdminIds, enqueueUserNotices, loadModules, schema as s, type Db, type Tx } from "@openhockey/db";

type Q = Db | Tx;

const dueAfter = (now: Date) => new Date(now.getTime() + VIDEO_REVIEW_DAYS * 24 * 3600_000);
const add = (m: OpenedReviews, teamId: string, videoId: string) => m.set(teamId, (m.get(teamId) ?? new Set()).add(videoId));

/** Wann die Aufnahme zuerst hochgeladen wurde; bei einer geschnittenen Fassung zählt das ursprüngliche Video. */
export const uploadedAtOf = (v: { createdAt: Date; originalCreatedAt: Date | null }): Date => v.originalCreatedAt ?? v.createdAt;

/** Tag der Aufnahme: wie beim Anlegen festgehalten, bei älteren Videos Spielbeginn (Spiel, sonst Termin), höchstens der Tag des Hochladens. */
export function filmedAtOf(v: { createdAt: Date; originalCreatedAt: Date | null; filmedAt: Date | null }, game: Date | null, event: Date | null): Date {
  if (v.filmedAt) return v.filmedAt;
  const played = game ?? event;
  const uploaded = uploadedAtOf(v);
  return played && played < uploaded ? played : uploaded;
}

/**
 * Entscheidung 26.12. (#49): Fällt die Einwilligung für ein Kind weg, das beim Dreh unter 14 war, bleiben die Teamvideos zunächst
 * nutzbar. Der Trainerstab entscheidet je Video: Das Kind ist nicht zu erkennen, eine geschnittene Fassung ersetzt es oder es wird
 * gelöscht. Ohne Entscheidung ist das Video nach `VIDEO_REVIEW_DAYS` Tagen gesperrt (`notLocked`).
 * Liefert die neu zu prüfenden Videos je Team.
 */
export async function openVideoReviews(tx: Tx, clubId: string, playerId: string, now: Date): Promise<OpenedReviews> {
  const opened: OpenedReviews = new Map();
  const [p] = await tx.select({ birthDate: s.players.birthDate }).from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, clubId)));
  if (!p) return opened;
  const memberships = await tx.select({ teamId: s.teamMemberships.teamId, from: s.teamMemberships.validFrom, to: s.teamMemberships.validTo }).from(s.teamMemberships).where(eq(s.teamMemberships.playerId, playerId));
  const videos = await tx.select({ id: s.videos.id, teamId: s.videos.teamId, createdAt: s.videos.createdAt, originalCreatedAt: s.videos.originalCreatedAt, filmedAt: s.videos.filmedAt, game: s.games.startsAt, event: s.events.startsAt }).from(s.videos)
    .leftJoin(s.games, eq(s.games.id, s.videos.gameId)).leftJoin(s.events, eq(s.events.id, s.games.eventId))
    .where(and(eq(s.videos.clubId, clubId), gte(s.videos.deleteAfter, now.toISOString().slice(0, 10))));
  const affected = videos.filter((v) => {
    const filmedAt = filmedAtOf(v, v.game, v.event);
    // Wie beim Hochladen: Kader am Spieltag und am Tag des Hochladens.
    return ageOn(new Date(p.birthDate), filmedAt) < VIDEO_CONSENT_AGE
      && memberships.some((m) => m.teamId === v.teamId && [filmedAt, uploadedAtOf(v)].some((at) => m.from <= at && (!m.to || m.to > at)));
  });
  if (!affected.length) return opened;
  const dueAt = dueAfter(now);
  const made = await tx.insert(s.videoReviews).values(affected.map((v) => ({ videoId: v.id, clubId, playerId, dueAt, createdAt: now }))).onConflictDoNothing().returning({ videoId: s.videoReviews.videoId });
  const teamOf = new Map(affected.map((v) => [v.id, v.teamId]));
  for (const { videoId } of made) add(opened, teamOf.get(videoId)!, videoId);
  return opened;
}

/** Neu zu prüfende Videos je Team. */
export type OpenedReviews = Map<string, Set<string>>;

/**
 * Hinweis je Team an alle, die dort Videos verwalten, sonst an die Admins, damit sie jemanden bestimmen. Ohne `firstName` steht kein
 * Name in Mail und Postausgang (Anonymisieren). Bei ausgeschaltetem Video-Modul kommt der Hinweis erst mit dem Einschalten.
 */
export async function noticeVideoReviews(tx: Tx, clubId: string, opened: OpenedReviews, firstName: string | null, now: Date, opts: { pushEnabled: boolean }) {
  if (!opened.size || !(await loadModules(tx, clubId)).has("video")) return;
  const [club] = await tx.select({ timezone: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, clubId));
  const closesAt = dueAfter(now).toISOString();
  for (const [teamId, videos] of opened) {
    const [team] = await tx.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, teamId));
    const managers = await actionHolderIds(tx, clubId, teamId, "video:manage", now);
    const to = managers.length ? managers : await clubAdminIds(tx, clubId);
    const payload = { teamId, teamName: team!.name, type: "game", startsAt: closesAt, location: "", timezone: club!.timezone, closesAt, count: videos.size, children: firstName ? [firstName] : [], unassigned: !managers.length };
    await enqueueUserNotices(tx, clubId, "video_review", to.map((userId) => ({ userId, payload })), opts);
  }
}

/** `openVideoReviews` mit Hinweis, der den Vornamen des Kindes nennt. */
export async function openVideoReviewsWithNotice(tx: Tx, clubId: string, playerId: string, now: Date, opts: { pushEnabled: boolean }) {
  const opened = await openVideoReviews(tx, clubId, playerId, now);
  if (!opened.size) return;
  const [p] = await tx.select({ firstName: s.players.firstName }).from(s.players).where(eq(s.players.id, playerId));
  await noticeVideoReviews(tx, clubId, opened, p!.firstName, now, opts);
}

/**
 * Video-Modul wieder eingeschaltet: Seit `offSince` konnte niemand entscheiden. Für alles, was da noch nicht gesperrt war, beginnt die
 * Frist neu, mit Hinweis. Was schon gesperrt war, bleibt es.
 */
export async function restartVideoReviews(tx: Tx, clubId: string, offSince: Date, now: Date, opts: { pushEnabled: boolean }) {
  const rows = await tx.update(s.videoReviews).set({ dueAt: dueAfter(now) }).from(s.videos)
    .where(and(eq(s.videos.id, s.videoReviews.videoId), eq(s.videoReviews.clubId, clubId), isNull(s.videoReviews.decidedAt), gt(s.videoReviews.dueAt, offSince), gte(s.videos.deleteAfter, now.toISOString().slice(0, 10))))
    .returning({ videoId: s.videoReviews.videoId, teamId: s.videos.teamId });
  const opened: OpenedReviews = new Map();
  for (const r of rows) add(opened, r.teamId, r.videoId);
  await noticeVideoReviews(tx, clubId, opened, null, now, opts);
}

/**
 * Bedingung an `players`: Es gab eine Einwilligung zu Video, und keine gilt mehr. Bei Minderjährigen zählt die eines verknüpften
 * Elternteils; hat das Kind selbst zugestimmt und widerrufen, reicht sie nicht. Ein neues Konto allein ist kein Widerruf.
 */
function consentEnded(q: Q, now: Date): SQL {
  const given = and(eq(s.consents.playerId, s.players.id), eq(s.consents.purpose, VIDEO_PURPOSE));
  const own = eq(s.consents.guardianUserId, s.players.userId);
  const any = (...which: (SQL | undefined)[]) => q.select({ x: sql`1` }).from(s.consents).where(and(given, ...which));
  const linked = q.select({ x: sql`1` }).from(s.parentPlayerLinks).where(and(eq(s.parentPlayerLinks.playerId, s.players.id), eq(s.parentPlayerLinks.parentUserId, s.consents.guardianUserId),
    lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  const live = isNull(s.consents.revokedAt);
  return and(isNull(s.players.anonymizedAt), exists(any()), or(notExists(any(live, exists(linked))), and(exists(any(own)), notExists(any(own, live)))))!;
}

/**
 * Stündlich: Einwilligungen, die nicht mehr gelten, ohne dass jemand hier widerrufen hat (Verknüpfung des Elternteils beendet,
 * Konto gelöscht, Widerruf aus einer älteren Version). Schon geöffnete und entschiedene Prüfungen bleiben, wie sie sind.
 */
export async function reviewEndedConsents(db: Db, now: Date, opts: { pushEnabled: boolean }): Promise<void> {
  // Wer beim ältesten noch vorhandenen Video unter 14 war, ist jetzt höchstens so alt.
  const oldest = new Date(Date.UTC(now.getUTCFullYear() - VIDEO_CONSENT_AGE - Math.ceil(VIDEO_MAX_RETENTION_MONTHS / 12) - 1, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  const failed: unknown[] = [];
  for (const { clubId } of await db.selectDistinct({ clubId: s.videos.clubId }).from(s.videos)) {
    if (!(await loadModules(db, clubId)).has("video")) continue;
    const players = await db.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.clubId, clubId), gte(s.players.birthDate, oldest), consentEnded(db, now)));
    for (const { id } of players) {
      await db.transaction(async (tx) => {
        // Sperre und noch einmal prüfen: Inzwischen kann jemand neu zugestimmt haben oder das Kind anonymisiert sein.
        await tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.id, id)).for("update");
        const [still] = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, id), consentEnded(tx, now)));
        if (still) await openVideoReviewsWithNotice(tx, clubId, id, now, opts);
      }).catch((e) => { failed.push(e); });
    }
  }
  if (failed.length) throw new AggregateError(failed, `${failed.length}x: ${String(failed[0])}`);
}

/** Neue Einwilligung: Was noch nicht entschieden ist, entfällt, und eine Sperre endet. */
export async function closeVideoReviews(tx: Tx, clubId: string, playerId: string) {
  await tx.delete(s.videoReviews).where(and(eq(s.videoReviews.playerId, playerId), eq(s.videoReviews.clubId, clubId), isNull(s.videoReviews.decidedAt)));
}

/** Bedingung an `videos`: keine Prüfung über die Frist hinaus offen. */
export const notLocked = (now: Date): SQL => sql`not exists (select 1 from ${s.videoReviews} where ${s.videoReviews.videoId} = ${s.videos.id} and ${s.videoReviews.decidedAt} is null and ${lte(s.videoReviews.dueAt, now)})`;

export async function isLocked(q: Q, videoId: string, now: Date): Promise<boolean> {
  return (await q.select({ id: s.videoReviews.videoId }).from(s.videoReviews).where(and(eq(s.videoReviews.videoId, videoId), isNull(s.videoReviews.decidedAt), lte(s.videoReviews.dueAt, now))).limit(1)).length > 0;
}

/** Offene Prüfungen der Videos eines Teams, für alle mit `video:manage` mit Namen. */
export async function openReviewsOf(q: Q, clubId: string, which: SQL) {
  return q.select({ videoId: s.videoReviews.videoId, playerId: s.videoReviews.playerId, firstName: s.players.firstName, lastName: s.players.lastName, anonymizedAt: s.players.anonymizedAt, dueAt: s.videoReviews.dueAt })
    .from(s.videoReviews).innerJoin(s.players, eq(s.players.id, s.videoReviews.playerId)).innerJoin(s.videos, eq(s.videos.id, s.videoReviews.videoId))
    .where(and(eq(s.videoReviews.clubId, clubId), isNull(s.videoReviews.decidedAt), which)).orderBy(s.videoReviews.dueAt, s.players.firstName);
}
