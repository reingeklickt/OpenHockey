import {
  Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException,
  Delete, Param, Patch, Post, Put, Query, Req, Res, UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  addDaysKeepLocalTime, byPersonName, can, createEventSchema, nominationsSchema, inIceSlot, eventRangeError, localDate, rsvpSchema, updateEventSchema, visiblePlayerIds, visibleTeamIds,
  toLocale, type ActorContext, type Resource,
} from "@openhockey/shared";
import { buildFeed } from "./calendar-feed";
import {
  enqueueEventNotifications, enqueueUserNotices, eventRecipients, invitedPairs, invitedPlayersAt, invitedSql, isInvited, playerRecipients, schema as s, venueConflicts, writeWithAudit, type Db, type Tx,
} from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor, uuidPipe, invalidInput } from "./http";
import { pushEnabled, type Config } from "./config";
import { eventsForActor, loadEventFor, teamEventsCond } from "./event-access";
import { releaseWithoutAccess } from "./event-release";
import { assertModule } from "./module-key";
import { CONFIG, DB } from "./tokens";
import { rsvpReminderItems } from "./reminders";

type EventRow = typeof s.events.$inferSelect;

/** M14: Zusage-Ressource. `playerTeamIdsAtStart` enthält das Team nur, wenn der Spieler zu diesem Termin eingeladen ist (Regel in events.ts). */
async function rsvpResource(db: Db, event: EventRow, team: { id: string; clubId: string }, playerId: string): Promise<Resource> {
  const invited = await isInvited(db, { id: event.id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt }, playerId);
  return { type: "rsvp", clubId: team.clubId, teamId: team.id, playerId, startsAt: event.startsAt, playerTeamIdsAtStart: invited ? [team.id] : [] };
}

/** „Familien erinnern“ je Termin höchstens einmal in so vielen Stunden. */
export const REMIND_COOLDOWN_H = 12;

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
  /** Termin mit Teambezug; M14 (D1): über Kind oder eigenen Spieler nur, wenn er eingeladen ist (eine Regel in `loadEventFor`). */
  private async loadEvent(id: string, actor: ActorContext) {
    const { event, team } = await loadEventFor(this.db, id, actor);
    return { event, team };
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
    // M14 (D1): über Kind oder eigenen Spieler nur Termine, zu denen er eingeladen ist.
    const rows = await this.db.select({ event: s.events }).from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(and(eq(s.events.teamId, teamId), teamEventsCond(a, new Date(), [teamId]))).orderBy(asc(s.events.startsAt));
    return rows.map((r) => r.event);
  }

  /**
   * Usability-Review U8: ein Termin als .ics zum Übernehmen in den eigenen Kalender (ohne Abo). Gleiche Sicht wie die
   * Terminseite; das Kalender-Abo-Modul ist dafür nicht nötig, weil kein dauerhafter Link entsteht.
   */
  @Get("events/:id/ics")
  async ics(@Param("id", uuidPipe()) id: string, @Req() req: any, @Res() res: Response) {
    const a = requireActor(req);
    // Wie die Terminseite: auch über einen Dienst einer eigenen Gruppe (die Datei enthält nur, was die Seite dann zeigt).
    const { event, team } = await loadEventFor(this.db, id, a, { groupTasks: true });
    const [club] = await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
    const [user] = await this.db.select({ locale: s.users.locale }).from(s.users).where(eq(s.users.id, a.userId));
    const body = buildFeed([{ ...event, teamName: team.name }], club!, this.cfg.WEB_URL, toLocale(user?.locale));
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="termin-${localDate(event.startsAt, club!.timezone)}.ics"`);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(body);
  }

  @Get("events/:id")
  async one(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    // M12: auch über einen Dienst einer eigenen Gruppe sichtbar (`access: "group_task"`); die Seite zeigt dann nur Termin und Dienste.
    const { event, team, access } = await loadEventFor(this.db, id, a, { groupTasks: true });
    const now = new Date();
    const res: Resource = { type: "event", clubId: team.clubId, teamId: team.id };
    const [venue] = event.venueId ? await this.db.select({ name: s.venues.name }).from(s.venues).where(eq(s.venues.id, event.venueId)) : [];
    const [sub] = event.subgroupId ? await this.db.select({ name: s.teamSubgroups.name }).from(s.teamSubgroups).where(eq(s.teamSubgroups.id, event.subgroupId)) : [];
    const subgroupName = sub?.name ?? null;
    if (access === "group_task") return { ...event, teamName: team.name, venueName: venue?.name ?? null, subgroupName, canEdit: false, canViewHelpers: true, access };
    const canEdit = can(a, "event:update", res, now);
    // „Familien erinnern“: letzte Erinnerung von Hand innerhalb der Sperrzeit, damit die Seite „Erinnert um …“ statt eines Knopfs zeigt, der nur 409 bringt.
    const remindedAt = canEdit ? await this.lastRemind(this.db, team.clubId, id, now) : null;
    // Ohne helper:view lädt die Seite die Dienste gar nicht erst (sonst 403 in der Konsole, z. B. Gruppe ohne dieses Recht).
    const canViewHelpers = can(a, "helper:view", res, now);
    return { ...event, teamName: team.name, venueName: venue?.name ?? null, subgroupName, canEdit, canViewHelpers, access, remindedAt, remindCooldownHours: REMIND_COOLDOWN_H };
  }

  /** Zeitpunkt der letzten „Familien erinnern“-Aktion innerhalb von REMIND_COOLDOWN_H Stunden (aus dem Audit-Log), sonst null. */
  private async lastRemind(db: Db | Tx, clubId: string, eventId: string, now: Date): Promise<Date | null> {
    const r = await db.execute(sql`select at from ${s.auditLog} where club_id = ${clubId} and action = 'event:update'
      and subject->>'eventId' = ${eventId} and subject->>'op' = 'remind' and at > ${new Date(now.getTime() - REMIND_COOLDOWN_H * 3600_000)}
      order by at desc limit 1`);
    const at = (r.rows[0] as { at?: Date | string } | undefined)?.at;
    return at ? new Date(at) : null;
  }

  @Post("teams/:id/events")
  async create(@Param("id", uuidPipe()) teamId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.loadTeam(teamId, a);
    const res: Resource = { type: "event", clubId: team.clubId, teamId };
    if (!can(a, "event:view", res, new Date())) throw new NotFoundException();
    if (!can(a, "event:create", res, new Date())) throw new ForbiddenException();
    const input = parse(createEventSchema, body);
    if (input.subgroupId) await this.subgroupOf(input.subgroupId, teamId);
    const tz = await this.timezone(a.clubId);
    const venue = input.venueId ? await this.usableVenue(input.venueId, a.clubId, a) : null;
    const location = input.location ?? venue!.name;
    const seriesId = input.weeklyCount > 1 ? randomUUID() : null;
    const duration = input.endsAt.getTime() - input.startsAt.getTime();
    const rows = Array.from({ length: input.weeklyCount }, (_, i) => {
      const startsAt = addDaysKeepLocalTime(input.startsAt, 7 * i, tz);
      return {
        teamId, type: input.type, startsAt, endsAt: new Date(startsAt.getTime() + duration),
        location, venueId: venue?.id ?? null, note: input.note ?? null, seriesId, createdBy: a.userId, subgroupId: input.subgroupId ?? null, nominatedOnly: input.nominatedOnly,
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
      const recipients = await eventRecipients(tx, teamId, a.clubId, first.startsAt > now ? first.startsAt : now, now, a.userId, { id: first.id, subgroupId: first.subgroupId });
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
      subgroupId: input.subgroupId === undefined ? event.subgroupId : input.subgroupId,
      nominatedOnly: input.nominatedOnly ?? event.nominatedOnly,
    };
    if (next.nominatedOnly && next.subgroupId) throw invalidInput("Entweder eine Teilgruppe oder nur nominierte Spieler");
    const nominatedOnlyOn = next.nominatedOnly && !event.nominatedOnly;
    if (next.subgroupId && next.subgroupId !== event.subgroupId) await this.subgroupOf(next.subgroupId, team.id);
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
      // Umstellen auf „nur Nominierte“ ändert für die Verbleibenden nichts: dafür keine Nachricht.
      (next.subgroupId !== event.subgroupId && !nominatedOnlyOn) || (event.nominatedOnly && !next.nominatedOnly) ? "subgroup" : null,
    ].filter(Boolean);
    const tz = await this.timezone(a.clubId);
    const audit: Record<string, unknown> = { eventId: id, changes, ...(next.nominatedOnly !== event.nominatedOnly ? { nominatedOnly: next.nominatedOnly } : {}), ...(venueChanged ? { venueId: next.venueId } : {}) };
    return writeWithAudit(this.db, a, "event:update", audit, async (tx) => {
      // M15: Art ändern darf die Spiele nicht widersprüchlich machen (Training ohne Spiel, Spiel-Termin höchstens eines).
      // Sperre wie beim Anlegen eines Spiels, damit beides nicht gleichzeitig durchrutscht.
      if (next.type !== event.type && next.type !== "tournament") {
        await tx.select({ id: s.events.id }).from(s.events).where(eq(s.events.id, id)).for("update");
        const games = await tx.select({ id: s.games.id }).from(s.games).where(eq(s.games.eventId, id));
        if (next.type === "training" && games.length) throw new ConflictException("Dieser Termin hat Spieldaten. Bitte erst die Spiele löschen.");
        if (games.length > 1) throw new ConflictException("Dieser Termin hat mehrere Spiele. Ein Spiel-Termin hat höchstens eines.");
        // Eigene Anwurfzeiten gibt es nur bei Turnieren.
        if (games.length) await tx.update(s.games).set({ startsAt: null }).where(eq(s.games.eventId, id));
      }
      if (next.venueId && (venueChanged || startChanged)) {
        const w = await this.checkVenue(tx, a.clubId, team.id, next.venueId, [next], input.allowConflict, tz, id);
        if (w.conflicts > 0) audit.venueConflicts = w.conflicts;
        if (w.outsideSlots > 0) audit.outsideIceSlots = w.outsideSlots;
      }
      const [updated] = await tx.update(s.events).set({ ...next, updatedAt: new Date() }).where(eq(s.events.id, id)).returning();
      // M15 (/qa): Anwurfzeiten eines Turniers wandern mit dem Termin; was danach außerhalb liegt, ist wieder „noch offen“.
      if (startChanged && next.type === "tournament") {
        const shift = next.startsAt.getTime() - event.startsAt.getTime();
        if (shift !== 0) await tx.execute(sql`update games set starts_at = starts_at + ${`${shift / 1000} seconds`}::interval where event_id = ${id} and starts_at is not null`);
        await tx.execute(sql`update games set starts_at = null where event_id = ${id} and (starts_at < ${next.startsAt.toISOString()}::timestamptz or starts_at >= ${next.endsAt.toISOString()}::timestamptz)`);
      }
      // Umstellen auf „nur Nominierte“: Wer schon zugesagt hat oder in der Aufstellung steht, ist nominiert und behält seinen Platz.
      if (nominatedOnlyOn) {
        await tx.execute(sql`insert into event_nominations (event_id, player_id, nominated_by)
          select ${id}::uuid, x.player_id, ${a.userId}::uuid from (
            select r.player_id from rsvps r where r.event_id = ${id} and r.status = 'yes'
            union select gl.player_id from game_lineups gl join games g on g.id = gl.game_id where g.event_id = ${id}) x
          where exists (select 1 from team_memberships m where m.player_id = x.player_id and m.team_id = ${team.id}
            and m.valid_from <= ${updated!.startsAt.toISOString()}::timestamptz and (m.valid_to is null or m.valid_to > ${updated!.startsAt.toISOString()}::timestamptz))
          on conflict do nothing`);
      }
      // M14: neue Teilgruppe (oder nur noch Nominierte): Zusagen und Mitfahrten von Spielern, die nicht mehr eingeladen sind, fallen weg (wie beim Zurücknehmen einer Nominierung).
      if (nominatedOnlyOn || (next.subgroupId !== event.subgroupId && next.subgroupId)) {
        const notInvited = (player: ReturnType<typeof sql>) => sql`not ${invitedSql({ id: sql`${id}::uuid`, teamId: sql`${team.id}::uuid`, subgroupId: sql`${next.subgroupId}::uuid`, startsAt: sql`${updated!.startsAt.toISOString()}::timestamptz` }, player)}`;
        await tx.execute(sql`delete from rsvps r where r.event_id = ${id} and ${notInvited(sql`r.player_id`)}`);
        await tx.execute(sql`delete from carpool_riders cr where cr.carpool_id in (select id from carpools where event_id = ${id}) and ${notInvited(sql`cr.player_id`)}`);
        await tx.execute(sql`delete from game_lineups gl where gl.game_id in (select id from games where event_id = ${id}) and ${notInvited(sql`gl.player_id`)}`);
        // Fahrten und Dienste von Personen, die den Termin jetzt nicht mehr sehen: entfallen mit Nachricht.
        await releaseWithoutAccess(tx, updated!, team, a.userId, new Date(), { pushEnabled: pushEnabled(this.cfg) });
      }
      // Nachträgliche Korrektur (Termin war schon vorbei und bleibt es): wie beim Nachtragen keine Benachrichtigung (/qa v0.7.0).
      const now = new Date();
      const correction = event.endsAt < now && updated!.endsAt < now;
      if (changes.length > 0 && !correction) {
        // Empfänger richten sich nach dem neuen Beginn.
        const recipients = await eventRecipients(tx, team.id, a.clubId, updated!.startsAt, new Date(), a.userId, { id: updated!.id, subgroupId: updated!.subgroupId });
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
      const recipients = await eventRecipients(tx, team.id, a.clubId, updated.startsAt, new Date(), a.userId, { id: updated.id, subgroupId: updated.subgroupId });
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
    const { status, ageMs } = parse(rsvpSchema, body);
    const { event, team } = await this.loadEvent(id, a);
    const [player] = await this.db.select({ clubId: s.players.clubId }).from(s.players).where(eq(s.players.id, playerId));
    if (!player || player.clubId !== a.clubId) throw new NotFoundException();
    const now = new Date();
    const res = await rsvpResource(this.db, event, team, playerId);
    if (!can(a, "rsvp:answer", res, now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < now) throw new ConflictException("Termin liegt in der Vergangenheit");
    // Ohne Netz gegebene Antwort: Es zählt, wann getippt wurde. Kam inzwischen (anderes Gerät, anderes Elternteil) eine neuere, bleibt diese.
    const answeredAt = new Date(now.getTime() - (ageMs ?? 0));
    if (ageMs !== undefined) {
      const [newer] = await this.db.select({ status: s.rsvps.status }).from(s.rsvps)
        .where(and(eq(s.rsvps.eventId, id), eq(s.rsvps.playerId, playerId), gt(s.rsvps.answeredAt, answeredAt)));
      // Gleiche Antwort: meist dieselbe, deren Bestätigung verloren ging und die noch einmal kommt. Das ist keine „neuere Antwort“.
      if (newer && newer.status !== status) return { eventId: id, playerId, status: newer.status, duties: [], superseded: true };
    }
    await writeWithAudit(this.db, a, "rsvp:answer", { eventId: id, playerId, status }, async (tx) => {
      await tx.insert(s.rsvps).values({ eventId: id, playerId, status, answeredByUserId: a.userId, answeredAt })
        .onConflictDoUpdate({
          target: [s.rsvps.eventId, s.rsvps.playerId], set: { status, answeredByUserId: a.userId, answeredAt },
          // Auch wenn die neuere Antwort genau zwischen Prüfung und Schreiben ankommt, gewinnt sie.
          setWhere: ageMs === undefined ? undefined : lte(s.rsvps.answeredAt, answeredAt),
        });
    });
    // Vereinfachung 21.12. (D6): Bei „Nein“ nennt die Antwort die Dienste, die diese Person für den Spieler übernommen hat,
    // damit die Terminliste auf das Abgeben hinweist. Der Dienst bleibt eingetragen, bis jemand ihn abgibt.
    const duties = status !== "no" ? [] : (await this.db.select({ kind: s.helperTasks.kind }).from(s.helperSignups)
      .innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId))
      .where(and(eq(s.helperTasks.eventId, id), eq(s.helperSignups.userId, a.userId), eq(s.helperSignups.forPlayerId, playerId), isNull(s.helperSignups.offeredAt))))
      .map((d) => d.kind);
    return { eventId: id, playerId, status, duties };
  }

  /** M9: Rückgängig nach der ersten Antwort. Löscht die Antwort, der Spieler steht wieder auf „Offen“ (gleiche Rechte wie Antworten). */
  @Delete("events/:id/rsvp")
  async clearAnswer(@Param("id", uuidPipe()) id: string, @Query("player", uuidPipe()) playerId: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    const [player] = await this.db.select({ clubId: s.players.clubId }).from(s.players).where(eq(s.players.id, playerId));
    if (!player || player.clubId !== a.clubId) throw new NotFoundException();
    const now = new Date();
    const res = await rsvpResource(this.db, event, team, playerId);
    if (!can(a, "rsvp:answer", res, now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < now) throw new ConflictException("Termin liegt in der Vergangenheit");
    await writeWithAudit(this.db, a, "rsvp:answer", { eventId: id, playerId, status: "open" }, async (tx) => {
      await tx.delete(s.rsvps).where(and(eq(s.rsvps.eventId, id), eq(s.rsvps.playerId, playerId)));
    });
    return { eventId: id, playerId, status: "open" };
  }

  /**
   * „Familien erinnern“: der Trainerstab schickt die Erinnerung „Zusage fehlt“ von Hand an alle Familien, deren Kind noch nicht
   * geantwortet hat (gleiche Empfänger und Texte wie die automatische Erinnerung, Ausfallmeldungen zählen als Antwort).
   * Höchstens einmal in REMIND_COOLDOWN_H Stunden je Termin, damit niemand mehrfach am Tag Post bekommt.
   */
  @Post("events/:id/remind")
  async remindOpen(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    const now = new Date();
    if (!can(a, "event:update", { type: "event", clubId: team.clubId, teamId: team.id }, now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.startsAt <= now) throw new ConflictException("Termin hat schon begonnen");
    const tz = await this.timezone(a.clubId);
    return writeWithAudit(this.db, a, "event:update", { eventId: id, op: "remind" }, async (tx) => {
      // Sperre auf den Termin, damit zwei gleichzeitige Klicks nicht beide durchgehen.
      await tx.execute(sql`select id from ${s.events} where id = ${id} for update`);
      if (await this.lastRemind(tx, a.clubId, id, now)) {
        throw new ConflictException(`Die Familien wurden vor kurzem schon erinnert. Wieder möglich ${REMIND_COOLDOWN_H} Stunden nach der letzten Erinnerung.`);
      }
      const base = { eventId: id, teamName: team.name, type: event.type, startsAt: event.startsAt.toISOString(), location: event.location, timezone: tz };
      const items = await rsvpReminderItems(tx, { id, teamId: team.id, clubId: team.clubId, startsAt: event.startsAt, subgroupId: event.subgroupId ?? null, timezone: tz }, now, base);
      // QA 18.12. ISSUE-001: offene Kinder ohne Elternkonto (z. B. per CSV ohne Eltern-E-Mail angelegt) bekommen keine Erinnerung.
      if (items.length === 0) throw new ConflictException("Keine Familie zu erinnern: Entweder haben alle geantwortet, oder für die offenen Kinder gibt es kein Elternkonto.");
      await enqueueUserNotices(tx, team.clubId, "reminder_rsvp", items, { pushEnabled: pushEnabled(this.cfg) });
      const children = new Set(items.flatMap((i) => (i.payload as { children: string[] }).children)).size;
      // Zeitpunkt wie im Audit-Log (dort `at` = now() der Transaktion), damit Antwort und späteres GET /events/:id übereinstimmen.
      const { rows } = await tx.execute(sql`select now() as at`);
      return { families: items.length, players: children, remindedAt: new Date((rows[0] as { at: Date | string }).at) };
    });
  }

  /** M14: Teilgruppe muss zum Team des Termins gehören. */
  private async subgroupOf(subgroupId: string, teamId: string) {
    const [g] = await this.db.select({ id: s.teamSubgroups.id }).from(s.teamSubgroups).where(and(eq(s.teamSubgroups.id, subgroupId), eq(s.teamSubgroups.teamId, teamId)));
    if (!g) throw invalidInput("Teilgruppe gehört nicht zu diesem Team");
  }

  /**
   * M14: Nominierbare Spieler eines Termins: alle, die zum Beginn im Team sind und nicht ohnehin eingeladen wären
   * (Zweitteam/Gast mit „nur nominiert“, Spieler außerhalb der Teilgruppe), mit Häkchen für schon Nominierte.
   */
  @Get("events/:id/nominations")
  async nominations(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    if (!can(a, "event:update", { type: "event", clubId: team.clubId, teamId: team.id }, new Date())) throw new ForbiddenException();
    const roster = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, kind: s.teamMemberships.kind, eventsScope: s.teamMemberships.eventsScope })
      .from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(eq(s.teamMemberships.teamId, team.id), lte(s.teamMemberships.validFrom, event.startsAt),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, event.startsAt)), isNull(s.players.anonymizedAt)))
      .orderBy(asc(s.players.lastName), asc(s.players.firstName));
    const nominated = new Set((await this.db.select({ id: s.eventNominations.playerId }).from(s.eventNominations).where(eq(s.eventNominations.eventId, id))).map((x) => x.id));
    const members = event.subgroupId
      ? new Set((await this.db.select({ id: s.teamSubgroupMembers.playerId }).from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, event.subgroupId))).map((x) => x.id))
      : null;
    return roster.map((p) => ({
      playerId: p.id, firstName: p.firstName, lastName: p.lastName, kind: p.kind, eventsScope: p.eventsScope,
      // Ohne Nominierung eingeladen? (alle Termine und, falls der Termin eine Teilgruppe hat, Mitglied; nie bei Terminen nur für Nominierte)
      invitedAnyway: !event.nominatedOnly && p.eventsScope === "all" && (!members || members.has(p.id)),
      nominated: nominated.has(p.id),
    }));
  }

  /** M14: Nominierungen setzen (ganze Liste). Neu Nominierte bekommen eine Einladung; Zurücknehmen gibt Zusage und Mitfahrt frei. */
  @Put("events/:id/nominations")
  async setNominations(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    if (!can(a, "event:update", { type: "event", clubId: team.clubId, teamId: team.id }, new Date())) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    const { playerIds, expected } = parse(nominationsSchema, body);
    const wanted = [...new Set(playerIds)];
    if (wanted.length) {
      // Nur Spieler, die zum Beginn im Team sind (Gäste und Zweitteams eingeschlossen).
      const inTeam = await this.db.select({ id: s.teamMemberships.playerId }).from(s.teamMemberships).where(and(
        eq(s.teamMemberships.teamId, team.id), inArray(s.teamMemberships.playerId, wanted), lte(s.teamMemberships.validFrom, event.startsAt),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, event.startsAt))));
      if (new Set(inTeam.map((x) => x.id)).size !== wanted.length) throw invalidInput("Nominieren geht nur für Spieler, die zum Termin im Team sind");
    }
    const now = new Date();
    const tz = await this.timezone(a.clubId);
    return writeWithAudit(this.db, a, "event:update", { eventId: id, op: "nominations", count: wanted.length }, async (tx) => {
      // Termin sperren, damit Umstellen und zwei gleichzeitige Listen nacheinander laufen.
      await tx.select({ id: s.events.id }).from(s.events).where(eq(s.events.id, id)).for("update");
      const before = new Set((await tx.select({ id: s.eventNominations.playerId }).from(s.eventNominations).where(eq(s.eventNominations.eventId, id))).map((x) => x.id));
      // Die Liste ersetzt alles. Hat jemand sie inzwischen geändert, gingen sonst Zusagen unbemerkt verloren.
      if (expected && (new Set(expected).size !== before.size || expected.some((p) => !before.has(p)))) throw new ConflictException("Die Nominierung wurde inzwischen geändert. Bitte die Auswahl prüfen und noch einmal speichern.");
      const added = wanted.filter((p) => !before.has(p));
      const removed = [...before].filter((p) => !wanted.includes(p));
      if (removed.length) await tx.delete(s.eventNominations).where(and(eq(s.eventNominations.eventId, id), inArray(s.eventNominations.playerId, removed)));
      // Gleichzeitiges Speichern: doppelte Nominierung still übergehen statt 500.
      if (added.length) await tx.insert(s.eventNominations).values(added.map((playerId) => ({ eventId: id, playerId, nominatedBy: a.userId }))).onConflictDoNothing();
      // Wer jetzt nicht mehr eingeladen ist: Zusage und Mitfahrt zu diesem Termin fallen weg.
      const ev = { id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt };
      const gone: string[] = [];
      for (const p of removed) if (!(await isInvited(tx, ev, p))) gone.push(p);
      if (gone.length) {
        await tx.delete(s.rsvps).where(and(eq(s.rsvps.eventId, id), inArray(s.rsvps.playerId, gone)));
        const pools = (await tx.select({ id: s.carpools.id }).from(s.carpools).where(eq(s.carpools.eventId, id))).map((c) => c.id);
        if (pools.length) await tx.delete(s.carpoolRiders).where(and(inArray(s.carpoolRiders.carpoolId, pools), inArray(s.carpoolRiders.playerId, gone)));
        // M15: auch der Platz in der Aufstellung.
        await tx.delete(s.gameLineups).where(and(inArray(s.gameLineups.playerId, gone),
          inArray(s.gameLineups.gameId, tx.select({ id: s.games.id }).from(s.games).where(eq(s.games.eventId, id)))));
        await releaseWithoutAccess(tx, event, team, a.userId, now, { pushEnabled: pushEnabled(this.cfg) });
      }
      if (event.status === "planned" && event.startsAt > now) {
        for (const p of added) {
          const recipients = await playerRecipients(tx, p, a.clubId, now);
          await enqueueEventNotifications(tx, a.clubId, "event_created", recipients.filter((r) => r.userId !== a.userId), this.payload(event, team.name, tz, { count: 1 }), { pushEnabled: pushEnabled(this.cfg) });
        }
      }
      return { nominated: wanted.length, added: added.length, removed: removed.length };
    });
  }

  @Get("events/:id/rsvps")
  async rsvps(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await this.loadEvent(id, a);
    const now = new Date();
    // M14: nur Eingeladene (Teilgruppe, Nominierung, „nur nominiert“).
    // QA 21.12.: Namen nach Nachname (bei 27 Spielern sonst schwer zu finden).
    const roster = byPersonName(await invitedPlayersAt(this.db, { id: event.id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt }));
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
      // Usability-Review U6: Position in der Zusagenliste (Position im Team, sonst die am Spieler), damit der Trainer sieht,
      // ob genug Torhüter und Verteidiger dabei sind.
      const pos = roster.length ? await this.db.select({ id: s.players.id, player: s.players.position, team: s.teamMemberships.position })
        .from(s.players).leftJoin(s.teamMemberships, and(eq(s.teamMemberships.playerId, s.players.id), eq(s.teamMemberships.teamId, team.id),
          lte(s.teamMemberships.validFrom, event.startsAt), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, event.startsAt))))
        .where(inArray(s.players.id, roster.map((p) => p.id))) : [];
      const positionOf = (pid: string) => { const r = pos.find((x) => x.id === pid); return r?.team ?? r?.player ?? null; };
      return {
        counts,
        players: roster.map((p) => ({
          playerId: p.id, firstName: p.firstName, lastName: p.lastName, status: statusOf(p.id), position: positionOf(p.id),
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
    // M14: je Termin die eingeladenen Kinder (Teilgruppe, Nominierung), in einer Abfrage statt pro Termin und Kind.
    const invited = await invitedPairs(this.db, rows.map((r) => r.event.id), kids.map((k) => k.id));
    const teams = visibleTeamIds(a, now);
    const subIds = [...new Set(rows.map((r) => r.event.subgroupId).filter((x): x is string => !!x))];
    const subNames = new Map(subIds.length ? (await this.db.select({ id: s.teamSubgroups.id, name: s.teamSubgroups.name }).from(s.teamSubgroups)
      .where(inArray(s.teamSubgroups.id, subIds))).map((x) => [x.id, x.name] as const) : []);
    const out = rows.map((r) => ({
      ...r.event,
      teamName: r.teamName,
      /** 0.9.0: Termin nur für eine Teilgruppe. */
      subgroupName: r.event.subgroupId ? subNames.get(r.event.subgroupId) ?? null : null,
      /** M12: nur über einen Dienst einer eigenen Gruppe sichtbar (keine Zusagen, nur Termin und Dienste). */
      access: teams === "all" || teams.has(r.event.teamId) ? "team" as const : "group_task" as const,
      players: kids.filter((k) => invited.has(`${r.event.id}:${k.id}`)).map((k) => ({
        playerId: k.id, firstName: k.firstName,
        /** Vereinfachung 21.12. (U9): eigenes Spielerkonto, die Oberfläche sagt „Du“. */
        self: a.ownPlayer?.playerId === k.id,
        status: answers.find((x) => x.eventId === r.event.id && x.playerId === k.id)?.status ?? "open",
      })),
    }));
    return out;
  }
}
