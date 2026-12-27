import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  assessmentCreateSchema, assessmentCriterionPatchSchema, assessmentCriterionSchema, assessmentOrderSchema, assessmentUpdateSchema, ASSESSMENT_MAX_CRITERIA, ASSESSMENT_SUGGESTIONS,
  assessmentDayRange, can, localDate, teamsWithAction, visiblePlayerIds, type ActorContext,
} from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, teamPlayersAt, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Criterion = typeof s.assessmentCriteria.$inferSelect;
type Assessment = typeof s.assessments.$inferSelect;
const NAME_TAKEN = "Ein Kriterium mit diesem Namen gibt es schon.";

/** Punkte zu mehreren Einschätzungen, in der Reihenfolge der Kriterien (auch archivierte, damit alte Einschätzungen ganz bleiben). */
export async function assessmentScoresOf(q: Db | Tx, assessmentIds: readonly string[]) {
  if (!assessmentIds.length) return [];
  return q.select({
    assessmentId: s.assessmentScores.assessmentId, criterionId: s.assessmentScores.criterionId, name: s.assessmentCriteria.name, scaleMax: s.assessmentCriteria.scaleMax, value: s.assessmentScores.value,
  }).from(s.assessmentScores).innerJoin(s.assessmentCriteria, eq(s.assessmentCriteria.id, s.assessmentScores.criterionId))
    .where(inArray(s.assessmentScores.assessmentId, [...assessmentIds])).orderBy(asc(s.assessmentCriteria.sort), asc(s.assessmentCriteria.name));
}

/**
 * Einschätzungen (Modul `assessments`, Standard aus). Schreiben und alles lesen: `assessment:manage` in einem Team, in dem der Spieler
 * gerade ist (so nimmt er sie beim Aufrücken mit, und ein früheres Team sieht nichts Neues). Spieler und Eltern sehen nur
 * freigegebene Einschätzungen und nie die Notiz des Trainerstabs. Kein Durchschnitt, keine Rangliste.
 */
@ApiTags("assessments")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("assessments")
export class AssessmentsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private mayTeam(a: ActorContext, teamId: string) {
    return can(a, "assessment:manage", { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  /** Kriterien pflegt, wer in irgendeinem Team Einschätzungen schreibt, dazu wer den Wertekatalog pflegt (Admin). */
  private mayCriteria(a: ActorContext) {
    const teams = teamsWithAction(a, "assessment:manage");
    return teams === "all" || teams.size > 0 || can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date());
  }

  private view(c: Criterion) {
    return { id: c.id, name: c.name, hint: c.hint, scaleMax: c.scaleMax, archived: c.archivedAt !== null };
  }

  private async list(clubId: string, q: Db | Tx = this.db) {
    return q.select().from(s.assessmentCriteria).where(eq(s.assessmentCriteria.clubId, clubId)).orderBy(asc(s.assessmentCriteria.sort), asc(s.assessmentCriteria.name));
  }

  /**
   * Sperrt den Verein, damit zwei gleichzeitige Anlagen nicht dieselbe Stelle oder zu viele Kriterien ergeben. `no key update` statt
   * `update`: Eine Einschätzung hält ihre Kriterien und braucht dann den Verein (Fremdschlüssel); sonst warten beide aufeinander.
   */
  private async lockCriteria(tx: Tx, clubId: string) {
    await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, clubId)).for("no key update");
    return this.list(clubId, tx);
  }

  private checkRoom(rows: Criterion[], more: number) {
    if (rows.filter((r) => !r.archivedAt).length + more > ASSESSMENT_MAX_CRITERIA) throw new ConflictException(`Höchstens ${ASSESSMENT_MAX_CRITERIA} aktive Kriterien.`);
  }

  // ---------- Kriterien ----------

  @Get("assessment-criteria")
  async criteria(@Req() req: any) {
    const a = requireActor(req);
    if (!this.mayCriteria(a)) throw new ForbiddenException();
    return { criteria: (await this.list(a.clubId)).map((c) => this.view(c)), suggestions: ASSESSMENT_SUGGESTIONS.length };
  }

  @Post("assessment-criteria")
  async createCriterion(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayCriteria(a)) throw new ForbiddenException();
    const v = parse(assessmentCriterionSchema, body);
    try {
      return await writeWithAudit(this.db, a, "assessment:manage", { op: "criterion:create", name: v.name }, async (tx) => {
        const rows = await this.lockCriteria(tx, a.clubId);
        this.checkRoom(rows, 1);
        const [c] = await tx.insert(s.assessmentCriteria).values({ clubId: a.clubId, ...v, sort: Math.max(0, ...rows.map((r) => r.sort)) + 10 }).returning();
        return this.view(c!);
      });
    } catch (e) { if (pgCode(e) === "23505") throw new ConflictException(NAME_TAKEN); throw e; }
  }

  /** Vorschläge übernehmen: legt nur an, was es dem Namen nach noch nicht gibt. */
  @Post("assessment-criteria/suggested")
  @HttpCode(200)
  async suggested(@Req() req: any) {
    const a = requireActor(req);
    if (!this.mayCriteria(a)) throw new ForbiddenException();
    return writeWithAudit(this.db, a, "assessment:manage", { op: "criterion:suggested" }, async (tx) => {
      const rows = await this.lockCriteria(tx, a.clubId);
      const known = new Set(rows.map((r) => r.name.toLowerCase()));
      const add = ASSESSMENT_SUGGESTIONS.filter((x) => !known.has(x.name.toLowerCase()));
      this.checkRoom(rows, add.length);
      const base = Math.max(0, ...rows.map((r) => r.sort));
      if (add.length) await tx.insert(s.assessmentCriteria).values(add.map((x, i) => ({ clubId: a.clubId, name: x.name, hint: x.hint, sort: base + (i + 1) * 10 })));
      return { added: add.length };
    });
  }

  @Put("assessment-criteria/order")
  async order(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayCriteria(a)) throw new ForbiddenException();
    const { ids } = parse(assessmentOrderSchema, body);
    return writeWithAudit(this.db, a, "assessment:manage", { op: "criterion:order" }, async (tx) => {
      const rows = await this.lockCriteria(tx, a.clubId);
      const active = rows.filter((r) => !r.archivedAt).map((r) => r.id);
      if (new Set(ids).size !== ids.length || ids.length !== active.length || !ids.every((x) => active.includes(x))) throw new ConflictException("Die Kriterien haben sich geändert. Bitte neu laden.");
      // Nach Id sperren, wie `checkScores`: sonst können sich Sortieren und Speichern einer Einschätzung gegenseitig blockieren.
      const places = ids.map((cid, i) => ({ cid, sort: (i + 1) * 10 })).sort((x, y) => (x.cid < y.cid ? -1 : 1));
      for (const { cid, sort } of places) await tx.update(s.assessmentCriteria).set({ sort }).where(eq(s.assessmentCriteria.id, cid));
      return { ok: true };
    });
  }

  @Patch("assessment-criteria/:id")
  async patchCriterion(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayCriteria(a)) throw new ForbiddenException();
    const v = parse(assessmentCriterionPatchSchema, body);
    try {
      return await writeWithAudit(this.db, a, "assessment:manage", { op: "criterion:update", criterionId: id, fields: Object.keys(v) }, async (tx) => {
        const rows = await this.lockCriteria(tx, a.clubId);
        const cur = rows.find((r) => r.id === id);
        if (!cur) throw new NotFoundException();
        if (v.archived === false && cur.archivedAt) this.checkRoom(rows, 1);
        if (v.scaleMax !== undefined && v.scaleMax !== cur.scaleMax) {
          const [used] = await tx.select({ id: s.assessmentScores.assessmentId }).from(s.assessmentScores).where(eq(s.assessmentScores.criterionId, id)).limit(1);
          // Sonst hieße „4 von 5“ plötzlich „4 von 10“.
          if (used) throw new ConflictException("Zu diesem Kriterium gibt es schon Punkte, die Skala bleibt. Lege für eine andere Skala ein neues Kriterium an.");
        }
        const [c] = await tx.update(s.assessmentCriteria).set({
          name: v.name, hint: v.hint, scaleMax: v.scaleMax,
          archivedAt: v.archived === undefined ? undefined : v.archived ? (cur.archivedAt ?? new Date()) : null,
        }).where(eq(s.assessmentCriteria.id, id)).returning();
        return this.view(c!);
      });
    } catch (e) { if (pgCode(e) === "23505") throw new ConflictException(NAME_TAKEN); throw e; }
  }

  // ---------- Einschätzungen ----------

  /** Team: wer hat wann die letzte Einschätzung bekommen. Bewusst ohne Punkte, damit keine Rangliste entsteht. */
  @Get("teams/:teamId/assessments")
  async team(@Param("teamId", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    if (!this.mayTeam(a, teamId)) throw new ForbiddenException();
    const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    const players = (await teamPlayersAt(this.db, teamId, new Date())).sort((x, y) => x.firstName.localeCompare(y.firstName, "de") || x.lastName.localeCompare(y.lastName, "de"));
    const ids = players.map((p) => p.id);
    const rows = ids.length ? await this.db.select({ playerId: s.assessments.playerId, heldOn: s.assessments.heldOn, sharedAt: s.assessments.sharedAt }).from(s.assessments)
      .where(inArray(s.assessments.playerId, ids)).orderBy(desc(s.assessments.heldOn), desc(s.assessments.createdAt)) : [];
    return {
      players: players.map((p) => {
        const mine = rows.filter((r) => r.playerId === p.id);
        return { id: p.id, name: `${p.firstName} ${p.lastName}`.trim(), count: mine.length, last: mine[0] ? { heldOn: mine[0].heldOn, shared: mine[0].sharedAt !== null } : null };
      }),
    };
  }

  /** Teams, in denen der Spieler gerade ist und die Person Einschätzungen schreibt. Leer = kein Recht als Trainerstab. */
  private async managedTeams(a: ActorContext, playerId: string) {
    return (await playerTeamIdsAt(this.db, playerId, new Date())).filter((t) => this.mayTeam(a, t));
  }

  private async player(a: ActorContext, id: string) {
    const [p] = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName }).from(s.players)
      .where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    return p;
  }

  /** Verlauf eines Spielers. Trainerstab: alles. Spieler selbst und Eltern: nur freigegebene, ohne Notiz des Trainerstabs. */
  @Get("players/:id/assessments")
  async ofPlayer(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const p = await this.player(a, id);
    const teamIds = await this.managedTeams(a, id);
    const canManage = teamIds.length > 0;
    if (!canManage && !visiblePlayerIds(a, new Date()).has(id)) throw new NotFoundException();
    const rows = await this.db.select({ x: s.assessments, team: s.teams.name, author: s.users.name }).from(s.assessments)
      .innerJoin(s.teams, eq(s.teams.id, s.assessments.teamId)).leftJoin(s.users, eq(s.users.id, s.assessments.createdBy))
      .where(and(eq(s.assessments.playerId, id), eq(s.assessments.clubId, a.clubId), canManage ? undefined : isNotNull(s.assessments.sharedAt)))
      .orderBy(desc(s.assessments.heldOn), desc(s.assessments.createdAt));
    const scores = await assessmentScoresOf(this.db, rows.map((r) => r.x.id));
    const teams = canManage ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, teamIds)).orderBy(asc(s.teams.name)) : [];
    return {
      canManage, name: `${p.firstName} ${p.lastName}`.trim(), teams,
      criteria: canManage ? (await this.list(a.clubId)).filter((c) => !c.archivedAt).map((c) => this.view(c)) : [],
      items: rows.map(({ x, team, author }) => ({
        id: x.id, heldOn: x.heldOn, team, author, strengths: x.strengths, goals: x.goals, shared: x.sharedAt !== null,
        scores: scores.filter((y) => y.assessmentId === x.id).map(({ assessmentId: _a, ...y }) => y),
        ...(canManage ? { staffNote: x.staffNote, revision: x.revision } : {}),
      })),
    };
  }

  /** Punkte passen zu den Kriterien des Vereins. Archivierte nur, wenn sie an dieser Einschätzung schon standen. */
  private async checkScores(tx: Tx, clubId: string, scores: { criterionId: string; value: number }[], before: ReadonlySet<string>) {
    // `for share`: Die Skala eines Kriteriums ändert sich nicht, während Punkte dazu gespeichert werden. Reihenfolge wie beim Sortieren (`order`).
    const rows = scores.length ? await tx.select().from(s.assessmentCriteria)
      .where(and(eq(s.assessmentCriteria.clubId, clubId), inArray(s.assessmentCriteria.id, scores.map((x) => x.criterionId)))).orderBy(asc(s.assessmentCriteria.id)).for("share") : [];
    for (const x of scores) {
      const c = rows.find((r) => r.id === x.criterionId);
      if (!c || (c.archivedAt && !before.has(c.id))) throw invalidInput("Ein Kriterium gibt es nicht mehr. Bitte neu laden.");
      if (x.value > c.scaleMax) throw invalidInput(`${c.name}: höchstens ${c.scaleMax} Punkte`);
    }
  }

  /** Das Datum ist auch der Beginn der Löschfrist, deshalb begrenzt der Server es in beide Richtungen. */
  private async checkDay(clubId: string, heldOn: string) {
    const [club] = await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, clubId));
    const { min, max } = assessmentDayRange(localDate(new Date(), club!.tz));
    if (heldOn < min || heldOn > max) throw invalidInput("Das Datum darf höchstens 24 Monate zurückliegen und nicht in der Zukunft sein.");
  }

  @Post("players/:id/assessments")
  async create(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    await this.player(a, id);
    const teamIds = await this.managedTeams(a, id);
    if (!teamIds.length) throw new NotFoundException();
    const { scores, shared, teamId, ...v } = parse(assessmentCreateSchema, body);
    if (!teamIds.includes(teamId)) throw invalidInput("Der Spieler gehört nicht zu diesem Team");
    await this.checkDay(a.clubId, v.heldOn);
    // Ins Protokoll kommen nur Kennungen, keine Punkte und keine Texte.
    return writeWithAudit(this.db, a, "assessment:manage", { op: "assessment:create", playerId: id, shared }, async (tx) => {
      // Gleichzeitiges Anonymisieren hält die Zeile gesperrt: danach darf zu diesem Spieler nichts mehr entstehen.
      const [p] = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, id), isNull(s.players.anonymizedAt))).for("share");
      if (!p || !(await playerTeamIdsAt(tx, id, new Date())).includes(teamId)) throw new NotFoundException();
      await this.checkScores(tx, a.clubId, scores, new Set());
      const [x] = await tx.insert(s.assessments).values({ clubId: a.clubId, playerId: id, teamId, ...v, sharedAt: shared ? new Date() : null, createdBy: a.userId }).returning({ id: s.assessments.id });
      if (scores.length) await tx.insert(s.assessmentScores).values(scores.map((y) => ({ assessmentId: x!.id, clubId: a.clubId, ...y })));
      return { id: x!.id };
    });
  }

  private async managed(a: ActorContext, id: string): Promise<Assessment> {
    const [x] = await this.db.select().from(s.assessments).where(and(eq(s.assessments.id, id), eq(s.assessments.clubId, a.clubId)));
    if (!x || !(await this.managedTeams(a, x.playerId)).length) throw new NotFoundException();
    return x;
  }

  @Put("assessments/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const cur = await this.managed(a, id);
    const { scores, shared, revision, ...v } = parse(assessmentUpdateSchema, body);
    if (v.heldOn !== cur.heldOn) await this.checkDay(a.clubId, v.heldOn);
    return writeWithAudit(this.db, a, "assessment:manage", { op: "assessment:update", assessmentId: id, playerId: cur.playerId, shared }, async (tx) => {
      const before = new Set((await tx.select({ id: s.assessmentScores.criterionId }).from(s.assessmentScores).where(eq(s.assessmentScores.assessmentId, id))).map((r) => r.id));
      await this.checkScores(tx, a.clubId, scores, before);
      const [x] = await tx.update(s.assessments).set({
        ...v, sharedAt: shared ? sql`coalesce(${s.assessments.sharedAt}, now())` : null, revision: revision + 1, updatedAt: new Date(),
      }).where(and(eq(s.assessments.id, id), eq(s.assessments.revision, revision))).returning({ id: s.assessments.id, revision: s.assessments.revision });
      if (!x) throw new ConflictException("Inzwischen hat jemand anders gespeichert. Bitte neu laden.");
      await tx.delete(s.assessmentScores).where(eq(s.assessmentScores.assessmentId, id));
      if (scores.length) await tx.insert(s.assessmentScores).values(scores.map((y) => ({ assessmentId: id, clubId: a.clubId, ...y })));
      return x;
    });
  }

  @Delete("assessments/:id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const cur = await this.managed(a, id);
    await writeWithAudit(this.db, a, "assessment:manage", { op: "assessment:delete", assessmentId: id, playerId: cur.playerId }, async (tx) => {
      await tx.delete(s.assessments).where(eq(s.assessments.id, id));
    });
  }
}
