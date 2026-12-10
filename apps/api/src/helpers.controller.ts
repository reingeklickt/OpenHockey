import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException,
  Param, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray, sql } from "drizzle-orm";
import { can, helperTaskSchema, visiblePlayerIds, type ActorContext, type Resource } from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { loadEventFor } from "./event-access";
import { parse, requireActor, uuidPipe } from "./http";
import { DB } from "./tokens";

/** Helferdienste pro Termin (Zeitnahme, Strafbank, Kabine, Catering ...). */
@ApiTags("helpers")
@Controller()
@UseGuards(AuthGuard)
export class HelpersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private res(event: { startsAt: Date }, team: { clubId: string; id: string }): Resource {
    return { type: "event", clubId: team.clubId, teamId: team.id, startsAt: event.startsAt };
  }

  private async loadTask(taskId: string, a: ActorContext) {
    const [row] = await this.db.select({ task: s.helperTasks, event: s.events, team: s.teams }).from(s.helperTasks)
      .innerJoin(s.events, eq(s.events.id, s.helperTasks.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(eq(s.helperTasks.id, taskId));
    if (!row || row.team.clubId !== a.clubId) throw new NotFoundException();
    if (!can(a, "event:view", { type: "event", clubId: a.clubId, teamId: row.team.id }, new Date())) throw new NotFoundException();
    return row;
  }

  private isStaff(a: ActorContext, teamId: string) {
    return a.clubRoles.includes("admin") || a.staff.some((x) => x.teamId === teamId);
  }

  @Get("events/:id/helpers")
  async list(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    const now = new Date();
    if (!can(a, "helper:view", this.res(event, team), now)) throw new ForbiddenException();
    const tasks = await this.db.select().from(s.helperTasks).where(eq(s.helperTasks.eventId, id)).orderBy(s.helperTasks.kind);
    const signups = tasks.length
      ? await this.db.select({ taskId: s.helperSignups.taskId, userId: s.helperSignups.userId, name: s.users.name, forPlayerId: s.helperSignups.forPlayerId })
        .from(s.helperSignups).innerJoin(s.users, eq(s.users.id, s.helperSignups.userId))
        .where(inArray(s.helperSignups.taskId, tasks.map((t) => t.id)))
      : [];
    return {
      canManage: can(a, "helper:manage", this.res(event, team), now),
      canSignup: can(a, "helper:signup", this.res(event, team), now),
      tasks: tasks.map((t) => {
        const mine = signups.filter((x) => x.taskId === t.id);
        return {
          id: t.id, kind: t.kind, slots: t.slots, note: t.note, taken: mine.length, open: Math.max(0, t.slots - mine.length),
          signedUp: mine.some((x) => x.userId === a.userId),
          // Wer sich eingetragen hat, sehen alle, die den Helferplan sehen (wie üblich bei Elterndiensten): Name des Kontos.
          helpers: mine.map((x) => ({ userId: x.userId, name: x.name })),
        };
      }),
    };
  }

  @Post("events/:id/helpers")
  async create(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    if (!can(a, "helper:manage", this.res(event, team), new Date())) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    const input = parse(helperTaskSchema, body);
    return writeWithAudit(this.db, a, "helper:manage", { eventId: id, op: "create", kind: input.kind, slots: input.slots }, async (tx) => {
      const [t] = await tx.insert(s.helperTasks).values({ eventId: id, kind: input.kind, slots: input.slots, note: input.note ?? null, createdBy: a.userId }).returning();
      return t!;
    });
  }

  @Delete("helpers/:taskId")
  async remove(@Param("taskId", uuidPipe()) taskId: string, @Req() req: any) {
    const a = requireActor(req);
    const { task, event, team } = await this.loadTask(taskId, a);
    if (!can(a, "helper:manage", this.res(event, team), new Date())) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "helper:manage", { eventId: event.id, op: "delete", taskId }, async (tx) => {
      await tx.delete(s.helperTasks).where(eq(s.helperTasks.id, task.id));
    });
    return { deleted: true };
  }

  /** Eintragen. Eltern geben das Kind an (`player`), für das sie den Dienst übernehmen; Trainerstab darf ohne. */
  @Put("helpers/:taskId/signup")
  async signup(
    @Param("taskId", uuidPipe()) taskId: string,
    @Query("player") playerParam: string | undefined,
    @Req() req: any,
  ) {
    const a = requireActor(req);
    const { task, event, team } = await this.loadTask(taskId, a);
    const now = new Date();
    if (!can(a, "helper:signup", this.res(event, team), now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < now) throw new ConflictException("Termin liegt in der Vergangenheit");

    let forPlayerId: string | null = null;
    if (playerParam) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(playerParam)) throw new BadRequestException("player ungültig");
      const inTeam = (await playerTeamIdsAt(this.db, playerParam, event.startsAt)).includes(team.id);
      if (!inTeam || !(visiblePlayerIds(a, now).has(playerParam) || this.isStaff(a, team.id))) throw new ForbiddenException();
      forPlayerId = playerParam;
    } else if (!this.isStaff(a, team.id)) {
      throw new BadRequestException("Bitte das Kind angeben (player), für das der Dienst übernommen wird");
    }

    return writeWithAudit(this.db, a, "helper:signup", { taskId, eventId: event.id, playerId: forPlayerId, op: "signup" }, async (tx) => {
      // Aufgabe sperren, dann zählen: zwei gleichzeitige Eintragungen können den letzten Platz nicht beide bekommen.
      await tx.execute(sql`select 1 from helper_tasks where id = ${task.id} for update`);
      const rows = await tx.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, task.id));
      const already = rows.find((r) => r.userId === a.userId);
      if (!already && rows.length >= task.slots) throw new ConflictException("Alle Plätze sind vergeben");
      await tx.insert(s.helperSignups).values({ taskId: task.id, userId: a.userId, forPlayerId })
        .onConflictDoUpdate({ target: [s.helperSignups.taskId, s.helperSignups.userId], set: { forPlayerId } });
      return { taskId, signedUp: true };
    });
  }

  /** Austragen: man selbst, Trainerstab auch andere (`user`). Freie Plätze sieht sofort jeder im Helferplan. */
  @Delete("helpers/:taskId/signup")
  async unsignup(
    @Param("taskId", uuidPipe()) taskId: string,
    @Query("user") userParam: string | undefined,
    @Req() req: any,
  ) {
    const a = requireActor(req);
    const { task, event, team } = await this.loadTask(taskId, a);
    const now = new Date();
    const target = userParam ?? a.userId;
    if (target !== a.userId) {
      if (!can(a, "helper:manage", this.res(event, team), now)) throw new ForbiddenException();
    } else if (!can(a, "helper:signup", this.res(event, team), now) && !can(a, "helper:manage", this.res(event, team), now)) {
      throw new ForbiddenException();
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)) throw new BadRequestException("user ungültig");
    await writeWithAudit(this.db, a, "helper:signup", { taskId, eventId: event.id, userId: target, op: "unsignup" }, async (tx) => {
      await tx.delete(s.helperSignups).where(and(eq(s.helperSignups.taskId, task.id), eq(s.helperSignups.userId, target)));
    });
    return { taskId, signedUp: false };
  }
}
