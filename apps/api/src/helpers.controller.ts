import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException,
  Param, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray, sql } from "drizzle-orm";
import { can, helperTaskSchema, visiblePlayerIds, type ActorContext, type Resource } from "@openhockey/shared";
import { enqueueUserNotices, playerTeamIdsAt, schema as s, staffOrAdminIds, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { RequiresModule } from "./module-key";
import { pushEnabled, type Config } from "./config";
import { clubTimezone, loadEventFor, noticeBase, noticeWorthy } from "./event-access";
import { invalidInput, isUuid, parse, requireActor, uuidPipe } from "./http";
import { CONFIG, DB } from "./tokens";

/** "Dienst wieder offen" an den Trainerstab, wenn sich jemand so kurz vor dem Termin austrägt (Standard = Vorlauf "Offene Dienste"). */
const REOPEN_WINDOW_DEFAULT_H = 72;

/** Helferdienste pro Termin (Zeitnahme, Strafbank, Kabine, Catering ...). */
@ApiTags("helpers")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("duties")
export class HelpersController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private get push() { return { pushEnabled: pushEnabled(this.cfg) }; }

  private res(event: { startsAt: Date }, team: { clubId: string; id: string }): Resource {
    return { type: "event", clubId: team.clubId, teamId: team.id, startsAt: event.startsAt };
  }

  private async loadTask(taskId: string, a: ActorContext) {
    const [row] = await this.db.select({ task: s.helperTasks, event: s.events, team: s.teams }).from(s.helperTasks)
      .innerJoin(s.events, eq(s.events.id, s.helperTasks.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(eq(s.helperTasks.id, taskId));
    if (!row || row.team.clubId !== a.clubId) throw new NotFoundException();
    // M14 (D1): gleiche Sicht wie der Termin (über Kind/eigenen Spieler nur, wenn eingeladen).
    if (can(a, "event:view", { type: "event", clubId: a.clubId, teamId: row.team.id }, new Date())) {
      const seen = await loadEventFor(this.db, row.event.id, a).then(() => true, () => false);
      if (seen) return row;
    }
    // M12: Gruppenmitglied ohne Teambezug: nur Dienste der eigenen Gruppe.
    if (this.memberOfTaskGroup(a, row.task)) return row;
    throw new NotFoundException();
  }

  /** M12: Dienst gehört einer Gruppe, in der die Person gerade Mitglied ist (Modul Gruppen an). */
  private memberOfTaskGroup(a: ActorContext, task: { groupId: string | null }) {
    return !!task.groupId && a.modules.has("groups") && a.groupIds.includes(task.groupId);
  }

  /**
   * M12: Darf sich die Person für diesen Dienst eintragen (oder ihn übernehmen)? Dienst einer Gruppe: nur deren Mitglieder und
   * wer Dienste verwaltet. Sonst wie bisher `helper:signup` für den Termin. Mit Modul Gruppen aus gilt jeder Dienst fürs ganze Team.
   */
  private maySignup(a: ActorContext, task: { groupId: string | null }, event: { startsAt: Date }, team: { clubId: string; id: string }, now: Date) {
    if (task.groupId && a.modules.has("groups")) return this.memberOfTaskGroup(a, task) || this.isStaff(a, team.id);
    return can(a, "helper:signup", this.res(event, team), now);
  }

  /** Darf Dienste dieses Teams verwalten (Admin, Trainerstab des Teams), also auch ohne Kind eintragen. */
  private isStaff(a: ActorContext, teamId: string) {
    return can(a, "helper:manage", { type: "event", clubId: a.clubId, teamId }, new Date());
  }

  @Get("events/:id/helpers")
  async list(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team, access } = await loadEventFor(this.db, id, a, { groupTasks: true });
    const now = new Date();
    if (access === "team" && !can(a, "helper:view", this.res(event, team), now)) throw new ForbiddenException();
    const all = await this.db.select({ t: s.helperTasks, groupName: s.groups.name }).from(s.helperTasks)
      .leftJoin(s.groups, eq(s.groups.id, s.helperTasks.groupId)).where(eq(s.helperTasks.eventId, id)).orderBy(s.helperTasks.kind);
    const groupsOn = a.modules.has("groups");
    // Über eine Gruppe hier: nur die Dienste der eigenen Gruppen.
    const visible = access === "group_task" ? all.filter((x) => this.memberOfTaskGroup(a, x.t)) : all;
    const tasks = visible.map((x) => x.t);
    const groupNameOf = new Map(visible.map((x) => [x.t.id, groupsOn ? x.groupName : null]));
    const signups = tasks.length
      ? await this.db.select({ taskId: s.helperSignups.taskId, userId: s.helperSignups.userId, name: s.users.name, forPlayerId: s.helperSignups.forPlayerId, offeredAt: s.helperSignups.offeredAt })
        .from(s.helperSignups).innerJoin(s.users, eq(s.users.id, s.helperSignups.userId))
        .where(inArray(s.helperSignups.taskId, tasks.map((t) => t.id)))
      : [];
    return {
      canManage: access === "team" && can(a, "helper:manage", this.res(event, team), now),
      canSignup: access === "team" ? can(a, "helper:signup", this.res(event, team), now) : true,
      access,
      tasks: tasks.map((t) => {
        const mine = signups.filter((x) => x.taskId === t.id);
        return {
          id: t.id, kind: t.kind, slots: t.slots, note: t.note, taken: mine.length, open: Math.max(0, t.slots - mine.length),
          /** M12: Dienst einer Gruppe (Name) und ob die Person sich hier eintragen darf. */
          groupId: groupNameOf.get(t.id) ? t.groupId : null, groupName: groupNameOf.get(t.id) ?? null,
          canSignup: this.maySignup(a, t, event, team, now),
          signedUp: mine.some((x) => x.userId === a.userId),
          /** M5: eigener Eintrag ist zur Übernahme angeboten. */
          offeredByMe: mine.some((x) => x.userId === a.userId && x.offeredAt !== null),
          offered: mine.filter((x) => x.offeredAt !== null).length,
          // Wer sich eingetragen hat, sehen alle, die den Helferplan sehen (wie üblich bei Elterndiensten): Name des Kontos.
          helpers: mine.map((x) => ({ userId: x.userId, name: x.name, offered: x.offeredAt !== null })),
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
    const groupId = input.groupId ? await this.taskGroup(a, team.id, input.groupId) : null;
    return writeWithAudit(this.db, a, "helper:manage", { eventId: id, op: "create", kind: input.kind, slots: input.slots, groupId }, async (tx) => {
      const [t] = await tx.insert(s.helperTasks).values({ eventId: id, kind: input.kind, slots: input.slots, note: input.note ?? null, createdBy: a.userId, groupId }).returning();
      return t!;
    });
  }

  /** M12: Gruppe für einen Dienst: Vereinsgruppe oder Gruppe dieses Teams, im selben Verein, Modul Gruppen an. */
  private async taskGroup(a: ActorContext, teamId: string, groupId: string) {
    if (!a.modules.has("groups")) throw invalidInput("Gruppen sind im Verein ausgeschaltet");
    const [g] = await this.db.select({ id: s.groups.id, teamId: s.groups.teamId }).from(s.groups).where(and(eq(s.groups.id, groupId), eq(s.groups.clubId, a.clubId)));
    if (!g || (g.teamId !== null && g.teamId !== teamId)) throw invalidInput("Gruppe unbekannt oder gehört zu einem anderen Team");
    return g.id;
  }

  /** M12: Gruppen, die als Ziel für Dienste dieses Termins in Frage kommen (für die Auswahl beim Anlegen). */
  @Get("events/:id/helper-groups")
  async helperGroups(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { event, team } = await loadEventFor(this.db, id, a);
    if (!can(a, "helper:manage", this.res(event, team), new Date())) throw new ForbiddenException();
    if (!a.modules.has("groups")) return { groups: [] };
    const rows = await this.db.select({ id: s.groups.id, name: s.groups.name, teamId: s.groups.teamId }).from(s.groups)
      .where(and(eq(s.groups.clubId, a.clubId), sql`(${s.groups.teamId} is null or ${s.groups.teamId} = ${team.id})`)).orderBy(s.groups.sort, s.groups.name);
    return { groups: rows.map((g) => ({ id: g.id, name: g.teamId ? `${team.name}: ${g.name}` : g.name })) };
  }

  @Delete("helpers/:taskId")
  async remove(@Param("taskId", uuidPipe()) taskId: string, @Req() req: any) {
    const a = requireActor(req);
    const { task, event, team } = await this.loadTask(taskId, a);
    const now = new Date();
    if (!can(a, "helper:manage", this.res(event, team), now)) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "helper:manage", { eventId: event.id, op: "delete", taskId }, async (tx) => {
      const gone = await tx.delete(s.helperSignups).where(eq(s.helperSignups.taskId, task.id)).returning({ userId: s.helperSignups.userId });
      await tx.delete(s.helperTasks).where(eq(s.helperTasks.id, task.id));
      // M5: Eingetragene erfahren, dass der Dienst gestrichen ist (nicht die Person, die ihn streicht).
      if (noticeWorthy(event, now)) {
        const base = { ...noticeBase(event, team, await clubTimezone(tx, team.clubId)), taskKind: task.kind };
        await enqueueUserNotices(tx, team.clubId, "helper_task_deleted",
          gone.filter((g) => g.userId !== a.userId).map((g) => ({ userId: g.userId, payload: base })), this.push);
      }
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
    if (!this.maySignup(a, task, event, team, now)) throw new ForbiddenException(task.groupId ? "Dieser Dienst ist für eine Gruppe, in der du nicht bist." : undefined);
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.endsAt < now) throw new ConflictException("Termin liegt in der Vergangenheit");

    const forPlayerId = await this.forPlayer(a, team.id, event.startsAt, playerParam, now, task);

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
    } else if (!this.maySignup(a, task, event, team, now) && !can(a, "helper:manage", this.res(event, team), now)) {
      throw new ForbiddenException();
    }
    if (!isUuid(target)) throw invalidInput("Ungültige ID");
    await writeWithAudit(this.db, a, "helper:signup", { taskId, eventId: event.id, userId: target, op: "unsignup" }, async (tx) => {
      const gone = await tx.delete(s.helperSignups).where(and(eq(s.helperSignups.taskId, task.id), eq(s.helperSignups.userId, target))).returning();
      if (gone.length === 0 || !noticeWorthy(event, now)) return;
      const base = { ...noticeBase(event, team, await clubTimezone(tx, team.clubId)), taskKind: task.kind };
      if (target !== a.userId) {
        // M5: Trainerstab trägt eine andere Person aus: sie erfährt es.
        await enqueueUserNotices(tx, team.clubId, "helper_removed", [{ userId: target, payload: base }], this.push);
        return;
      }
      // M5: Selbst ausgetragen, kurz vor dem Termin: der Trainerstab (sonst Admins) erfährt, dass der Platz frei ist.
      const [cs] = await tx.select({ h: s.clubSettings.reminderOpenHours }).from(s.clubSettings).where(eq(s.clubSettings.clubId, team.clubId));
      const windowH = cs?.h || REOPEN_WINDOW_DEFAULT_H;
      if (event.startsAt.getTime() - now.getTime() <= windowH * 3600_000) {
        const to = await staffOrAdminIds(tx, team.id, team.clubId, a.userId);
        await enqueueUserNotices(tx, team.clubId, "helper_reopened", to.map((userId) => ({ userId, payload: base })), this.push);
        // Diese Mail sagt schon, dass etwas offen ist: "Offene Dienste" gilt für diese Startzeit als entschieden (keine zweite Mail).
        await tx.execute(sql`insert into ${s.reminderRuns} (event_id, kind, starts_at, sent_at, skipped)
          values (${event.id}, 'reminder_open', ${event.startsAt}, ${now}, false)
          on conflict (event_id, kind) do update set starts_at = excluded.starts_at, sent_at = excluded.sent_at, skipped = false`);
      }
    });
    return { taskId, signedUp: false };
  }

  /** M5 Diensttausch: eigenen Dienst zur Übernahme anbieten ("sucht Ersatz"). Bis zur Übernahme bleibt die Person zuständig. */
  @Post("helpers/:taskId/offer")
  async offer(@Param("taskId", uuidPipe()) taskId: string, @Req() req: any) {
    return this.setOffer(taskId, req, true);
  }

  /** Angebot zurücknehmen. */
  @Delete("helpers/:taskId/offer")
  async withdraw(@Param("taskId", uuidPipe()) taskId: string, @Req() req: any) {
    return this.setOffer(taskId, req, false);
  }

  private async setOffer(taskId: string, req: any, on: boolean) {
    const a = requireActor(req);
    const { task, event } = await this.loadTask(taskId, a);
    const now = new Date();
    if (on && (event.status === "cancelled" || event.startsAt <= now)) throw new ConflictException("Nur für künftige, nicht abgesagte Termine");
    return writeWithAudit(this.db, a, "helper:signup", { taskId, eventId: event.id, op: on ? "offer" : "withdraw-offer" }, async (tx) => {
      const [row] = await tx.update(s.helperSignups).set({ offeredAt: on ? now : null })
        .where(and(eq(s.helperSignups.taskId, task.id), eq(s.helperSignups.userId, a.userId))).returning();
      if (!row) throw new ConflictException("Du bist für diesen Dienst nicht eingetragen");
      return { taskId, offered: on };
    });
  }

  /**
   * M5 Diensttausch: einen angebotenen Dienst übernehmen. Gleiche Berechtigung wie Eintragen (Eltern mit `player` für ihr Kind im Team).
   * Unter Sperre der Aufgabe: Angebot muss noch bestehen, die übernehmende Person darf nicht schon eingetragen sein. Alter Eintrag weg,
   * neuer dazu, beides in einer Transaktion. Die abgebende Person erfährt es, die übernehmende bekommt die Daten zugleich als Erinnerung.
   */
  @Post("helpers/:taskId/take")
  async take(
    @Param("taskId", uuidPipe()) taskId: string,
    @Query("from") fromParam: string | undefined,
    @Query("player") playerParam: string | undefined,
    @Req() req: any,
  ) {
    const a = requireActor(req);
    const { task, event, team } = await this.loadTask(taskId, a);
    const now = new Date();
    if (!this.maySignup(a, task, event, team, now)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Termin ist abgesagt");
    if (event.startsAt <= now) throw new ConflictException("Termin hat schon begonnen");
    if (!fromParam || !isUuid(fromParam)) throw invalidInput("Ungültige ID");
    if (fromParam === a.userId) throw new ConflictException("Den eigenen Dienst kannst du nicht übernehmen");
    const forPlayerId = await this.forPlayer(a, team.id, event.startsAt, playerParam, now, task);

    return writeWithAudit(this.db, a, "helper:signup", { taskId, eventId: event.id, playerId: forPlayerId, from: fromParam, op: "take" }, async (tx) => {
      await tx.execute(sql`select 1 from helper_tasks where id = ${task.id} for update`);
      const rows = await tx.select().from(s.helperSignups).where(eq(s.helperSignups.taskId, task.id));
      const offered = rows.find((r) => r.userId === fromParam && r.offeredAt !== null);
      if (!offered) throw new ConflictException("Dieser Dienst wird nicht (mehr) zum Tausch angeboten");
      if (rows.some((r) => r.userId === a.userId)) throw new ConflictException("Du bist für diesen Dienst schon eingetragen");
      await tx.delete(s.helperSignups).where(and(eq(s.helperSignups.taskId, task.id), eq(s.helperSignups.userId, fromParam)));
      await tx.insert(s.helperSignups).values({ taskId: task.id, userId: a.userId, forPlayerId });
      const [me] = await tx.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, a.userId));
      const base = { ...noticeBase(event, team, await clubTimezone(tx, team.clubId)), taskKind: task.kind };
      await enqueueUserNotices(tx, team.clubId, "helper_taken", [{ userId: fromParam, payload: { ...base, byName: me?.name } }], this.push);
      await enqueueUserNotices(tx, team.clubId, "helper_takeover", [{ userId: a.userId, payload: base }], this.push);
      return { taskId, signedUp: true };
    });
  }

  /** Für welches Kind ein Dienst übernommen wird; gleiche Regeln wie beim Eintragen. */
  private async forPlayer(a: ActorContext, teamId: string, startsAt: Date, playerParam: string | undefined, now: Date, task?: { groupId: string | null }): Promise<string | null> {
    // M12: Dienst der eigenen Gruppe übernimmt die Person für sich, nicht für ein Kind.
    if (!playerParam && task && this.memberOfTaskGroup(a, task)) return null;
    if (playerParam) {
      if (!isUuid(playerParam)) throw invalidInput("Ungültige ID");
      const inTeam = (await playerTeamIdsAt(this.db, playerParam, startsAt)).includes(teamId);
      if (!inTeam || !(visiblePlayerIds(a, now).has(playerParam) || this.isStaff(a, teamId))) throw new ForbiddenException();
      return playerParam;
    }
    if (!this.isStaff(a, teamId)) throw new BadRequestException("Bitte das Kind angeben (player), für das der Dienst übernommen wird");
    return null;
  }
}
