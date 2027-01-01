import {
  Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, inArray, isNull, lte, notInArray, or, gt, sql } from "drizzle-orm";
import {
  attendanceSchema, can, localDate, prefillAttendance, reportQuerySchema, type ActorContext, type AttendanceStatus,
} from "@openhockey/shared";
import { invitedPlayersAt, invitedSql, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { clubTimezone, loadEventFor } from "./event-access";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";
import { ATTENDANCE_RETENTION_DAYS } from "./retention";

/**
 * M13 Teil C und D: Anwesenheit je Termin (getrennt von der Zusage) und Bericht je Team.
 * Sehen (Anwesenheit und Bericht): `attendance:view` im Team (Trainerstab, Kaderverantwortliche, Admin, Gruppen mit dem Recht).
 * Bestätigen und Gäste suchen: `attendance:record`; dafür lädt es auch die Liste des Termins, aber keinen Bericht.
 */
@ApiTags("training")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("training")
export class AttendanceController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private mayView(a: ActorContext, teamId: string) {
    return can(a, "attendance:view", { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  private mayRecord(a: ActorContext, teamId: string) {
    return can(a, "attendance:record", { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  /** Ausfallmeldungen, die zum Terminbeginn galten (angelegt davor, nicht vorher aufgehoben), je Spieler das späteste „bis“. */
  private async noticesAt(playerIds: string[], at: Date) {
    if (!playerIds.length) return new Map<string, string>();
    const rows = await this.db.select({ playerId: s.availabilityNotices.playerId, untilDate: s.availabilityNotices.untilDate }).from(s.availabilityNotices)
      .where(and(inArray(s.availabilityNotices.playerId, playerIds), lte(s.availabilityNotices.createdAt, at),
        or(isNull(s.availabilityNotices.clearedAt), gt(s.availabilityNotices.clearedAt, at))));
    const out = new Map<string, string>();
    for (const r of rows) if ((out.get(r.playerId) ?? "") < r.untilDate) out.set(r.playerId, r.untilDate);
    return out;
  }

  @Get("events/:id/attendance")
  async get(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    // Wer nur bestätigen darf, braucht die Liste dafür (sonst gäbe es das Recht nur auf dem Papier).
    if (!this.mayView(a, team.id) && !this.mayRecord(a, team.id)) throw new ForbiddenException();
    const now = new Date();
    const roster = await invitedPlayersAt(this.db, { id: event.id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt });
    const saved = await this.db.select({ row: s.attendance, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.attendance).innerJoin(s.players, eq(s.players.id, s.attendance.playerId)).where(eq(s.attendance.eventId, id));
    const savedBy = new Map(saved.map((r) => [r.row.playerId, r]));
    const rsvps = new Map((await this.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, id))).map((r) => [r.playerId, r.status]));
    const tz = await clubTimezone(this.db, a.clubId);
    const day = localDate(event.startsAt, tz);
    const notices = await this.noticesAt(roster.map((p) => p.id), event.startsAt);
    const players = roster.map((p) => ({
      playerId: p.id, name: `${p.firstName} ${p.lastName}`, guest: false,
      status: (savedBy.get(p.id)?.row.status ?? null) as AttendanceStatus | null,
      rsvp: rsvps.get(p.id) ?? null,
      prefill: prefillAttendance(rsvps.get(p.id), notices.get(p.id), day),
    }));
    const inRoster = new Set(roster.map((p) => p.id));
    for (const r of saved) {
      if (inRoster.has(r.row.playerId)) continue;
      players.push({ playerId: r.row.playerId, name: `${r.firstName} ${r.lastName}`, guest: true, status: r.row.status as AttendanceStatus, rsvp: null, prefill: null });
    }
    players.sort((x, y) => Number(x.guest) - Number(y.guest) || x.name.localeCompare(y.name, "de"));
    const recordedAt = saved.reduce<Date | null>((m, r) => (!m || r.row.recordedAt > m ? r.row.recordedAt : m), null);
    return {
      started: event.startsAt <= now, cancelled: event.status === "cancelled",
      canRecord: this.mayRecord(a, team.id) && event.startsAt <= now && event.status !== "cancelled"
        && event.startsAt.getTime() >= now.getTime() - ATTENDANCE_RETENTION_DAYS * 86_400_000,
      recorded: saved.length > 0, recordedAt,
      counts: { present: event.attendancePresent, total: event.attendanceTotal },
      players,
    };
  }

  /** Gäste: aktive Spieler des Vereins außerhalb des Kaders (für die Auswahl „Gast hinzufügen“). */
  @Get("events/:id/attendance/guests")
  async guests(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    if (!this.mayRecord(a, team.id)) throw new ForbiddenException();
    const roster = new Set((await invitedPlayersAt(this.db, { id: event.id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt })).map((p) => p.id));
    const rows = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName,
      teamName: sql<string | null>`(select string_agg(t.name, ', ' order by t.name) from team_memberships tm join teams t on t.id = tm.team_id
        where tm.player_id = "players"."id" and tm.valid_from <= ${event.startsAt} and (tm.valid_to is null or tm.valid_to > ${event.startsAt}))` })
      .from(s.players).where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)))
      .orderBy(asc(s.players.lastName), asc(s.players.firstName));
    return rows.filter((r) => !roster.has(r.id) && r.teamName).map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`, teamName: r.teamName }));
  }

  /**
   * Anwesenheit speichern: die ganze Liste ersetzt die alte. Jeder zum Termin eingeladene Spieler (M14: Teilgruppe, Nominierung) braucht eine Angabe;
   * weitere Spieler des Vereins zählen als Gäste. Erst ab Beginn, nicht bei abgesagten Terminen.
   * `events.attendance_present/total` (ohne Gäste) in derselben Transaktion, damit die Zahlen nach der Löschfrist bleiben.
   */
  @Put("events/:id/attendance")
  async put(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    if (!this.mayRecord(a, team.id)) throw new ForbiddenException();
    const now = new Date();
    if (event.status === "cancelled") throw new ConflictException("Für abgesagte Termine gibt es keine Anwesenheit.");
    if (event.startsAt > now) throw new ConflictException("Anwesenheit erst ab Beginn des Termins.");
    // D3: nach der Löschfrist sind die Namen weg; ein neues Speichern würde die Zahlen am Termin überschreiben.
    if (event.startsAt.getTime() < now.getTime() - ATTENDANCE_RETENTION_DAYS * 86_400_000) throw new ConflictException("Diese Anwesenheit ist älter als 24 Monate und lässt sich nicht mehr ändern.");
    const { entries } = parse(attendanceSchema, body);
    const roster = new Set((await invitedPlayersAt(this.db, { id: event.id, teamId: team.id, subgroupId: event.subgroupId, startsAt: event.startsAt })).map((p) => p.id));
    const sent = new Set(entries.map((e) => e.playerId));
    if ([...roster].some((p) => !sent.has(p))) throw invalidInput("Für jeden Athleten im Kader eine Angabe");
    const guestIds = entries.filter((e) => !roster.has(e.playerId)).map((e) => e.playerId);
    if (guestIds.length) {
      const ok = await this.db.select({ id: s.players.id }).from(s.players)
        .where(and(inArray(s.players.id, guestIds), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
      if (ok.length !== guestIds.length) throw new NotFoundException("Athlet unbekannt");
    }
    const present = entries.filter((e) => roster.has(e.playerId) && e.status === "present").length;
    await writeWithAudit(this.db, a, "attendance:record", { eventId: id, present, total: roster.size, guests: guestIds.length }, async (tx) => {
      // Sperre auf den Termin: zwei gleichzeitige Speichern laufen nacheinander, Zeilen und Zahlen passen zusammen.
      await tx.select({ id: s.events.id }).from(s.events).where(eq(s.events.id, id)).for("update");
      // Nur entfernte Spieler löschen, die übrigen Zeilen ändern: spätere Felder an der Zeile (z. B. Minuten, Belastung) bleiben erhalten.
      const keep = entries.map((e) => e.playerId);
      await tx.delete(s.attendance).where(and(eq(s.attendance.eventId, id), keep.length ? notInArray(s.attendance.playerId, keep) : undefined));
      if (entries.length) {
        await tx.insert(s.attendance).values(entries.map((e) => ({
          eventId: id, playerId: e.playerId, status: e.status, guest: !roster.has(e.playerId), recordedByUserId: a.userId, recordedAt: now,
        }))).onConflictDoUpdate({
          target: [s.attendance.eventId, s.attendance.playerId],
          set: { status: sql`excluded.status`, guest: sql`excluded.guest`, recordedByUserId: sql`excluded.recorded_by_user_id`, recordedAt: sql`excluded.recorded_at` },
        });
      }
      await tx.update(s.events).set({ attendancePresent: present, attendanceTotal: roster.size }).where(eq(s.events.id, id));
    });
    return { present, total: roster.size, guests: guestIds.length };
  }

  /**
   * Bericht je Team und Zeitraum (Tage in der Zeitzone des Vereins): Termine mit Zahlen und Planminuten, je Spieler
   * anwesend/entschuldigt/unentschuldigt. Termine ohne bestätigte Anwesenheit zählen als „nicht erfasst“, nicht als abwesend.
   * Abgesagte Termine zählen nicht.
   */
  @Get("teams/:id/training-report")
  async report(@Param("id", uuidPipe()) teamId: string, @Query("from") from: string | undefined, @Query("to") to: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    if (!this.mayView(a, teamId)) throw new ForbiddenException();
    const q = parse(reportQuerySchema, { from: from ?? "", to: to ?? "" });
    const tz = await clubTimezone(this.db, a.clubId);
    const start = sql`(${q.from}::date)::timestamp at time zone ${tz}`;
    const end = sql`((${q.to}::date + 1))::timestamp at time zone ${tz}`;
    const events = await this.db.select({
      id: s.events.id, type: s.events.type, startsAt: s.events.startsAt, endsAt: s.events.endsAt, status: s.events.status,
      present: s.events.attendancePresent, total: s.events.attendanceTotal,
            // Mehrere Pläne an einem Termin (z. B. Torhüter extra) laufen parallel: es zählt der längste.
      plannedMinutes: sql<number>`coalesce((select max(m) from (select sum(i.duration_min) as m from training_plans p join training_plan_items i on i.plan_id = p.id
        where p.event_id = "events"."id" group by p.id) x), 0)::int`,
    }).from(s.events)
      .where(and(eq(s.events.teamId, teamId), sql`${s.events.startsAt} >= ${start}`, sql`${s.events.startsAt} < ${end}`))
      .orderBy(asc(s.events.startsAt));
    const counted = events.filter((e) => e.status !== "cancelled");
    const ids = counted.map((e) => e.id);
    const perPlayer = ids.length ? await this.db.select({
      playerId: s.attendance.playerId, firstName: s.players.firstName, lastName: s.players.lastName, anonymized: s.players.anonymizedAt,
      present: sql<number>`count(*) filter (where ${s.attendance.status} = 'present' and not ${s.attendance.guest})::int`,
      excused: sql<number>`count(*) filter (where ${s.attendance.status} = 'excused' and not ${s.attendance.guest})::int`,
      unexcused: sql<number>`count(*) filter (where ${s.attendance.status} = 'unexcused' and not ${s.attendance.guest})::int`,
      asGuest: sql<number>`count(*) filter (where ${s.attendance.status} = 'present' and ${s.attendance.guest})::int`,
    }).from(s.attendance).innerJoin(s.players, eq(s.players.id, s.attendance.playerId))
      .where(inArray(s.attendance.eventId, ids))
      .groupBy(s.attendance.playerId, s.players.firstName, s.players.lastName, s.players.anonymizedAt)
      .orderBy(asc(s.players.lastName), asc(s.players.firstName)) : [];
    // „Nicht erfasst“ je Spieler: vergangener Termin, Spieler zum Beginn im Kader und eingeladen, aber ohne gespeicherte Anwesenheit.
    const pastIds = counted.filter((e) => e.startsAt <= new Date()).map((e) => e.id);
    const missing = pastIds.length ? (await this.db.execute<{ player_id: string; first_name: string; last_name: string; n: number }>(sql`
      select tm.player_id, p.first_name, p.last_name, count(*)::int as n
      from events e
      join team_memberships tm on tm.team_id = e.team_id and tm.valid_from <= e.starts_at and (tm.valid_to is null or tm.valid_to > e.starts_at)
      join players p on p.id = tm.player_id and p.anonymized_at is null
      where e.id in (${sql.join(pastIds.map((x) => sql`${x}`), sql`, `)})
        and not exists (select 1 from attendance a where a.event_id = e.id and a.player_id = tm.player_id)
        and ${invitedSql({ id: sql`e.id`, teamId: sql`e.team_id`, subgroupId: sql`e.subgroup_id`, startsAt: sql`e.starts_at` }, sql`tm.player_id`)}
      group by tm.player_id, p.first_name, p.last_name`)).rows : [];
    const missingBy = new Map(missing.map((m) => [m.player_id, m]));
    const trainings = counted.filter((e) => e.type === "training");
    return {
      team: { id: team.id, name: team.name }, from: q.from, to: q.to, timezone: tz,
      summary: {
        trainings: trainings.length,
        recorded: counted.filter((e) => e.total !== null).length,
        notRecorded: counted.filter((e) => e.total === null && e.startsAt <= new Date()).length,
        plannedMinutes: trainings.reduce((n, e) => n + e.plannedMinutes, 0),
        cancelled: events.length - counted.length,
      },
      events: events.map((e) => ({ ...e, cancelled: e.status === "cancelled" })),
      players: [
        // Gäste zählen nur mit „anwesend als Gast“; wer nur als Gast fehlte, bekommt keine Zeile mit lauter Nullen.
        ...perPlayer.filter((p) => !p.anonymized && (p.present + p.excused + p.unexcused + p.asGuest > 0 || missingBy.has(p.playerId))).map((p) => {
          const answered = p.present + p.excused + p.unexcused;
          return {
            playerId: p.playerId, name: `${p.firstName} ${p.lastName}`, present: p.present, excused: p.excused, unexcused: p.unexcused,
            notRecorded: missingBy.get(p.playerId)?.n ?? 0, asGuest: p.asGuest, rate: answered ? Math.round((p.present / answered) * 100) : null,
          };
        }),
        ...missing.filter((m) => !perPlayer.some((p) => p.playerId === m.player_id)).map((m) => ({
          playerId: m.player_id, name: `${m.first_name} ${m.last_name}`, present: 0, excused: 0, unexcused: 0, notRecorded: m.n, asGuest: 0, rate: null,
        })),
      ].sort((x, y) => x.name.split(" ").reverse().join(" ").localeCompare(y.name.split(" ").reverse().join(" "), "de")),
    };
  }
}
