import { ConflictException, NotFoundException } from "@nestjs/common";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { eventRangeError, inIceSlot, localDate, type ActorContext, type UpdateEventInput } from "@openhockey/shared";
import { dropUnusedRatings, enqueueEventNotifications, eventRecipients, invitedSql, schema as s, venueConflicts, type Db, type Recipient, type Tx } from "@openhockey/db";
import { releaseWithoutAccess } from "./event-release";
import { invalidInput } from "./http";
import { assertModule } from "./module-key";

type EventRow = typeof s.events.$inferSelect;

/** M10: Halle für einen neuen Verweis; fremd, unbekannt oder archiviert → 400 (gleiche Antwort). */
export async function usableVenue(q: Db | Tx, venueId: string, a: ActorContext) {
  // M11: Hallen sind ein Modul. Ausgeschaltet: kein neuer Verweis (vorhandene bleiben am Termin stehen).
  assertModule(a, "venues");
  const [v] = await q.select().from(s.venues).where(and(eq(s.venues.id, venueId), eq(s.venues.clubId, a.clubId)));
  if (!v || v.archivedAt) throw invalidInput("Halle unbekannt oder archiviert");
  return v;
}

/**
 * M10: Halle prüfen. Warnt bei Überschneidung mit geplanten Terminen und (Teil E) bei Terminen außerhalb der Eiszeit-Blöcke
 * des Teams, sofern die Halle Blöcke hat. Ohne `allowConflict` → 409 VENUE_WARNING (nichts wird gespeichert); mit
 * `allowConflict` geht es weiter, das Protokoll vermerkt beides. Läuft in der Schreib-Transaktion.
 */
export async function checkVenue(tx: Tx, clubId: string, teamId: string, venueId: string, ranges: { startsAt: Date; endsAt: Date }[], allow: boolean, tz: string, excludeEventId?: string) {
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

export function eventPayload(e: Pick<EventRow, "id" | "type" | "startsAt" | "location" | "note">, teamName: string, tz: string, extra: object = {}) {
  return { eventId: e.id, teamName, type: e.type, startsAt: e.startsAt.toISOString(), location: e.location, note: e.note, timezone: tz, ...extra };
}

/** M14: Teilgruppe muss zum Team des Termins gehören. */
export async function subgroupOf(q: Db | Tx, subgroupId: string, teamId: string) {
  const [g] = await q.select({ id: s.teamSubgroups.id }).from(s.teamSubgroups).where(and(eq(s.teamSubgroups.id, subgroupId), eq(s.teamSubgroups.teamId, teamId)));
  if (!g) throw invalidInput("Teilgruppe gehört nicht zu diesem Team");
}

/**
 * #382: Offene Testtage ohne Werte folgen ihrem Termin auf den neuen Kalendertag (Vereinszeit). Mit Werten oder abgeschlossen behalten sie
 * ihr Datum. Erst sperren, dann nach Werten sehen: Ein Wert, der gerade gespeichert wird, zählt so mit.
 */
async function moveTestDays(tx: Tx, eventId: string, day: string) {
  const open = (await tx.select({ id: s.testDays.id }).from(s.testDays).where(and(eq(s.testDays.eventId, eventId), isNull(s.testDays.closedAt)))
    .orderBy(s.testDays.id).for("update")).map((d) => d.id);
  if (!open.length) return 0;
  const used = new Set((await tx.selectDistinct({ id: s.measurements.testDayId }).from(s.measurements).where(inArray(s.measurements.testDayId, open))).map((m) => m.id));
  const free = open.filter((id) => !used.has(id));
  if (free.length) await tx.update(s.testDays).set({ heldOn: day }).where(inArray(s.testDays.id, free));
  await dropUnusedRatings(tx, free); // #321: Maßstäbe geleerter Werte galten für den alten Tag
  return free.length;
}

/** Was `notifyEventUpdated` verschickt. */
export interface EventNotice { event: EventRow; team: { id: string; name: string }; tz: string; changes: string[]; oldStartsAt: Date; oldLocation: string }

/**
 * M23 Teil B (F8): ändert einen Termin mit allen Regeln (abgesagt, Halle, Zeitraum, archiviertes Team, Turnierzeiten, Zusagen).
 * Prüfen und Schreiben laufen zusammen auf dem gesperrten Termin. Rechte prüft der Aufrufer; er verschickt auch die Nachricht
 * (`notice`, null = niemand muss davon wissen), damit mehrere Änderungen eine gemeinsame ergeben können.
 */
export async function updateEvent(tx: Tx, a: ActorContext, id: string, input: UpdateEventInput, tz: string, pushEnabled: boolean): Promise<{ event: EventRow; audit: Record<string, unknown>; notice: EventNotice | null }> {
  const [event] = await tx.select().from(s.events).where(eq(s.events.id, id)).for("update");
  const [team] = event ? await tx.select().from(s.teams).where(and(eq(s.teams.id, event.teamId), eq(s.teams.clubId, a.clubId))) : [];
  if (!event || !team) throw new NotFoundException();
  if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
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
  if (next.nominatedOnly && next.subgroupId) throw invalidInput("Entweder eine Teilgruppe oder nur nominierte Athleten");
  const nominatedOnlyOn = next.nominatedOnly && !event.nominatedOnly;
  if (next.subgroupId && next.subgroupId !== event.subgroupId) await subgroupOf(tx, next.subgroupId, team.id);
  // Neue Halle: muss nutzbar sein; ohne eigenen Ort gilt ihr Name. Eine schon gesetzte (auch archivierte) Halle bleibt erlaubt.
  const venueChanged = next.venueId !== event.venueId;
  if (venueChanged && next.venueId) {
    const v = await usableVenue(tx, next.venueId, a);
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
  ].filter((c) => c !== null);
  const audit: Record<string, unknown> = { changes, ...(next.nominatedOnly !== event.nominatedOnly ? { nominatedOnly: next.nominatedOnly } : {}), ...(venueChanged ? { venueId: next.venueId } : {}) };
  // M15: Art ändern darf die Spiele nicht widersprüchlich machen (Training ohne Spiel, Spiel-Termin höchstens eines).
  // Der Termin ist gesperrt wie beim Anlegen eines Spiels, damit beides nicht gleichzeitig durchrutscht.
  if (next.type !== event.type && next.type !== "tournament") {
    const games = await tx.select({ id: s.games.id }).from(s.games).where(eq(s.games.eventId, id));
    if (next.type === "training" && games.length) throw new ConflictException("Dieser Termin hat Spieldaten. Bitte erst die Spiele löschen.");
    if (games.length > 1) throw new ConflictException("Dieser Termin hat mehrere Spiele. Ein Spiel-Termin hat höchstens eines.");
    // Eigene Anwurfzeiten gibt es nur bei Turnieren.
    if (games.length) await tx.update(s.games).set({ startsAt: null }).where(eq(s.games.eventId, id));
  }
  if (next.venueId && (venueChanged || startChanged)) {
    const w = await checkVenue(tx, a.clubId, team.id, next.venueId, [next], input.allowConflict, tz, id);
    if (w.conflicts > 0) audit.venueConflicts = w.conflicts;
    if (w.outsideSlots > 0) audit.outsideIceSlots = w.outsideSlots;
  }
  const [updated] = await tx.update(s.events).set({ ...next, updatedAt: new Date() }).where(eq(s.events.id, id)).returning();
  const day = localDate(next.startsAt, tz);
  if (day !== localDate(event.startsAt, tz)) {
    const moved = await moveTestDays(tx, id, day);
    if (moved) audit.testDaysMoved = moved;
  }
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
    await releaseWithoutAccess(tx, updated!, team, a.userId, new Date(), { pushEnabled });
  }
  // Nachträgliche Korrektur (Termin war schon vorbei und bleibt es): wie beim Nachtragen keine Benachrichtigung (/qa v0.7.0).
  const now = new Date();
  const correction = event.endsAt < now && updated!.endsAt < now;
  const notice = changes.length > 0 && !correction ? { event: updated!, team, tz, changes, oldStartsAt: event.startsAt, oldLocation: event.location } : null;
  return { event: updated!, audit, notice };
}

/** Mehrere geänderte Termine eines Teams: je Person eine Nachricht. Wen nur einer betrifft, bekommt die gewöhnliche. */
export async function notifyEventsUpdated(tx: Tx, a: ActorContext, notices: EventNotice[], pushEnabled: boolean) {
  if (notices.length <= 1) { for (const n of notices) await notifyEventUpdated(tx, a, n, pushEnabled); return; }
  const now = new Date();
  const sorted = [...notices].sort((x, y) => x.event.startsAt.getTime() - y.event.startsAt.getTime());
  const people = new Map<string, { r: Recipient; mine: EventNotice[] }>();
  for (const n of sorted) {
    for (const r of await eventRecipients(tx, n.team.id, a.clubId, n.event.startsAt, now, a.userId, { id: n.event.id, subgroupId: n.event.subgroupId })) {
      const p = people.get(r.userId);
      if (!p) { people.set(r.userId, { r, mine: [n] }); continue; }
      p.mine.push(n);
      r.playerIds.forEach((id, i) => { if (!p.r.playerIds.includes(id)) { p.r.playerIds.push(id); p.r.children.push(r.children[i]!); } });
    }
  }
  // Wer dieselben Termine sieht, bekommt denselben Inhalt: ein Eintragen je Gruppe.
  const groups = new Map<string, { mine: EventNotice[]; recipients: Recipient[] }>();
  for (const { r, mine } of people.values()) {
    const key = mine.map((n) => n.event.id).join("|");
    const g = groups.get(key) ?? { mine, recipients: [] };
    g.recipients.push(r);
    groups.set(key, g);
  }
  for (const { mine, recipients } of groups.values()) {
    const first = mine[0]!;
    const updates = mine.map((n) => ({ type: n.event.type, startsAt: n.event.startsAt.toISOString(), location: n.event.location, changes: n.changes, oldStartsAt: n.oldStartsAt.toISOString(), oldLocation: n.oldLocation }));
    await enqueueEventNotifications(tx, a.clubId, "event_updated", recipients, eventPayload(first.event, first.team.name, first.tz, {
      changes: first.changes, oldStartsAt: first.oldStartsAt.toISOString(), oldLocation: first.oldLocation, ...(mine.length > 1 ? { count: mine.length, updates } : {}),
    }), { pushEnabled });
  }
}

export async function notifyEventUpdated(tx: Tx, a: ActorContext, n: EventNotice, pushEnabled: boolean) {
  // Empfänger richten sich nach dem neuen Beginn.
  const recipients = await eventRecipients(tx, n.team.id, a.clubId, n.event.startsAt, new Date(), a.userId, { id: n.event.id, subgroupId: n.event.subgroupId });
  await enqueueEventNotifications(tx, a.clubId, "event_updated", recipients, eventPayload(n.event, n.team.name, n.tz, { changes: n.changes, oldStartsAt: n.oldStartsAt.toISOString(), oldLocation: n.oldLocation }), { pushEnabled });
}
