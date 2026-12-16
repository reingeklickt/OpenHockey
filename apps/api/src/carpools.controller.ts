import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException,
  Param, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray, sql } from "drizzle-orm";
import { can, carpoolSchema, visiblePlayerIds, type ActorContext, type Resource } from "@openhockey/shared";
import { enqueueUserNotices, isInvited, playerRecipients, schema as s, selfNameOf, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { clubTimezone, loadEventFor, noticeBase, noticeWorthy } from "./event-access";
import { invalidInput, isUuid, parse, requireActor, uuidPipe } from "./http";
import { CONFIG, DB } from "./tokens";

/**
 * Fahrgemeinschaften pro Termin. Sichtbar für alle, die den Termin sehen: Fahrer, Abfahrtsort, Zeit, freie Plätze.
 * Namen der Mitfahrer sehen nur der Fahrer, Trainerstab, Admin und Kader. Eltern sehen die eigenen Kinder.
 */
@ApiTags("carpools")
@Controller()
@UseGuards(AuthGuard)
export class CarpoolsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  /**
   * M5: Eltern (und Spieler mit Login) der betroffenen Kinder, je Konto mit den Vornamen seiner Kinder. Ohne die handelnde Person:
   * wer selbst austrägt, weiß Bescheid. Gleiche Empfängerregeln wie bei Terminmails (`playerRecipients`).
   */
  private async riderNotices(tx: Tx, clubId: string, riders: { playerId: string }[], exceptUserId: string, now: Date, base: Record<string, unknown>) {
    const byUser = new Map<string, string[]>();
    const selfName = new Map<string, string>();
    for (const r of riders) {
      const rec = await playerRecipients(tx, r.playerId, clubId, now);
      if (rec.some((x) => x.userId === exceptUserId)) continue; // die Familie selbst hat gehandelt
      for (const x of rec) {
        byUser.set(x.userId, [...(byUser.get(x.userId) ?? []), ...x.children]);
        const me = selfNameOf(x);
        if (me) selfName.set(x.userId, me);
      }
    }
    return [...byUser].map(([userId, children]) => ({ userId, payload: { ...base, children, selfName: selfName.get(userId) } }));
  }

  private eventRes(event: { startsAt: Date }, team: { clubId: string; id: string }): Resource {
    return { type: "event", clubId: team.clubId, teamId: team.id, startsAt: event.startsAt };
  }

  private async loadCarpool(id: string, a: ActorContext) {
    const [row] = await this.db.select({ pool: s.carpools, event: s.events, team: s.teams }).from(s.carpools)
      .innerJoin(s.events, eq(s.events.id, s.carpools.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(eq(s.carpools.id, id));
    if (!row || row.team.clubId !== a.clubId) throw new NotFoundException();
    // M14 (D1): gleiche Sicht wie der Termin (über Kind/eigenen Spieler nur, wenn eingeladen).
    await loadEventFor(this.db, row.event.id, a);
    return row;
  }

  @Get("events/:id/carpools")
  async list(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    const now = new Date();
    const pools = await this.db.select({ pool: s.carpools, driverName: s.users.name }).from(s.carpools)
      .innerJoin(s.users, eq(s.users.id, s.carpools.driverUserId)).where(eq(s.carpools.eventId, id)).orderBy(s.carpools.departsAt);
    const riders = pools.length
      ? await this.db.select({ carpoolId: s.carpoolRiders.carpoolId, playerId: s.carpoolRiders.playerId, firstName: s.players.firstName })
        .from(s.carpoolRiders).innerJoin(s.players, eq(s.players.id, s.carpoolRiders.playerId))
        .where(inArray(s.carpoolRiders.carpoolId, pools.map((p) => p.pool.id)))
      : [];
    const mine = visiblePlayerIds(a, now);
    const staffView = can(a, "carpool:view_riders", this.eventRes(event, team), now);
    return {
      canOffer: can(a, "carpool:offer", this.eventRes(event, team), now),
      carpools: pools.map(({ pool, driverName }) => {
        const r = riders.filter((x) => x.carpoolId === pool.id);
        const isDriver = pool.driverUserId === a.userId;
        const seeAll = isDriver || staffView;
        return {
          id: pool.id, driverName, isDriver, seats: pool.seats, free: Math.max(0, pool.seats - r.length),
          departurePlace: pool.departurePlace, departsAt: pool.departsAt, note: pool.note,
          // Fremde Kinder bleiben unsichtbar, nur die Zahl der belegten Plätze ist offen.
          riders: r.filter((x) => seeAll || mine.has(x.playerId)).map((x) => ({ playerId: x.playerId, firstName: x.firstName })),
        };
      }),
    };
  }

  @Post("events/:id/carpools")
  async offer(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    if (!can(a, "carpool:offer", this.eventRes(event, team), new Date())) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < new Date()) throw new ConflictException("Termin liegt in der Vergangenheit");
    const input = parse(carpoolSchema, body);
    if (input.departsAt >= event.startsAt) throw new BadRequestException("Abfahrt muss vor dem Beginn des Termins liegen");
    return writeWithAudit(this.db, a, "carpool:offer", { eventId: id, op: "offer", seats: input.seats }, async (tx) => {
      const [c] = await tx.insert(s.carpools).values({
        eventId: id, driverUserId: a.userId, seats: input.seats, departurePlace: input.departurePlace, departsAt: input.departsAt, note: input.note ?? null,
      }).returning();
      return c!;
    });
  }

  @Delete("carpools/:id")
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { pool, event, team } = await this.loadCarpool(id, a);
    const now = new Date();
    const staff = can(a, "helper:manage", this.eventRes(event, team), now);
    if (pool.driverUserId !== a.userId && !staff) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "carpool:offer", { eventId: event.id, op: "delete", carpoolId: id }, async (tx) => {
      await tx.execute(sql`select 1 from carpools where id = ${id} for update`);
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.carpoolRiders).where(eq(s.carpoolRiders.carpoolId, id));
      // Fahrer löscht keine Fahrt mit Mitfahrern: die Eltern wüssten nichts von der Absage. Trainerstab darf.
      if (n!.n > 0 && !staff) throw new ConflictException("Es sind noch Kinder eingetragen. Bitte zuerst austragen lassen oder den Trainerstab fragen.");
      const riders = await tx.select({ playerId: s.carpoolRiders.playerId }).from(s.carpoolRiders).where(eq(s.carpoolRiders.carpoolId, id));
      await tx.delete(s.carpools).where(eq(s.carpools.id, id));
      if (!noticeWorthy(event, now)) return;
      // M5: Die Eltern der Mitfahrer und die fahrende Person (wenn der Trainerstab löscht) erfahren es.
      const base = { ...noticeBase(event, team, await clubTimezone(tx, team.clubId)), departurePlace: pool.departurePlace, departsAt: pool.departsAt.toISOString() };
      const push = { pushEnabled: pushEnabled(this.cfg) };
      // Fährt das eigene Kind mit, bekommt die fahrende Person trotzdem nur eine Nachricht (die als Fahrer).
      const items = (await this.riderNotices(tx, team.clubId, riders, a.userId, now, base)).filter((i) => i.userId !== pool.driverUserId);
      if (pool.driverUserId !== a.userId) items.push({ userId: pool.driverUserId, payload: { ...base, forDriver: true } as any });
      await enqueueUserNotices(tx, team.clubId, "carpool_deleted", items, push);
    });
    return { deleted: true };
  }

  private async riderResource(a: ActorContext, playerId: string, event: { id: string; subgroupId: string | null; startsAt: Date }, team: { clubId: string; id: string }): Promise<Resource> {
    if (!isUuid(playerId)) throw invalidInput("Ungültige ID");
    const [p] = await this.db.select({ clubId: s.players.clubId }).from(s.players).where(eq(s.players.id, playerId));
    if (!p || p.clubId !== a.clubId) throw new NotFoundException();
    // M14: mitfahren nur, wer zum Termin eingeladen ist (Teilgruppe, Nominierung); gleiche Regel wie Zusagen.
    const invited = await isInvited(this.db, { id: event.id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt }, playerId);
    return { type: "rsvp", clubId: team.clubId, teamId: team.id, playerId, startsAt: event.startsAt, playerTeamIdsAtStart: invited ? [team.id] : [] };
  }

  @Put("carpools/:id/riders")
  async join(@Param("id", uuidPipe()) id: string, @Query("player") playerId: string, @Req() req: any) {
    const a = requireActor(req);
    const { pool, event, team } = await this.loadCarpool(id, a);
    const res = await this.riderResource(a, playerId, event, team);
    if (!can(a, "carpool:join", res, new Date())) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < new Date()) throw new ConflictException("Termin liegt in der Vergangenheit");
    await writeWithAudit(this.db, a, "carpool:join", { carpoolId: id, eventId: event.id, playerId, op: "join" }, async (tx) => {
      // Den Termin sperren (nicht nur die Fahrt): sonst könnten zwei Eltern dasselbe Kind gleichzeitig in zwei Fahrten setzen.
      await tx.execute(sql`select 1 from events where id = ${event.id} for update`);
      const rows = await tx.select({ carpoolId: s.carpoolRiders.carpoolId, playerId: s.carpoolRiders.playerId }).from(s.carpoolRiders)
        .innerJoin(s.carpools, eq(s.carpools.id, s.carpoolRiders.carpoolId)).where(eq(s.carpools.eventId, event.id));
      const mineAlready = rows.find((r) => r.playerId === playerId);
      if (mineAlready?.carpoolId === id) return; // idempotent
      if (mineAlready) throw new ConflictException("Das Kind fährt schon in einer anderen Fahrgemeinschaft mit");
      if (rows.filter((r) => r.carpoolId === id).length >= pool.seats) throw new ConflictException("Kein Platz mehr frei");
      await tx.insert(s.carpoolRiders).values({ carpoolId: id, playerId, requestedBy: a.userId });
    });
    return { carpoolId: id, playerId, joined: true };
  }

  @Delete("carpools/:id/riders")
  async leave(@Param("id", uuidPipe()) id: string, @Query("player") playerId: string, @Req() req: any) {
    const a = requireActor(req);
    const { pool, event, team } = await this.loadCarpool(id, a);
    const res = await this.riderResource(a, playerId, event, team);
    const now = new Date();
    // Austragen: wer für das Kind zusagen darf, der Fahrer der Fahrt oder der Trainerstab.
    if (!can(a, "carpool:join", res, now) && pool.driverUserId !== a.userId) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "carpool:join", { carpoolId: id, eventId: event.id, playerId, op: "leave" }, async (tx) => {
      const gone = await tx.delete(s.carpoolRiders).where(and(eq(s.carpoolRiders.carpoolId, id), eq(s.carpoolRiders.playerId, playerId))).returning();
      if (gone.length === 0 || !noticeWorthy(event, now)) return;
      // M5: Fahrer oder Trainerstab trägt ein Kind aus: die Familie erfährt es (trägt sie selbst aus, nicht).
      const base = { ...noticeBase(event, team, await clubTimezone(tx, team.clubId)), departurePlace: pool.departurePlace, departsAt: pool.departsAt.toISOString() };
      await enqueueUserNotices(tx, team.clubId, "carpool_rider_removed", await this.riderNotices(tx, team.clubId, [{ playerId }], a.userId, now, base),
        { pushEnabled: pushEnabled(this.cfg) });
    });
    return { carpoolId: id, playerId, joined: false };
  }
}
