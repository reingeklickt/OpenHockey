import { ConflictException, HttpException, NotFoundException } from "@nestjs/common";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import {
  decideProposal, eventRangeError, localDate, localToUtc, maybeSameGame, ownAsRemote, PROPOSAL_FIELDS, proposalChanges,
  type ActorContext, type ApplyProposal, type OwnGame, type ProposalChange, type ProposalField, type ProposalKind, type RemoteGame, type UpdateEventInput,
} from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { DEFAULT_GAME_MINUTES } from "./adapters/game-data";
import { checkVenue, notifyEventsUpdated, updateEvent, type EventNotice } from "./event-update";
import { checkStart, createGames, defaultLocation, ensureCompetitions, lockTeams, notifyNewGames } from "./game-import";
import { invalidInput } from "./http";

type Link = typeof s.connectionGameLinks.$inferSelect;
type Team = typeof s.teams.$inferSelect;

/** Eigenes Spiel mit den Angaben, die das Übernehmen braucht. */
export interface OwnGameRow extends OwnGame {
  gameId: string;
  eventId: string;
  event: { type: "training" | "game" | "tournament"; startsAt: Date; endsAt: Date };
}

/** Eigener Stand der Spiele, nach Kennung oder für ein ganzes Team, in einer Abfrage. */
export async function loadOwnGames(q: Db | Tx, clubId: string, by: { gameIds: string[] } | { teamId: string }): Promise<Map<string, OwnGameRow>> {
  if ("gameIds" in by && !by.gameIds.length) return new Map();
  const g = s.games, e = s.events;
  const rows = await q.select({
    g, type: e.type, startsAt: e.startsAt, endsAt: e.endsAt, location: e.location, status: e.status, competition: s.competitions.name,
    played: sql<boolean>`exists (select 1 from game_events ge where ge.game_id = "games"."id" and ge.deleted_at is null)`,
  }).from(g).innerJoin(e, eq(e.id, g.eventId)).leftJoin(s.competitions, eq(s.competitions.id, g.competitionId))
    .where(and(eq(g.clubId, clubId), "teamId" in by ? eq(g.teamId, by.teamId) : inArray(g.id, by.gameIds)));
  return new Map(rows.map((r) => [r.g.id, {
    gameId: r.g.id, eventId: r.g.eventId, event: { type: r.type, startsAt: r.startsAt, endsAt: r.endsAt },
    startsAt: (r.g.startsAt ?? r.startsAt).toISOString(), opponent: r.g.opponent, home: r.g.home, location: r.location, competition: r.competition,
    recorded: r.played || r.g.goalsFor !== null || r.g.status === "live" || r.g.status === "final",
    cancelled: r.status === "cancelled" || r.g.status === "cancelled", tournament: r.type === "tournament",
  }]));
}

/** Kurzer Fingerabdruck dessen, was die Person sieht: Vorschlag und eigener Stand. Ändert sich eines, gilt der Klick nicht mehr. */
function stateOf(link: Link, own: OwnGameRow | undefined): string {
  const mine = own && [own.startsAt, own.opponent, own.home, own.location, own.competition, own.recorded, own.cancelled];
  // Postgres ordnet die Schlüssel in jsonb selbst, immer gleich.
  return createHash("sha256").update(JSON.stringify([link.proposalKind, link.proposal, link.gameId, mine ?? null])).digest("base64url").slice(0, 22);
}

interface Open { link: Link; kind: ProposalKind; own: OwnGameRow | null; changes: ProposalChange[]; state: string }

/** Offener Vorschlag nach heutigem Stand. `null`: hat sich erledigt (hier schon so eingetragen, abgesagt oder gelöscht). */
function openProposal(link: Link, own: OwnGameRow | undefined, tz: string, now: Date): Open | null {
  const kind = link.proposalKind;
  if (!kind) return null;
  const state = stateOf(link, own);
  if (kind === "new") return own ? null : { link, kind, own: null, changes: [], state };
  if (!own || !link.accepted) return null;
  const still = decideProposal({ own, accepted: link.accepted, dismissedKind: link.dismissedKind, dismissed: link.dismissed }, link.proposal, tz, now);
  if (still.kind !== kind) return null;
  return { link, kind, own, changes: kind === "changed" ? proposalChanges(own, link.accepted, link.proposal!, tz) : [], state };
}

const archived = (team: Team, at: Date) => team.archivedAt !== null && team.archivedAt <= at;

/** Spiele des Teams, die dasselbe sein könnten. Was über dieselbe Verbindung schon verknüpft ist, scheidet aus. */
function candidatesFor(link: Link, own: Iterable<OwnGameRow>, linked: Set<string>, tz: string): OwnGameRow[] {
  return [...own].filter((g) => !g.cancelled && !linked.has(`${link.connectionId}|${g.gameId}`) && maybeSameGame(link.proposal!, g, tz))
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt));
}
const linkedGames = async (q: Db | Tx, teamId: string) => new Set((await q.select({ c: s.connectionGameLinks.connectionId, g: s.connectionGameLinks.gameId }).from(s.connectionGameLinks)
  .where(and(eq(s.connectionGameLinks.teamId, teamId), isNotNull(s.connectionGameLinks.gameId)))).map((x) => `${x.c}|${x.g}`));

const game = (g: OwnGameRow) => ({ gameId: g.gameId, eventId: g.eventId, startsAt: g.startsAt, opponent: g.opponent, home: g.home, location: g.location, competition: g.competition, recorded: g.recorded });

/** Offene Vorschläge eines Teams, nach Beginn. */
export async function listProposals(db: Db, clubId: string, team: Team, tz: string, now: Date) {
  if (archived(team, now)) return [];
  const rows = await db.select({ l: s.connectionGameLinks, connection: s.connections.name }).from(s.connectionGameLinks)
    .innerJoin(s.connections, eq(s.connections.id, s.connectionGameLinks.connectionId))
    .where(and(eq(s.connectionGameLinks.teamId, team.id), eq(s.connectionGameLinks.clubId, clubId), isNotNull(s.connectionGameLinks.proposalKind)));
  if (!rows.length) return [];
  const own = await loadOwnGames(db, clubId, { teamId: team.id });
  const linked = await linkedGames(db, team.id);
  return rows.flatMap(({ l, connection }) => {
    const p = openProposal(l, l.gameId ? own.get(l.gameId) : undefined, tz, now);
    if (!p) return [];
    return [{
      id: l.id, state: p.state, kind: p.kind, connection, game: p.own ? game(p.own) : null, remote: l.proposal, changes: p.changes,
      candidates: p.kind === "new" ? candidatesFor(l, own.values(), linked, tz).map(game) : [],
    }];
  }).sort((x, y) => (x.remote ?? x.game!).startsAt.localeCompare((y.remote ?? y.game!).startsAt));
}

const STALE = "Der Vorschlag hat sich inzwischen geändert. Bitte neu ansehen.";
const TIME_OPEN = "Die Uhrzeit steht beim Verband noch nicht fest. Bitte eine Uhrzeit eintragen.";

/** Team der genannten Vorschläge; alle gehören zu einem. Unbekannt oder fremd: 404. */
export async function proposalTeam(db: Db, clubId: string, ids: string[]): Promise<Team> {
  const teams = await db.selectDistinct({ id: s.connectionGameLinks.teamId }).from(s.connectionGameLinks).where(and(eq(s.connectionGameLinks.clubId, clubId), inArray(s.connectionGameLinks.id, ids)));
  if (!teams.length) throw new NotFoundException();
  if (teams.length > 1) throw invalidInput("Bitte nur Vorschläge eines Teams auf einmal");
  const [team] = await db.select().from(s.teams).where(eq(s.teams.id, teams[0]!.id));
  return team!;
}

export interface ApplyResult { applied: number; skipped: { id: string; message: string }[] }

/**
 * Übernimmt Vorschläge eines Teams in einer Transaktion. Sperren immer in der Reihenfolge Team, Termine, Spiele, Eingang. Ein
 * Vorschlag, der nicht geht, hält die anderen nicht auf (eigener Sicherungspunkt); geht keiner, kommt der Fehler zurück.
 * Rechte prüft der Aufrufer. `audit` wird ergänzt.
 */
export async function applyProposals(tx: Tx, a: ActorContext, team: Team, items: ApplyProposal[], allowConflict: boolean, tz: string, pushEnabled: boolean, audit: Record<string, unknown>, now = new Date()): Promise<ApplyResult> {
  if (archived(team, now)) throw new ConflictException("Das Team ist archiviert.");
  if (new Set(items.map((i) => i.id)).size !== items.length) throw invalidInput("Jeder Vorschlag nur einmal");
  const l = s.connectionGameLinks;
  await lockTeams(tx, [team.id]);
  // Erst Termine und Spiele sperren, dann den Eingang: Beim Löschen eines Termins sperrt die Datenbank in derselben Reihenfolge.
  const mine = and(eq(l.teamId, team.id), eq(l.clubId, a.clubId), inArray(l.id, items.map((i) => i.id)));
  const gameIds = [...(await tx.select({ g: l.gameId }).from(l).where(mine)).flatMap((x) => (x.g ? [x.g] : [])), ...items.flatMap((i) => (i.action === "link" ? [i.gameId] : []))];
  if (gameIds.length) {
    const eventIds = (await tx.select({ e: s.games.eventId }).from(s.games).where(and(inArray(s.games.id, gameIds), eq(s.games.teamId, team.id)))).map((x) => x.e);
    if (eventIds.length) await tx.select({ id: s.events.id }).from(s.events).where(inArray(s.events.id, eventIds)).orderBy(s.events.id).for("update");
    await tx.select({ id: s.games.id }).from(s.games).where(and(inArray(s.games.id, gameIds), eq(s.games.teamId, team.id))).orderBy(s.games.id).for("update");
  }
  const links = new Map((await tx.select().from(l).where(mine).orderBy(l.id).for("update")).map((x) => [x.id, x]));

  const created: Parameters<typeof notifyNewGames>[3] = [];
  const notices: EventNotice[] = [];
  const done: Record<string, unknown>[] = [];
  const skipped: ApplyResult["skipped"] = [];
  let firstError: HttpException | null = null;
  for (const item of items) {
    try {
      const r = await tx.transaction(async (sp) => {
        const link = links.get(item.id);
        // Eigener Stand frisch: Ein früherer Vorschlag im selben Schritt kann ihn geändert haben (zwei Verbindungen, ein Spiel).
        const own = link?.gameId ? (await loadOwnGames(sp, a.clubId, { gameIds: [link.gameId] })).get(link.gameId) : undefined;
        const p = link && openProposal(link, own, tz, now);
        if (!p || p.state !== item.state) throw new ConflictException(STALE);
        if (item.action === "update") {
          if (p.kind !== "changed") throw new ConflictException(STALE);
          return applyUpdate(sp, a, team, p, item, allowConflict, tz, pushEnabled, now);
        }
        if (p.kind !== "new") throw new ConflictException(STALE);
        return item.action === "create" ? applyCreate(sp, a, team, p, item, allowConflict, tz, now) : applyLink(sp, a, team, p, item.gameId, tz, now);
      });
      if (r.event) created.push(r.event);
      if (r.notice) notices.push(r.notice);
      done.push(r.audit);
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      firstError ??= e;
      skipped.push({ id: item.id, message: messageOf(e) });
    }
  }
  if (!done.length && firstError) throw items.length === 1 ? firstError : new ConflictException({ message: "Kein Vorschlag ließ sich übernehmen.", details: [...new Set(skipped.map((x) => x.message))] });
  await notifyNewGames(tx, a, team, created, tz, now, pushEnabled);
  await notifyEventsUpdated(tx, a, notices, pushEnabled);
  audit.items = done;
  return { applied: done.length, skipped };
}

/** Der genaue Grund, bei Eingabefehlern die Einzelheit statt „Bitte Eingaben prüfen.“. */
function messageOf(e: HttpException): string {
  const r = e.getResponse() as string | { message?: string; details?: string[] };
  return typeof r === "string" ? r : r.details?.[0] ?? r.message ?? e.message;
}

interface Applied { event?: Parameters<typeof notifyNewGames>[3][number]; notice?: EventNotice | null; audit: Record<string, unknown> }

/** Beginn beim Verband. Ist die Uhrzeit dort offen, zählt nur der Tag, die Uhrzeit trägt die Person ein. */
function startOf(remote: RemoteGame, time: string | undefined, tz: string): Date {
  if (remote.timeConfirmed) return new Date(remote.startsAt);
  if (!time) throw invalidInput(TIME_OPEN);
  return localToUtc(`${localDate(new Date(remote.startsAt), tz)}T${time}`, tz);
}

const resultOf = (score: NonNullable<RemoteGame["score"]>, now: Date) => ({ status: "final", goalsFor: score.goalsFor, goalsAgainst: score.goalsAgainst, overtime: score.overtime, scoreSource: "manual", finishedAt: now });

/** Eine Halle des Vereins mit genau diesem Namen, wenn der Bereich an ist und nicht auswärts gespielt wird. */
async function venueNamed(tx: Tx, a: ActorContext, location: string, home: boolean | null): Promise<string | null> {
  if (home === false || !a.modules.has("venues")) return null;
  const [v] = await tx.select({ id: s.venues.id }).from(s.venues)
    .where(and(eq(s.venues.clubId, a.clubId), isNull(s.venues.archivedAt), sql`lower(${s.venues.name}) = ${location.trim().toLowerCase()}`)).orderBy(s.venues.id).limit(1);
  return v?.id ?? null;
}

const saveLink = (tx: Tx, id: string, set: Partial<Link>) => tx.update(s.connectionGameLinks).set({ proposalKind: null, proposal: null, dismissedKind: null, dismissed: null, ...set }).where(eq(s.connectionGameLinks.id, id));

async function applyCreate(tx: Tx, a: ActorContext, team: Team, p: Open, item: Extract<ApplyProposal, { action: "create" }>, allowConflict: boolean, tz: string, now: Date): Promise<Applied> {
  const remote = p.link.proposal!;
  if (!item.separate) {
    const twins = candidatesFor(p.link, (await loadOwnGames(tx, a.clubId, { teamId: team.id })).values(), await linkedGames(tx, team.id), tz);
    if (twins.length) throw new ConflictException("Dieses Spiel gibt es vielleicht schon. Bitte verknüpfen oder als eigenes Spiel anlegen.");
  }
  const startsAt = startOf(remote, item.time, tz), endsAt = new Date(startsAt.getTime() + DEFAULT_GAME_MINUTES * 60_000);
  const range = eventRangeError(startsAt, endsAt, now);
  if (range) throw invalidInput(range);
  if (team.archivedAt && startsAt >= team.archivedAt) throw new ConflictException("Das Team ist ab diesem Zeitpunkt archiviert (Saison beendet)");
  const location = remote.location ?? defaultLocation(remote.home, remote.opponent);
  const venueId = await venueNamed(tx, a, location, remote.home);
  const w = venueId ? await checkVenue(tx, a.clubId, team.id, venueId, [{ startsAt, endsAt }], allowConflict, tz) : null;
  const result = remote.status === "final" && remote.score && startsAt < now ? resultOf(remote.score, now) : undefined;
  const [c] = await createGames(tx, a, [{ team, startsAt, endsAt, opponent: remote.opponent, home: remote.home, location, venueId, competition: remote.competition, externalId: null, result }]);
  await saveLink(tx, p.link.id, { gameId: c!.gameId, accepted: { ...remote, startsAt: startsAt.toISOString(), ...(result ? {} : { status: "planned", score: null }) } });
  return { event: c!.event, audit: { action: "create", gameId: c!.gameId, eventId: c!.event.id, ...(w?.conflicts ? { venueConflicts: w.conflicts } : {}), ...(w?.outsideSlots ? { outsideIceSlots: w.outsideSlots } : {}) } };
}

async function applyLink(tx: Tx, a: ActorContext, team: Team, p: Open, gameId: string, tz: string, now: Date): Promise<Applied> {
  const own = (await loadOwnGames(tx, a.clubId, { teamId: team.id })).get(gameId);
  if (!own) throw invalidInput("Spiel gehört nicht zu diesem Team");
  const l = s.connectionGameLinks;
  const [taken] = await tx.select({ id: l.id }).from(l).where(and(eq(l.connectionId, p.link.connectionId), eq(l.gameId, gameId)));
  if (taken) throw new ConflictException("Dieses Spiel ist schon mit einem anderen Spiel vom Verband verknüpft.");
  const remote = p.link.proposal!;
  const accepted = ownAsRemote(own, remote.id);
  // Was beim Verband anders steht, kommt danach als gewöhnlicher Änderungsvorschlag.
  const next = decideProposal({ own, accepted, dismissedKind: null, dismissed: null }, remote, tz, now);
  await saveLink(tx, p.link.id, { gameId, accepted: next.settled ? remote : accepted, proposalKind: next.kind, proposal: next.kind ? remote : null });
  return { audit: { action: "link", gameId, eventId: own.eventId } };
}

async function applyUpdate(tx: Tx, a: ActorContext, team: Team, p: Open, item: Extract<ApplyProposal, { action: "update" }>, allowConflict: boolean, tz: string, pushEnabled: boolean, now: Date): Promise<Applied> {
  const own = p.own!, remote = p.link.proposal!;
  const open = new Set(p.changes.map((c) => c.field));
  const fields = new Set(item.fields.filter((f) => open.has(f)));
  if (fields.size !== new Set(item.fields).size) throw new ConflictException(STALE);
  const startsAt = fields.has("time") ? startOf(remote, item.time, tz) : new Date(own.startsAt);
  const event: UpdateEventInput = { allowConflict };
  const set: Partial<typeof s.games.$inferInsert> = {};
  if (fields.has("time")) {
    if (own.tournament) {
      // Mehrere Spiele teilen den Termin: Nur der Anwurf dieses Spiels ändert sich.
      checkStart(startsAt.toISOString(), own.event);
      set.startsAt = startsAt;
    } else {
      event.startsAt = startsAt;
      event.endsAt = new Date(startsAt.getTime() + own.event.endsAt.getTime() - own.event.startsAt.getTime());
    }
  }
  if (fields.has("location")) {
    event.location = remote.location!;
    event.venueId = await venueNamed(tx, a, remote.location!, fields.has("home") ? remote.home : own.home);
  }
  if (fields.has("opponent")) set.opponent = remote.opponent;
  if (fields.has("home")) set.home = remote.home;
  if (fields.has("competition")) set.competitionId = (await ensureCompetitions(tx, a.clubId, [{ team, name: remote.competition }]))(team.id, remote.competition);
  if (fields.has("result")) {
    if (startsAt > now) throw invalidInput("Ein Spiel in der Zukunft kann nicht beendet sein.");
    Object.assign(set, resultOf(remote.score!, now));
  }
  const changed = event.startsAt || event.location ? await updateEvent(tx, a, own.eventId, event, tz, pushEnabled) : null;
  if (Object.keys(set).length) await tx.update(s.games).set({ ...set, updatedAt: now }).where(eq(s.games.id, own.gameId));
  // Nicht gewählte Felder gelten als entschieden: Sie kommen erst wieder, wenn der Verband sie erneut ändert.
  await saveLink(tx, p.link.id, { accepted: fields.has("time") ? { ...remote, startsAt: startsAt.toISOString() } : remote });
  return { notice: changed?.notice, audit: { action: "update", gameId: own.gameId, eventId: own.eventId, fields: PROPOSAL_FIELDS.filter((f: ProposalField) => fields.has(f)), ...(changed ? { event: changed.audit } : {}) } };
}

/** Ablehnen: Derselbe Stand kommt nicht wieder, erst eine neue Änderung beim Verband. */
export async function dismissProposals(tx: Tx, a: ActorContext, team: Team, items: { id: string; state: string }[], tz: string, now = new Date()): Promise<number> {
  const l = s.connectionGameLinks;
  const links = await tx.select().from(l).where(and(eq(l.teamId, team.id), eq(l.clubId, a.clubId), inArray(l.id, items.map((i) => i.id)))).orderBy(l.id).for("update");
  const own = await loadOwnGames(tx, a.clubId, { gameIds: links.flatMap((x) => (x.gameId ? [x.gameId] : [])) });
  const states = new Map(items.map((i) => [i.id, i.state]));
  if (links.length !== states.size) throw new ConflictException(STALE);
  for (const link of links) {
    const p = openProposal(link, link.gameId ? own.get(link.gameId) : undefined, tz, now);
    if (!p || p.state !== states.get(link.id)) throw new ConflictException(STALE);
    await tx.update(l).set({ proposalKind: null, proposal: null, dismissedKind: p.kind, dismissed: link.proposal }).where(eq(l.id, link.id));
  }
  return links.length;
}

