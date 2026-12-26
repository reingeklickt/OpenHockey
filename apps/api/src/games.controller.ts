import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { isNotNull, and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  can, competitionPatchSchema, scoreFromEvents, competitionSchema, gamePatchSchema, gameSchema, lineupSchema, schedulePlayerIds, suggestLineup,
  type ActorContext, type LineupCandidate,
} from "@openhockey/shared";
import { enqueueEventNotifications, eventRecipients, invitedPlayersAt, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { z } from "zod";
import { csvFixtureAdapter, type GameDataAdapter } from "./adapters/game-data";
import { pushEnabled, type Config } from "./config";
import { IMPORT_MAX_BYTES } from "./csv-import";
import { AuthGuard } from "./auth.guard";
import { loadEventFor } from "./event-access";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { CONFIG, DB } from "./tokens";

const fixtureImportSchema = z.object({ csv: z.string().max(IMPORT_MAX_BYTES + 1024), dryRun: z.boolean().default(true) }).strict();

type Game = typeof s.games.$inferSelect;
type Ev = typeof s.events.$inferSelect;

/** Anwurf eines Turnierspiels liegt im Zeitraum des Termins (sonst stünde z. B. ein Spiel vom Vorjahr am Turnier). */
function checkStart(startsAt: string | null | undefined, event: Ev) {
  if (!startsAt) return;
  if (event.type !== "tournament") throw invalidInput("Eigene Anwurfzeit nur bei Turnieren");
  const t = new Date(startsAt).getTime();
  if (t < event.startsAt.getTime() || t >= event.endsAt.getTime()) throw invalidInput("Der Anwurf muss im Zeitraum des Turniers liegen");
}

/**
 * M15 Teil A: Wettbewerbe, Spiele am Termin und Aufstellung (Plan docs/M15-Plan.md).
 * Pflegen: `game:manage` im Team. Lesen: wer den Termin sieht (Spiel und Ergebnis); die Aufstellung mit allen Namen nur, wer
 * auch Zusagen mit Namen sieht (`rsvp:view_names`) oder pflegt, Spieler und Eltern nur die eigene Zeile.
 * Unbekannt, fremd und nicht sichtbar sehen gleich aus (404).
 */
@ApiTags("games")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("games")
export class GamesController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private mayManage(a: ActorContext, teamId: string) {
    return can(a, "game:manage", { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  private seesNames(a: ActorContext, teamId: string) {
    return this.mayManage(a, teamId) || can(a, "rsvp:view_names", { type: "event", clubId: a.clubId, teamId }, new Date());
  }

  /** Team des Vereins, sonst 404. */
  private async team(a: ActorContext, teamId: string) {
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    return team;
  }

  /** Spiel samt Termin, mit derselben Sichtprüfung wie der Termin. */
  private async game(a: ActorContext, id: string): Promise<{ game: Game; event: Ev }> {
    const [game] = await this.db.select().from(s.games).where(and(eq(s.games.id, id), eq(s.games.clubId, a.clubId)));
    if (!game) throw new NotFoundException();
    const { event, access } = await loadEventFor(this.db, game.eventId, a);
    if (access !== "team") throw new NotFoundException();
    return { game, event };
  }

  /** Wettbewerb des Teams (nicht archiviert, wenn `active`), sonst 400. */
  private async competitionOf(q: Db | Tx, a: ActorContext, teamId: string, id: string | null, active: boolean) {
    if (id === null) return null;
    const [c] = await q.select().from(s.competitions).where(and(eq(s.competitions.id, id), eq(s.competitions.clubId, a.clubId), eq(s.competitions.teamId, teamId)));
    if (!c) throw invalidInput("Wettbewerb gehört nicht zu diesem Team");
    if (active && c.archivedAt) throw invalidInput("Dieser Wettbewerb ist archiviert");
    return c;
  }

  // ---------- Wettbewerbe ----------

  /** Wettbewerbe eines Teams (für die Auswahl am Spiel). Lesen darf, wer Spiele des Teams pflegt. */
  @Get("teams/:id/competitions")
  async competitions(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.team(a, teamId);
    if (!this.mayManage(a, teamId)) throw new ForbiddenException();
    const rows = await this.db.select({
      id: s.competitions.id, name: s.competitions.name, kind: s.competitions.kind, archivedAt: s.competitions.archivedAt,
      // Spalte voll qualifiziert: Drizzle schreibt ${s.competitions.id} hier als bloßes "id", das in der Unterabfrage g.id träfe (immer 0).
      games: sql<number>`(select count(*)::int from games g where g.competition_id = "competitions"."id")`,
    }).from(s.competitions).where(eq(s.competitions.teamId, teamId)).orderBy(asc(s.competitions.name));
    return { competitions: rows.map((r) => ({ ...r, archived: r.archivedAt !== null })) };
  }

  @Post("teams/:id/competitions")
  async createCompetition(@Param("id", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(a, teamId);
    if (!this.mayManage(a, teamId)) throw new ForbiddenException();
    if (team.archivedAt && team.archivedAt <= new Date()) throw new ConflictException("Das Team ist archiviert.");
    const input = parse(competitionSchema, body);
    return writeWithAudit(this.db, a, "game:manage", { op: "competition_create", teamId, name: input.name }, async (tx) => {
      const [c] = await tx.insert(s.competitions).values({ clubId: a.clubId, teamId, seasonId: team.seasonId, name: input.name, kind: input.kind }).returning();
      return { id: c!.id, name: c!.name, kind: c!.kind, archived: false, games: 0 };
    });
  }

  @Patch("competitions/:id")
  async patchCompetition(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const [c] = await this.db.select().from(s.competitions).where(and(eq(s.competitions.id, id), eq(s.competitions.clubId, a.clubId)));
    if (!c || !this.mayManage(a, c.teamId)) throw new NotFoundException();
    const input = parse(competitionPatchSchema, body);
    return writeWithAudit(this.db, a, "game:manage", { op: "competition_update", competitionId: id, ...input }, async (tx) => {
      const [r] = await tx.update(s.competitions).set({
        name: input.name, kind: input.kind,
        archivedAt: input.archived === undefined ? undefined : input.archived ? (c.archivedAt ?? new Date()) : null,
      }).where(eq(s.competitions.id, id)).returning();
      return { id: r!.id, name: r!.name, kind: r!.kind, archived: r!.archivedAt !== null };
    });
  }

  // ---------- Spieleübersicht und Spielplan (Teil C) ----------

  /** Alle Spiele eines Teams mit Termin, Wettbewerb und Ergebnis. Für den Trainerstab (Spiele pflegen oder erfassen). */
  @Get("teams/:id/games")
  async teamGames(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.team(a, teamId);
    const canRecord = can(a, "game:record", { type: "team", clubId: a.clubId, teamId }, new Date());
    if (!this.mayManage(a, teamId) && !canRecord) throw new ForbiddenException();
    const rows = await this.db.select({ g: s.games, startsAt: s.events.startsAt, location: s.events.location, eventStatus: s.events.status, cName: s.competitions.name, cKind: s.competitions.kind })
      .from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId)).leftJoin(s.competitions, eq(s.competitions.id, s.games.competitionId))
      .where(and(eq(s.games.teamId, teamId), eq(s.games.clubId, a.clubId))).orderBy(asc(s.events.startsAt), sql`${s.games.startsAt} nulls first`);
    return {
      canManage: this.mayManage(a, teamId),
      canImport: this.mayManage(a, teamId) && can(a, "event:create", { type: "event", clubId: a.clubId, teamId }, new Date()),
      games: rows.map((r) => ({
        ...this.view(r.g, r.cName ? { name: r.cName, kind: r.cKind! } : null),
        startsAt: r.g.startsAt ?? r.startsAt, location: r.location, eventCancelled: r.eventStatus === "cancelled", imported: r.g.source === "import",
      })),
    };
  }

  /**
   * Spielplan per CSV (Adapter „csv“). Vorschau mit `dryRun` (Standard), danach Import: legt je Zeile einen Spiel-Termin mit Spiel an.
   * Idempotent über (club_id, source, external_id): eine Zeile, die schon importiert ist, bleibt, wie sie ist (keine Doppel).
   * Wettbewerbe nach Namen; fehlende legt der Import an. Benachrichtigt wie eine Terminserie einmal (erster kommender Termin, Anzahl).
   */
  @Post("teams/:id/games/import")
  async importFixtures(@Param("id", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(a, teamId);
    if (!this.mayManage(a, teamId) || !can(a, "event:create", { type: "event", clubId: a.clubId, teamId }, new Date())) throw new ForbiddenException();
    const now = new Date();
    if (team.archivedAt && team.archivedAt <= now) throw new ConflictException("Das Team ist archiviert.");
    const input = parse(fixtureImportSchema, body);
    const [club] = await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
    const tz = club?.tz ?? "Europe/Berlin";
    const adapter: GameDataAdapter = csvFixtureAdapter(input.csv, tz);
    const { fixtures, errors } = await adapter.listFixtures();
    const ext = (f: { externalId: string }) => `${adapter.prefix}:${teamId}:${f.externalId}`.slice(0, 200);
    const existing = fixtures.length ? new Set((await this.db.select({ e: s.games.externalId }).from(s.games)
      .where(and(eq(s.games.clubId, a.clubId), eq(s.games.source, adapter.source), inArray(s.games.externalId, fixtures.map(ext))))).map((r) => r.e)) : new Set<string | null>();
    for (const f of fixtures) if (team.archivedAt && f.startsAt >= team.archivedAt) errors.push({ line: f.line, message: "Liegt nach dem Ende der Saison des Teams" });
    const bad = new Set(errors.map((e) => e.line));
    const plan = fixtures.map((f) => ({ ...f, status: bad.has(f.line) ? "error" as const : existing.has(ext(f)) ? "exists" as const : "new" as const }));
    const summary = { new: plan.filter((p) => p.status === "new").length, exists: plan.filter((p) => p.status === "exists").length, errors: errors.sort((x, y) => x.line - y.line) };
    const preview = plan.map((p) => ({ line: p.line, startsAt: p.startsAt, opponent: p.opponent, home: p.home, location: p.location, competition: p.competition, status: p.status }));
    if (input.dryRun || errors.length) return { dryRun: true, ...summary, rows: preview };

    const todo = plan.filter((p) => p.status === "new");
    return writeWithAudit(this.db, a, "game:manage", { op: "fixtures_import", teamId, count: todo.length, source: adapter.prefix }, async (tx) => {
      // Nur aktive Wettbewerbe (wie beim Anlegen am Termin); ein archivierter mit gleichem Namen bleibt archiviert, der Import legt einen neuen an.
      const comps = new Map((await tx.select().from(s.competitions).where(and(eq(s.competitions.teamId, teamId), isNull(s.competitions.archivedAt)))).map((c) => [c.name.toLowerCase(), c]));
      let created = 0;
      const createdEvents: (typeof s.events.$inferSelect)[] = [];
      for (const f of todo) {
        let comp = f.competition ? comps.get(f.competition.toLowerCase()) ?? null : null;
        if (f.competition && !comp) {
          const [c] = await tx.insert(s.competitions).values({ clubId: a.clubId, teamId, seasonId: team.seasonId, name: f.competition, kind: "league" }).returning();
          comp = c!;
          comps.set(f.competition.toLowerCase(), c!);
        }
        const [ev] = await tx.insert(s.events).values({ teamId, type: "game", startsAt: f.startsAt, endsAt: f.endsAt, location: f.location, createdBy: a.userId }).returning();
        // Gleichzeitiger zweiter Import: der eindeutige Index lässt nur eine Zeile zu, die andere fällt samt Termin weg.
        const [g] = await tx.insert(s.games).values({
          clubId: a.clubId, eventId: ev!.id, teamId, competitionId: comp?.id ?? null, opponent: f.opponent, home: f.home, source: adapter.source, externalId: ext(f), createdBy: a.userId,
        }).onConflictDoNothing().returning();
        if (!g) { await tx.delete(s.events).where(eq(s.events.id, ev!.id)); continue; }
        created++;
        createdEvents.push(ev!);
      }
      const future = createdEvents.filter((e) => e.endsAt >= now).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
      const first = future[0];
      if (first) {
        const recipients = await eventRecipients(tx, teamId, a.clubId, first.startsAt > now ? first.startsAt : now, now, a.userId, { id: first.id, subgroupId: null });
        await enqueueEventNotifications(tx, a.clubId, "event_created", recipients, {
          eventId: first.id, teamName: team.name, type: first.type, startsAt: first.startsAt.toISOString(), location: first.location, note: null, timezone: tz, count: future.length,
        }, { pushEnabled: pushEnabled(this.cfg) });
      }
      return { dryRun: false, created, exists: summary.exists, errors: [] as typeof summary.errors, rows: preview };
    });
  }

  // ---------- Spiele ----------

  private view(g: Game, competition: { name: string; kind: string } | null) {
    return {
      id: g.id, eventId: g.eventId, opponent: g.opponent, home: g.home, startsAt: g.startsAt,
      competition: g.competitionId && competition ? { id: g.competitionId, name: competition.name, kind: competition.kind } : null,
      periods: g.periods, periodMinutes: g.periodMinutes, overtimeMinutes: g.overtimeMinutes, status: g.status,
      score: g.goalsFor === null || g.goalsAgainst === null ? null : { goalsFor: g.goalsFor, goalsAgainst: g.goalsAgainst, overtime: g.overtime, source: g.scoreSource },
    };
  }

  /** Spiele eines Termins. Sieht, wer den Termin sieht (nicht über einen Gruppendienst). */
  @Get("events/:id/games")
  async list(@Param("id", uuidPipe()) eventId: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team, access } = await loadEventFor(this.db, eventId, a);
    if (access !== "team") throw new NotFoundException();
    const rows = await this.db.select({ g: s.games, cName: s.competitions.name, cKind: s.competitions.kind, teamNote: s.gamePreps.teamNote })
      .from(s.games).leftJoin(s.competitions, eq(s.competitions.id, s.games.competitionId))
      // Hinweise aus der Vorbereitung nur, wenn sie freigegeben sind.
      .leftJoin(s.gamePreps, and(eq(s.gamePreps.gameId, s.games.id), isNotNull(s.gamePreps.sharedAt)))
      .where(eq(s.games.eventId, eventId)).orderBy(sql`${s.games.startsAt} nulls first`, asc(s.games.createdAt));
    const canManage = this.mayManage(a, team.id);
    return {
      canManage,
      // M15 Teil B: Live-Erfassung und Spielbericht (auch Betreuer und vergebene Gruppen).
      canRecord: can(a, "game:record", { type: "team", clubId: a.clubId, teamId: team.id }, new Date()),
      // Training hat keine Spiele; beim Spiel-Termin höchstens eines, beim Turnier mehrere.
      canAdd: canManage && event.type !== "training" && (event.type === "tournament" || rows.length === 0),
      games: rows.map((r) => ({ ...this.view(r.g, r.cName ? { name: r.cName, kind: r.cKind! } : null), teamNote: r.teamNote })),
    };
  }

  @Post("events/:id/games")
  async create(@Param("id", uuidPipe()) eventId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { event, team, access } = await loadEventFor(this.db, eventId, a);
    if (access !== "team" || !this.mayManage(a, team.id)) throw new ForbiddenException();
    if (event.type === "training") throw new ConflictException("Ein Training hat kein Spiel.");
    const input = parse(gameSchema, body);
    checkStart(input.startsAt, event);
    return writeWithAudit(this.db, a, "game:manage", { op: "game_create", eventId, opponent: input.opponent }, async (tx) => {
      // Sperre auf den Termin: zwei gleichzeitige Anlagen beim Spiel-Termin ergeben nicht zwei Spiele.
      await tx.select({ id: s.events.id }).from(s.events).where(eq(s.events.id, eventId)).for("update");
      if (event.type === "game") {
        const [existing] = await tx.select({ id: s.games.id }).from(s.games).where(eq(s.games.eventId, eventId));
        if (existing) throw new ConflictException("Dieser Termin hat schon ein Spiel.");
      }
      const comp = await this.competitionOf(tx, a, team.id, input.competitionId, true);
      const [g] = await tx.insert(s.games).values({
        clubId: a.clubId, eventId, teamId: team.id, competitionId: comp?.id ?? null, opponent: input.opponent, home: input.home,
        startsAt: input.startsAt ? new Date(input.startsAt) : null, periods: input.periods, periodMinutes: input.periodMinutes,
        overtimeMinutes: input.overtimeMinutes, createdBy: a.userId,
      }).returning();
      return this.view(g!, comp);
    });
  }

  @Patch("games/:id")
  async patch(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    if (!this.mayManage(a, game.teamId)) throw new ForbiddenException();
    const input = parse(gamePatchSchema, body);
    checkStart(input.startsAt, event);
    // QA Teil A: ein Spiel in der Zukunft kann nicht beendet sein.
    const start = input.startsAt ? new Date(input.startsAt) : input.startsAt === null ? event.startsAt : (game.startsAt ?? event.startsAt);
    if (input.status === "final" && start.getTime() > Date.now()) throw invalidInput("Ein Spiel in der Zukunft kann nicht beendet sein.");
    return writeWithAudit(this.db, a, "game:manage", { op: "game_update", gameId: id, fields: Object.keys(input) }, async (tx) => {
      // Sperre wie bei der Live-Erfassung: Ereignisse und Endstand werden nicht gleichzeitig von zwei Seiten geändert.
      const [locked] = await tx.select().from(s.games).where(eq(s.games.id, id)).for("update");
      const cur = locked ?? game;
      // Teil B: Endstand aus Ereignissen, sobald welche erfasst sind (Zurücksetzen von Hand auf „aus Ereignissen“).
      const evRows = await tx.select({ type: s.gameEvents.type, side: s.gameEvents.side, period: s.gameEvents.period, shotKind: s.gameEvents.shotKind })
        .from(s.gameEvents).where(and(eq(s.gameEvents.gameId, id), isNull(s.gameEvents.deletedAt)));
      // „Beendet“ braucht danach einen Endstand, auch wenn derselbe Aufruf ihn löscht oder ein beendetes Spiel ihn verliert.
      const hasScore = input.score === undefined ? cur.goalsFor !== null : input.score !== null || evRows.length > 0;
      if ((input.status ?? cur.status) === "final" && !hasScore) throw invalidInput("Für „Beendet“ bitte den Endstand eintragen");
      const comp = input.competitionId === undefined
        ? await this.competitionOf(tx, a, game.teamId, game.competitionId, false)
        // Ein archivierter Wettbewerb bleibt am Spiel stehen, neu zuordnen geht nur an aktive.
        : await this.competitionOf(tx, a, game.teamId, input.competitionId, input.competitionId !== game.competitionId);
      const fromEvents = evRows.length ? scoreFromEvents(evRows, input.periods ?? game.periods) : null;
      const score = input.score === undefined
        ? (cur.scoreSource === "events" && fromEvents && input.periods !== undefined ? { ...fromEvents } : {})
        : input.score === null
        ? { goalsFor: fromEvents?.goalsFor ?? null, goalsAgainst: fromEvents?.goalsAgainst ?? null, overtime: fromEvents?.overtime ?? null, scoreSource: "events" }
        : { goalsFor: input.score.goalsFor, goalsAgainst: input.score.goalsAgainst, overtime: input.score.overtime, scoreSource: "manual" };
      const [g] = await tx.update(s.games).set({
        opponent: input.opponent, home: input.home, competitionId: input.competitionId,
        startsAt: input.startsAt === undefined ? undefined : input.startsAt ? new Date(input.startsAt) : null,
        periods: input.periods, periodMinutes: input.periodMinutes, overtimeMinutes: input.overtimeMinutes,
        status: input.status, ...score, updatedAt: new Date(),
        // Teil B: Zeitpunkt „Beendet“ (Live-Seite darf danach noch 24 Stunden nachsenden).
        finishedAt: input.status === undefined ? undefined : input.status === "final" ? (cur.finishedAt ?? new Date()) : null,
      }).where(eq(s.games.id, id)).returning();
      return this.view(g!, comp);
    });
  }

  @Delete("games/:id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { game } = await this.game(a, id);
    if (!this.mayManage(a, game.teamId)) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "game:manage", { op: "game_delete", gameId: id, eventId: game.eventId, opponent: game.opponent }, async (tx) => {
      await tx.delete(s.games).where(eq(s.games.id, id));
    });
  }

  // ---------- Aufstellung ----------

  /** Spieler, die zum Termin eingeladen sind (M14), mit Position im Team, Rückennummer und Zusage. */
  private async candidates(event: Ev): Promise<LineupCandidate[]> {
    const invited = await invitedPlayersAt(this.db, { id: event.id, teamId: event.teamId, subgroupId: event.subgroupId, startsAt: event.startsAt });
    if (!invited.length) return [];
    const ids = invited.map((p) => p.id);
    const [teamPos, numbers, rsvps] = await Promise.all([
      this.db.select({ playerId: s.teamMemberships.playerId, position: s.teamMemberships.position }).from(s.teamMemberships)
        .where(and(eq(s.teamMemberships.teamId, event.teamId), inArray(s.teamMemberships.playerId, ids),
          sql`${s.teamMemberships.validFrom} <= ${event.startsAt}`, sql`(${s.teamMemberships.validTo} is null or ${s.teamMemberships.validTo} > ${event.startsAt})`)),
      this.db.select().from(s.playerNumbers).where(and(eq(s.playerNumbers.teamId, event.teamId), inArray(s.playerNumbers.playerId, ids))),
      this.db.select().from(s.rsvps).where(and(eq(s.rsvps.eventId, event.id), inArray(s.rsvps.playerId, ids))),
    ]);
    const pos = new Map(teamPos.filter((r) => r.position).map((r) => [r.playerId, r.position!]));
    const num = new Map(numbers.map((r) => [r.playerId, r.number]));
    const ans = new Map(rsvps.map((r) => [r.playerId, r.status]));
    return invited.map((p) => ({
      playerId: p.id, name: `${p.firstName} ${p.lastName}`,
      position: pos.get(p.id) ?? p.position ?? null, rsvp: ans.get(p.id) ?? null, number: num.get(p.id) ?? null,
    })).sort((x, y) => x.name.split(" ").reverse().join(" ").localeCompare(y.name.split(" ").reverse().join(" "), "de"));
  }

  @Get("games/:id/lineup")
  async lineup(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    const all = this.seesNames(a, game.teamId);
    const rows = await this.db.select({ l: s.gameLineups, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.gameLineups).innerJoin(s.players, eq(s.players.id, s.gameLineups.playerId)).where(eq(s.gameLineups.gameId, id));
    const mine = schedulePlayerIds(a, new Date());
    const entries = rows.filter((r) => all || mine.has(r.l.playerId)).map((r) => ({
      playerId: r.l.playerId, name: `${r.firstName} ${r.lastName}`, line: r.l.line, slot: r.l.slot, dressed: r.l.dressed, goalieOrder: r.l.goalieOrder,
    }));
    const canManage = this.mayManage(a, game.teamId);
    return {
      canManage, complete: all, saved: rows.length > 0, entries,
      // Auswahl zum Bearbeiten nur für den Trainerstab (sonst wäre der Kader mit Namen über die Aufstellung lesbar).
      candidates: canManage ? await this.candidates(event) : [],
    };
  }

  /** Vorschlag aus Zusagen und Teilgruppen „… Reihe“ (speichert nichts). */
  @Get("games/:id/lineup/suggestion")
  async suggestion(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    if (!this.mayManage(a, game.teamId)) throw new ForbiddenException();
    const candidates = await this.candidates(event);
    const groups = await this.db.select({ id: s.teamSubgroups.id, name: s.teamSubgroups.name }).from(s.teamSubgroups).where(eq(s.teamSubgroups.teamId, game.teamId));
    const members = groups.length ? await this.db.select().from(s.teamSubgroupMembers).where(inArray(s.teamSubgroupMembers.subgroupId, groups.map((g) => g.id))) : [];
    const subgroups = groups.map((g) => ({ name: g.name, playerIds: members.filter((m) => m.subgroupId === g.id).map((m) => m.playerId) }));
    return { entries: suggestLineup(candidates, subgroups) };
  }

  /**
   * Aufstellung speichern: die ganze Liste ersetzt die alte. Nur Spieler, die zum Termin eingeladen sind (M14: Kader, Teilgruppe,
   * Nominierung); Gäste kommen über eine Nominierung dazu, damit „eingeladen“ die eine Regel bleibt.
   */
  @Put("games/:id/lineup")
  async saveLineup(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    if (!this.mayManage(a, game.teamId)) throw new ForbiddenException();
    const { entries } = parse(lineupSchema, body);
    const invited = new Set((await invitedPlayersAt(this.db, { id: event.id, teamId: event.teamId, subgroupId: event.subgroupId, startsAt: event.startsAt })).map((p) => p.id));
    const stranger = entries.find((e) => !invited.has(e.playerId));
    if (stranger) throw invalidInput("Nur Spieler, die zum Termin eingeladen sind (Gäste vorher nominieren)");
    await writeWithAudit(this.db, a, "game:manage", { op: "lineup", gameId: id, players: entries.length }, async (tx) => {
      await tx.select({ id: s.games.id }).from(s.games).where(eq(s.games.id, id)).for("update");
      await tx.delete(s.gameLineups).where(eq(s.gameLineups.gameId, id));
      if (entries.length) {
        await tx.insert(s.gameLineups).values(entries.map((e) => ({
          gameId: id, clubId: a.clubId, playerId: e.playerId, line: e.line, slot: e.slot, dressed: e.dressed, goalieOrder: e.goalieOrder,
        })));
      }
      await tx.update(s.games).set({ updatedAt: new Date() }).where(eq(s.games.id, id));
    });
    return { saved: entries.length };
  }
}

/** Für Auskunft (Art. 15): Spiele, in deren Aufstellung der Spieler stand. Keine Namen anderer Spieler. */
export async function lineupsOfPlayer(db: Db | Tx, playerId: string) {
  return db.select({
    date: s.events.startsAt, teamName: s.teams.name, opponent: s.games.opponent, home: s.games.home,
    line: s.gameLineups.line, slot: s.gameLineups.slot, dressed: s.gameLineups.dressed, goalieOrder: s.gameLineups.goalieOrder,
  }).from(s.gameLineups)
    .innerJoin(s.games, eq(s.games.id, s.gameLineups.gameId))
    .innerJoin(s.events, eq(s.events.id, s.games.eventId))
    .innerJoin(s.teams, eq(s.teams.id, s.games.teamId))
    .where(eq(s.gameLineups.playerId, playerId))
    .orderBy(asc(s.events.startsAt));
}
