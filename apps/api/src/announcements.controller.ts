import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Query, Req, UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import {
  ANONYMOUS_RESULT_MIN, announcementCreateSchema, announcementTargetsSchema, can, canReadAnnouncement, canSendToGroup, mayVoteForPlayer,
  pollVoteSchema, visiblePlayerIds, type ActorContext, type AnnouncementTarget,
} from "@openhockey/shared";
import { enqueueUserNotices, playerTeamIdsAt, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { unreadCount, asTargets, readableWhere, recentClubWide, recipientsOf, targetLabel, targetsOf, type TargetRow } from "./announcement-access";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { CONFIG, DB } from "./tokens";
import { sortTeams } from "./team-order";

const PAGE = 20;
/** Vereinsmitteilungen höchstens eine je 10 Minuten je Absender (Admins ausgenommen). */
export const CLUB_WIDE_GAP_MS = 10 * 60_000;

/**
 * M12: Mitteilungen an Teams, Gruppen oder den ganzen Verein, optional mit Abstimmung.
 * Sicht: `canReadAnnouncement` (Einzelne) bzw. `readableWhere` (Listen). Senden: `announcement:send` je Ziel.
 */
@ApiTags("announcements")
@Controller("announcements")
@UseGuards(AuthGuard)
@RequiresModule("announcements")
export class AnnouncementsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private isAdmin(a: ActorContext) {
    return can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());
  }

  /** Prüft jedes Ziel (gehört zum Verein, Senderecht). Fehlt eines, wird nichts gesendet. */
  private async assertTargets(a: ActorContext, input: (AnnouncementTarget | { subgroupId: string })[], now: Date): Promise<AnnouncementTarget[]> {
    // M14: Teilgruppe gehört zu einem Team des Vereins; senden darf, wer an dieses Team senden darf.
    const subIds = input.flatMap((t) => ("subgroupId" in t ? [t.subgroupId] : []));
    if (new Set(subIds).size !== subIds.length) throw invalidInput("Jeder Empfänger nur einmal");
    const subs = subIds.length ? await this.db.select({ id: s.teamSubgroups.id, teamId: s.teamSubgroups.teamId }).from(s.teamSubgroups)
      .where(and(eq(s.teamSubgroups.clubId, a.clubId), inArray(s.teamSubgroups.id, subIds))) : [];
    if (subs.length !== subIds.length) throw invalidInput("Teilgruppe unbekannt");
    for (const g of subs) if (!can(a, "announcement:send", { type: "team", clubId: a.clubId, teamId: g.teamId }, now)) throw new ForbiddenException("An diese Teilgruppe darfst du keine Mitteilung senden.");
    const targets: AnnouncementTarget[] = input.map((t) => ("subgroupId" in t ? { subgroupId: t.subgroupId, subgroupTeamId: subs.find((x) => x.id === t.subgroupId)!.teamId } : t));
    const teamIds = targets.flatMap((t) => ("teamId" in t ? [t.teamId] : []));
    const groupIds = targets.flatMap((t) => ("groupId" in t ? [t.groupId] : []));
    if (new Set(teamIds).size !== teamIds.length || new Set(groupIds).size !== groupIds.length || targets.filter((t) => "club" in t).length > 1) {
      throw invalidInput("Jeder Empfänger nur einmal");
    }
    if (teamIds.length) {
      const rows = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.clubId, a.clubId), inArray(s.teams.id, teamIds)));
      if (rows.length !== teamIds.length) throw invalidInput("Team unbekannt");
      for (const teamId of teamIds) if (!can(a, "announcement:send", { type: "team", clubId: a.clubId, teamId }, now)) throw new ForbiddenException("An dieses Team darfst du keine Mitteilung senden.");
    }
    if (groupIds.length) {
      if (!a.modules.has("groups")) throw invalidInput("Gruppen sind im Verein ausgeschaltet");
      const rows = await this.db.select({ id: s.groups.id, teamId: s.groups.teamId }).from(s.groups).where(and(eq(s.groups.clubId, a.clubId), inArray(s.groups.id, groupIds)));
      if (rows.length !== groupIds.length) throw invalidInput("Gruppe unbekannt");
      for (const g of rows) if (!canSendToGroup(a, g, now)) throw new ForbiddenException("An diese Gruppe darfst du keine Mitteilung senden.");
    }
    if (targets.some((t) => "club" in t) && !can(a, "announcement:send", { type: "club", clubId: a.clubId }, now)) {
      throw new ForbiddenException("An den ganzen Verein darfst du keine Mitteilung senden.");
    }
    return targets;
  }

  /** Mitteilung laden, wenn die Person sie sehen darf (sonst 404, kein Hinweis auf Existenz). */
  private async load(a: ActorContext, id: string) {
    const [row] = await this.db.select({ ann: s.announcements, authorName: s.users.name }).from(s.announcements)
      .leftJoin(s.users, eq(s.users.id, s.announcements.authorUserId))
      .where(and(eq(s.announcements.id, id), eq(s.announcements.clubId, a.clubId)));
    if (!row) throw new NotFoundException();
    const targets = (await targetsOf(this.db, [id])).get(id) ?? [];
    if (!canReadAnnouncement(a, asTargets(targets), row.ann.authorUserId, new Date())) throw new NotFoundException();
    return { ...row, targets };
  }

  /**
   * Schon unter dieser Kennung gesendet? Gleiche Fassung (Doppelklick, Wiederholung nach verlorener Antwort): dieselbe Mitteilung, kein
   * erneuter Versand. Andere Fassung: 409 mit dem, was wirklich gesendet wurde; die neue Fassung braucht eine eigene Kennung (#433).
   */
  private async alreadySent(a: ActorContext, input: z.infer<typeof announcementCreateSchema>) {
    const [ann] = await this.db.select().from(s.announcements)
      .where(and(eq(s.announcements.authorUserId, a.userId), eq(s.announcements.clientId, input.clientId)));
    if (!ann) return null;
    const message = "Diese Mitteilung ist schon in einer anderen Fassung gesendet.";
    if (ann.clubId !== a.clubId) throw new ConflictException({ message });
    const rows = (await targetsOf(this.db, [ann.id])).get(ann.id) ?? [];
    const options = await this.db.select({ label: s.pollOptions.label }).from(s.pollOptions).where(eq(s.pollOptions.announcementId, ann.id)).orderBy(asc(s.pollOptions.sort));
    const targetKeys = (list: object[]) => list.map((t) => JSON.stringify(t)).sort();
    const version = (title: string, body: string, targets: object[], poll: object | null) => JSON.stringify([title, body, targetKeys(targets), poll]);
    const stored = version(ann.title, ann.body, asTargets(rows).map((t) => ("subgroupId" in t ? { subgroupId: t.subgroupId } : t)), ann.pollQuestion
      ? { question: ann.pollQuestion, options: options.map((o) => o.label), multi: ann.pollMulti, anonymous: ann.pollAnonymous, closesAt: ann.pollClosesAt?.getTime() ?? null } : null);
    const p = input.poll;
    const wanted = version(input.title, input.body, input.targets, p
      ? { question: p.question, options: p.options, multi: p.multi, anonymous: p.anonymous, closesAt: p.closesAt?.getTime() ?? null } : null);
    if (stored === wanted) return { id: ann.id, duplicate: true };
    throw new ConflictException({ message, code: "changed", sent: { id: ann.id, title: ann.title, body: ann.body, targetLabel: targetLabel(rows), createdAt: ann.createdAt } });
  }

  /** Wofür darf die Person stimmen? Team-Abstimmung: je Spieler (selbst oder als Eltern); sonst: für sich selbst. */
  private async voterKeys(a: ActorContext, targets: TargetRow[], now: Date): Promise<{ key: string; label: string; self: boolean; firstName: string | null }[]> {
    const teamIds = targets.flatMap((t) => (t.teamId ? [t.teamId] : []));
    // Gruppe/Verein: nur wer zu den Empfängern gehört; der Absender allein über die Urheberschaft (z. B. nicht in der Gruppe) stimmt nicht ab.
    if (teamIds.length === 0) return canReadAnnouncement(a, asTargets(targets), null, now) ? [{ key: `u:${a.userId}`, label: "Deine Stimme", self: true, firstName: null }] : [];
    const ids = [...visiblePlayerIds(a, now)];
    if (!ids.length) return [];
    const players = await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players)
      .where(and(inArray(s.players.id, ids), eq(s.players.clubId, a.clubId), sql`${s.players.anonymizedAt} is null`)).orderBy(asc(s.players.firstName));
    const out: { key: string; label: string; self: boolean; firstName: string | null }[] = [];
    for (const p of players) {
      if (mayVoteForPlayer(a, p.id, await playerTeamIdsAt(this.db, p.id, now), teamIds, now)) {
        out.push({ key: `p:${p.id}`, label: a.ownPlayer?.playerId === p.id ? "Deine Stimme" : `Für ${p.firstName}`, self: a.ownPlayer?.playerId === p.id, firstName: p.firstName });
      }
    }
    return out;
  }

  /** Auswahl im Formular: Teams, Gruppen und „ganzer Verein“, an die die Person senden darf. */
  @Get("targets")
  async targets(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const teams = sortTeams(await this.db.select({ id: s.teams.id, name: s.teams.name, archivedAt: s.teams.archivedAt, areaName: s.areas.name, areaSort: s.areas.sort })
      .from(s.teams).leftJoin(s.areas, eq(s.areas.id, s.teams.areaId)).where(eq(s.teams.clubId, a.clubId)));
    const groups = a.modules.has("groups")
      ? await this.db.select({ id: s.groups.id, name: s.groups.name, teamId: s.groups.teamId }).from(s.groups).where(eq(s.groups.clubId, a.clubId)).orderBy(asc(s.groups.sort), asc(s.groups.name))
      : [];
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    // M14: Teilgruppen der Teams, an die die Person senden darf.
    const sendTeams = teams.filter((t) => !(t.archivedAt && t.archivedAt <= now) && can(a, "announcement:send", { type: "team", clubId: a.clubId, teamId: t.id }, now));
    const subgroups = sendTeams.length ? await this.db.select({ id: s.teamSubgroups.id, name: s.teamSubgroups.name, teamId: s.teamSubgroups.teamId }).from(s.teamSubgroups)
      .where(inArray(s.teamSubgroups.teamId, sendTeams.map((t) => t.id))).orderBy(asc(s.teamSubgroups.sort), asc(s.teamSubgroups.name)) : [];
    return {
      club: can(a, "announcement:send", { type: "club", clubId: a.clubId }, now),
      teams: teams.filter((t) => !(t.archivedAt && t.archivedAt <= now) && can(a, "announcement:send", { type: "team", clubId: a.clubId, teamId: t.id }, now))
        .map((t) => ({ id: t.id, name: t.name })),
      groups: groups.filter((g) => canSendToGroup(a, g, now)).map((g) => ({ id: g.id, name: g.teamId ? `${teamName.get(g.teamId) ?? "?"}: ${g.name}` : g.name })),
      subgroups: subgroups.map((g) => ({ id: g.id, teamId: g.teamId, name: `${teamName.get(g.teamId) ?? "?"}: ${g.name}` })),
    };
  }

  /** Wie viele Konten bekommen das? (Vorschau vor dem Senden.) */
  @Post("preview")
  @HttpCode(200)
  async preview(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const targets = await this.assertTargets(a, parse(announcementTargetsSchema, body).targets, now);
    return { recipients: (await recipientsOf(this.db, a.clubId, targets, now, a.userId)).userIds.length };
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const input = parse(announcementCreateSchema, body);
    const now = new Date();
    // Zuerst: eine Wiederholung soll ihr Ergebnis auch erfahren, wenn Frist oder Senderecht inzwischen abgelaufen sind.
    const before = await this.alreadySent(a, input);
    if (before) return before;
    const targets = await this.assertTargets(a, input.targets, now);
    const poll = input.poll;
    if (poll) {
      const kinds = new Set(input.targets.map((t) => ("teamId" in t ? "team" : "other")));
      if (kinds.size > 1) throw invalidInput("Eine Abstimmung geht entweder an Teams (eine Stimme je Athlet) oder an Gruppen und den Verein (eine Stimme je Person), nicht an beides");
      if (poll.closesAt && poll.closesAt <= now) throw invalidInput("Die Frist muss in der Zukunft liegen");
      if (new Set(poll.options.map((o) => o.toLowerCase())).size !== poll.options.length) throw invalidInput("Jede Antwort nur einmal");
    }
    if (input.targets.some((t) => "club" in t) && !this.isAdmin(a) && await recentClubWide(this.db, a.clubId, a.userId, new Date(now.getTime() - CLUB_WIDE_GAP_MS))) {
      // Die Sperre kann von genau dieser Mitteilung kommen (zweiter Klick, während der erste noch speicherte).
      const again = await this.alreadySent(a, input);
      if (again) return again;
      throw new HttpException("Du hast gerade erst eine Mitteilung an den ganzen Verein geschickt. Bitte warte ein paar Minuten.", 429);
    }
    const tz = await clubTimezone(this.db, a.clubId);
    const [author] = await this.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, a.userId));
    try {
      return await writeWithAudit(this.db, a, "announcement:send", { op: "announcement:create", targets: input.targets, poll: !!poll }, async (tx) => {
        const [ann] = await tx.insert(s.announcements).values({
          clubId: a.clubId, authorUserId: a.userId, title: input.title, body: input.body, clientId: input.clientId,
          pollQuestion: poll?.question ?? null, pollMulti: poll?.multi ?? false, pollAnonymous: poll?.anonymous ?? false, pollClosesAt: poll?.closesAt ?? null,
        }).returning();
        await tx.insert(s.announcementTargets).values(input.targets.map((t) => ({
          announcementId: ann!.id, clubId: a.clubId, teamId: "teamId" in t ? t.teamId : null, groupId: "groupId" in t ? t.groupId : null,
          subgroupId: "subgroupId" in t ? t.subgroupId : null,
        })));
        if (poll) await tx.insert(s.pollOptions).values(poll.options.map((label, i) => ({ announcementId: ann!.id, label, sort: i })));
        const rows = (await targetsOf(tx, [ann!.id])).get(ann!.id) ?? [];
        const { userIds } = await recipientsOf(tx, a.clubId, targets, now, a.userId);
        const payload = {
          announcementId: ann!.id, title: input.title, body: input.body, from: author?.name ?? "Dein Verein", targetLabel: targetLabel(rows),
          pollQuestion: poll?.question ?? null, closesAt: poll?.closesAt?.toISOString() ?? null, timezone: tz,
          // Pflichtfelder des gemeinsamen Payloads (Mail-Texte), hier ohne Termin.
          teamName: "", type: "training", startsAt: now.toISOString(), location: "",
        };
        const queued = await enqueueUserNotices(tx, a.clubId, "announcement", userIds.map((userId) => ({ userId, payload })), { pushEnabled: pushEnabled(this.cfg) });
        return { id: ann!.id, recipients: userIds.length, queued };
      });
    } catch (e) {
      if (pgCode(e) === "23505") {
        const again = await this.alreadySent(a, input);
        if (again) return again;
      }
      throw e;
    }
  }

  /** Liste, neueste zuerst, 20 je Seite (`before` = createdAt der letzten Zeile). */
  @Get()
  async list(@Query("before") before: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const cursor = before ? new Date(before) : null;
    if (cursor && Number.isNaN(cursor.getTime())) throw invalidInput("Ungültiger Zeitpunkt");
    const rows = await this.db.select({
      id: s.announcements.id, title: s.announcements.title, createdAt: s.announcements.createdAt, authorUserId: s.announcements.authorUserId,
      authorName: s.users.name, pollQuestion: s.announcements.pollQuestion, pollClosesAt: s.announcements.pollClosesAt,
      // Spalten im Select-Teil schreibt Drizzle ohne Tabellennamen: in Unterabfragen deshalb ausdrücklich qualifiziert.
      read: sql<boolean>`exists (select 1 from announcement_reads r where r.announcement_id = "announcements"."id" and r.user_id = ${a.userId})`,
    }).from(s.announcements).leftJoin(s.users, eq(s.users.id, s.announcements.authorUserId))
      .where(and(readableWhere(a, now), cursor ? lt(s.announcements.createdAt, cursor) : undefined))
      .orderBy(desc(s.announcements.createdAt)).limit(PAGE + 1);
    const page = rows.slice(0, PAGE);
    const targets = await targetsOf(this.db, page.map((r) => r.id));
    return {
      items: page.map((r) => ({
        id: r.id, title: r.title, createdAt: r.createdAt, authorName: r.authorName, mine: r.authorUserId === a.userId,
        read: r.read || r.authorUserId === a.userId, targetLabel: targetLabel(targets.get(r.id) ?? []),
        hasPoll: !!r.pollQuestion, pollOpen: !!r.pollQuestion && (!r.pollClosesAt || r.pollClosesAt > now),
      })),
      next: rows.length > PAGE ? page[page.length - 1]!.createdAt.toISOString() : null,
    };
  }

  /** Zahl ungelesener Mitteilungen (Navigation). Eigene zählen nicht. */
  @Get("unread")
  async unread(@Req() req: any) {
    return { count: await unreadCount(this.db, requireActor(req), new Date()) };
  }

  /** Eine Mitteilung. Öffnen markiert sie als gelesen. Absender und Admin sehen „gelesen von x von y“. */
  @Get(":id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { ann, authorName, targets } = await this.load(a, id);
    const now = new Date();
    const mine = ann.authorUserId === a.userId;
    if (!mine) await this.db.insert(s.announcementReads).values({ announcementId: id, userId: a.userId }).onConflictDoNothing();
    const canSeeReads = mine || this.isAdmin(a);
    let reads: { read: number; total: number } | null = null;
    if (canSeeReads) {
      const { userIds } = await recipientsOf(this.db, a.clubId, asTargets(targets), now, ann.authorUserId);
      const read = userIds.length ? await this.db.select({ n: sql<number>`count(*)::int` }).from(s.announcementReads)
        .where(and(eq(s.announcementReads.announcementId, id), inArray(s.announcementReads.userId, userIds))) : [{ n: 0 }];
      reads = { read: read[0]?.n ?? 0, total: userIds.length };
    }
    return {
      id: ann.id, title: ann.title, body: ann.body, createdAt: ann.createdAt, authorName, mine,
      targetLabel: targetLabel(targets), canWithdraw: mine || this.isAdmin(a), reads,
      poll: ann.pollQuestion ? await this.pollState(a, ann, targets, canSeeReads, now) : null,
    };
  }

  private async pollState(a: ActorContext, ann: typeof s.announcements.$inferSelect, targets: TargetRow[], privileged: boolean, now: Date) {
    const closed = !!ann.pollClosesAt && ann.pollClosesAt <= now;
    const options = await this.db.select().from(s.pollOptions).where(eq(s.pollOptions.announcementId, ann.id)).orderBy(asc(s.pollOptions.sort));
    const ballots = await this.db.select({ key: s.pollBallots.voterKey }).from(s.pollBallots).where(eq(s.pollBallots.announcementId, ann.id));
    const keys = await this.voterKeys(a, targets, now);
    const done = new Set(ballots.map((b) => b.key));
    const votes = !ann.pollAnonymous && options.length
      ? await this.db.select({ optionId: s.pollVotes.optionId, key: s.pollVotes.voterKey }).from(s.pollVotes).where(inArray(s.pollVotes.optionId, options.map((o) => o.id)))
      : [];
    const counts = new Map(options.map((o) => [o.id, ann.pollAnonymous ? o.anonymousCount : votes.filter((v) => v.optionId === o.id).length]));
    // Ergebnis: nach eigener Stimme, nach der Frist, oder für Absender/Admin. Anonym erst ab 3 Stimmen (Einzelstimme sonst ablesbar).
    const votedSelf = keys.some((k) => done.has(k.key));
    const enough = !ann.pollAnonymous || ballots.length >= ANONYMOUS_RESULT_MIN;
    const showResults = (votedSelf || closed || privileged) && enough;
    // Namen je Antwort nur bei offenen Abstimmungen und nur für Absender/Admin.
    let names: Map<string, string[]> | null = null;
    if (privileged && !ann.pollAnonymous && votes.length) {
      const playerIds = votes.filter((v) => v.key.startsWith("p:")).map((v) => v.key.slice(2));
      const userIds = votes.filter((v) => v.key.startsWith("u:")).map((v) => v.key.slice(2));
      const pn = playerIds.length ? await this.db.select({ id: s.players.id, n: sql<string>`${s.players.firstName} || ' ' || ${s.players.lastName}` }).from(s.players).where(inArray(s.players.id, playerIds)) : [];
      const un = userIds.length ? await this.db.select({ id: s.users.id, n: s.users.name }).from(s.users).where(inArray(s.users.id, userIds)) : [];
      const label = new Map<string, string>([...pn.map((x) => [`p:${x.id}`, x.n] as const), ...un.map((x) => [`u:${x.id}`, x.n] as const)]);
      names = new Map(options.map((o) => [o.id, votes.filter((v) => v.optionId === o.id).map((v) => label.get(v.key) ?? "Gelöscht").sort((x, y) => x.localeCompare(y, "de"))]));
    }
    const mine = new Map<string, string[]>();
    for (const v of votes) if (keys.some((k) => k.key === v.key)) mine.set(v.key, [...(mine.get(v.key) ?? []), v.optionId]);
    return {
      question: ann.pollQuestion, multi: ann.pollMulti, anonymous: ann.pollAnonymous, closesAt: ann.pollClosesAt, closed,
      ballots: ballots.length, showResults, resultsHiddenUntil: ann.pollAnonymous && !enough ? ANONYMOUS_RESULT_MIN : null,
      options: options.map((o) => ({ id: o.id, label: o.label, count: showResults ? counts.get(o.id) ?? 0 : null, names: names?.get(o.id) ?? null })),
      voters: keys.map((k) => ({
        key: k.key, label: k.label, voted: done.has(k.key),
        // Anonym: die eigene Antwort ist nirgends gespeichert, also auch nicht anzeigbar.
        optionIds: ann.pollAnonymous ? null : mine.get(k.key) ?? [],
        canChange: !closed && (!done.has(k.key) || !ann.pollAnonymous),
      })),
    };
  }

  /** Wer hat gelesen (Absender, Admin): Namen der Konten aus der heutigen Zielgruppe. */
  @Get(":id/reads")
  async reads(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { ann, targets } = await this.load(a, id);
    if (ann.authorUserId !== a.userId && !this.isAdmin(a)) throw new ForbiddenException();
    const { userIds } = await recipientsOf(this.db, a.clubId, asTargets(targets), new Date(), ann.authorUserId);
    if (!userIds.length) return { read: [], unread: [] };
    const rows = await this.db.select({ id: s.users.id, name: s.users.name, readAt: s.announcementReads.readAt }).from(s.users)
      .leftJoin(s.announcementReads, and(eq(s.announcementReads.userId, s.users.id), eq(s.announcementReads.announcementId, id)))
      .where(inArray(s.users.id, userIds)).orderBy(asc(s.users.name));
    return {
      read: rows.filter((r) => r.readAt).map((r) => ({ userId: r.id, name: r.name, readAt: r.readAt })),
      unread: rows.filter((r) => !r.readAt).map((r) => ({ userId: r.id, name: r.name })),
    };
  }

  /**
   * Abstimmen. Team-Abstimmung: Stimme je Spieler (`playerId`, Eltern stellvertretend); sonst je Konto.
   * Offen: änderbar bis zur Frist (letzte Antwort gilt). Anonym: endgültig, nur Zähler, keine Zuordnung.
   */
  @Post(":id/vote")
  @HttpCode(200)
  async vote(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const input = parse(pollVoteSchema, body);
    const { ann, targets } = await this.load(a, id);
    const now = new Date();
    if (!ann.pollQuestion) throw new NotFoundException();
    if (ann.pollClosesAt && ann.pollClosesAt <= now) throw new ConflictException("Die Abstimmung ist beendet.");
    const keys = await this.voterKeys(a, targets, now);
    const key = input.playerId ? `p:${input.playerId}` : keys.length === 1 && keys[0]!.key.startsWith("u:") ? keys[0]!.key : null;
    if (!key || !keys.some((k) => k.key === key)) throw new ForbiddenException(input.playerId ? "Für diesen Athleten darfst du nicht abstimmen." : "Bitte den Athleten wählen, für den du abstimmst.");
    const options = await this.db.select({ id: s.pollOptions.id }).from(s.pollOptions).where(eq(s.pollOptions.announcementId, id));
    const chosen = [...new Set(input.optionIds)];
    if (chosen.some((o) => !options.some((x) => x.id === o))) throw invalidInput("Antwort gehört nicht zu dieser Abstimmung");
    if (!ann.pollMulti && chosen.length !== 1) throw invalidInput("Bitte genau eine Antwort wählen");
    await this.db.transaction(async (tx: Tx) => {
      if (ann.pollAnonymous) {
        const [ballot] = await tx.insert(s.pollBallots).values({ announcementId: id, voterKey: key, answeredByUserId: a.userId }).onConflictDoNothing().returning();
        if (!ballot) throw new ConflictException("Hier wurde schon abgestimmt. Bei anonymen Abstimmungen lässt sich die Stimme nicht ändern.");
        await tx.update(s.pollOptions).set({ anonymousCount: sql`${s.pollOptions.anonymousCount} + 1` }).where(inArray(s.pollOptions.id, chosen));
      } else {
        await tx.insert(s.pollBallots).values({ announcementId: id, voterKey: key, answeredByUserId: a.userId })
          .onConflictDoUpdate({ target: [s.pollBallots.announcementId, s.pollBallots.voterKey], set: { answeredByUserId: a.userId, answeredAt: now } });
        await tx.delete(s.pollVotes).where(and(eq(s.pollVotes.voterKey, key), inArray(s.pollVotes.optionId, options.map((o) => o.id))));
        await tx.insert(s.pollVotes).values(chosen.map((optionId) => ({ optionId, voterKey: key })));
      }
    });
    return { ok: true };
  }

  /** Zurückziehen (Absender oder Admin): Mitteilung samt Abstimmung gelöscht, noch nicht versendete Benachrichtigungen auch. */
  @Delete(":id")
  @HttpCode(204)
  async withdraw(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { ann } = await this.load(a, id);
    if (ann.authorUserId !== a.userId && !this.isAdmin(a)) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "announcement:send", { op: "announcement:withdraw", announcementId: id }, async (tx) => {
      await tx.delete(s.notifications).where(and(eq(s.notifications.status, "pending"), eq(s.notifications.clubId, a.clubId),
        sql`${s.notifications.payload}->>'announcementId' = ${id}`));
      await tx.delete(s.announcements).where(eq(s.announcements.id, id));
    });
  }
}
