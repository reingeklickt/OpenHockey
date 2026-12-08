import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { can, inviteUserSchema, type ActorContext, type InviteUserInput } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import type { Auth } from "./auth";
import { AuthGuard } from "./auth.guard";
import type { Config } from "./config";
import { parse, requireActor } from "./http";
import type { SendMail } from "./mailer";
import { AUTH, CONFIG, DB, MAILER } from "./tokens";

const INVITE_VALID_MS = 7 * 24 * 3600 * 1000;

export type Grants = Pick<InviteUserInput, "clubRole" | "staff" | "parentOfPlayerIds">;
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Prüft, dass alle Teams und Spieler zum Verein gehören. Wirft 400 sonst. */
export async function assertGrantsInClub(db: Db | Tx, clubId: string, g: Grants) {
  const teamIds = [...new Set(g.staff.map((x) => x.teamId))];
  const playerIds = [...new Set(g.parentOfPlayerIds)];
  const okTeams = teamIds.length ? await db.select({ id: s.teams.id }).from(s.teams).where(and(inArray(s.teams.id, teamIds), eq(s.teams.clubId, clubId))) : [];
  const okPlayers = playerIds.length ? await db.select({ id: s.players.id }).from(s.players).where(and(inArray(s.players.id, playerIds), eq(s.players.clubId, clubId))) : [];
  if (okTeams.length !== teamIds.length || okPlayers.length !== playerIds.length) throw new BadRequestException("Ungültige Auswahl von Teams oder Spielern");
}

/** Überträgt Rollen, Teams und Kinder auf ein Konto. Idempotent. */
export async function applyGrants(tx: Tx, userId: string, clubId: string, g: Grants) {
  if (g.clubRole) await tx.insert(s.clubRoles).values({ userId, clubId, role: g.clubRole }).onConflictDoNothing();
  for (const x of g.staff) await tx.insert(s.staffAssignments).values({ userId, teamId: x.teamId, role: x.role }).onConflictDoNothing();
  for (const playerId of new Set(g.parentOfPlayerIds)) {
    const has = await tx.select({ id: s.parentPlayerLinks.id }).from(s.parentPlayerLinks)
      .where(and(eq(s.parentPlayerLinks.parentUserId, userId), eq(s.parentPlayerLinks.playerId, playerId)));
    if (has.length === 0) await tx.insert(s.parentPlayerLinks).values({ parentUserId: userId, playerId });
  }
}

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
    const invitations = (await this.db.select().from(s.clubInvitations).where(eq(s.clubInvitations.clubId, club)))
      .map((i) => ({ id: i.id, email: i.email, name: i.name, expiresAt: i.expiresAt, expired: i.expiresAt < new Date(), grants: i.grants as Grants }));
    const ids = [...new Set([...roles.map((r) => r.userId), ...staff.map((r) => r.userId), ...links.map((r) => r.userId)])];
    if (ids.length === 0) return { users: [], invitations, failedNotifications: 0 };
    const users = await this.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(inArray(s.users.id, ids));
    const withPw = new Set((await this.db.select({ id: s.accounts.userId }).from(s.accounts)
      .where(and(inArray(s.accounts.userId, ids), isNotNull(s.accounts.password)))).map((r) => r.id));
    const [failed] = await this.db.select({ n: count() }).from(s.notifications)
      .where(and(eq(s.notifications.clubId, club), eq(s.notifications.status, "failed")));
    return {
      failedNotifications: failed?.n ?? 0,
      invitations,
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
   * Lädt eine Person per E-Mail ein. Die Antwort ist immer dieselbe, egal ob die E-Mail schon ein Konto hat.
   * - Neue E-Mail: Konto ohne Passwort samt Rollen, dazu ein Link zum Passwort-Setzen.
   * - Bestehendes Konto: nur eine offene Einladung. Rollen und Kinder gelten erst, wenn die Person
   *   sie angemeldet bestätigt (siehe InvitationsController). Der Admin sieht keine Kontodaten.
   */
  @Post("users")
  async invite(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const input = parse(inviteUserSchema, body);
    await assertGrantsInClub(this.db, a.clubId, input);
    const token = randomBytes(24).toString("base64url");
    const subject: Record<string, unknown> = { email: input.email, clubRole: input.clubRole ?? null, teams: input.staff.map((x) => x.teamId), players: input.parentOfPlayerIds };

    // Alles in einer Transaktion: kein Konto ohne Rollen, und gleichzeitiges Anlegen derselben E-Mail ist unkritisch.
    const { user, created } = await writeWithAudit(this.db, a, "user:invite", subject, async (tx) => {
      const find = async () => (await tx.select().from(s.users).where(sql`lower(${s.users.email}) = ${input.email}`))[0];
      let user = await find();
      let created = false;
      if (!user) {
        const [row] = await tx.insert(s.users).values({ email: input.email, name: input.name }).onConflictDoNothing().returning();
        if (row) { user = row; created = true; } else user = await find(); // anderer Aufruf war schneller
      }
      subject.userId = user!.id;
      subject.pendingConfirmation = !created;
      if (created) await applyGrants(tx, user!.id, a.clubId, input);
      else {
        await tx.delete(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, a.clubId), eq(s.clubInvitations.userId, user!.id)));
        await tx.insert(s.clubInvitations).values({
          clubId: a.clubId, userId: user!.id, invitedBy: a.userId, email: input.email, name: input.name,
          grants: { clubRole: input.clubRole, staff: input.staff, parentOfPlayerIds: input.parentOfPlayerIds }, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITE_VALID_MS),
        });
      }
      return { user: user!, created };
    });
    if (created) await this.sendSetPassword(user, a.clubId);
    else await this.sendConfirmLink(user, a.clubId, token);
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
    // Konto ohne Passwort: neuer Link zum Passwort-Setzen. Konto mit Passwort: es gibt nichts zu bestätigen, nur ein Hinweis.
    if (target.status === "invited") await this.sendSetPassword(found, a.clubId);
    else await this.sendNotice(found, a.clubId);
    return { ok: true };
  }

  /** Offene Einladung erneut senden: neuer Token, neue Frist. */
  @Post("invitations/reinvite")
  async reinviteInvitation(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const { invitationId } = parse(z.object({ invitationId: z.string().uuid() }), body);
    const token = randomBytes(24).toString("base64url");
    const [inv] = await this.db.update(s.clubInvitations)
      .set({ tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITE_VALID_MS) })
      .where(and(eq(s.clubInvitations.id, invitationId), eq(s.clubInvitations.clubId, a.clubId))).returning();
    if (!inv) throw new NotFoundException();
    const ctx = await this.auth.$context;
    const user = await ctx.internalAdapter.findUserById(inv.userId);
    if (!user) throw new NotFoundException();
    await this.sendConfirmLink(user, a.clubId, token);
    return { ok: true };
  }

  @Post("invitations/revoke")
  async revoke(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const { invitationId } = parse(z.object({ invitationId: z.string().uuid() }), body);
    const gone = await this.db.delete(s.clubInvitations).where(and(eq(s.clubInvitations.id, invitationId), eq(s.clubInvitations.clubId, a.clubId))).returning({ id: s.clubInvitations.id });
    if (gone.length === 0) throw new NotFoundException();
    return { ok: true };
  }

  private async clubName(clubId: string) {
    const [club] = await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, clubId));
    return club!.name;
  }

  private async sendSetPassword(user: { id: string; email: string; name: string }, clubId: string) {
    const club = await this.clubName(clubId);
    const ctx = await this.auth.$context;
    const token = randomBytes(24).toString("base64url");
    await ctx.internalAdapter.createVerificationValue({
      value: user.id, identifier: `reset-password:${token}`, expiresAt: new Date(Date.now() + INVITE_VALID_MS),
    });
    const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(`${this.cfg.WEB_URL}/reset`)}`;
    await this.sendMail({
      to: user.email, subject: `OpenHockey: Einladung zu ${club}`,
      text: `Hallo ${user.name},\n\n${club} hat dich zu OpenHockey eingeladen. Mit diesem Link legst du dein Passwort fest (7 Tage gültig):\n${url}\n\nDanach meldest du dich unter ${this.cfg.WEB_URL}/ mit deiner E-Mail an.`,
    });
  }

  private async sendConfirmLink(user: { email: string; name: string }, clubId: string, token: string) {
    const club = await this.clubName(clubId);
    await this.sendMail({
      to: user.email, subject: `OpenHockey: Einladung zu ${club}`,
      text: `Hallo ${user.name},\n\n${club} möchte dein bestehendes OpenHockey-Konto um den Verein ergänzen. Bis du bestätigst, passiert nichts. Melde dich an und bestätige oder lehne ab (7 Tage gültig):\n${this.cfg.WEB_URL}/invite?token=${token}\n\nWenn du die Einladung nicht erwartest, ignoriere diese E-Mail.`,
    });
  }

  private async sendNotice(user: { email: string; name: string }, clubId: string) {
    const club = await this.clubName(clubId);
    await this.sendMail({ to: user.email, subject: `OpenHockey: ${club}`, text: `Hallo ${user.name},\n\n${club} nutzt OpenHockey mit deinem Konto. Anmelden: ${this.cfg.WEB_URL}/` });
  }
}

/** Bestätigung einer Einladung durch die eingeladene Person selbst. Braucht Anmeldung, aber keinen Vereinskontext. */
@ApiTags("invitations")
@Controller("invitations")
@UseGuards(AuthGuard)
export class InvitationsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Nur der Besitzer des Kontos findet die Einladung; für alle anderen gilt sie als nicht vorhanden. */
  private async find(req: any, body: unknown) {
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), body);
    const [inv] = await this.db.select().from(s.clubInvitations)
      .where(and(eq(s.clubInvitations.tokenHash, hashToken(token)), eq(s.clubInvitations.userId, req.user.id), gt(s.clubInvitations.expiresAt, new Date())));
    if (!inv) throw new NotFoundException("Einladung nicht gefunden oder abgelaufen");
    return inv;
  }

  @Post("preview")
  async preview(@Body() body: unknown, @Req() req: any) {
    const inv = await this.find(req, body);
    const g = inv.grants as Grants;
    const [club] = await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, inv.clubId));
    const teamIds = g.staff.map((x) => x.teamId);
    const teams = teamIds.length ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, teamIds)) : [];
    const kids = g.parentOfPlayerIds.length ? await this.db.select({ firstName: s.players.firstName, lastName: s.players.lastName }).from(s.players).where(inArray(s.players.id, g.parentOfPlayerIds)) : [];
    return {
      club: club!.name, clubRole: g.clubRole ?? null,
      staff: g.staff.map((x) => ({ role: x.role, team: teams.find((t) => t.id === x.teamId)?.name ?? "" })),
      children: kids.map((k) => `${k.firstName} ${k.lastName}`),
    };
  }

  @Post("accept")
  async accept(@Body() body: unknown, @Req() req: any) {
    const inv = await this.find(req, body);
    const g = inv.grants as Grants;
    await this.db.transaction(async (tx) => {
      const gone = await tx.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv.id)).returning({ id: s.clubInvitations.id });
      if (gone.length === 0) throw new NotFoundException(); // gleichzeitig schon bestätigt
      await assertGrantsInClub(tx, inv.clubId, g);
      await applyGrants(tx, req.user.id, inv.clubId, g);
      await tx.insert(s.auditLog).values({ clubId: inv.clubId, actorId: req.user.id, action: "invitation:accept", subject: { invitationId: inv.id, ...g } });
    });
    return { ok: true };
  }

  @Post("decline")
  async decline(@Body() body: unknown, @Req() req: any) {
    const inv = await this.find(req, body);
    await this.db.transaction(async (tx) => {
      await tx.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv.id));
      await tx.insert(s.auditLog).values({ clubId: inv.clubId, actorId: req.user.id, action: "invitation:decline", subject: { invitationId: inv.id } });
    });
    return { ok: true };
  }
}
