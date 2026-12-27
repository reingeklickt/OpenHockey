import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, isNull, lt } from "drizzle-orm";
import { can, localDate, teamsWithAction, iceSlotSchema, OCCUPANCY_MAX_DAYS, venueSchema, venueUpdateSchema, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { assertPartnerLink } from "./partners.controller";
import { DB } from "./tokens";
import { clubTimezone } from "./event-access";
import { RequiresModule } from "./module-key";

/**
 * Belegung aller Teams sieht, wer in irgendeinem Team Termine anlegen darf (Trainerstab, Admin, Gruppen mit `event:create`),
 * dazu Kaderverantwortliche (Vereinsrolle). Eltern und Spieler nicht. M11: über `teamsWithAction` statt direkt am Trainerstab.
 */
export const seesOccupancy = (a: ActorContext) => {
  const t = teamsWithAction(a, "event:create");
  return a.clubRoles.length > 0 || t === "all" || t.size > 0;
};

const OCCUPANCY_LIMIT = 500;

/**
 * M10 Teil D: Hallen und Eisflächen als Ressource. Pflege nur Admin (`venue:manage`), Namen sieht jede Person im Verein
 * (für Terminformular und Kalenderfilter), die Belegung über alle Teams nur der Stab.
 */
@ApiTags("venues")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("venues")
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
      venues: rows.map((v) => ({ id: v.id, name: v.name, kind: v.kind, address: v.address, archived: v.archivedAt !== null,
        ...(canManage && a.modules.has("partners") ? { partnerId: v.partnerId } : {}) })),
    };
  }

  @Post("venues")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const v = parse(venueSchema, body);
    await assertPartnerLink(this.db, a, v.partnerId);
    try {
      return await writeWithAudit(this.db, a, "venue:manage", { op: "create", name: v.name }, async (tx) => {
        const [row] = await tx.insert(s.venues).values({ clubId: a.clubId, name: v.name, kind: v.kind, address: v.address ?? null, partnerId: v.partnerId ?? null }).returning();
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
    await assertPartnerLink(this.db, a, v.partnerId);
    const set = {
      ...(v.name !== undefined ? { name: v.name } : {}),
      ...(v.kind !== undefined ? { kind: v.kind } : {}),
      ...(v.address !== undefined ? { address: v.address } : {}),
      ...(v.partnerId !== undefined ? { partnerId: v.partnerId } : {}),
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

  // ---------- Teil E: Eiszeit-Kontingente ----------

  /** Blöcke einer Halle mit Teamname. Sehen der Stab, Admins und Kaderverantwortliche (wie die Belegung). */
  @Get("venues/:id/slots")
  async slots(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    await this.venue(a, id);
    if (!seesOccupancy(a)) throw new ForbiddenException();
    return { slots: await iceSlotsOf(this.db, { venueId: id }) };
  }

  /**
   * Vereinfachung 21.12. (U3): Eiszeiten eines Teams als Schnellauswahl im Terminformular. Sieht, wer für das Team Termine anlegen darf;
   * nur Blöcke, die heute oder später noch gelten, ohne archivierte Hallen (dort lässt sich kein Termin anlegen).
   */
  @Get("teams/:id/ice-slots")
  async teamSlots(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.slotTeam(a, teamId);
    if (!can(a, "event:create", { type: "event", clubId: a.clubId, teamId }, new Date())) throw new ForbiddenException();
    const today = localDate(new Date(), await clubTimezone(this.db, a.clubId));
    return { slots: (await iceSlotsOf(this.db, { teamId, activeVenues: true })).filter((x) => !x.validTo || x.validTo >= today) };
  }

  private async slotTeam(a: ActorContext, teamId: string) {
    const [t] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!t) throw invalidInput("Team unbekannt");
  }

  @Post("venues/:id/slots")
  async addSlot(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    await this.venue(a, id);
    this.manage(a);
    const v = parse(iceSlotSchema, body);
    await this.slotTeam(a, v.teamId);
    return writeWithAudit(this.db, a, "venue:manage", { op: "slot:add", venueId: id, teamId: v.teamId, weekday: v.weekday }, async (tx) =>
      (await tx.insert(s.iceSlots).values({ venueId: id, ...v, validTo: v.validTo ?? null, note: v.note ?? null }).returning())[0]!);
  }

  @Put("venues/:id/slots/:slotId")
  async updateSlot(@Param("id", uuidPipe()) id: string, @Param("slotId", uuidPipe()) slotId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    await this.venue(a, id);
    this.manage(a);
    const v = parse(iceSlotSchema, body);
    await this.slotTeam(a, v.teamId);
    return writeWithAudit(this.db, a, "venue:manage", { op: "slot:update", venueId: id, slotId }, async (tx) => {
      const [row] = await tx.update(s.iceSlots).set({ ...v, validTo: v.validTo ?? null, note: v.note ?? null })
        .where(and(eq(s.iceSlots.id, slotId), eq(s.iceSlots.venueId, id))).returning();
      if (!row) throw new NotFoundException();
      return row;
    });
  }

  @Delete("venues/:id/slots/:slotId")
  async removeSlot(@Param("id", uuidPipe()) id: string, @Param("slotId", uuidPipe()) slotId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.venue(a, id);
    this.manage(a);
    return writeWithAudit(this.db, a, "venue:manage", { op: "slot:remove", venueId: id, slotId }, async (tx) => {
      const rows = await tx.delete(s.iceSlots).where(and(eq(s.iceSlots.id, slotId), eq(s.iceSlots.venueId, id))).returning({ id: s.iceSlots.id });
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true };
    });
  }
}

/** Eiszeit-Blöcke einer Halle oder eines Teams, mit Hallen- und Teamname, sortiert nach Wochentag und Beginn. Uhrzeit als HH:MM. */
export async function iceSlotsOf(db: Db, by: { venueId?: string; teamId?: string; activeVenues?: boolean }) {
  const rows = await db.select({
    id: s.iceSlots.id, venueId: s.iceSlots.venueId, venueName: s.venues.name, teamId: s.iceSlots.teamId, teamName: s.teams.name,
    weekday: s.iceSlots.weekday, startsAt: s.iceSlots.startsAt, endsAt: s.iceSlots.endsAt, validFrom: s.iceSlots.validFrom, validTo: s.iceSlots.validTo, note: s.iceSlots.note,
  }).from(s.iceSlots).innerJoin(s.venues, eq(s.venues.id, s.iceSlots.venueId)).innerJoin(s.teams, eq(s.teams.id, s.iceSlots.teamId))
    .where(and(by.venueId ? eq(s.iceSlots.venueId, by.venueId) : undefined, by.teamId ? eq(s.iceSlots.teamId, by.teamId) : undefined, by.activeVenues ? isNull(s.venues.archivedAt) : undefined))
    .orderBy(asc(s.iceSlots.weekday), asc(s.iceSlots.startsAt));
  return rows.map((r) => ({ ...r, startsAt: r.startsAt.slice(0, 5), endsAt: r.endsAt.slice(0, 5) }));
}
