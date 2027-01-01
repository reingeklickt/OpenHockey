import { Body, Controller, Get, Inject, NotFoundException, Post, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { Response } from "express";
import { z } from "zod";
import { ageOn, can, compareNames, ROLE_DE, type Role } from "@openhockey/shared";
import { clubsOf, loadActorContext, schema as s, staffActiveAt, type Db } from "@openhockey/db";
import type { Auth } from "./auth";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import type { Config } from "./config";
import { parse, requireActor } from "./http";
import { sortTeams } from "./team-order";
import { AUTH, CONFIG, DB } from "./tokens";

interface SwitchPerson { id: string; name: string; detail: string | null }
/** `key`: Vereinsrolle, Funktion im Trainerstab, `parent`, `player` oder `group:<id>` (dann mit `name`). */
interface SwitchRole { key: string; name: string | null; people: SwitchPerson[] }

const switchSchema = z.object({ userId: z.string().uuid() }).strict();

async function isClubAdmin(db: Db, userId: string, clubId: string) {
  return can(await loadActorContext(db, userId, clubId), "role:manage", { type: "club", clubId }, new Date());
}

/** Person, die wechselt: angemeldet oder, schon gewechselt, die Admin-Person dahinter. */
async function originOf(db: Db, req: SignedInRequest) {
  const [row] = await db.select({ sessionId: s.sessions.id, token: s.sessions.token, userId: s.users.id, name: s.users.name })
    .from(s.sessions).innerJoin(s.users, eq(s.users.id, s.sessions.userId)).where(eq(s.sessions.id, req.switchedFrom ?? req.sessionId));
  if (!row) throw new UnauthorizedException();
  return row;
}

/** Für `/me`: `null`, wenn die Person nicht wechseln darf, sonst der eigene Name, solange sie in einem anderen Konto ist. */
export async function roleSwitchState(db: Db, req: SignedInRequest): Promise<{ self: string | null } | null> {
  if (req.switchedFrom) return { self: (await originOf(db, req)).name };
  return req.actor && can(req.actor, "role:manage", { type: "club", clubId: req.actor.clubId }, new Date()) ? { self: null } : null;
}

/** Beim Start ohne TEST_ROLE_SWITCH. */
export async function endSwitchedSessions(db: Db) {
  await db.delete(s.sessions).where(isNotNull(s.sessions.switchedFrom));
}

/**
 * Nur Testsysteme (TEST_ROLE_SWITCH=1, sonst 404): Admins wechseln ohne Passwort in ein Konto ihres Vereins, um die App aus Sicht jeder
 * Rolle zu prüfen. Das Recht prüft jede Anfrage an der Admin-Person dahinter, nicht am gewählten Konto.
 */
@ApiTags("test")
@Controller("role-switch")
@UseGuards(AuthGuard)
export class RoleSwitchController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(AUTH) private readonly auth: Auth, @Inject(CONFIG) private readonly cfg: Config) {}

  @Get()
  async list(@Req() req: SignedInRequest): Promise<{ roles: SwitchRole[] }> {
    const origin = await this.origin(req);
    const { clubId } = requireActor(req);
    if (!(await isClubAdmin(this.db, origin.userId, clubId))) throw new NotFoundException();
    return { roles: await this.roles(clubId, origin.userId) };
  }

  @Post()
  async switchTo(@Body() body: unknown, @Req() req: SignedInRequest, @Res({ passthrough: true }) res: Response) {
    const origin = await this.origin(req);
    const { userId } = parse(switchSchema, body);
    if (userId === origin.userId) return this.back(req, origin, res);
    // Alle Vereine des Kontos, nicht nur der gewählte: Die neue Sitzung gilt für jeden davon.
    const clubs = await clubsOf(this.db, userId);
    const allowed = clubs.length > 0 && (await Promise.all(clubs.map((c) => isClubAdmin(this.db, origin.userId, c)))).every(Boolean);
    if (!allowed) throw new NotFoundException();
    const { headers } = await this.auth.api.openSwitchedSession({ body: { userId, switchedFrom: origin.sessionId }, headers: fromNodeHeaders(req.headers), returnHeaders: true });
    for (const c of headers.getSetCookie()) res.append("set-cookie", c);
    await this.db.insert(s.auditLog).values(clubs.map((clubId) => ({ clubId, actorId: origin.userId, action: "test:role_switch", subject: { userId } })));
    await this.endSwitched(req);
    return { ok: true };
  }

  @Post("end")
  async end(@Req() req: SignedInRequest, @Res({ passthrough: true }) res: Response) {
    return this.back(req, await this.origin(req), res);
  }

  private async origin(req: SignedInRequest) {
    if (!this.cfg.TEST_ROLE_SWITCH) throw new NotFoundException();
    return originOf(this.db, req);
  }

  private async back(req: SignedInRequest, origin: { token: string }, res: Response) {
    if (!req.switchedFrom) return { ok: true };
    await this.endSwitched(req);
    const resumed = await this.auth.api.resumeSession({ body: { token: origin.token }, headers: fromNodeHeaders(req.headers), returnHeaders: true })
      .catch(() => { throw new UnauthorizedException(); }); // eigene Sitzung inzwischen abgelaufen: neu anmelden
    for (const c of resumed.headers.getSetCookie()) res.append("set-cookie", c);
    return { ok: true };
  }

  private async endSwitched(req: SignedInRequest) {
    if (req.switchedFrom) await this.db.delete(s.sessions).where(eq(s.sessions.id, req.sessionId));
  }

  /** Rollen des Vereins mit ihren Konten, ohne das eigene (dorthin führt „Zurück“). Je Rolle höchstens ein Eintrag pro Konto, die Teams stehen in Vereinsreihenfolge dahinter. */
  private async roles(clubId: string, self: string): Promise<SwitchRole[]> {
    const now = new Date();
    const teams = sortTeams(await this.db.select({ id: s.teams.id, name: s.teams.name, areaName: s.areas.name, areaSort: s.areas.sort }).from(s.teams)
      .leftJoin(s.areas, eq(s.areas.id, s.teams.areaId)).where(and(eq(s.teams.clubId, clubId), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now)))));
    const order = new Map(teams.map((t, i) => [t.id, i]));
    const user = { id: s.users.id, name: s.users.name };
    const clubRoles = await this.db.select({ ...user, role: s.clubRoles.role }).from(s.clubRoles).innerJoin(s.users, eq(s.users.id, s.clubRoles.userId)).where(eq(s.clubRoles.clubId, clubId));
    const staff = await this.db.select({ ...user, role: s.staffAssignments.role, teamId: s.staffAssignments.teamId }).from(s.staffAssignments)
      .innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId)).innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId))
      .where(and(eq(s.teams.clubId, clubId), staffActiveAt(now)));
    const inTeam = and(eq(s.teamMemberships.playerId, s.players.id), lte(s.teamMemberships.validFrom, now), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)));
    const players = await this.db.select({ ...user, teamId: s.teamMemberships.teamId }).from(s.players)
      .innerJoin(s.users, eq(s.users.id, s.players.userId)).innerJoin(s.teamMemberships, inTeam).where(eq(s.players.clubId, clubId));
    const parents = await this.db.select({ ...user, teamId: s.teamMemberships.teamId, birthDate: s.players.birthDate, optIn: s.parentPlayerLinks.playerOptIn }).from(s.parentPlayerLinks)
      .innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId)).innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId)).innerJoin(s.teamMemberships, inTeam)
      .where(and(eq(s.players.clubId, clubId), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
    const members = await this.db.select({ ...user, groupId: s.groups.id, group: s.groups.name }).from(s.groupMembers)
      .innerJoin(s.groups, eq(s.groups.id, s.groupMembers.groupId)).innerJoin(s.users, eq(s.users.id, s.groupMembers.userId))
      .where(and(eq(s.groups.clubId, clubId), lte(s.groupMembers.validFrom, now), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now))));
    const [settings] = await this.db.select({ limit: s.clubSettings.parentProxyAgeLimit }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
    const limit = settings?.limit ?? 16;

    /** Je Konto eine Zeile, sortiert nach erstem Team und Name. `last`: Konten, die nur noch wenig dürfen, ans Ende. */
    const people = (rows: { id: string; name: string; teamId?: string; last?: boolean }[]): SwitchPerson[] => {
      const byId = new Map<string, { id: string; name: string; teamIds: Set<string>; last: boolean }>();
      for (const r of rows) {
        if (r.id === self) continue;
        if (r.teamId && !order.has(r.teamId)) continue; // Team der alten Saison
        const p = byId.get(r.id) ?? { id: r.id, name: r.name, teamIds: new Set<string>(), last: true };
        if (r.teamId) p.teamIds.add(r.teamId);
        if (!r.last) p.last = false;
        byId.set(r.id, p);
      }
      return [...byId.values()].map((p) => ({ ...p, teamIds: [...p.teamIds].sort((x, y) => order.get(x)! - order.get(y)!) }))
        .sort((x, y) => Number(x.last) - Number(y.last) || (order.get(x.teamIds[0] ?? "") ?? 0) - (order.get(y.teamIds[0] ?? "") ?? 0) || compareNames(x.name, y.name))
        .map((p) => ({ id: p.id, name: p.name, detail: p.teamIds.map((id) => teams[order.get(id)!]!.name).join(", ") || null }));
    };
    const groups = [...new Map(members.map((m) => [m.groupId, m.group]))].sort((x, y) => compareNames(x[1], y[1]));
    return [
      ...(Object.keys(ROLE_DE) as Role[]).map((key) => ({ key, name: null, people: people([...clubRoles.filter((r) => r.role === key), ...staff.filter((r) => r.role === key)]) })),
      { key: "parent", name: null, people: people(parents.map((p) => ({ ...p, last: !p.optIn && ageOn(new Date(p.birthDate), now) >= limit }))) },
      { key: "player", name: null, people: people(players) },
      ...groups.map(([id, name]) => ({ key: `group:${id}`, name, people: people(members.filter((m) => m.groupId === id)) })),
    ].filter((r) => r.people.length > 0);
  }
}
