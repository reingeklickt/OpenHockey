import { and, eq, exists, gt, gte, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import { ageOn, VIDEO_CONSENT_AGE, VIDEO_MAX_RETENTION_MONTHS, VIDEO_PURPOSE, VIDEO_REVIEW_DAYS } from "@openhockey/shared";
import { actionHolderIds, clubAdminIds, enqueueUserNotices, loadModules, schema as s, type Db, type Tx } from "@openhockey/db";

type Q = Db | Tx;

/** Tag der Aufnahme: bei einer geschnittenen Fassung der des ersetzten Videos, sonst Spielbeginn (Spiel, sonst Termin), höchstens der Tag des Hochladens. */
export function filmedAtOf(v: { createdAt: Date; filmedAt: Date | null }, game: Date | null, event: Date | null): Date {
  if (v.filmedAt) return v.filmedAt;
  const played = game ?? event;
  return played && played < v.createdAt ? played : v.createdAt;
}

/**
 * Entscheidung 26.12. (#49): Fällt die Einwilligung für ein Kind weg, das beim Dreh unter 14 war, bleiben die Teamvideos zunächst
 * nutzbar. Der Trainerstab entscheidet je Video: Das Kind ist nicht zu erkennen, eine geschnittene Fassung ersetzt es oder es wird
 * gelöscht. Ohne Entscheidung ist das Video nach `VIDEO_REVIEW_DAYS` Tagen gesperrt (`notLocked`).
 * Liefert die Zahl der neuen Prüfungen je Team.
 */
export async function openVideoReviews(tx: Tx, clubId: string, playerId: string, now: Date): Promise<Map<string, number>> {
  const perTeam = new Map<string, number>();
  const [p] = await tx.select({ birthDate: s.players.birthDate }).from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, clubId)));
  if (!p) return perTeam;
  const memberships = await tx.select({ teamId: s.teamMemberships.teamId, from: s.teamMemberships.validFrom, to: s.teamMemberships.validTo }).from(s.teamMemberships).where(eq(s.teamMemberships.playerId, playerId));
  const videos = await tx.select({ id: s.videos.id, teamId: s.videos.teamId, createdAt: s.videos.createdAt, filmedAt: s.videos.filmedAt, game: s.games.startsAt, event: s.events.startsAt }).from(s.videos)
    .leftJoin(s.games, eq(s.games.id, s.videos.gameId)).leftJoin(s.events, eq(s.events.id, s.games.eventId))
    .where(and(eq(s.videos.clubId, clubId), gte(s.videos.deleteAfter, now.toISOString().slice(0, 10))));
  const affected = videos.filter((v) => {
    const filmedAt = filmedAtOf(v, v.game, v.event);
    // Wie beim Hochladen: Kader am Spieltag und am Tag des Hochladens.
    return ageOn(new Date(p.birthDate), filmedAt) < VIDEO_CONSENT_AGE
      && memberships.some((m) => m.teamId === v.teamId && [filmedAt, v.createdAt].some((at) => m.from <= at && (!m.to || m.to > at)));
  });
  if (!affected.length) return perTeam;
  const dueAt = new Date(now.getTime() + VIDEO_REVIEW_DAYS * 24 * 3600_000);
  const made = await tx.insert(s.videoReviews).values(affected.map((v) => ({ videoId: v.id, clubId, playerId, dueAt, createdAt: now }))).onConflictDoNothing().returning({ videoId: s.videoReviews.videoId });
  const teamOf = new Map(affected.map((v) => [v.id, v.teamId]));
  for (const { videoId } of made) { const t = teamOf.get(videoId)!; perTeam.set(t, (perTeam.get(t) ?? 0) + 1); }
  return perTeam;
}

/**
 * Wie `openVideoReviews`, dazu ein Hinweis je Team an alle, die dort Videos verwalten (sonst an die Admins, damit sie jemanden
 * bestimmen). `nameless`: beim Anonymisieren steht kein Name in Mail und Postausgang.
 */
export async function openVideoReviewsWithNotice(tx: Tx, clubId: string, playerId: string, now: Date, opts: { pushEnabled: boolean; nameless?: boolean }) {
  const perTeam = await openVideoReviews(tx, clubId, playerId, now);
  if (!perTeam.size || !(await loadModules(tx, clubId)).has("video")) return;
  const [p] = await tx.select({ firstName: s.players.firstName, timezone: s.clubs.timezone }).from(s.players).innerJoin(s.clubs, eq(s.clubs.id, s.players.clubId)).where(eq(s.players.id, playerId));
  const closesAt = new Date(now.getTime() + VIDEO_REVIEW_DAYS * 24 * 3600_000).toISOString();
  for (const [teamId, count] of perTeam) {
    const [team] = await tx.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, teamId));
    const managers = await actionHolderIds(tx, clubId, teamId, "video:manage", now);
    const to = managers.length ? managers : await clubAdminIds(tx, clubId);
    const payload = { teamId, teamName: team!.name, type: "game", startsAt: closesAt, location: "", timezone: p!.timezone, closesAt, count, children: opts.nameless ? [] : [p!.firstName], unassigned: !managers.length };
    await enqueueUserNotices(tx, clubId, "video_review", to.map((userId) => ({ userId, payload })), opts);
  }
}

/**
 * Stündlich: Einwilligungen, die es gab und die nicht mehr gelten, ohne dass jemand hier widerrufen hat (Verknüpfung des Elternteils
 * beendet, Konto gelöscht, Widerruf aus einer älteren Version). Schon geöffnete und entschiedene Prüfungen bleiben, wie sie sind.
 */
export async function reviewEndedConsents(db: Db, now: Date, opts: { pushEnabled: boolean }): Promise<void> {
  const linked = db.select({ x: sql`1` }).from(s.parentPlayerLinks).where(and(eq(s.parentPlayerLinks.playerId, s.players.id), eq(s.parentPlayerLinks.parentUserId, s.consents.guardianUserId),
    lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  const given = and(eq(s.consents.playerId, s.players.id), eq(s.consents.purpose, VIDEO_PURPOSE));
  const oldest = new Date(Date.UTC(now.getUTCFullYear() - VIDEO_CONSENT_AGE - Math.ceil(VIDEO_MAX_RETENTION_MONTHS / 12) - 1, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  const players = await db.select({ id: s.players.id, clubId: s.players.clubId }).from(s.players).where(and(
    isNull(s.players.anonymizedAt), gte(s.players.birthDate, oldest),
    exists(db.select({ x: sql`1` }).from(s.videos).where(eq(s.videos.clubId, s.players.clubId))),
    exists(db.select({ x: sql`1` }).from(s.consents).where(given)),
    notExists(db.select({ x: sql`1` }).from(s.consents).where(and(given, isNull(s.consents.revokedAt), or(eq(s.consents.guardianUserId, s.players.userId), exists(linked))))),
  ));
  for (const p of players) await db.transaction((tx) => openVideoReviewsWithNotice(tx, p.clubId, p.id, now, opts));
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
