import { Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  can, localDate, localToUtc, MEASURE_MAX_DAYS, measureEventSchema, measureParticipantStatusSchema, measureParticipantsSchema, measureSchema,
  measureTaskSchema, measureTaskUpdateSchema, measureUpdateSchema, taskProgress, visiblePlayerIds, type ActorContext,
} from "@openhockey/shared";
import { personInClub, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Measure = typeof s.measures.$inferSelect;
/** Namen wie im Telefonbuch (Umlaute richtig, „U9“ vor „U11“). */
const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
const compareNames = (x: string, y: string) => collator.compare(x, y);
/** Wie viel jemand von einer Maßnahme sieht: alles und ändern, alles lesen (Trainerstab der Teams, Teilnehmer aus dem Stab), nur das Eigene. */
type Level = "manage" | "full" | "own";

const dayAfter = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const dayBefore = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

/**
 * #93 Maßnahmen über mehrere Teams (Lehrgang, Turnier, Fahrt). Pflege mit `measure:manage` (Admin, über Gruppen vergebbar).
 * Lesen: wer in einem der Teams Zusagen mit Namen sieht, und Personen, die selbst teilnehmen. Spieler und Eltern sehen nur
 * Rahmen, Termine und die eigene Antwort, keine fremden Namen und keine Aufgaben.
 */
@ApiTags("measures")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("measures")
export class MeasuresController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private mayManage(a: ActorContext, now = new Date()) {
    return can(a, "measure:manage", { type: "club", clubId: a.clubId }, now);
  }

  /** Spieler, für die die Person antworten darf: sie selbst und Kinder mit Stellvertretung und Zusagerecht. */
  private answerablePlayers(a: ActorContext, now: Date) {
    const visible = visiblePlayerIds(a, now);
    const ids = new Set<string>();
    if (a.ownPlayer && visible.has(a.ownPlayer.playerId)) ids.add(a.ownPlayer.playerId);
    for (const c of a.children) if (c.canRsvp && visible.has(c.playerId)) ids.add(c.playerId);
    return ids;
  }

  private async measure(q: Db | Tx, id: string, a: ActorContext) {
    const [m] = await q.select().from(s.measures).where(and(eq(s.measures.id, id), eq(s.measures.clubId, a.clubId)));
    if (!m) throw new NotFoundException();
    return m;
  }

  private async teamIdsOf(q: Db | Tx, measureIds: string[]) {
    if (!measureIds.length) return new Map<string, string[]>();
    const rows = await q.select().from(s.measureTeams).where(inArray(s.measureTeams.measureId, measureIds));
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.measureId, [...(out.get(r.measureId) ?? []), r.teamId]);
    return out;
  }

  /** Sichtstufe; null = nicht sichtbar (404, kein Hinweis auf die Maßnahme). */
  private async level(a: ActorContext, m: Measure, teamIds: string[], now: Date): Promise<Level | null> {
    if (this.mayManage(a, now)) return "manage";
    if (teamIds.some((teamId) => can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId }, now))) return "full";
    const players = [...visiblePlayerIds(a, now)];
    const mine = await this.db.select({ userId: s.measureParticipants.userId, playerId: s.measureParticipants.playerId }).from(s.measureParticipants)
      .where(and(eq(s.measureParticipants.measureId, m.id), or(eq(s.measureParticipants.userId, a.userId), players.length ? inArray(s.measureParticipants.playerId, players) : undefined)));
    if (mine.some((x) => x.userId === a.userId)) return "full";
    return mine.length ? "own" : null;
  }

  private async load(id: string, a: ActorContext, now: Date) {
    const m = await this.measure(this.db, id, a);
    const teamIds = (await this.teamIdsOf(this.db, [m.id])).get(m.id) ?? [];
    const level = await this.level(a, m, teamIds, now);
    if (!level) throw new NotFoundException();
    return { m, teamIds, level };
  }

  private async assertTeams(q: Db | Tx, a: ActorContext, teamIds: string[]) {
    const ids = [...new Set(teamIds)];
    const rows = await q.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.clubId, a.clubId), inArray(s.teams.id, ids)));
    if (rows.length !== ids.length) throw invalidInput("Team nicht gefunden");
    return ids;
  }

  /** Mögliche Teilnehmer: Kader und Trainerstab der Teams, deren Zugehörigkeit den Zeitraum der Maßnahme berührt. */
  private async candidates(q: Db | Tx, a: ActorContext, m: Pick<Measure, "startsOn" | "endsOn">, teamIds: string[]) {
    if (!teamIds.length) return { players: [], staff: [] };
    const tz = await clubTimezone(q, a.clubId);
    const from = localToUtc(`${m.startsOn}T00:00`, tz);
    const to = localToUtc(`${dayAfter(m.endsOn)}T00:00`, tz);
    const players = await q.select({ playerId: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, teamId: s.teamMemberships.teamId })
      .from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(inArray(s.teamMemberships.teamId, teamIds), isNull(s.players.anonymizedAt), lt(s.teamMemberships.validFrom, to),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, from))));
    const staff = await q.select({ userId: s.users.id, name: s.users.name, teamId: s.staffAssignments.teamId, role: s.staffAssignments.role })
      .from(s.staffAssignments).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId))
      .where(and(inArray(s.staffAssignments.teamId, teamIds), lt(s.staffAssignments.validFrom, to),
        or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, from))));
    return { players, staff };
  }

  /** Spieler, die nach einer Teamänderung nicht mehr in Frage kommen, fallen aus der Teilnehmerliste (Personen bleiben). */
  private async pruneParticipants(tx: Tx, a: ActorContext, m: Pick<Measure, "id" | "startsOn" | "endsOn">, teamIds: string[]) {
    const c = await this.candidates(tx, a, m, teamIds);
    const keep = [...new Set(c.players.map((p) => p.playerId))];
    await tx.delete(s.measureParticipants).where(and(eq(s.measureParticipants.measureId, m.id), sql`${s.measureParticipants.playerId} IS NOT NULL`,
      keep.length ? sql`${s.measureParticipants.playerId} NOT IN (${sql.join(keep.map((k) => sql`${k}`), sql`, `)})` : undefined));
  }

  @Get("measures")
  async list(@Query("scope") scope: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const today = localDate(now, await clubTimezone(this.db, a.clubId));
    const past = scope === "past";
    const all = await this.db.select().from(s.measures)
      .where(and(eq(s.measures.clubId, a.clubId), past ? lt(s.measures.endsOn, today) : gte(s.measures.endsOn, today)))
      .orderBy(past ? sql`${s.measures.startsOn} desc` : asc(s.measures.startsOn)).limit(200);
    const teamsOf = await this.teamIdsOf(this.db, all.map((m) => m.id));
    const manage = this.mayManage(a, now);
    const players = [...visiblePlayerIds(a, now)];
    const mine = all.length ? await this.db.select({ measureId: s.measureParticipants.measureId, userId: s.measureParticipants.userId, playerId: s.measureParticipants.playerId, status: s.measureParticipants.status })
      .from(s.measureParticipants)
      .where(and(inArray(s.measureParticipants.measureId, all.map((m) => m.id)), or(eq(s.measureParticipants.userId, a.userId), players.length ? inArray(s.measureParticipants.playerId, players) : undefined))) : [];
    const visible = all.filter((m) => manage || mine.some((x) => x.measureId === m.id)
      || (teamsOf.get(m.id) ?? []).some((teamId) => can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId }, now)));
    const ids = visible.map((m) => m.id);
    const counts = ids.length ? await this.db.select({ measureId: s.measureParticipants.measureId, status: s.measureParticipants.status, n: sql<number>`count(*)::int` })
      .from(s.measureParticipants).where(inArray(s.measureParticipants.measureId, ids)).groupBy(s.measureParticipants.measureId, s.measureParticipants.status) : [];
    const tasks = ids.length ? await this.db.select({ measureId: s.measureTasks.measureId, status: s.measureTasks.status, dueOn: s.measureTasks.dueOn })
      .from(s.measureTasks).where(inArray(s.measureTasks.measureId, ids)) : [];
    const teamNames = await this.teamNames([...new Set([...teamsOf.values()].flat())]);
    return {
      canManage: manage,
      measures: visible.map((m) => {
        const tIds = teamsOf.get(m.id) ?? [];
        const ownOnly = !manage && !tIds.some((teamId) => can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId }, now)) && !mine.some((x) => x.measureId === m.id && x.userId === a.userId);
        const n = (st: string) => counts.filter((c) => c.measureId === m.id && c.status === st).reduce((x, c) => x + c.n, 0);
        return {
          id: m.id, title: m.title, kind: m.kind, startsOn: m.startsOn, endsOn: m.endsOn, location: m.location,
          teams: tIds.map((id) => ({ id, name: teamNames.get(id) ?? "" })).sort((x, y) => compareNames(x.name, y.name)),
          participants: { invited: n("invited"), confirmed: n("confirmed"), declined: n("declined") },
          // Aufgaben nur für die, die sie auch sehen (nicht Spieler und Eltern).
          tasks: ownOnly ? null : taskProgress(tasks.filter((t) => t.measureId === m.id), today),
          mine: mine.filter((x) => x.measureId === m.id).map((x) => ({ playerId: x.playerId, self: x.userId === a.userId, status: x.status })),
        };
      }),
    };
  }

  private async teamNames(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, ids));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  @Post("measures")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const { teamIds, ...input } = parse(measureSchema, body);
    const ids = await this.assertTeams(this.db, a, teamIds);
    return writeWithAudit(this.db, a, "measure:manage", { op: "create", title: input.title, kind: input.kind, startsOn: input.startsOn, endsOn: input.endsOn, teamIds: ids }, async (tx) => {
      const [m] = await tx.insert(s.measures).values({ clubId: a.clubId, ...input, location: input.location ?? null, note: input.note ?? null, createdBy: a.userId }).returning();
      await tx.insert(s.measureTeams).values(ids.map((teamId) => ({ measureId: m!.id, teamId })));
      return { id: m!.id };
    });
  }

  @Get("measures/:id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const { m, teamIds, level } = await this.load(id, a, now);
    const tz = await clubTimezone(this.db, a.clubId);
    const today = localDate(now, tz);
    const teamNames = await this.teamNames(teamIds);
    const events = await this.db.select().from(s.measureEvents).where(eq(s.measureEvents.measureId, m.id)).orderBy(asc(s.measureEvents.startsAt));
    const parts = await this.db.select({
      id: s.measureParticipants.id, playerId: s.measureParticipants.playerId, userId: s.measureParticipants.userId, function: s.measureParticipants.function,
      status: s.measureParticipants.status, answeredAt: s.measureParticipants.answeredAt,
      firstName: s.players.firstName, lastName: s.players.lastName, anonymizedAt: s.players.anonymizedAt, userName: s.users.name,
    }).from(s.measureParticipants)
      .leftJoin(s.players, eq(s.players.id, s.measureParticipants.playerId)).leftJoin(s.users, eq(s.users.id, s.measureParticipants.userId))
      .where(eq(s.measureParticipants.measureId, m.id));
    const answerable = this.answerablePlayers(a, now);
    const counts = { invited: 0, confirmed: 0, declined: 0 };
    for (const p of parts) counts[p.status] += 1;
    const base = {
      id: m.id, title: m.title, kind: m.kind, startsOn: m.startsOn, endsOn: m.endsOn, location: m.location, note: m.note,
      teams: teamIds.map((tid) => ({ id: tid, name: teamNames.get(tid) ?? "" })).sort((x, y) => compareNames(x.name, y.name)),
      events: events.map((e) => ({ id: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, location: e.location, note: e.note })),
      counts, level, canManage: level === "manage",
    };
    const mine = parts.filter((p) => p.userId === a.userId || (p.playerId && visiblePlayerIds(a, now).has(p.playerId)))
      .map((p) => ({ id: p.id, playerId: p.playerId, self: p.userId === a.userId, name: p.playerId ? p.firstName : p.userName, status: p.status,
        canAnswer: p.userId === a.userId || (!!p.playerId && answerable.has(p.playerId)) }));
    if (level === "own") return { ...base, mine, players: null, staff: null, tasks: null };
    const tasks = await this.db.select({ id: s.measureTasks.id, title: s.measureTasks.title, assigneeUserId: s.measureTasks.assigneeUserId, assigneeName: s.users.name,
      dueOn: s.measureTasks.dueOn, status: s.measureTasks.status, note: s.measureTasks.note, doneAt: s.measureTasks.doneAt })
      .from(s.measureTasks).leftJoin(s.users, eq(s.users.id, s.measureTasks.assigneeUserId))
      .where(eq(s.measureTasks.measureId, m.id)).orderBy(sql`${s.measureTasks.dueOn} asc nulls last`, asc(s.measureTasks.createdAt));
    return {
      ...base, mine,
      players: parts.filter((p) => p.playerId && !p.anonymizedAt).map((p) => ({ id: p.id, playerId: p.playerId!, firstName: p.firstName!, lastName: p.lastName!, status: p.status, answeredAt: p.answeredAt }))
        .sort((x, y) => compareNames(x.lastName, y.lastName) || compareNames(x.firstName, y.firstName)),
      staff: parts.filter((p) => p.userId).map((p) => ({ id: p.id, userId: p.userId!, name: p.userName ?? "", function: p.function, status: p.status }))
        .sort((x, y) => compareNames(x.name, y.name)),
      tasks: tasks.map((t) => ({ ...t, overdue: t.status !== "done" && !!t.dueOn && t.dueOn < today, canSetStatus: level === "manage" || t.assigneeUserId === a.userId })),
      progress: taskProgress(tasks, today),
    };
  }

  @Patch("measures/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const m = await this.measure(this.db, id, a);
    const { teamIds, ...input } = parse(measureUpdateSchema, body);
    const next = { startsOn: input.startsOn ?? m.startsOn, endsOn: input.endsOn ?? m.endsOn };
    if (next.endsOn < next.startsOn) throw invalidInput("Das Ende liegt vor dem Beginn");
    // Nur ein Datum geändert: die Höchstdauer gilt für den neuen Zeitraum (das Schema prüft sie nur mit beiden Daten).
    if ((Date.parse(next.endsOn) - Date.parse(next.startsOn)) / 86_400_000 > MEASURE_MAX_DAYS) throw invalidInput(`Eine Maßnahme darf höchstens ${MEASURE_MAX_DAYS} Tage dauern`);
    const ids = teamIds ? await this.assertTeams(this.db, a, teamIds) : undefined;
    return writeWithAudit(this.db, a, "measure:manage", { op: "update", measureId: id, ...input, ...(ids && { teamIds: ids }) }, async (tx) => {
      await tx.update(s.measures).set({ ...input, updatedAt: new Date() }).where(eq(s.measures.id, id));
      if (ids) {
        await tx.delete(s.measureTeams).where(eq(s.measureTeams.measureId, id));
        await tx.insert(s.measureTeams).values(ids.map((teamId) => ({ measureId: id, teamId })));
      }
      if (ids || input.startsOn || input.endsOn) {
        const current = ids ?? ((await this.teamIdsOf(tx, [id])).get(id) ?? []);
        await this.pruneParticipants(tx, a, { id, ...next }, current);
      }
      return { ok: true };
    });
  }

  @Delete("measures/:id")
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const m = await this.measure(this.db, id, a);
    await writeWithAudit(this.db, a, "measure:manage", { op: "delete", measureId: id, title: m.title }, (tx) => tx.delete(s.measures).where(eq(s.measures.id, id)));
    return { ok: true };
  }

  /** Auswahl für die Teilnehmer: Kader und Trainerstab der Teams, nach Team. */
  @Get("measures/:id/candidates")
  async candidateList(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const m = await this.measure(this.db, id, a);
    const teamIds = (await this.teamIdsOf(this.db, [m.id])).get(m.id) ?? [];
    const c = await this.candidates(this.db, a, m, teamIds);
    const names = await this.teamNames(teamIds);
    const uniq = <T>(rows: T[], key: (r: T) => string) => { const seen = new Set<string>(); return rows.filter((r) => { const k = key(r); if (seen.has(k)) return false; seen.add(k); return true; }); };
    return {
      teams: teamIds.map((tid) => ({
        id: tid, name: names.get(tid) ?? "",
        players: uniq(c.players.filter((p) => p.teamId === tid), (p) => p.playerId).map(({ playerId, firstName, lastName }) => ({ playerId, firstName, lastName }))
          .sort((x, y) => compareNames(x.lastName, y.lastName) || compareNames(x.firstName, y.firstName)),
        staff: uniq(c.staff.filter((x) => x.teamId === tid), (x) => x.userId).map(({ userId, name, role }) => ({ userId, name, role })).sort((x, y) => compareNames(x.name, y.name)),
      })).sort((x, y) => compareNames(x.name, y.name)),
    };
  }

  @Put("measures/:id/participants")
  async setParticipants(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const m = await this.measure(this.db, id, a);
    const input = parse(measureParticipantsSchema, body);
    const playerIds = [...new Set(input.playerIds)];
    const staff = [...new Map(input.staff.map((x) => [x.userId, x])).values()];
    const teamIds = (await this.teamIdsOf(this.db, [m.id])).get(m.id) ?? [];
    const c = await this.candidates(this.db, a, m, teamIds);
    const allowed = new Set(c.players.map((p) => p.playerId));
    if (playerIds.some((p) => !allowed.has(p))) throw invalidInput("Spieler gehört zu keinem Team der Maßnahme");
    // Personen: Trainerstab der Teams oder sonst jemand aus dem Verein (Begleitung, Fahrer, Physio).
    for (const x of staff) if (!(await personInClub(this.db, x.userId, a.clubId))) throw new NotFoundException("Person nicht gefunden");
    return writeWithAudit(this.db, a, "measure:manage", { op: "participants", measureId: id, players: playerIds.length, staff: staff.length }, async (tx) => {
      // Gleichzeitiges Speichern zweier Personen: die zweite wartet und liest danach den neuen Stand.
      await tx.select({ id: s.measures.id }).from(s.measures).where(eq(s.measures.id, id)).for("update");
      const existing = await tx.select().from(s.measureParticipants).where(eq(s.measureParticipants.measureId, id));
      const gone = existing.filter((e) => (e.playerId && !playerIds.includes(e.playerId)) || (e.userId && !staff.some((x) => x.userId === e.userId)));
      if (gone.length) await tx.delete(s.measureParticipants).where(inArray(s.measureParticipants.id, gone.map((g) => g.id)));
      const newPlayers = playerIds.filter((p) => !existing.some((e) => e.playerId === p));
      const newStaff = staff.filter((x) => !existing.some((e) => e.userId === x.userId));
      if (newPlayers.length || newStaff.length) {
        await tx.insert(s.measureParticipants).values([
          ...newPlayers.map((playerId) => ({ measureId: id, playerId })),
          ...newStaff.map((x) => ({ measureId: id, userId: x.userId, function: x.function ?? null })),
        ]);
      }
      for (const x of staff) {
        const e = existing.find((r) => r.userId === x.userId);
        if (e && (e.function ?? null) !== (x.function ?? null)) await tx.update(s.measureParticipants).set({ function: x.function ?? null }).where(eq(s.measureParticipants.id, e.id));
      }
      return { players: playerIds.length, staff: staff.length, added: newPlayers.length + newStaff.length, removed: gone.length };
    });
  }

  /** Zusage oder Absage: Verantwortliche für alle, sonst die Person für sich und Eltern bzw. Spieler für den Spieler. */
  @Patch("measure-participants/:id")
  async answer(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [p] = await this.db.select({ id: s.measureParticipants.id, measureId: s.measureParticipants.measureId, playerId: s.measureParticipants.playerId, userId: s.measureParticipants.userId })
      .from(s.measureParticipants).innerJoin(s.measures, eq(s.measures.id, s.measureParticipants.measureId))
      .where(and(eq(s.measureParticipants.id, id), eq(s.measures.clubId, a.clubId)));
    if (!p) throw new NotFoundException();
    const may = this.mayManage(a, now) || p.userId === a.userId || (!!p.playerId && this.answerablePlayers(a, now).has(p.playerId));
    if (!may) {
      const m = await this.measure(this.db, p.measureId, a);
      const level = await this.level(a, m, (await this.teamIdsOf(this.db, [m.id])).get(m.id) ?? [], now);
      throw level ? new ForbiddenException() : new NotFoundException();
    }
    const { status } = parse(measureParticipantStatusSchema, body);
    await writeWithAudit(this.db, a, "rsvp:answer", { op: "measure:answer", measureId: p.measureId, participantId: id, status, ...(p.playerId && { playerId: p.playerId }) }, (tx) =>
      tx.update(s.measureParticipants).set({ status, answeredByUserId: a.userId, answeredAt: now }).where(eq(s.measureParticipants.id, id)));
    return { id, status };
  }

  /** Termin der Maßnahme: vom Tag vor dem Beginn (Anreise) bis zum Tag nach dem Ende (Abreise). */
  private async assertEventInRange(a: ActorContext, m: Measure, startsAt: Date, endsAt: Date) {
    const tz = await clubTimezone(this.db, a.clubId);
    const from = localDate(startsAt, tz), to = localDate(endsAt, tz);
    if (from < dayBefore(m.startsOn) || to > dayAfter(m.endsOn)) throw invalidInput("Der Termin liegt außerhalb des Zeitraums der Maßnahme");
    if (endsAt.getTime() - startsAt.getTime() > 14 * 86_400_000) throw invalidInput("Ein Termin darf höchstens 14 Tage dauern");
  }

  @Post("measures/:id/events")
  async addEvent(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const m = await this.measure(this.db, id, a);
    const input = parse(measureEventSchema, body);
    await this.assertEventInRange(a, m, input.startsAt, input.endsAt);
    return writeWithAudit(this.db, a, "measure:manage", { op: "event:create", measureId: id, title: input.title }, async (tx) =>
      ({ id: (await tx.insert(s.measureEvents).values({ measureId: id, ...input, location: input.location ?? null, note: input.note ?? null }).returning())[0]!.id }));
  }

  private async eventOf(id: string, a: ActorContext) {
    const [e] = await this.db.select({ e: s.measureEvents, m: s.measures }).from(s.measureEvents).innerJoin(s.measures, eq(s.measures.id, s.measureEvents.measureId))
      .where(and(eq(s.measureEvents.id, id), eq(s.measures.clubId, a.clubId)));
    if (!e) throw new NotFoundException();
    return e;
  }

  @Patch("measure-events/:id")
  async updateEvent(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const { e, m } = await this.eventOf(id, a);
    const input = parse(measureEventSchema, { title: e.title, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt.toISOString(), location: e.location, note: e.note, ...(body as object) });
    await this.assertEventInRange(a, m, input.startsAt, input.endsAt);
    await writeWithAudit(this.db, a, "measure:manage", { op: "event:update", measureId: m.id, eventId: id }, (tx) =>
      tx.update(s.measureEvents).set({ ...input, location: input.location ?? null, note: input.note ?? null }).where(eq(s.measureEvents.id, id)));
    return { ok: true };
  }

  @Delete("measure-events/:id")
  async removeEvent(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const { m } = await this.eventOf(id, a);
    await writeWithAudit(this.db, a, "measure:manage", { op: "event:delete", measureId: m.id, eventId: id }, (tx) => tx.delete(s.measureEvents).where(eq(s.measureEvents.id, id)));
    return { ok: true };
  }

  private async assertAssignee(a: ActorContext, userId: string | null | undefined) {
    if (userId && !(await personInClub(this.db, userId, a.clubId))) throw new NotFoundException("Person nicht gefunden");
  }

  @Post("measures/:id/tasks")
  async addTask(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    await this.measure(this.db, id, a);
    const input = parse(measureTaskSchema, body);
    await this.assertAssignee(a, input.assigneeUserId);
    const status = input.status ?? "open";
    return writeWithAudit(this.db, a, "measure:manage", { op: "task:create", measureId: id, title: input.title }, async (tx) =>
      ({ id: (await tx.insert(s.measureTasks).values({ measureId: id, title: input.title, assigneeUserId: input.assigneeUserId ?? null, dueOn: input.dueOn ?? null,
        status, note: input.note ?? null, doneAt: status === "done" ? new Date() : null }).returning())[0]!.id }));
  }

  /** Verantwortliche ändern alles; wer die Aufgabe hat, nur ihren Status. */
  @Patch("measure-tasks/:id")
  async updateTask(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [row] = await this.db.select({ t: s.measureTasks, m: s.measures }).from(s.measureTasks).innerJoin(s.measures, eq(s.measures.id, s.measureTasks.measureId))
      .where(and(eq(s.measureTasks.id, id), eq(s.measures.clubId, a.clubId)));
    if (!row) throw new NotFoundException();
    const input = parse(measureTaskUpdateSchema, body);
    const manage = this.mayManage(a, now);
    if (!manage) {
      if (row.t.assigneeUserId !== a.userId) {
        const level = await this.level(a, row.m, (await this.teamIdsOf(this.db, [row.m.id])).get(row.m.id) ?? [], now);
        throw level && level !== "own" ? new ForbiddenException() : new NotFoundException();
      }
      if (Object.keys(input).some((k) => k !== "status")) throw new ForbiddenException();
    }
    if (input.assigneeUserId !== undefined) await this.assertAssignee(a, input.assigneeUserId);
    const set: Partial<typeof s.measureTasks.$inferInsert> = { ...input };
    if (input.status) set.doneAt = input.status === "done" ? (row.t.status === "done" ? row.t.doneAt : now) : null;
    if (Object.keys(set).length === 0) return { ok: true };
    await writeWithAudit(this.db, a, "measure:manage", { op: "task:update", measureId: row.m.id, taskId: id, ...input }, (tx) =>
      tx.update(s.measureTasks).set(set).where(eq(s.measureTasks.id, id)));
    return { ok: true };
  }

  @Delete("measure-tasks/:id")
  async removeTask(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayManage(a)) throw new ForbiddenException();
    const [row] = await this.db.select({ id: s.measureTasks.id, measureId: s.measureTasks.measureId }).from(s.measureTasks).innerJoin(s.measures, eq(s.measures.id, s.measureTasks.measureId))
      .where(and(eq(s.measureTasks.id, id), eq(s.measures.clubId, a.clubId)));
    if (!row) throw new NotFoundException();
    await writeWithAudit(this.db, a, "measure:manage", { op: "task:delete", measureId: row.measureId, taskId: id }, (tx) => tx.delete(s.measureTasks).where(eq(s.measureTasks.id, id)));
    return { ok: true };
  }
}


