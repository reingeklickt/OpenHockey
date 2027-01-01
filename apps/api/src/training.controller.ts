import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Query, Req, Res, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Response } from "express";
import { z } from "zod";
import {
  can, exerciseSchema, planSchema, teamsWithAction, visiblePlayerIds, type ActorContext,
} from "@openhockey/shared";
import { schema as s, teamPlayersAt, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { CostlyRoute, IMAGE_LIMIT } from "./costly";
import { loadEventFor } from "./event-access";
import { toExerciseImage } from "./exercise-image";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { likePattern } from "./person-list";
import { DB } from "./tokens";

const LIST_LIMIT = 200;
/** Ab welchem Eintrag eine lange Liste weitergeht. */
const offsetSchema = z.coerce.number().int().min(0).max(100_000).default(0);
const PLAN_KINDS = ["templates", "plans"] as const;
const archiveSchema = z.object({ archived: z.boolean() }).strict();
const copySchema = z.object({ eventId: z.string().uuid().nullable().default(null), teamId: z.string().uuid().nullable().optional(), title: z.string().trim().min(1).max(120).regex(/^[^\r\n]*$/).optional() }).strict();

/** Darf die Person den Katalog nutzen? Wer in irgendeinem Team Training plant (Trainerstab, Admin, Gruppenrecht). */
export function mayUseCatalog(a: ActorContext): boolean {
  const t = teamsWithAction(a, "training:plan");
  return t === "all" || t.size > 0;
}

/** Übungen, die die Person sieht: im eigenen Verein, für den Verein freigegeben oder selbst angelegt. */
export function exerciseScope(a: ActorContext): SQL {
  return and(eq(s.exercises.clubId, a.clubId), or(eq(s.exercises.visibility, "club"), eq(s.exercises.authorUserId, a.userId)))!;
}

const isAdmin = (a: ActorContext) => can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());

/**
 * M13 Teil A und B: Übungskatalog und Trainingspläne (Plan docs/M13-Plan.md).
 * Katalog: wer `training:plan` in irgendeinem Team hat. Pläne: `training:plan` im Team des Plans; Spieler und Eltern
 * lesen einen Plan nur am Termin und nur, wenn er für Spieler sichtbar ist (`visible_to_players`).
 */
@ApiTags("training")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("training")
export class TrainingController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private requireCatalog(a: ActorContext) {
    if (!mayUseCatalog(a)) throw new ForbiddenException("Den Übungskatalog nutzt, wer Training plant.");
  }

  private async loadExercise(a: ActorContext, id: string) {
    const [row] = await this.db.select({ ex: s.exercises, authorName: s.users.name, hasImage: sql<boolean>`exists (select 1 from exercise_images i where i.exercise_id = ${s.exercises.id})` })
      .from(s.exercises).leftJoin(s.users, eq(s.users.id, s.exercises.authorUserId))
      .where(and(eq(s.exercises.id, id), exerciseScope(a)));
    if (!row) throw new NotFoundException();
    return row;
  }

  private assertMayEdit(a: ActorContext, ex: { authorUserId: string | null }) {
    if (ex.authorUserId !== a.userId && !isAdmin(a)) throw new ForbiddenException("Ändern darf, wer die Übung angelegt hat, oder ein Admin.");
  }

  // ---------- Teil A: Übungskatalog ----------

  @Get("exercises")
  async listExercises(@Query("q") q: string | undefined, @Query("tag") tag: string | undefined, @Query("archived") archived: string | undefined, @Query("offset") rawOffset: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const offset = parse(offsetSchema, rawOffset, "offset");
    const text = (q ?? "").trim().slice(0, 80);
    const t = (tag ?? "").trim().toLocaleLowerCase("de-DE").slice(0, 30);
    const p = text ? likePattern(text) : null;
    // Liste, Anzahl und Schlagwörter gelten für denselben Bestand (#373).
    const stock = archived === "1" ? isNotNull(s.exercises.archivedAt) : isNull(s.exercises.archivedAt);
    const where = and(exerciseScope(a), stock,
      p ? or(sql`lower(${s.exercises.title}) like ${p} escape '\\'`, sql`lower(${s.exercises.description}) like ${p} escape '\\'`) : undefined,
      t ? sql`${t} = any(${s.exercises.tags})` : undefined);
    const rows = await this.db.select({
      id: s.exercises.id, title: s.exercises.title, durationMin: s.exercises.durationMin, tags: s.exercises.tags, visibility: s.exercises.visibility,
      authorUserId: s.exercises.authorUserId, authorName: s.users.name, archivedAt: s.exercises.archivedAt,
      hasImage: sql<boolean>`exists (select 1 from exercise_images i where i.exercise_id = ${s.exercises.id})`,
    }).from(s.exercises).leftJoin(s.users, eq(s.users.id, s.exercises.authorUserId))
      .where(where).orderBy(asc(sql`lower(${s.exercises.title})`), asc(s.exercises.id)).limit(LIST_LIMIT).offset(offset);
    const total = await this.db.$count(s.exercises, where);
    const tags = await this.db.execute<{ tag: string; n: number }>(sql`select tag, count(*)::int as n from exercises, unnest(tags) as tag
      where ${exerciseScope(a)} and ${stock} group by tag order by n desc, tag limit 50`);
    return {
      items: rows.map((r) => ({
        id: r.id, title: r.title, durationMin: r.durationMin, tags: r.tags, visibility: r.visibility, hasImage: r.hasImage,
        authorName: r.authorName ?? "Gelöschtes Konto", mine: r.authorUserId === a.userId, archived: !!r.archivedAt,
      })),
      total, tags: tags.rows,
    };
  }

  @Get("exercises/:id")
  async getExercise(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const { ex, authorName, hasImage } = await this.loadExercise(a, id);
    return {
      id: ex.id, title: ex.title, description: ex.description, durationMin: ex.durationMin, tags: ex.tags, visibility: ex.visibility,
      hasImage, imageVersion: hasImage ? ex.updatedAt.getTime() : null, authorName: authorName ?? "Gelöschtes Konto", mine: ex.authorUserId === a.userId,
      canEdit: ex.authorUserId === a.userId || isAdmin(a), archived: !!ex.archivedAt, updatedAt: ex.updatedAt,
    };
  }

  @Post("exercises")
  async createExercise(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const d = parse(exerciseSchema, body);
    const [row] = await writeWithAudit(this.db, a, "training:plan", { exercise: "create" }, (tx) =>
      tx.insert(s.exercises).values({ clubId: a.clubId, authorUserId: a.userId, ...d }).returning({ id: s.exercises.id }));
    return { id: row!.id };
  }

  @Put("exercises/:id")
  async updateExercise(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const { ex } = await this.loadExercise(a, id);
    this.assertMayEdit(a, ex);
    const d = parse(exerciseSchema, body);
    await writeWithAudit(this.db, a, "training:plan", { exerciseId: id, exercise: "update" }, (tx) =>
      tx.update(s.exercises).set({ ...d, updatedAt: new Date() }).where(eq(s.exercises.id, id)));
    return { ok: true };
  }

  @Post("exercises/:id/archive")
  @HttpCode(200)
  async archiveExercise(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const { ex } = await this.loadExercise(a, id);
    this.assertMayEdit(a, ex);
    const { archived } = parse(archiveSchema, body);
    await writeWithAudit(this.db, a, "training:plan", { exerciseId: id, exercise: archived ? "archive" : "restore" }, (tx) =>
      tx.update(s.exercises).set({ archivedAt: archived ? new Date() : null }).where(eq(s.exercises.id, id)));
    return { ok: true };
  }

  /** Bild hochladen (rohe Bytes, höchstens 5 MB; `setup.ts` begrenzt vor dem Lesen). Ersetzt ein vorhandenes Bild. */
  @Put("exercises/:id/image")
  @CostlyRoute(IMAGE_LIMIT)
  async putImage(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const { ex } = await this.loadExercise(a, id);
    this.assertMayEdit(a, ex);
    const img = await toExerciseImage(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    const now = new Date();
    await writeWithAudit(this.db, a, "training:plan", { exerciseId: id, exercise: "image" }, async (tx) => {
      await tx.insert(s.exerciseImages).values({ exerciseId: id, ...img, updatedAt: now })
        .onConflictDoUpdate({ target: s.exerciseImages.exerciseId, set: { ...img, updatedAt: now } });
      await tx.update(s.exercises).set({ updatedAt: now }).where(eq(s.exercises.id, id));
    });
    return { width: img.width, height: img.height, bytes: img.bytes.length };
  }

  @Delete("exercises/:id/image")
  async deleteImage(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    this.requireCatalog(a);
    const { ex } = await this.loadExercise(a, id);
    this.assertMayEdit(a, ex);
    await writeWithAudit(this.db, a, "training:plan", { exerciseId: id, exercise: "image_delete" }, async (tx) => {
      await tx.delete(s.exerciseImages).where(eq(s.exerciseImages.exerciseId, id));
      await tx.update(s.exercises).set({ updatedAt: new Date() }).where(eq(s.exercises.id, id));
    });
    return { ok: true };
  }

  /**
   * Bild ausliefern: nur, wer die Übung im Katalog sieht, oder wer einen für Spieler sichtbaren Plan mit dieser Übung lesen darf.
   * `private`: nie in geteilten Zwischenspeichern.
   */
  @Get("exercises/:id/image")
  async getImage(@Param("id", uuidPipe()) id: string, @Req() req: any, @Res() res: Response) {
    const a = requireActor(req);
    let visible = false;
    if (mayUseCatalog(a)) {
      const [r] = await this.db.select({ id: s.exercises.id }).from(s.exercises).where(and(eq(s.exercises.id, id), exerciseScope(a)));
      visible = !!r;
    }
    if (!visible) visible = await this.imageViaVisiblePlan(a, id);
    if (!visible) throw new NotFoundException();
    const [img] = await this.db.select().from(s.exerciseImages).where(eq(s.exerciseImages.exerciseId, id));
    if (!img) throw new NotFoundException();
    res.setHeader("Content-Type", img.mime);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(img.bytes);
  }

  private async imageViaVisiblePlan(a: ActorContext, exerciseId: string) {
    const rows = await this.db.select({ plan: s.trainingPlans }).from(s.trainingPlanItems)
      .innerJoin(s.trainingPlans, eq(s.trainingPlans.id, s.trainingPlanItems.planId))
      .where(and(eq(s.trainingPlanItems.exerciseId, exerciseId), eq(s.trainingPlans.clubId, a.clubId), isNotNull(s.trainingPlans.eventId)))
      .limit(20);
    for (const { plan } of rows) if (await this.mayReadPlan(a, plan)) return true;
    return false;
  }

  // ---------- Teil B: Trainingspläne ----------

  private mayPlan(a: ActorContext, teamId: string) {
    return can(a, "training:plan", { type: "team", clubId: a.clubId, teamId }, new Date());
  }

  /**
   * Ändern und löschen: Plan eines Teams, wer dort plant (Team immer aus der Datenbank); Vereinsvorlage ohne Team nur,
   * wer sie angelegt hat, oder ein Admin.
   */
  private mayEditPlan(a: ActorContext, plan: typeof s.trainingPlans.$inferSelect) {
    return plan.teamId ? this.mayPlan(a, plan.teamId) : plan.createdBy === a.userId || isAdmin(a);
  }

  /** Lesen und kopieren durch den Trainerstab: Plan eines Teams mit `training:plan` dort, Vereinsvorlage mit `training:plan` irgendwo. */
  private mayUsePlan(a: ActorContext, plan: typeof s.trainingPlans.$inferSelect) {
    return plan.teamId ? this.mayPlan(a, plan.teamId) : mayUseCatalog(a);
  }

  /** Spieler und Eltern: Plan am Termin, für Spieler sichtbar, und (bei Teilgruppe) für ein eigenes Kind bzw. einen selbst. */
  private async mayReadPlan(a: ActorContext, plan: typeof s.trainingPlans.$inferSelect): Promise<boolean> {
    if (plan.clubId !== a.clubId) return false;
    if (this.mayUsePlan(a, plan)) return true;
    if (!plan.visibleToPlayers || !plan.eventId) return false;
    try {
      await loadEventFor(this.db, plan.eventId, a);
    } catch {
      return false;
    }
    const players = await this.db.select({ id: s.trainingPlanPlayers.playerId }).from(s.trainingPlanPlayers).where(eq(s.trainingPlanPlayers.planId, plan.id));
    if (!players.length) return true;
    const mine = visiblePlayerIds(a, new Date());
    return players.some((p) => mine.has(p.id));
  }

  private async loadPlan(a: ActorContext, id: string) {
    const [plan] = await this.db.select().from(s.trainingPlans).where(and(eq(s.trainingPlans.id, id), eq(s.trainingPlans.clubId, a.clubId)));
    if (!plan || !(await this.mayReadPlan(a, plan))) throw new NotFoundException();
    return plan;
  }

  private async planDetail(a: ActorContext, plan: typeof s.trainingPlans.$inferSelect) {
    const items = await this.db.select({ item: s.trainingPlanItems, hasImage: sql<boolean>`exists (select 1 from exercise_images i where i.exercise_id = ${s.trainingPlanItems.exerciseId})`, description: s.exercises.description, exerciseDurationMin: s.exercises.durationMin })
      .from(s.trainingPlanItems).leftJoin(s.exercises, eq(s.exercises.id, s.trainingPlanItems.exerciseId))
      .where(eq(s.trainingPlanItems.planId, plan.id)).orderBy(asc(s.trainingPlanItems.sort));
    const players = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.trainingPlanPlayers).innerJoin(s.players, eq(s.players.id, s.trainingPlanPlayers.playerId))
      .where(eq(s.trainingPlanPlayers.planId, plan.id)).orderBy(asc(s.players.lastName), asc(s.players.firstName));
    const [team] = plan.teamId ? await this.db.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, plan.teamId)) : [];
    const [event] = plan.eventId ? await this.db.select({ id: s.events.id, type: s.events.type, startsAt: s.events.startsAt, endsAt: s.events.endsAt, location: s.events.location, status: s.events.status })
      .from(s.events).where(eq(s.events.id, plan.eventId)) : [];
    const canEdit = this.mayEditPlan(a, plan);
    // Trainerstab sieht die Teilgruppe; Spieler und Eltern nicht, für wen außer ihnen ein Plan gilt.
    const staff = this.mayUsePlan(a, plan);
    return {
      id: plan.id, teamId: plan.teamId, teamName: team?.name ?? null, title: plan.title, canCopy: staff, note: plan.note, isTemplate: plan.isTemplate,
      visibleToPlayers: plan.visibleToPlayers, event: event ?? null, canEdit,
      totalMinutes: items.reduce((n, r) => n + (r.item.durationMin ?? 0), 0),
      items: items.map((r) => ({
        id: r.item.id, exerciseId: r.item.exerciseId, title: r.item.titleSnapshot, durationMin: r.item.durationMin, note: r.item.note,
        description: r.description ?? "", hasImage: !!r.item.exerciseId && r.hasImage, exerciseDurationMin: r.exerciseDurationMin,
      })),
      players: staff ? players.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` })) : [],
      forWholeTeam: players.length === 0,
    };
  }

  /**
   * Pläne und Vorlagen eines Teams plus Kader für die Auswahl „Teilgruppe oder Einzelne“. Beide Listen haben ihre eigene Grenze (#375):
   * viele Vorlagen verdrängen keine Pläne. `kind` und `offset` holen die Fortsetzung einer Liste.
   */
  @Get("teams/:id/training-plans")
  async teamPlans(@Param("id", uuidPipe()) teamId: string, @Query("kind") rawKind: string | undefined, @Query("offset") rawOffset: string | undefined, @Req() req: any) {
    const a = requireActor(req);
    const kind = parse(z.enum(PLAN_KINDS).optional(), rawKind, "kind");
    const offset = parse(offsetSchema, rawOffset, "offset");
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    if (!this.mayPlan(a, teamId)) throw new ForbiddenException();
    const inTeam = or(eq(s.trainingPlans.teamId, teamId), and(isNull(s.trainingPlans.teamId), eq(s.trainingPlans.clubId, a.clubId)));
    const list = (template: boolean) => this.db.select({ plan: s.trainingPlans, startsAt: s.events.startsAt, eventType: s.events.type, eventStatus: s.events.status,
      minutes: sql<number>`coalesce((select sum(duration_min) from training_plan_items i where i.plan_id = ${s.trainingPlans.id}), 0)::int`,
      players: sql<number>`(select count(*) from training_plan_players pp where pp.plan_id = ${s.trainingPlans.id})::int` })
      .from(s.trainingPlans).leftJoin(s.events, eq(s.events.id, s.trainingPlans.eventId))
      .where(and(inTeam, eq(s.trainingPlans.isTemplate, template)))
      .orderBy(desc(s.events.startsAt), desc(s.trainingPlans.updatedAt), asc(s.trainingPlans.id)).limit(LIST_LIMIT).offset(kind ? offset : 0);
    const count = (template: boolean) => this.db.$count(s.trainingPlans, and(inTeam, eq(s.trainingPlans.isTemplate, template)));
    const plans = [...(kind === "plans" ? [] : await list(true)), ...(kind === "templates" ? [] : await list(false))];
    const total = { templates: await count(true), plans: await count(false) };
    const roster = await teamPlayersAt(this.db, teamId, new Date());
    return {
      plans: plans.map((r) => ({
        id: r.plan.id, title: r.plan.title, isTemplate: r.plan.isTemplate, clubTemplate: r.plan.teamId === null, eventId: r.plan.eventId, startsAt: r.startsAt, eventType: r.eventType,
        eventStatus: r.eventStatus, totalMinutes: r.minutes, playerCount: r.players, visibleToPlayers: r.plan.visibleToPlayers,
      })),
      total,
      players: roster.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, position: p.position }))
        .sort((x, y) => x.name.localeCompare(y.name, "de")),
    };
  }

  /** Pläne an einem Termin, gefiltert nach Sicht. */
  @Get("events/:id/training-plans")
  async eventPlans(@Param("id", uuidPipe()) eventId: string, @Req() req: any) {
    const a = requireActor(req);
    const { team } = await loadEventFor(this.db, eventId, a);
    const plans = await this.db.select().from(s.trainingPlans).where(eq(s.trainingPlans.eventId, eventId)).orderBy(asc(s.trainingPlans.createdAt));
    const out = [];
    for (const p of plans) if (await this.mayReadPlan(a, p)) out.push(await this.planDetail(a, p));
    return { canPlan: this.mayPlan(a, team.id), plans: out };
  }

  @Get("training-plans/:id")
  async getPlan(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    return this.planDetail(a, await this.loadPlan(a, id));
  }

  /** Prüft Team, Termin, Spieler und Übungen; liefert die Planpunkte mit Titel-Kopie. */
  /** `keep`: Übungen, die schon im Plan stehen (z. B. private Übung des Co-Trainers); sie bleiben erlaubt, auch wenn die Person sie im Katalog nicht sieht. */
  private async checkPlan(a: ActorContext, d: z.output<typeof planSchema>, keep: ReadonlySet<string> = new Set()) {
    if (d.teamId === null) {
      // Vereinsvorlage: ohne Termin und Spielerliste (Schema), anlegen darf, wer irgendwo Training plant.
      if (!mayUseCatalog(a)) throw new ForbiddenException("Vorlagen für den Verein legt an, wer Training plant.");
      return this.checkItems(a, d.items, keep);
    }
    const teamId = d.teamId;
    const [team] = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw invalidInput("Team unbekannt");
    if (!this.mayPlan(a, teamId)) throw new ForbiddenException("Für dieses Team darfst du kein Training planen.");
    let at = new Date();
    if (d.eventId) {
      const [ev] = await this.db.select({ teamId: s.events.teamId, startsAt: s.events.startsAt }).from(s.events).where(eq(s.events.id, d.eventId));
      if (!ev) throw invalidInput("Termin unbekannt");
      if (ev.teamId !== teamId) throw new ConflictException("Der Termin gehört zu einem anderen Team.");
      at = ev.startsAt;
    }
    if (d.playerIds.length) {
      const roster = new Set((await teamPlayersAt(this.db, teamId, at)).map((p) => p.id));
      if (d.playerIds.some((p) => !roster.has(p))) throw invalidInput("Athlet gehört nicht zum Team");
    }
    return this.checkItems(a, d.items, keep);
  }

  /** Übungen der Planpunkte müssen im Katalog der Person sichtbar sein; liefert die Punkte mit Titel-Kopie. */
  private async checkItems(a: ActorContext, items: z.output<typeof planSchema>["items"], keep: ReadonlySet<string> = new Set()) {
    const d = { items };
    const exIds = [...new Set(d.items.flatMap((i) => (i.exerciseId ? [i.exerciseId] : [])))];
    const exercises = exIds.length
      ? await this.db.select({ id: s.exercises.id, title: s.exercises.title, durationMin: s.exercises.durationMin }).from(s.exercises)
        .where(and(inArray(s.exercises.id, exIds), keep.size ? or(exerciseScope(a), and(eq(s.exercises.clubId, a.clubId), inArray(s.exercises.id, [...keep]))) : exerciseScope(a)))
      : [];
    const byId = new Map(exercises.map((e) => [e.id, e]));
    if (byId.size !== exIds.length) throw invalidInput("Übung unbekannt");
    return d.items.map((i, sort) => {
      const ex = i.exerciseId ? byId.get(i.exerciseId)! : null;
      return { id: i.id, sort, exerciseId: i.exerciseId, titleSnapshot: i.title || ex!.title, durationMin: i.durationMin ?? ex?.durationMin ?? null, note: i.note };
    });
  }

  private async writePlanChildren(tx: Tx, planId: string, items: Awaited<ReturnType<TrainingController["checkItems"]>>, playerIds: string[]) {
    // Punkte mit bekannter ID werden geändert, nicht neu angelegt: IDs bleiben stabil für spätere Daten am Punkt.
    const existing = new Set((await tx.select({ id: s.trainingPlanItems.id }).from(s.trainingPlanItems).where(eq(s.trainingPlanItems.planId, planId))).map((r) => r.id));
    const kept = new Set(items.flatMap((i) => (i.id && existing.has(i.id) ? [i.id] : [])));
    const gone = [...existing].filter((x) => !kept.has(x));
    if (gone.length) await tx.delete(s.trainingPlanItems).where(inArray(s.trainingPlanItems.id, gone));
    for (const { id: itemId, ...i } of items) {
      if (itemId && kept.has(itemId)) await tx.update(s.trainingPlanItems).set(i).where(eq(s.trainingPlanItems.id, itemId));
      else await tx.insert(s.trainingPlanItems).values({ ...i, planId });
    }
    await tx.delete(s.trainingPlanPlayers).where(eq(s.trainingPlanPlayers.planId, planId));
    if (playerIds.length) await tx.insert(s.trainingPlanPlayers).values([...new Set(playerIds)].map((playerId) => ({ planId, playerId })));
  }

  /**
   * `id` vergibt die App je Entwurf (#376): Kam die Antwort auf ein Speichern nicht an, ändert die Wiederholung den schon angelegten Plan,
   * statt einen zweiten anzulegen.
   */
  @Post("training-plans")
  async createPlan(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { id: wanted, ...plan } = parse(z.looseObject({ id: z.string().uuid().optional() }), body);
    if (wanted) {
      const [mine] = await this.db.select({ id: s.trainingPlans.id }).from(s.trainingPlans)
        .where(and(eq(s.trainingPlans.id, wanted), eq(s.trainingPlans.clubId, a.clubId), eq(s.trainingPlans.createdBy, a.userId)));
      if (mine) { await this.savePlan(wanted, plan, req, true); return { id: wanted }; }
    }
    const d = parse(planSchema, plan);
    const items = await this.checkPlan(a, d);
    const id = await writeWithAudit(this.db, a, "training:plan", { teamId: d.teamId, eventId: d.eventId, plan: "create" }, async (tx) => {
      const [p] = await tx.insert(s.trainingPlans).values({
        ...(wanted ? { id: wanted } : {}), clubId: a.clubId, teamId: d.teamId, eventId: d.eventId, title: d.title, note: d.note, isTemplate: d.isTemplate,
        visibleToPlayers: d.visibleToPlayers, createdBy: a.userId,
      }).onConflictDoNothing({ target: s.trainingPlans.id }).returning({ id: s.trainingPlans.id });
      if (!p) throw new ConflictException("Dieser Plan wird gerade schon gespeichert.");
      await this.writePlanChildren(tx, p!.id, items, d.playerIds);
      return p!.id;
    });
    return { id };
  }

  @Put("training-plans/:id")
  updatePlan(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    return this.savePlan(id, body, req, false);
  }

  /** `mayMove`: Beim wiederholten Anlegen kann im noch offenen Formular „für alle Teams“ umgeschaltet worden sein (#376); sonst steht das Team fest. */
  private async savePlan(id: string, body: unknown, req: Parameters<typeof requireActor>[0], mayMove: boolean) {
    const a = requireActor(req);
    const plan = await this.loadPlan(a, id);
    if (!this.mayEditPlan(a, plan)) throw new ForbiddenException();
    const d = parse(planSchema, body);
    if (!mayMove && d.teamId !== plan.teamId) throw invalidInput("Das Team eines Plans lässt sich nicht ändern");
    const current = await this.db.select({ id: s.trainingPlanItems.exerciseId }).from(s.trainingPlanItems).where(eq(s.trainingPlanItems.planId, id));
    const items = await this.checkPlan(a, d, new Set(current.flatMap((r) => (r.id ? [r.id] : []))));
    await writeWithAudit(this.db, a, "training:plan", { planId: id, plan: "update" }, async (tx) => {
      await tx.update(s.trainingPlans).set({ teamId: d.teamId, title: d.title, note: d.note, isTemplate: d.isTemplate, eventId: d.eventId, visibleToPlayers: d.visibleToPlayers, updatedAt: new Date() })
        .where(eq(s.trainingPlans.id, id));
      await this.writePlanChildren(tx, id, items, d.playerIds);
    });
    return { ok: true };
  }

  @Delete("training-plans/:id")
  async deletePlan(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const plan = await this.loadPlan(a, id);
    if (!this.mayEditPlan(a, plan)) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "training:plan", { planId: id, plan: "delete" }, (tx) => tx.delete(s.trainingPlans).where(eq(s.trainingPlans.id, id)));
    return { ok: true };
  }

  /** Vorlage (oder Plan) kopieren: an einen Termin des Teams hängen oder als neue Vorlage. Spielerauswahl wird nicht übernommen. */
  @Post("training-plans/:id/copy")
  async copyPlan(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const plan = await this.loadPlan(a, id);
    if (!this.mayUsePlan(a, plan)) throw new ForbiddenException();
    const { eventId, teamId: wantedTeam, title } = parse(copySchema, body ?? {});
    // Ziel: das Team des Termins (Vorlage wird an einen Termin gehängt), sonst das gewünschte Team oder das bisherige.
    let teamId = wantedTeam === undefined ? plan.teamId : wantedTeam;
    if (eventId) {
      const [ev] = await this.db.select({ teamId: s.events.teamId }).from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
        .where(and(eq(s.events.id, eventId), eq(s.teams.clubId, a.clubId)));
      if (!ev) throw invalidInput("Termin unbekannt");
      teamId = ev.teamId;
    }
    const items = await this.db.select().from(s.trainingPlanItems).where(eq(s.trainingPlanItems.planId, id)).orderBy(asc(s.trainingPlanItems.sort));
    const d = parse(planSchema, {
      teamId, title: title ?? plan.title, note: plan.note, isTemplate: !eventId, eventId, visibleToPlayers: plan.visibleToPlayers,
      items: items.map((i) => ({ exerciseId: i.exerciseId, title: i.titleSnapshot, durationMin: i.durationMin, note: i.note })),
    });
    // Archivierte oder inzwischen private Übungen bleiben als freier Punkt mit dem alten Titel erhalten.
    const exIds = [...new Set(d.items.flatMap((i) => (i.exerciseId ? [i.exerciseId] : [])))];
    const usable = new Set(exIds.length ? (await this.db.select({ id: s.exercises.id }).from(s.exercises).where(and(inArray(s.exercises.id, exIds), exerciseScope(a)))).map((e) => e.id) : []);
    d.items = d.items.map((i) => (i.exerciseId && !usable.has(i.exerciseId) ? { ...i, exerciseId: null } : i));
    const checked = await this.checkPlan(a, d);
    const newId = await writeWithAudit(this.db, a, "training:plan", { planId: id, eventId, plan: "copy" }, async (tx) => {
      const [p] = await tx.insert(s.trainingPlans).values({
        clubId: a.clubId, teamId: d.teamId, eventId: d.eventId, title: d.title, note: d.note, isTemplate: d.isTemplate, visibleToPlayers: d.visibleToPlayers, createdBy: a.userId,
      }).returning({ id: s.trainingPlans.id });
      await this.writePlanChildren(tx, p!.id, checked, []);
      return p!.id;
    });
    return { id: newId };
  }
}

