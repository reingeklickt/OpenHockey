import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException,
  Param, ParseUUIDPipe, Post, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gte, inArray, isNull, gt, lte, or, sql } from "drizzle-orm";
import { can, transferDecisionSchema, transferRequestSchema, type ActorContext } from "@openhockey/shared";
import { enqueueEventNotifications, playerRecipients, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { parse, pgCode, requireActor } from "./http";
import { pushEnabled, type Config } from "./config";
import { CONFIG, DB } from "./tokens";

/**
 * Teamwechsel: Trainer beantragen, Kaderverantwortliche (und Admin) entscheiden.
 * Bei Zustimmung läuft alles in einer Transaktion: Mitgliedschaft beenden und neu beginnen,
 * Zusagen, Helferdienste und Mitfahrten für künftige Termine des alten Teams freigeben, Audit, Mail an die Eltern.
 */
@ApiTags("transfers")
@Controller()
@UseGuards(AuthGuard)
export class TransfersController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private async team(id: string, a: ActorContext) {
    const [t] = await this.db.select().from(s.teams).where(eq(s.teams.id, id));
    if (!t || t.clubId !== a.clubId) throw new NotFoundException();
    return t;
  }

  private isDecider(a: ActorContext) {
    return can(a, "transfer:decide", { type: "transfer", clubId: a.clubId }, new Date());
  }

  /** Für die Oberfläche: Zielteams (alle im Verein) und die Spieler der Teams, für die man beantragen darf. */
  @Get("transfer-requests/options")
  async options(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const teams = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(eq(s.teams.clubId, a.clubId));
    const fromTeams = teams.filter((t) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: t.id }, now));
    if (fromTeams.length === 0) throw new ForbiddenException();
    const players = await this.db
      .select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, teamId: s.teamMemberships.teamId })
      .from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(
        inArray(s.teamMemberships.teamId, fromTeams.map((t) => t.id)), lte(s.teamMemberships.validFrom, now),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)), isNull(s.players.anonymizedAt),
      ));
    return { teams, fromTeams, players };
  }

  @Post("transfer-requests")
  async request(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const input = parse(transferRequestSchema, body);
    const from = await this.team(input.fromTeamId, a);
    const to = await this.team(input.toTeamId, a);
    const now = new Date();
    if (!can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: from.id }, now)) {
      // Trainer anderer Teams erfahren nicht, ob das Team existiert.
      if (!can(a, "event:view", { type: "event", clubId: a.clubId, teamId: from.id }, now)) throw new NotFoundException();
      throw new ForbiddenException();
    }
    if (from.id === to.id) throw new BadRequestException("Ausgangs- und Zielteam sind gleich");
    const [member] = await this.db.select().from(s.teamMemberships).where(and(
      eq(s.teamMemberships.playerId, input.playerId), eq(s.teamMemberships.teamId, from.id),
      lte(s.teamMemberships.validFrom, now), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)),
    ));
    if (!member) throw new NotFoundException();
    const [already] = await this.db.select({ id: s.teamMemberships.id }).from(s.teamMemberships).where(and(
      eq(s.teamMemberships.playerId, input.playerId), eq(s.teamMemberships.teamId, to.id),
      or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)),
    ));
    if (already) throw new ConflictException("Das Kind ist schon im Zielteam");
    try {
      return await writeWithAudit(this.db, a, "transfer:request", { playerId: input.playerId, fromTeamId: from.id, toTeamId: to.id }, async (tx) => {
        const [r] = await tx.insert(s.transferRequests).values({
          playerId: input.playerId, fromTeamId: from.id, toTeamId: to.id, requestedBy: a.userId, note: input.note ?? null,
        }).returning();
        return r!;
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Für dieses Kind gibt es schon einen offenen Antrag");
      throw e;
    }
  }

  /** Kader und Admin sehen alle Anträge des Vereins, Trainer die eigenen und die ihrer Teams. */
  @Get("transfer-requests")
  async list(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const decider = this.isDecider(a);
    const canRequest = (teamId: string) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId }, now);
    if (!decider && !a.staff.some((x) => canRequest(x.teamId))) throw new ForbiddenException();
    const rows = await this.db
      .select({
        r: s.transferRequests, firstName: s.players.firstName, lastName: s.players.lastName,
        fromName: sql<string>`ft.name`, toName: sql<string>`tt.name`,
      })
      .from(s.transferRequests)
      .innerJoin(s.players, eq(s.players.id, s.transferRequests.playerId))
      .innerJoin(sql`teams ft`, sql`ft.id = ${s.transferRequests.fromTeamId}`)
      .innerJoin(sql`teams tt`, sql`tt.id = ${s.transferRequests.toTeamId}`)
      .where(eq(s.players.clubId, a.clubId)).orderBy(sql`${s.transferRequests.createdAt} desc`).limit(100);
    const visible = decider ? rows : rows.filter((x) => x.r.requestedBy === a.userId || canRequest(x.r.fromTeamId) || a.staff.some((st) => st.teamId === x.r.toTeamId));
    return { canDecide: decider, requests: visible.map((x) => ({ ...x.r, playerName: `${x.firstName} ${x.lastName}`, fromTeamName: x.fromName, toTeamName: x.toName })) };
  }

  @Post("transfer-requests/:id/decide")
  async decide(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const input = parse(transferDecisionSchema, body);
    const now = new Date();
    if (!this.isDecider(a)) throw new ForbiddenException();
    const [req0] = await this.db.select().from(s.transferRequests).where(eq(s.transferRequests.id, id));
    if (!req0) throw new NotFoundException();
    // Vier-Augen-Prinzip: Wer den Antrag gestellt hat, darf ihn nicht selbst genehmigen. Zurückziehen (Ablehnen) bleibt möglich.
    if (input.approve && req0.requestedBy === a.userId) throw new ForbiddenException("Eigene Anträge darf nur eine andere Person genehmigen");
    const [pl] = await this.db.select().from(s.players).where(eq(s.players.id, req0.playerId));
    if (!pl || pl.clubId !== a.clubId) throw new NotFoundException();
    const effective = input.effectiveAt ?? now;
    if (input.approve && effective.getTime() < now.getTime() - 60_000) throw new BadRequestException("Wirkungszeitpunkt liegt in der Vergangenheit");
    if (input.approve && effective.getTime() > now.getTime() + 90 * 86400_000) throw new BadRequestException("Wirkungszeitpunkt zu weit in der Zukunft");
    const tz = await clubTimezone(this.db, a.clubId);

    try {
      return await writeWithAudit(this.db, a, "transfer:decide", { requestId: id, approve: input.approve, playerId: req0.playerId }, async (tx) => {
        // Nur offene Anträge: die zweite von zwei gleichzeitigen Entscheidungen bekommt 409.
        const [done] = await tx.update(s.transferRequests)
          .set({ status: input.approve ? "approved" : "rejected", decidedBy: a.userId, decidedAt: now, effectiveAt: input.approve ? effective : null })
          .where(and(eq(s.transferRequests.id, id), eq(s.transferRequests.status, "requested"))).returning();
        if (!done) throw new ConflictException("Antrag ist schon entschieden");
        if (!input.approve) return { status: "rejected" as const };

        const [m] = await tx.select().from(s.teamMemberships).where(and(
          eq(s.teamMemberships.playerId, req0.playerId), eq(s.teamMemberships.teamId, req0.fromTeamId),
          lte(s.teamMemberships.validFrom, effective), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, effective)),
        )).for("update");
        if (!m) throw new ConflictException("Das Kind ist zum Wirkungszeitpunkt nicht mehr im Ausgangsteam");
        if (m.validFrom >= effective) throw new ConflictException("Wirkungszeitpunkt liegt vor dem Beginn der Mitgliedschaft");
        await tx.update(s.teamMemberships).set({ validTo: effective }).where(eq(s.teamMemberships.id, m.id));
        await tx.insert(s.teamMemberships).values({ playerId: req0.playerId, teamId: req0.toTeamId, roleInTeam: m.roleInTeam, validFrom: effective });

        // Neuverteilung: künftige Termine des alten Teams ab dem Wirkungszeitpunkt.
        const evs = (await tx.select({ id: s.events.id }).from(s.events)
          .where(and(eq(s.events.teamId, req0.fromTeamId), gte(s.events.startsAt, effective)))).map((e) => e.id);
        let rsvps = 0, helpers = 0, rides = 0;
        if (evs.length) {
          rsvps = (await tx.delete(s.rsvps).where(and(eq(s.rsvps.playerId, req0.playerId), inArray(s.rsvps.eventId, evs))).returning()).length;
          const tasks = (await tx.select({ id: s.helperTasks.id }).from(s.helperTasks).where(inArray(s.helperTasks.eventId, evs))).map((t) => t.id);
          if (tasks.length) {
            helpers = (await tx.delete(s.helperSignups)
              .where(and(eq(s.helperSignups.forPlayerId, req0.playerId), inArray(s.helperSignups.taskId, tasks))).returning()).length;
          }
          const pools = (await tx.select({ id: s.carpools.id }).from(s.carpools).where(inArray(s.carpools.eventId, evs))).map((c) => c.id);
          if (pools.length) {
            rides = (await tx.delete(s.carpoolRiders)
              .where(and(eq(s.carpoolRiders.playerId, req0.playerId), inArray(s.carpoolRiders.carpoolId, pools))).returning()).length;
          }
        }

        const [from] = await tx.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, req0.fromTeamId));
        const [to] = await tx.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, req0.toTeamId));
        const recipients = await playerRecipients(tx, req0.playerId, a.clubId, now);
        await enqueueEventNotifications(tx, a.clubId, "player_transferred", recipients, {
          teamName: to!.name, type: "training", startsAt: effective.toISOString(), location: "", timezone: tz,
          fromTeamName: from!.name, toTeamName: to!.name, effectiveAt: effective.toISOString(), freed: { rsvps, helpers, rides },
        }, { pushEnabled: pushEnabled(this.cfg) });
        return { status: "approved" as const, effectiveAt: effective, freed: { rsvps, helpers, rides } };
      });
    } catch (e) {
      // Spieler wäre im Zielteam doppelt: Ausschlusszwang der Datenbank.
      if (pgCode(e) === "23P01") throw new ConflictException("Das Kind ist im Zielteam schon eingetragen");
      throw e;
    }
  }
}
