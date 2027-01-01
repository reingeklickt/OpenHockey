import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { and, asc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  can, GAME_EVENTS_MAX, gameClockProblem, gameEventProblem, gameEventSchema, isoDateTime, penaltyMinutesOf, schedulePlayerIds, scoreFromEvents,
  type ActorContext, type GameEventInput,
} from "@openhockey/shared";
import { invitedPlayersAt, schema as s, seedMetricTemplate, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { loadEventFor } from "./event-access";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { statSettingsOf, talliesOf } from "./stats.controller";
import { DB } from "./tokens";

/** Schreibvorgänge je Konto und Minute auf der Live-Seite (Plan M15, Sicherheit). */
export const LIVE_WRITE_LIMIT = 60;
/** Nach „Beendet“ nimmt der Server Nachgesendetes von der Live-Seite noch so lange an. */
export const LIVE_GRACE_MS = 24 * 3600_000;
/** „Max erfasst gerade auch“: andere Konten, die in diesem Zeitraum geschrieben haben. */
const OTHERS_WINDOW_MS = 2 * 60_000;

type Game = typeof s.games.$inferSelect;
type Ev = typeof s.events.$inferSelect;
type Row = typeof s.gameEvents.$inferSelect;

const statusSchema = z.object({ status: z.enum(["live", "final"]) }).strict();
const sinceSchema = isoDateTime().optional();
const revisionSchema = z.coerce.number().int().min(1).optional();

/**
 * M15 Teil B: Spielereignisse (Live-Erfassung an der Bande, Spielbericht). Plan docs/M15-Plan.md.
 * Schreiben: `game:record` im Team (auch Betreuer). Lesen: wer den Termin sieht. Namen aller Beteiligten nur mit `game:record`,
 * `game:manage` oder `stats:view`; Spieler und Eltern sehen nur die eigene Beteiligung (D4, Standard „nur eigene“; Schalter je Team in Teil C).
 * Die ID eines Ereignisses kommt vom Gerät: dasselbe `PUT` zweimal ergibt eine Zeile. Fremdes, Unbekanntes und Unsichtbares: 404.
 */
@ApiTags("games")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("games")
export class GameEventsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private may(a: ActorContext, action: "game:record" | "game:manage" | "stats:view", teamId: string) {
    return can(a, action, { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  private seesAll(a: ActorContext, teamId: string) {
    return this.may(a, "game:record", teamId) || this.may(a, "game:manage", teamId) || this.may(a, "stats:view", teamId);
  }

  private async game(a: ActorContext, id: string): Promise<{ game: Game; event: Ev }> {
    const [game] = await this.db.select().from(s.games).where(and(eq(s.games.id, id), eq(s.games.clubId, a.clubId)));
    if (!game) throw new NotFoundException();
    const { event, access } = await loadEventFor(this.db, game.eventId, a);
    if (access !== "team") throw new NotFoundException();
    return { game, event };
  }

  private async playersOf(q: Db | Tx, ids: string[]) {
    if (!ids.length) return [];
    return q.select().from(s.gameEventPlayers).where(inArray(s.gameEventPlayers.eventId, ids));
  }

  private view(r: Row, players: { playerId: string; role: string; name?: string }[]) {
    return {
      id: r.id, type: r.type, side: r.side, period: r.period, clockSec: r.clockSec, seq: r.seq, strength: r.strength, emptyNet: r.emptyNet,
      shotKind: r.shotKind, shotResult: r.shotResult, penaltyKind: r.penaltyKind, penaltyMinutes: r.penaltyMinutes, coincidental: r.coincidental,
      opponentNumber: r.opponentNumber, tallyKey: r.tallyKey, source: r.source, revision: r.revision, recordedAt: r.recordedAt,
      deleted: r.deletedAt !== null, players,
    };
  }

  /** Wertekatalog des Vereins (ohne Personendaten). Spielt beim ersten Aufruf die Vorlage Eishockey ein (bestehende Vereine). */
  @Get("metrics")
  async metrics(@Req() req: any) {
    const a = requireActor(req);
    await seedMetricTemplate(this.db, a.clubId);
    // M16: nur Spielwerte; Tests und Körpermaße haben eigene Seiten (sonst wären sie als Statistikspalten wählbar).
    const rows = await this.db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.category, "game")))
      .orderBy(asc(s.metricDefinitions.sort), asc(s.metricDefinitions.key));
    return {
      metrics: rows.map((m) => ({
        id: m.id, key: m.key, name: m.name, short: m.short, unit: m.unit, valueType: m.valueType, better: m.better, category: m.category,
        origin: m.origin, scope: m.scope, positions: m.positions, definition: m.definition, standard: m.templateKey !== null, archived: m.archivedAt !== null,
      })),
    };
  }

  /**
   * Ereignisse eines Spiels. Ohne `since`: alle gültigen (Spielbericht, Start der Live-Seite). Mit `since` (Zeit aus `serverTime`
   * der letzten Antwort): nur Geändertes, auch Gelöschtes, damit ein zweites Gerät nachzieht.
   */
  @Get("games/:id/events")
  async list(@Param("id", uuidPipe()) id: string, @Query("since") sinceRaw: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    const since = parse(sinceSchema, sinceRaw, "since");
    const serverTime = new Date();
    const rows = await this.db.select().from(s.gameEvents).where(and(
      eq(s.gameEvents.gameId, id),
      since ? gt(s.gameEvents.recordedAt, new Date(since)) : isNull(s.gameEvents.deletedAt),
    )).orderBy(asc(s.gameEvents.period), asc(s.gameEvents.seq), asc(s.gameEvents.recordedAt));
    // D4: Spieler und Eltern sehen alle Namen nur, wenn das Team „ganzes Team“ eingestellt hat; sonst die eigene Beteiligung.
    const settings = await statSettingsOf(this.db, game.teamId);
    const all = this.seesAll(a, game.teamId) || settings.playerVisibility === "team";
    const mine = schedulePlayerIds(a, serverTime);
    const parts = await this.playersOf(this.db, rows.map((r) => r.id));
    const visible = parts.filter((p) => all || mine.has(p.playerId));
    const names = visible.length
      ? new Map((await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName })
        .from(s.players).where(inArray(s.players.id, [...new Set(visible.map((p) => p.playerId))]))).map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]))
      : new Map<string, string>();
    const canRecord = this.may(a, "game:record", game.teamId);
    // Hinweis „… erfasst gerade auch“: nur für Erfassende, nur Vornamen der Konten.
    const others = canRecord
      ? (await this.db.selectDistinct({ name: s.users.name }).from(s.gameEvents).innerJoin(s.users, eq(s.users.id, s.gameEvents.recordedBy))
        .where(and(eq(s.gameEvents.gameId, id), ne(s.gameEvents.recordedBy, a.userId), gt(s.gameEvents.recordedAt, new Date(serverTime.getTime() - OTHERS_WINDOW_MS)))))
        .map((u) => u.name.split(" ")[0]!)
      : [];
    // Live-Seite: Knöpfe des Teams (leer = alle) und eigene Knöpfe aus dem Katalog.
    const live = canRecord && !since ? { captured: settings.captured, tallies: talliesOf(await this.catalogRows(a.clubId)) } : undefined;
    return {
      serverTime, canRecord, complete: all, others, live,
      game: { id: game.id, eventId: game.eventId, startsAt: (game.startsAt ?? event.startsAt), home: game.home, status: game.status, periods: game.periods,
        periodMinutes: game.periodMinutes, overtimeMinutes: game.overtimeMinutes, opponent: game.opponent, scoreSource: game.scoreSource,
        score: game.goalsFor === null || game.goalsAgainst === null ? null : { goalsFor: game.goalsFor, goalsAgainst: game.goalsAgainst, overtime: game.overtime } },
      events: rows.map((r) => this.view(r, visible.filter((p) => p.eventId === r.id).map((p) => ({ playerId: p.playerId, role: p.role, name: names.get(p.playerId) })))),
    };
  }

  /**
   * Auswahl für die Erfassung: eingeladene und aufgestellte Spieler mit Nummer, Position und Platz in der Aufstellung.
   * Nur mit `game:record` (sonst wäre der Kader mit Namen über diesen Weg lesbar).
   */
  @Get("games/:id/roster")
  async roster(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    if (!this.may(a, "game:record", game.teamId)) throw new ForbiddenException();
    const invited = await invitedPlayersAt(this.db, { id: event.id, teamId: event.teamId, subgroupId: event.subgroupId, startsAt: event.startsAt });
    const lineup = await this.db.select().from(s.gameLineups).where(eq(s.gameLineups.gameId, id));
    const ids = [...new Set([...invited.map((p) => p.id), ...lineup.map((l) => l.playerId)])];
    if (!ids.length) return { players: [] };
    const [people, teamPos, numbers] = await Promise.all([
      this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, position: s.players.position })
        .from(s.players).where(and(eq(s.players.clubId, a.clubId), inArray(s.players.id, ids))),
      this.db.select({ playerId: s.teamMemberships.playerId, position: s.teamMemberships.position }).from(s.teamMemberships)
        .where(and(eq(s.teamMemberships.teamId, event.teamId), inArray(s.teamMemberships.playerId, ids),
          sql`${s.teamMemberships.validFrom} <= ${event.startsAt}`, sql`(${s.teamMemberships.validTo} is null or ${s.teamMemberships.validTo} > ${event.startsAt})`)),
      this.db.select().from(s.playerNumbers).where(and(eq(s.playerNumbers.teamId, event.teamId), inArray(s.playerNumbers.playerId, ids))),
    ]);
    const pos = new Map(teamPos.filter((r) => r.position).map((r) => [r.playerId, r.position!]));
    const num = new Map(numbers.map((r) => [r.playerId, r.number]));
    const spot = new Map(lineup.map((l) => [l.playerId, l]));
    return {
      players: people.map((p) => {
        const l = spot.get(p.id);
        return {
          id: p.id, name: `${p.firstName} ${p.lastName}`.trim(), number: num.get(p.id) ?? null, position: pos.get(p.id) ?? p.position ?? null,
          line: l?.line ?? null, slot: l?.slot ?? null, dressed: l ? l.dressed : null, goalieOrder: l?.goalieOrder ?? null,
        };
      }).sort((x, y) => (x.number ?? 999) - (y.number ?? 999) || x.name.localeCompare(y.name, "de")),
    };
  }

  private async catalogRows(clubId: string) {
    await seedMetricTemplate(this.db, clubId);
    return this.db.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.clubId, clubId));
  }

  /** Endstand aus Ereignissen neu rechnen (nur wenn er nicht von Hand gesetzt ist). In der Transaktion des Schreibvorgangs. */
  private async rescore(tx: Tx, game: Game) {
    if (game.scoreSource !== "events") return;
    const rows = await tx.select({ type: s.gameEvents.type, side: s.gameEvents.side, period: s.gameEvents.period, shotKind: s.gameEvents.shotKind })
      .from(s.gameEvents).where(and(eq(s.gameEvents.gameId, game.id), isNull(s.gameEvents.deletedAt)));
    const sc = scoreFromEvents(rows, game.periods);
    await tx.update(s.games).set({ goalsFor: sc.goalsFor, goalsAgainst: sc.goalsAgainst, overtime: sc.overtime, updatedAt: new Date() }).where(eq(s.games.id, game.id));
  }

  /** Darf diese Änderung eine vorhandene Zeile überschreiben? Gleiche Zeile nur im selben Spiel, nie nach dem Löschen. */
  private assertOwnRow(a: ActorContext, existing: Row, gameId: string, revision: number | undefined) {
    if (existing.clubId !== a.clubId || existing.gameId !== gameId) throw new ConflictException("Diese Kennung ist schon vergeben.");
    if (existing.deletedAt) throw new ConflictException({ message: "Dieses Ereignis wurde im Spielbericht gelöscht.", code: "deleted" });
    // Mit Stand: nur wenn niemand dazwischen geändert hat. Ohne Stand (Nachsenden vom Gerät, das die Antwort nie bekam): nur das
    // erfassende Konto und nur die erste Fassung. Ist die Zeile schon korrigiert (auch vom selben Konto, z. B. im Spielbericht am
    // Rechner), darf ein altes Handy sie nicht mit seinem Stand überschreiben oder löschen.
    if (revision !== undefined ? revision !== existing.revision : existing.recordedBy !== a.userId || existing.revision !== 1) {
      throw new ConflictException({ message: "Inzwischen hat jemand dieses Ereignis geändert. Bitte neu laden.", code: "changed", revision: existing.revision });
    }
  }

  /** Gleicher Inhalt vom selben Konto wie die letzte gespeicherte Fassung? (Wiederholung einer Korrektur, deren Antwort fehlte.) */
  private async isRepeat(tx: Tx, a: ActorContext, existing: Row, gameId: string, values: Record<string, unknown>, input: GameEventInput) {
    // Nur dieselbe Zeile im selben Spiel und Verein (sonst entscheidet assertOwnRow: nie umhängen).
    if (existing.clubId !== a.clubId || existing.gameId !== gameId || existing.recordedBy !== a.userId || existing.deletedAt) return false;
    const keys = ["type", "side", "period", "clockSec", "seq", "strength", "emptyNet", "shotKind", "shotResult", "penaltyKind", "coincidental", "opponentNumber", "tallyKey", "source"] as const;
    if (keys.some((k) => (existing as Record<string, unknown>)[k] !== values[k])) return false;
    const stored = await tx.select({ playerId: s.gameEventPlayers.playerId, role: s.gameEventPlayers.role }).from(s.gameEventPlayers).where(eq(s.gameEventPlayers.eventId, existing.id));
    const key = (p: { playerId: string; role: string }) => `${p.playerId}:${p.role}`;
    const want = input.players.map(key).sort();
    return stored.length === want.length && stored.map(key).sort().every((k, i) => k === want[i]);
  }

  private assertOpen(game: Game, source: "live" | "report") {
    if (game.status === "cancelled") throw new ConflictException("Das Spiel ist ausgefallen.");
    if (source === "live" && game.status === "final" && game.finishedAt && Date.now() - game.finishedAt.getTime() > LIVE_GRACE_MS) {
      throw new ConflictException({ message: "Das Spiel ist beendet. Bitte im Spielbericht nachtragen.", code: "closed" });
    }
  }

  @Put("games/:gid/events/:id")
  @UseGuards(ThrottlerGuard)
  async put(@Param("gid", uuidPipe()) gid: string, @Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, gid);
    if (!this.may(a, "game:record", game.teamId)) throw new ForbiddenException();
    const input = parse(gameEventSchema, body);
    const problem = gameEventProblem(input, game.periods) ?? (input.shotKind === "shootout" ? null : gameClockProblem(input.clockSec, input.period, game));
    if (problem) throw invalidInput(problem);
    this.assertOpen(game, input.source);
    await this.assertPlayers(game, event, input);
    if (input.tallyKey) await this.assertTally(a.clubId, input.tallyKey);
    return writeWithAudit(this.db, a, "game:record", { op: "game_event", gameId: gid, eventId: id, type: input.type, side: input.side }, async (tx) => {
      // Sperre auf das Spiel: Endstand und Grenze je Spiel bleiben bei gleichzeitigen Geräten stimmig.
      const [locked] = await tx.select().from(s.games).where(eq(s.games.id, gid)).for("update");
      const [existing] = await tx.select().from(s.gameEvents).where(eq(s.gameEvents.id, id));
      const values = {
        type: input.type, side: input.side, period: input.period, clockSec: input.clockSec, seq: input.seq, strength: input.strength,
        emptyNet: input.emptyNet, shotKind: input.shotKind, shotResult: input.type === "goal" ? "goal" : input.shotResult,
        penaltyKind: input.penaltyKind, penaltyMinutes: penaltyMinutesOf(input.penaltyKind), coincidental: input.coincidental,
        opponentNumber: input.opponentNumber, tallyKey: input.tallyKey, source: input.source, recordedBy: a.userId, recordedAt: new Date(),
      };
      let revision = 1;
      if (existing) {
        // Dasselbe noch einmal (Antwort unterwegs verloren, Warteschlange sendet nach): nichts tun, kein Konflikt.
        // Mit Stand: die Korrektur auf genau diesen Stand. Ohne Stand: der gleiche Inhalt, den die Zeile schon hat.
        if ((input.revision === undefined || input.revision + 1 === existing.revision) && await this.isRepeat(tx, a, existing, gid, values, input)) {
          return { id, revision: existing.revision, created: false };
        }
        this.assertOwnRow(a, existing, gid, input.revision);
        revision = existing.revision + 1;
        await tx.update(s.gameEvents).set({ ...values, revision }).where(eq(s.gameEvents.id, id));
        await tx.delete(s.gameEventPlayers).where(eq(s.gameEventPlayers.eventId, id));
      } else {
        const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.gameEvents).where(eq(s.gameEvents.gameId, gid)) as [{ n: number }];
        if (n >= GAME_EVENTS_MAX) throw new ConflictException("Zu viele Ereignisse für ein Spiel.");
        await tx.insert(s.gameEvents).values({ id, clubId: a.clubId, gameId: gid, ...values, revision });
      }
      if (input.players.length) {
        await tx.insert(s.gameEventPlayers).values(input.players.map((p) => ({ eventId: id, clubId: a.clubId, playerId: p.playerId, role: p.role })));
      }
      await this.rescore(tx, locked!);
      return { id, revision, created: !existing };
    });
  }

  /** Löschen = Markieren: ein altes Handy kann ein im Bericht gelöschtes Tor nicht wieder einspielen. */
  @Delete("games/:gid/events/:id")
  @HttpCode(204)
  @UseGuards(ThrottlerGuard)
  async remove(@Param("gid", uuidPipe()) gid: string, @Param("id", uuidPipe()) id: string, @Query("revision") revRaw: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const { game } = await this.game(a, gid);
    if (!this.may(a, "game:record", game.teamId)) throw new ForbiddenException();
    const revision = parse(revisionSchema, revRaw, "revision");
    if (game.status === "cancelled") throw new ConflictException("Das Spiel ist ausgefallen.");
    await writeWithAudit(this.db, a, "game:record", { op: "game_event_delete", gameId: gid, eventId: id }, async (tx) => {
      const [locked] = await tx.select().from(s.games).where(eq(s.games.id, gid)).for("update");
      const [existing] = await tx.select().from(s.gameEvents).where(eq(s.gameEvents.id, id));
      if (!existing || existing.clubId !== a.clubId || existing.gameId !== gid) throw new NotFoundException();
      if (existing.deletedAt) return; // schon gelöscht: nichts zu tun (Nachsenden)
      this.assertOwnRow(a, existing, gid, revision);
      await tx.update(s.gameEvents).set({ deletedAt: new Date(), recordedAt: new Date(), recordedBy: a.userId, revision: existing.revision + 1 }).where(eq(s.gameEvents.id, id));
      await this.rescore(tx, locked!);
    });
  }

  /** Spiel starten oder beenden (Live-Seite). `game:record` reicht, alles andere am Spiel bleibt bei `game:manage`. */
  @Post("games/:id/status")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  async status(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { game, event } = await this.game(a, id);
    if (!this.may(a, "game:record", game.teamId)) throw new ForbiddenException();
    const { status } = parse(statusSchema, body);
    if (game.status === "cancelled") throw new ConflictException("Das Spiel ist ausgefallen.");
    const start = game.startsAt ?? event.startsAt;
    if (status === "final" && start.getTime() > Date.now()) throw invalidInput("Ein Spiel in der Zukunft kann nicht beendet sein.");
    return writeWithAudit(this.db, a, "game:record", { op: "game_status", gameId: id, status }, async (tx) => {
      const [locked] = await tx.select().from(s.games).where(eq(s.games.id, id)).for("update");
      if (status === "final" && (locked!.goalsFor === null || locked!.goalsAgainst === null)) {
        // Ohne Tore steht es 0:0; das ist ein gültiger Endstand, sobald das Spiel beendet wird.
        await this.rescore(tx, locked!);
      }
      const [g] = await tx.update(s.games).set({
        status, finishedAt: status === "final" ? (locked!.finishedAt ?? new Date()) : null, updatedAt: new Date(),
      }).where(eq(s.games.id, id)).returning();
      return { status: g!.status, score: g!.goalsFor === null ? null : { goalsFor: g!.goalsFor, goalsAgainst: g!.goalsAgainst, overtime: g!.overtime } };
    });
  }

  /** Beteiligte müssen zum Termin eingeladen sein (M14) oder in der Aufstellung stehen. */
  private async assertPlayers(game: Game, event: Ev, input: GameEventInput) {
    const ids = [...new Set(input.players.map((p) => p.playerId))];
    if (!ids.length) return;
    const invited = new Set((await invitedPlayersAt(this.db, { id: event.id, teamId: event.teamId, subgroupId: event.subgroupId, startsAt: event.startsAt })).map((p) => p.id));
    const lineup = new Set((await this.db.select({ id: s.gameLineups.playerId }).from(s.gameLineups).where(eq(s.gameLineups.gameId, game.id))).map((r) => r.id));
    if (ids.some((p) => !invited.has(p) && !lineup.has(p))) throw invalidInput("Nur Athleten, die zum Spiel eingeladen oder aufgestellt sind");
  }

  /** Eigener Knopf: nur ein Eintrag des eigenen Vereins, der genau diesen Knopf zählt. */
  private async assertTally(clubId: string, tallyKey: string) {
    await seedMetricTemplate(this.db, clubId);
    const rows = await this.db.select({ definition: s.metricDefinitions.definition }).from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, clubId), isNull(s.metricDefinitions.archivedAt)));
    const ok = rows.some((r) => { const d = r.definition as { kind?: string; type?: string; tallyKey?: string }; return d.kind === "event_count" && d.type === "tally" && d.tallyKey === tallyKey; });
    if (!ok) throw invalidInput("Unbekannter eigener Wert");
  }
}

/** Für Auskunft (Art. 15): Spielereignisse, an denen der Spieler beteiligt war (ohne andere Namen). */
export async function gameEventsOfPlayer(db: Db | Tx, playerId: string) {
  return db.select({
    date: s.events.startsAt, opponent: s.games.opponent, type: s.gameEvents.type, side: s.gameEvents.side, period: s.gameEvents.period,
    role: s.gameEventPlayers.role, penaltyMinutes: s.gameEvents.penaltyMinutes,
  }).from(s.gameEventPlayers)
    .innerJoin(s.gameEvents, eq(s.gameEvents.id, s.gameEventPlayers.eventId))
    .innerJoin(s.games, eq(s.games.id, s.gameEvents.gameId))
    .innerJoin(s.events, eq(s.events.id, s.games.eventId))
    .where(and(eq(s.gameEventPlayers.playerId, playerId), isNull(s.gameEvents.deletedAt)))
    .orderBy(asc(s.events.startsAt), asc(s.gameEvents.period), asc(s.gameEvents.seq));
}

/** Für Auskunft: Messwerte des Spielers mit Katalogname. */
export async function measurementsOfPlayer(db: Db | Tx, playerId: string) {
  // M16: mit Bereich (Spiel, Test, Körpermaß), Testtag und Versuch.
  return db.select({
    metric: s.metricDefinitions.name, category: s.metricDefinitions.category, unit: s.metricDefinitions.unit, value: s.measurements.value,
    measuredAt: s.measurements.measuredAt, source: s.measurements.source, testDay: s.testDays.name, attempt: s.measurements.attempt,
  })
    .from(s.measurements).innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId))
    .leftJoin(s.testDays, eq(s.testDays.id, s.measurements.testDayId))
    .where(eq(s.measurements.playerId, playerId)).orderBy(asc(s.measurements.measuredAt));
}
