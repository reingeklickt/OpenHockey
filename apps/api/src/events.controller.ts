import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException,
  Delete, Param, Patch, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  addDaysKeepLocalTime, can, createEventSchema, inIceSlot, eventRangeError, localDate, rsvpSchema, updateEventSchema, visiblePlayerIds, visibleTeamIds,
  type ActorContext, type Resource,
} from "@openhockey/shared";
import {
  enqueueEventNotifications, eventRecipients, playerTeamIdsAt, schema as s, teamPlayersAt, venueConflicts, writeWithAudit, type Db, type Tx,
} from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor, uuidPipe, invalidInput } from "./http";
import { pushEnabled, type Config } from "./config";
import { eventsForActor, loadEventFor } from "./event-access";
import { assertModule } from "./module-key";
import { CONFIG, DB } from "./tokens";

type EventRow = typeof s.events.$inferSelect;

@ApiTags("events")
@Controller()
@UseGuards(AuthGuard)
export class EventsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private async loadTeam(teamId: string, actor: ActorContext) {
    const [team] = await this.db.select().from(s.teams).where(eq(s.teams.id, teamId));
    // Fremder Verein und unbekanntes Team sehen gleich aus: kein Hinweis auf Existenz.
    if (!team || team.clubId !== actor.clubId) throw new NotFoundException();
    return team;
  }

  /** Lädt Termin samt Team; 404 wenn unbekannt, fremder Verein oder nicht sichtbar. */
  private async loadEvent(id: string, actor: ActorContext) {
    const [row] = await this.db
      .select({ event: s.events, team: s.teams })
      .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).where(eq(s.events.id, id));
    if (!row || !can(actor, "event:view", { type: "event", clubId: row.team.clubId, teamId: row.team.id }, new Date())) {
      throw new NotFoundException();
    }
    return row;
  }

  private async timezone(clubId: string) {
    const [c] = await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, clubId));
    return c!.tz;
  }

  /** M10: Halle für einen neuen Verweis; fremd, unbekannt oder archiviert → 400 (gleiche Antwort). */
  private async usableVenue(venueId: string, clubId: string, a: ActorContext) {
    // M11: Hallen sind ein Modul. Ausgeschaltet: kein neuer Verweis (vorhandene bleiben am Termin stehen).
    assertModule(a, "venues");
    const [v] = await this.db.select().from(s.venues).where(and(eq(s.venues.id, venueId), eq(s.venues.clubId, clubId)));
    if (!v || v.archivedAt) throw invalidInput("Halle unbekannt oder archiviert");
    return v;
  }

  /**
   * M10: Halle prüfen. Warnt bei Überschneidung mit geplanten Terminen und (Teil E) bei Terminen außerhalb der Eiszeit-Blöcke
   * des Teams, sofern die Halle Blöcke hat. Ohne `allowConflict` → 409 VENUE_WARNING (nichts wird gespeichert); mit
   * `allowConflict` geht es weiter, das Protokoll vermerkt beides. Läuft in der Schreib-Transaktion.
   */
  private async checkVenue(tx: Tx, clubId: string, teamId: string, venueId: string, ranges: { startsAt: Date; endsAt: Date }[], allow: boolean, tz: string, excludeEventId?: string) {
    const conflicts = await venueConflicts(tx, clubId, venueId, ranges, excludeEventId);
    const slots = (await tx.select().from(s.iceSlots).where(eq(s.iceSlots.venueId, venueId)))
      .map((x) => ({ teamId: x.teamId, weekday: x.weekday, startsAt: x.startsAt, endsAt: x.endsAt, validFrom: x.validFrom, validTo: x.validTo }));
    const outside = slots.length ? ranges.filter((r) => !inIceSlot(r, teamId, slots, tz)) : [];
    if ((conflicts.length > 0 || outside.length > 0) && !allow) {
      throw new ConflictException({
        statusCode: 409, code: "VENUE_WARNING",
        message: conflicts.length ? "Die Halle ist zu dieser Zeit schon belegt" : "Der Termin liegt außerhalb der Eiszeiten des Teams",
        conflicts: conflicts.slice(0, 20).map((c) => ({ teamName: c.teamName, type: c.type, startsAt: c.startsAt, endsAt: c.endsAt })),
        total: conflicts.length,
        outsideSlots: outside.length,
      });
    }
    return { conflicts: conflicts.length, outsideSlots: outside.length };
  }

  private payload(e: Pick<EventRow, "id" | "type" | "startsAt" | "location" | "note">, teamName: string, tz: string, extra: object = {}) {
    return { eventId: e.id, teamName, type: e.type, startsAt: e.startsAt.toISOString(), location: e.location, note: e.note, timezone: tz, ...extra };
  }

  @Get("teams/:id/events")
  async teamEvents(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.loadTeam(teamId, a);
    if (!can(a, "event:view", { type: "event", clubId: team.clubId, teamId }, new Date())) throw new NotFoundException();
    return this.db.select().from(s.events).where(eq(s.events.teamId, teamId)).orderBy(asc(s.events.startsAt));
  }

  @Get("events/:id")
  async one(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    // M12: auch über einen Dienst einer eigenen Gruppe sichtbar (`access: "group_task"`); die Seite zeigt dann nur Termin und Dienste.
    const { event, team, access } = await loadEventFor(this.db, id, a, { groupTasks: true });
    const now = new Date();
    const res: Resource = { type: "event", clubId: team.clubId, teamId: team.id };
    const [venue] = event.venueId ? await this.db.select({ name: s.venues.name }).from(s.venues).where(eq(s.venues.id, event.venueId)) : [];
    if (access === "group_task") return { ...event, teamName: team.name, venueName: venue?.name ?? null, canEdit: false, access };
    return { ...event, teamName: team.name, venueName: venue?.name ?? null, canEdit: can(a, "event:update", res, now), access };
  }

  @Post("teams/:id/events")
  async create(@Param("id", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.loadTeam(teamId, a);
    const res: Resource = { type: "event", clubId: team.clubId, teamId };
    if (!can(a, "event:view", res, new Date())) throw new NotFoundException();
    if (!can(a, "event:create", res, new Date())) throw new ForbiddenException();
    const input = parse(createEventSchema, body);
    const tz = await this.timezone(a.clubId);
    const venue = input.venueId ? await this.usableVenue(input.venueId, a.clubId, a) : null;
    const location = input.location ?? venue!.name;
    const seriesId = input.weeklyCount > 1 ? randomUUID() : null;
    const duration = input.endsAt.getTime() - input.startsAt.getTime();
    const rows = Array.from({ length: input.weeklyCount }, (_, i) => {
      const startsAt = addDaysKeepLocalTime(input.startsAt, 7 * i, tz);
      return {
        teamId, type: input.type, startsAt, endsAt: new Date(startsAt.getTime() + duration),
        location, venueId: venue?.id ?? null, note: input.note ?? null, seriesId, createdBy: a.userId,
      };
    });
    // Archivierte Teams (Saison beendet): keine Termine ab dem Archivierungszeitpunkt.
    if (team.archivedAt && rows.some((r) => r.startsAt >= team.archivedAt!)) throw new ConflictException("Das Team ist ab diesem Zeitpunkt archiviert (Saison beendet)");
    const audit: Record<string, unknown> = { teamId, count: rows.length, seriesId, venueId: venue?.id ?? null };
    return writeWithAudit(this.db, a, "event:create", audit, async (tx) => {
      if (venue) {
        const w = await this.checkVenue(tx, a.clubId, teamId, venue.id, rows, input.allowConflict, tz);
        if (w.conflicts > 0) audit.venueConflicts = w.conflicts;
        if (w.outsideSlots > 0) audit.outsideIceSlots = w.outsideSlots;
      }
      const created = await tx.insert(s.events).values(rows).returning();
      // Nachgetragene (bereits beendete) Termine werden ohne Benachrichtigung angelegt; bei Serien zählt der erste noch bevorstehende Termin.
      const now = new Date();
      const future = created.filter((e) => e.endsAt >= now).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
      const first = future[0];
      if (!first) return created;
      const upcoming = future.length;
      const recipients = await eventRecipients(tx, teamId, a.clubId, first.startsAt > now ? first.startsAt : now, now, a.userId);
      await enqueueEventNotifications(tx, a.clubId, "event_created", recipients, this.payload(first, team.name, tz, { count: upcoming }), { pushEnabled: pushEnabled(this.cfg) });
      return created;
    });
  }

  @Patch("events/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    if (!can(a, "event:update", { type: "event", clubId: team.clubId, teamId: team.id }, new Date())) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    const input = parse(updateEventSchema, body);
    const next = {
      type: input.type ?? event.type,
      startsAt: input.startsAt ?? event.startsAt,
      endsAt: input.endsAt ?? event.endsAt,
      location: input.location ?? event.location,
      note: input.note === undefined ? event.note : input.note,
      venueId: input.venueId === undefined ? event.venueId : input.venueId,
    };
    // Neue Halle: muss nutzbar sein; ohne eigenen Ort gilt ihr Name. Eine schon gesetzte (auch archivierte) Halle bleibt erlaubt.
    const venueChanged = next.venueId !== event.venueId;
    if (venueChanged && next.venueId) {
      const v = await this.usableVenue(next.venueId, a.clubId, a);
      if (input.location === undefined) next.location = v.name;
    }
    if (next.endsAt <= next.startsAt) throw invalidInput("Ende muss nach dem Beginn liegen");
    const startChanged = next.startsAt.getTime() !== event.startsAt.getTime() || next.endsAt.getTime() !== event.endsAt.getTime();
    const rangeError = startChanged ? eventRangeError(next.startsAt, next.endsAt) : null;
    if (rangeError) throw invalidInput(rangeError);
    if (startChanged && team.archivedAt && next.startsAt >= team.archivedAt) throw new ConflictException("Das Team ist ab diesem Zeitpunkt archiviert (Saison beendet)");
    const changes = [
      next.startsAt.getTime() !== event.startsAt.getTime() || next.endsAt.getTime() !== event.endsAt.getTime() ? "time" : null,
      next.location !== event.location ? "location" : null,
    ].filter(Boolean);
    const tz = await this.timezone(a.clubId);
    const audit: Record<string, unknown> = { eventId: id, changes, ...(venueChanged ? { venueId: next.venueId } : {}) };
    return writeWithAudit(this.db, a, "event:update", audit, async (tx) => {
      if (next.venueId && (venueChanged || startChanged)) {
        const w = await this.checkVenue(tx, a.clubId, team.id, next.venueId, [next], input.allowConflict, tz, id);
        if (w.conflicts > 0) audit.venueConflicts = w.conflicts;
        if (w.outsideSlots > 0) audit.outsideIceSlots = w.outsideSlots;
      }
      const [updated] = await tx.update(s.events).set({ ...next, updatedAt: new Date() }).where(eq(s.events.id, id)).returning();
      if (changes.length > 0) {
        // Empfänger richten sich nach dem neuen Beginn.
        const recipients = await eventRecipients(tx, team.id, a.clubId, updated!.startsAt, new Date(), a.userId);
        await enqueueEventNotifications(tx, a.clubId, "event_updated", recipients, this.payload(updated!, team.name, tz, { changes, oldStartsAt: event.startsAt.toISOString(), oldLocation: event.location }), { pushEnabled: pushEnabled(this.cfg) });
      }
      return updated!;
    });
  }

  @Post("events/:id/cancel")
  async cancel(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    if (!can(a, "event:update", { type: "event", clubId: team.clubId, teamId: team.id }, new Date())) throw new ForbiddenException();
    if (event.status === "cancelled") return event; // idempotent: keine zweite Benachrichtigung
    const tz = await this.timezone(a.clubId);
    return writeWithAudit(this.db, a, "event:update", { eventId: id, changes: ["cancelled"] }, async (tx) => {
      const [updated] = await tx.update(s.events).set({ status: "cancelled", updatedAt: new Date() })
        .where(and(eq(s.events.id, id), eq(s.events.status, "planned"))).returning();
      if (!updated) return event; // parallel schon abgesagt
      const recipients = await eventRecipients(tx, team.id, a.clubId, updated.startsAt, new Date(), a.userId);
      await enqueueEventNotifications(tx, a.clubId, "event_cancelled", recipients, this.payload(updated, team.name, tz), { pushEnabled: pushEnabled(this.cfg) });
      return updated;
    });
  }

  @Put("events/:id/rsvp")
  async answer(
    @Param("id", uuidPipe()) id: string,
    @Query("player", uuidPipe()) playerId: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    const a = requireActor(req);
    const { status } = parse(rsvpSchema, body);
    const { event, team } = await this.loadEvent(id, a);
    const [player] = await this.db.select({ clubId: s.players.clubId }).from(s.players).where(eq(s.players.id, playerId));
    if (!player || player.clubId !== a.clubId) throw new NotFoundException();
    const now = new Date();
    const teamIds = await playerTeamIdsAt(this.db, playerId, event.startsAt);
    const res: Resource = { type: "rsvp", clubId: team.clubId, teamId: team.id, playerId, startsAt: event.startsAt, playerTeamIdsAtStart: teamIds };
    if (!can(a, "rsvp:answer", res, now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < now) throw new ConflictException("Termin liegt in der Vergangenheit");
    await writeWithAudit(this.db, a, "rsvp:answer", { eventId: id, playerId, status }, async (tx) => {
      await tx.insert(s.rsvps).values({ eventId: id, playerId, status, answeredByUserId: a.userId })
        .onConflictDoUpdate({ target: [s.rsvps.eventId, s.rsvps.playerId], set: { status, answeredByUserId: a.userId, answeredAt: now } });
    });
    return { eventId: id, playerId, status };
  }

  /** M9: Rückgängig nach der ersten Antwort. Löscht die Antwort, der Spieler steht wieder auf „Offen“ (gleiche Rechte wie Antworten). */
  @Delete("events/:id/rsvp")
  async clearAnswer(@Param("id", uuidPipe()) id: string, @Query("player", uuidPipe()) playerId: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    const [player] = await this.db.select({ clubId: s.players.clubId }).from(s.players).where(eq(s.players.id, playerId));
    if (!player || player.clubId !== a.clubId) throw new NotFoundException();
    const now = new Date();
    const teamIds = await playerTeamIdsAt(this.db, playerId, event.startsAt);
    const res: Resource = { type: "rsvp", clubId: team.clubId, teamId: team.id, playerId, startsAt: event.startsAt, playerTeamIdsAtStart: teamIds };
    if (!can(a, "rsvp:answer", res, now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < now) throw new ConflictException("Termin liegt in der Vergangenheit");
    await writeWithAudit(this.db, a, "rsvp:answer", { eventId: id, playerId, status: "open" }, async (tx) => {
      await tx.delete(s.rsvps).where(and(eq(s.rsvps.eventId, id), eq(s.rsvps.playerId, playerId)));
    });
    return { eventId: id, playerId, status: "open" };
  }

  @Get("events/:id/rsvps")
  async rsvps(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    const now = new Date();
    const roster = await teamPlayersAt(this.db, team.id, event.startsAt);
    const answers = await this.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, id));
    const byPlayer = new Map(answers.map((r) => [r.playerId, r]));
    const statusOf = (pid: string) => byPlayer.get(pid)?.status ?? "open";
    const counts = { yes: 0, no: 0, maybe: 0, open: 0 };
    for (const p of roster) counts[statusOf(p.id) as keyof typeof counts]++;
    const names = can(a, "rsvp:view_names", { type: "event", clubId: team.clubId, teamId: team.id }, now);
    // Ausfallmeldung ("nicht verfügbar bis"): nur dort, wo can(availability:view) es für diesen Spieler erlaubt.
    const tz = await this.timezone(a.clubId);
    const today = localDate(now, tz);
    const notices = roster.length
      ? await this.db.select().from(s.availabilityNotices).where(and(inArray(s.availabilityNotices.playerId, roster.map((p) => p.id)), isNull(s.availabilityNotices.clearedAt)))
      : [];
    const until = (pid: string) => {
      const n = notices.find((x) => x.playerId === pid && x.untilDate >= today);
      if (!n || !can(a, "availability:view", { type: "player", clubId: a.clubId, playerId: pid, teamIds: [team.id] }, now)) return null;
      return n.untilDate;
    };
    if (names) {
      return {
        counts,
        players: roster.map((p) => ({
          playerId: p.id, firstName: p.firstName, lastName: p.lastName, status: statusOf(p.id),
          answeredAt: byPlayer.get(p.id)?.answeredAt ?? null, unavailableUntil: until(p.id),
        })),
      };
    }
    // Eltern und Spieler: Zahlen plus nur die eigenen Kinder, keine fremden Namen.
    const mine = visiblePlayerIds(a, now);
    return {
      counts,
      players: roster.filter((p) => mine.has(p.id)).map((p) => ({ playerId: p.id, firstName: p.firstName, status: statusOf(p.id), unavailableUntil: until(p.id) })),
    };
  }

  /** Kommende Termine aller sichtbaren Teams; je Termin die Zusage der eigenen Kinder. */
  @Get("me/events")
  async myEvents(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const rows = await eventsForActor(this.db, a, { now, endsFrom: now, limit: 100 });
    const mine = [...visiblePlayerIds(a, now)];
    const answers = mine.length && rows.length
      ? await this.db.select().from(s.rsvps).where(and(inArray(s.rsvps.eventId, rows.map((r) => r.event.id)), inArray(s.rsvps.playerId, mine)))
      : [];
    const kids = mine.length
      ? await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players).where(inArray(s.players.id, mine))
      : [];
    // Teamzugehörigkeiten aller Kinder einmal laden statt pro Termin und Kind.
    const ms = kids.length
      ? await this.db.select().from(s.teamMemberships).where(inArray(s.teamMemberships.playerId, kids.map((k) => k.id)))
      : [];
    const inTeamAt = (playerId: string, teamId: string, at: Date) =>
      ms.some((m) => m.playerId === playerId && m.teamId === teamId && m.validFrom <= at && (m.validTo === null || m.validTo > at));
    const teams = visibleTeamIds(a, now);
    const out = rows.map((r) => ({
      ...r.event,
      teamName: r.teamName,
      /** M12: nur über einen Dienst einer eigenen Gruppe sichtbar (keine Zusagen, nur Termin und Dienste). */
      access: teams === "all" || teams.has(r.event.teamId) ? "team" as const : "group_task" as const,
      players: kids.filter((k) => inTeamAt(k.id, r.event.teamId, r.event.startsAt)).map((k) => ({
        playerId: k.id, firstName: k.firstName,
        status: answers.find((x) => x.eventId === r.event.id && x.playerId === k.id)?.status ?? "open",
      })),
    }));
    return out;
  }
}
