import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Put, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, gte, isNull, lte, or } from "drizzle-orm";
import { availabilitySchema, can, localDate, type ActorContext, type Resource } from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { parse, requireActor } from "./http";
import { DB } from "./tokens";

/**
 * Ausfallmeldung: nur "nicht verfügbar bis ca. Datum". Kein Freitext, keine Art, keine Diagnose.
 * Sichtbar für Trainerstab, Admin, Kader und die Eltern des eigenen Kindes (can_view_injury_notice).
 */
@ApiTags("availability")
@Controller()
@UseGuards(AuthGuard)
export class AvailabilityController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async playerResource(playerId: string, a: ActorContext): Promise<Resource> {
    const [p] = await this.db.select({ clubId: s.players.clubId }).from(s.players).where(eq(s.players.id, playerId));
    if (!p || p.clubId !== a.clubId) throw new NotFoundException();
    const teamIds = await playerTeamIdsAt(this.db, playerId, new Date());
    return { type: "player", clubId: p.clubId, playerId, teamIds };
  }

  @Get("players/:id/availability")
  async get(@Param("id", new ParseUUIDPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const res = await this.playerResource(id, a);
    if (!can(a, "availability:view", res, new Date())) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const [n] = await this.db.select().from(s.availabilityNotices)
      .where(and(eq(s.availabilityNotices.playerId, id), isNull(s.availabilityNotices.clearedAt), gte(s.availabilityNotices.untilDate, localDate(new Date(), tz))));
    return { until: n?.untilDate ?? null };
  }

  @Put("players/:id/availability")
  async set(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { until } = parse(availabilitySchema, body);
    const res = await this.playerResource(id, a);
    const now = new Date();
    if (!can(a, "availability:view", res, now) && !can(a, "availability:create", res, now)) throw new NotFoundException();
    if (!can(a, "availability:create", res, now)) throw new ForbiddenException();
    const tz = await clubTimezone(this.db, a.clubId);
    const today = localDate(now, tz);
    const limit = localDate(new Date(now.getTime() + 366 * 86400_000), tz);
    if (until < today) throw new BadRequestException("Datum liegt in der Vergangenheit");
    if (until > limit) throw new BadRequestException("Datum liegt mehr als ein Jahr in der Zukunft");
    await writeWithAudit(this.db, a, "availability:create", { playerId: id, until }, async (tx) => {
      // Neue Meldung ersetzt die alte: nur eine aktive je Spieler.
      await tx.update(s.availabilityNotices).set({ clearedAt: now })
        .where(and(eq(s.availabilityNotices.playerId, id), isNull(s.availabilityNotices.clearedAt)));
      await tx.insert(s.availabilityNotices).values({ playerId: id, untilDate: until, createdBy: a.userId });
    });
    return { until };
  }

  @Delete("players/:id/availability")
  async clear(@Param("id", new ParseUUIDPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const res = await this.playerResource(id, a);
    const now = new Date();
    if (!can(a, "availability:view", res, now) && !can(a, "availability:create", res, now)) throw new NotFoundException();
    if (!can(a, "availability:create", res, now)) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "availability:create", { playerId: id, cleared: true }, async (tx) => {
      await tx.update(s.availabilityNotices).set({ clearedAt: now })
        .where(and(eq(s.availabilityNotices.playerId, id), isNull(s.availabilityNotices.clearedAt)));
    });
    return { until: null };
  }

  /** Wer im Team aktuell ausfällt. Je Spieler gilt dieselbe Sichtregel wie bei GET /players/:id/availability. */
  @Get("teams/:id/availability")
  async team(@Param("id", new ParseUUIDPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const [team] = await this.db.select().from(s.teams).where(eq(s.teams.id, teamId));
    if (!team || team.clubId !== a.clubId) throw new NotFoundException();
    const now = new Date();
    if (!can(a, "event:view", { type: "event", clubId: a.clubId, teamId }, now)) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const rows = await this.db
      .select({ playerId: s.availabilityNotices.playerId, until: s.availabilityNotices.untilDate, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.availabilityNotices)
      .innerJoin(s.players, eq(s.players.id, s.availabilityNotices.playerId))
      .innerJoin(s.teamMemberships, eq(s.teamMemberships.playerId, s.players.id))
      .where(and(
        eq(s.teamMemberships.teamId, teamId), lte(s.teamMemberships.validFrom, now),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)),
        isNull(s.availabilityNotices.clearedAt), gte(s.availabilityNotices.untilDate, localDate(now, tz)),
      ));
    return rows.filter((r) => can(a, "availability:view", { type: "player", clubId: a.clubId, playerId: r.playerId, teamIds: [teamId] }, now));
  }
}
