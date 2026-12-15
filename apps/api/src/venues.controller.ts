import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, isNull, lt } from "drizzle-orm";
import { can, OCCUPANCY_MAX_DAYS, venueSchema, venueUpdateSchema, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, pgCode, requireActor, uuidPipe } from "./http";
import { DB } from "./tokens";

/** Belegung aller Teams sehen Trainerstab (irgendein Team), Admin und Kaderverantwortliche; Eltern und Spieler nicht. */
export const seesOccupancy = (a: ActorContext) => a.clubRoles.length > 0 || a.staff.length > 0;

const OCCUPANCY_LIMIT = 500;

/**
 * M10 Teil D: Hallen und Eisflächen als Ressource. Pflege nur Admin (`venue:manage`), Namen sieht jede Person im Verein
 * (für Terminformular und Kalenderfilter), die Belegung über alle Teams nur der Stab.
 */
@ApiTags("venues")
@Controller()
@UseGuards(AuthGuard)
export class VenuesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async venue(a: ActorContext, id: string) {
    const [v] = await this.db.select().from(s.venues).where(and(eq(s.venues.id, id), eq(s.venues.clubId, a.clubId)));
    if (!v) throw new NotFoundException();
    return v;
  }

  private manage(a: ActorContext) {
    if (!can(a, "venue:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
  }

  @Get("venues")
  async list(@Query("archived") archived: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const canManage = can(a, "venue:manage", { type: "club", clubId: a.clubId }, new Date());
    const withArchived = archived === "1" && canManage;
    const rows = await this.db.select().from(s.venues)
      .where(and(eq(s.venues.clubId, a.clubId), withArchived ? undefined : isNull(s.venues.archivedAt)))
      .orderBy(asc(s.venues.name));
    return {
      canManage, seesOccupancy: seesOccupancy(a),
      venues: rows.map((v) => ({ id: v.id, name: v.name, kind: v.kind, address: v.address, archived: v.archivedAt !== null })),
    };
  }

  @Post("venues")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const v = parse(venueSchema, body);
    try {
      return await writeWithAudit(this.db, a, "venue:manage", { op: "create", name: v.name }, async (tx) => {
        const [row] = await tx.insert(s.venues).values({ clubId: a.clubId, name: v.name, kind: v.kind, address: v.address ?? null }).returning();
        return row!;
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Eine Halle mit diesem Namen gibt es schon");
      throw e;
    }
  }

  @Patch("venues/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    await this.venue(a, id);
    this.manage(a);
    const v = parse(venueUpdateSchema, body);
    const set = {
      ...(v.name !== undefined ? { name: v.name } : {}),
      ...(v.kind !== undefined ? { kind: v.kind } : {}),
      ...(v.address !== undefined ? { address: v.address } : {}),
      ...(v.archived !== undefined ? { archivedAt: v.archived ? new Date() : null } : {}),
    };
    try {
      return await writeWithAudit(this.db, a, "venue:manage", { op: "update", venueId: id, fields: Object.keys(set) }, async (tx) => {
        const [row] = await tx.update(s.venues).set(set).where(eq(s.venues.id, id)).returning();
        return row!;
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Eine Halle mit diesem Namen gibt es schon");
      throw e;
    }
  }

  /** Geplante Termine aller Teams in dieser Halle (Team, Art, Zeit; keine Teilnehmer). Höchstens 45 Tage, 500 Termine. */
  @Get("venues/:id/occupancy")
  async occupancy(@Param("id", uuidPipe()) id: string, @Query("from") from: string, @Query("to") to: string, @Req() req: any) {
    const a = requireActor(req);
    const venue = await this.venue(a, id);
    if (!seesOccupancy(a)) throw new ForbiddenException();
    const start = new Date(from), end = new Date(to);
    if (!from || !to || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new BadRequestException("Zeitraum ungültig");
    if (end.getTime() - start.getTime() > OCCUPANCY_MAX_DAYS * 86400_000) throw new BadRequestException(`Zeitraum höchstens ${OCCUPANCY_MAX_DAYS} Tage`);
    const rows = await this.db
      .select({ id: s.events.id, teamId: s.events.teamId, teamName: s.teams.name, type: s.events.type, startsAt: s.events.startsAt, endsAt: s.events.endsAt })
      .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(and(eq(s.events.venueId, id), eq(s.teams.clubId, a.clubId), eq(s.events.status, "planned"), gt(s.events.endsAt, start), lt(s.events.startsAt, end)))
      .orderBy(asc(s.events.startsAt)).limit(OCCUPANCY_LIMIT + 1);
    return { venue: { id: venue.id, name: venue.name, kind: venue.kind }, truncated: rows.length > OCCUPANCY_LIMIT, events: rows.slice(0, OCCUPANCY_LIMIT) };
  }
}
