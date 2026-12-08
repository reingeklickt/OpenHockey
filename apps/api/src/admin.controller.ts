import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { randomBytes } from "node:crypto";
import { and, count, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { can, inviteUserSchema, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import type { Auth } from "./auth";
import { AuthGuard } from "./auth.guard";
import type { Config } from "./config";
import { parse, requireActor } from "./http";
import type { SendMail } from "./mailer";
import { AUTH, CONFIG, DB, MAILER } from "./tokens";

const INVITE_VALID_MS = 7 * 24 * 3600 * 1000;

/** Konten legt nur der Admin an. Es gibt keine offene Registrierung. */
@ApiTags("admin")
@Controller("admin")
@UseGuards(AuthGuard)
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(CONFIG) private readonly cfg: Config,
    @Inject(MAILER) private readonly sendMail: SendMail,
  ) {}

  private admin(req: any): ActorContext {
    const a = requireActor(req);
    if (!can(a, "user:invite", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  /** Alle Personen des Vereins mit Rollen, Kindern und Kontostatus. */
  @Get("users")
  async users(@Req() req: any) {
    const a = this.admin(req);
    const club = a.clubId;
    const roles = await this.db.select().from(s.clubRoles).where(eq(s.clubRoles.clubId, club));
    const staff = await this.db.select({ userId: s.staffAssignments.userId, teamId: s.staffAssignments.teamId, role: s.staffAssignments.role })
      .from(s.staffAssignments).innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId)).where(eq(s.teams.clubId, club));
    const links = await this.db.select({ userId: s.parentPlayerLinks.parentUserId, playerId: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.parentPlayerLinks).innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId)).where(eq(s.players.clubId, club));
    const ids = [...new Set([...roles.map((r) => r.userId), ...staff.map((r) => r.userId), ...links.map((r) => r.userId)])];
    if (ids.length === 0) return { users: [], failedNotifications: 0 };
    const users = await this.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(inArray(s.users.id, ids));
    const withPw = new Set((await this.db.select({ id: s.accounts.userId }).from(s.accounts)
      .where(and(inArray(s.accounts.userId, ids), isNotNull(s.accounts.password)))).map((r) => r.id));
    const [failed] = await this.db.select({ n: count() }).from(s.notifications)
      .where(and(eq(s.notifications.clubId, club), eq(s.notifications.status, "failed")));
    return {
      failedNotifications: failed?.n ?? 0,
      users: users.map((u) => ({
        ...u,
        status: withPw.has(u.id) ? "active" : "invited",
        clubRoles: roles.filter((r) => r.userId === u.id).map((r) => r.role),
        staff: staff.filter((r) => r.userId === u.id).map(({ teamId, role }) => ({ teamId, role })),
        children: links.filter((r) => r.userId === u.id).map(({ playerId, firstName, lastName }) => ({ playerId, firstName, lastName })),
      })),
    };
  }

  @Get("overview")
  async overview(@Req() req: any) {
    const a = this.admin(req);
    const teams = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(eq(s.teams.clubId, a.clubId));
    const players = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.players).where(eq(s.players.clubId, a.clubId));
    return { teams, players };
  }

  /**
   * Legt ein Konto ohne Passwort an (oder ergänzt ein vorhandenes um Rollen und Kinder dieses Vereins)
   * und verschickt den Link zum Passwort-Setzen. Die Antwort verrät nicht, ob das Konto schon existierte.
   */
  @Post("users")
  async invite(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const input = parse(inviteUserSchema, body);
    const teamIds = [...new Set(input.staff.map((x) => x.teamId))];
    const okTeams = teamIds.length ? await this.db.select({ id: s.teams.id }).from(s.teams).where(and(inArray(s.teams.id, teamIds), eq(s.teams.clubId, a.clubId))) : [];
    const okPlayers = input.parentOfPlayerIds.length
      ? await this.db.select({ id: s.players.id }).from(s.players).where(and(inArray(s.players.id, input.parentOfPlayerIds), eq(s.players.clubId, a.clubId)))
      : [];
    if (okTeams.length !== teamIds.length || okPlayers.length !== new Set(input.parentOfPlayerIds).size) throw new BadRequestException("Ungültige Auswahl von Teams oder Spielern");

    const ctx = await this.auth.$context;
    const existing = await ctx.internalAdapter.findUserByEmail(input.email);
    const user = existing?.user ?? (await ctx.internalAdapter.createUser({ email: input.email, name: input.name, emailVerified: false }, undefined as never)); // 2. Argument nur für validateUserInfo, das wir nicht nutzen

    await writeWithAudit(this.db, a, "user:invite", { userId: user.id, clubRole: input.clubRole ?? null, teams: teamIds, players: input.parentOfPlayerIds, existing: !!existing }, async (tx) => {
      if (input.clubRole) await tx.insert(s.clubRoles).values({ userId: user.id, clubId: a.clubId, role: input.clubRole }).onConflictDoNothing();
      for (const x of input.staff) await tx.insert(s.staffAssignments).values({ userId: user.id, teamId: x.teamId, role: x.role }).onConflictDoNothing();
      for (const playerId of new Set(input.parentOfPlayerIds)) {
        const has = await tx.select({ id: s.parentPlayerLinks.id }).from(s.parentPlayerLinks)
          .where(and(eq(s.parentPlayerLinks.parentUserId, user.id), eq(s.parentPlayerLinks.playerId, playerId)));
        if (has.length === 0) await tx.insert(s.parentPlayerLinks).values({ parentUserId: user.id, playerId });
      }
    });
    await this.sendInvitation(user, a.clubId, !existing);
    return { ok: true };
  }

  /** Einladung erneut senden (z. B. Link abgelaufen). Nur für Personen des eigenen Vereins. */
  @Post("users/reinvite")
  async reinvite(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), body);
    const list = (await this.users(req)).users;
    const target = list.find((u) => u.id === userId);
    if (!target) throw new NotFoundException();
    const ctx = await this.auth.$context;
    const found = await ctx.internalAdapter.findUserById(userId);
    if (!found) throw new NotFoundException();
    await this.sendInvitation(found, a.clubId, target.status === "invited");
    return { ok: true };
  }

  private async sendInvitation(user: { id: string; email: string; name: string }, clubId: string, withLink: boolean) {
    const [club] = await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, clubId));
    if (!withLink) {
      await this.sendMail({
        to: user.email, subject: `OpenHockey: Zugang zu ${club!.name}`,
        text: `Hallo ${user.name},\n\ndein Konto wurde um den Verein ${club!.name} ergänzt. Melde dich wie gewohnt an: ${this.cfg.WEB_URL}/`,
      });
      return;
    }
    const ctx = await this.auth.$context;
    const token = randomBytes(24).toString("base64url");
    await ctx.internalAdapter.createVerificationValue({
      value: user.id, identifier: `reset-password:${token}`, expiresAt: new Date(Date.now() + INVITE_VALID_MS),
    });
    const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(`${this.cfg.WEB_URL}/reset`)}`;
    await this.sendMail({
      to: user.email, subject: `OpenHockey: Einladung zu ${club!.name}`,
      text: `Hallo ${user.name},\n\n${club!.name} hat dich zu OpenHockey eingeladen. Mit diesem Link legst du dein Passwort fest (7 Tage gültig):\n${url}\n\nDanach meldest du dich unter ${this.cfg.WEB_URL}/ mit deiner E-Mail an.`,
    });
  }
}
