import { Body, ConflictException, Controller, Get, Inject, NotFoundException, Param, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { can, GAME_PREP_HISTORY, gamePrepSchema, opponentKey, teamsWithAction, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { loadEventFor } from "./event-access";
import { parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

/**
 * Spielvorbereitung (Modul `games`): Notizen zum Gegner und Plan sieht und schreibt nur, wer Spiele des Teams pflegt (`game:manage`).
 * Die Hinweise fürs Team sieht nach der Freigabe jede Person, die den Termin sieht. Frühere Spiele gegen denselben Gegner kommen
 * aus allen Teams, deren Spiele die Person pflegt (Name ohne Groß- und Kleinschreibung), also auch aus der letzten Saison.
 */
@ApiTags("games")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("games")
export class GamePrepController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async load(a: ActorContext, id: string) {
    const [game] = await this.db.select().from(s.games).where(and(eq(s.games.id, id), eq(s.games.clubId, a.clubId)));
    if (!game) throw new NotFoundException();
    const { event, access } = await loadEventFor(this.db, game.eventId, a);
    if (access !== "team") throw new NotFoundException();
    return { game, event, canManage: can(a, "game:manage", { type: "team", clubId: a.clubId, teamId: game.teamId }, new Date()) };
  }

  @Get("games/:id/prep")
  async get(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { game, event, canManage } = await this.load(a, id);
    const [prep] = await this.db.select().from(s.gamePreps).where(eq(s.gamePreps.gameId, id));
    const startsAt = game.startsAt ?? event.startsAt;
    const base = {
      canManage, eventId: event.id, opponent: game.opponent, home: game.home, startsAt, cancelled: event.status === "cancelled" || game.status === "cancelled",
      shared: !!prep?.sharedAt, teamNote: prep && (canManage || prep.sharedAt) ? prep.teamNote : "",
    };
    if (!canManage) return base;
    const teams = teamsWithAction(a, "game:manage");
    const at = sql<Date>`coalesce(${s.games.startsAt}, ${s.events.startsAt})`;
    const previous = teams !== "all" && teams.size === 0 ? [] : await this.db.select({ g: s.games, startsAt: s.events.startsAt, team: s.teams.name, notes: s.gamePreps.opponentNotes })
      .from(s.games).innerJoin(s.events, eq(s.events.id, s.games.eventId)).innerJoin(s.teams, eq(s.teams.id, s.games.teamId)).leftJoin(s.gamePreps, eq(s.gamePreps.gameId, s.games.id))
      .where(and(
        eq(s.games.clubId, a.clubId), ne(s.games.id, id), ne(s.games.status, "cancelled"), ne(s.events.status, "cancelled"), lt(at, startsAt),
        sql`lower(regexp_replace(btrim(${s.games.opponent}), '\\s+', ' ', 'g')) = ${opponentKey(game.opponent)}`,
        teams === "all" ? undefined : inArray(s.games.teamId, [...teams]),
      )).orderBy(desc(at)).limit(GAME_PREP_HISTORY);
    return {
      ...base, opponentNotes: prep?.opponentNotes ?? "", plan: prep?.plan ?? "", revision: prep?.revision ?? 0, updatedAt: prep?.updatedAt ?? null,
      previous: previous.map((r) => ({
        id: r.g.id, team: r.team, home: r.g.home, startsAt: r.g.startsAt ?? r.startsAt, notes: r.notes ?? "",
        score: r.g.goalsFor === null || r.g.goalsAgainst === null ? null : { goalsFor: r.g.goalsFor, goalsAgainst: r.g.goalsAgainst, overtime: r.g.overtime },
      })),
    };
  }

  @Put("games/:id/prep")
  async put(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { game, canManage } = await this.load(a, id);
    if (!canManage) throw new NotFoundException();
    const { shared, revision, ...v } = parse(gamePrepSchema, body);
    return writeWithAudit(this.db, a, "game:manage", { op: "game_prep", gameId: id, teamId: game.teamId, shared }, async (tx) => {
      const row = { ...v, updatedBy: a.userId, updatedAt: new Date() };
      // Zwei gleichzeitige erste Speicherungen: die zweite trifft auf die Zeile der ersten und bekommt 409 statt sie zu überschreiben.
      const [saved] = revision === 0
        ? await tx.insert(s.gamePreps).values({ gameId: id, clubId: a.clubId, ...row, sharedAt: shared ? new Date() : null }).onConflictDoNothing().returning()
        : await tx.update(s.gamePreps).set({ ...row, sharedAt: shared ? sql`coalesce(${s.gamePreps.sharedAt}, now())` : null, revision: revision + 1 })
          .where(and(eq(s.gamePreps.gameId, id), eq(s.gamePreps.revision, revision))).returning();
      if (!saved) throw new ConflictException("Inzwischen hat jemand anders gespeichert. Bitte neu laden.");
      return { revision: saved.revision, shared: saved.sharedAt !== null };
    });
  }
}
