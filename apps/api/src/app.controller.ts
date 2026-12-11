import { Body, Controller, Get, Inject, Patch, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { can, visiblePlayerIds } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse } from "./http";
import { DB } from "./tokens";

@ApiTags("system")
@Controller()
export class HealthController {
  @Get("health") health() { return { status: "ok" }; }
}

@ApiTags("me")
@Controller()
@UseGuards(AuthGuard)
export class MeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("me")
  async me(@Req() req: any) {
    const a = req.actor;
    const now = new Date();
    const [row] = await this.db.select({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush }).from(s.users).where(eq(s.users.id, req.user.id));
    let club: { id: string; name: string; timezone: string } | null = null;
    let teams: { id: string; name: string; canCreateEvents: boolean }[] = [];
    let all: { id: string; name: string }[] = [];
    if (a) {
      const [c] = await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
      club = c ?? null;
      all = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(eq(s.teams.clubId, a.clubId));
      teams = all
        .filter((t) => can(a, "event:view", { type: "event", clubId: a.clubId, teamId: t.id }, now))
        .map((t) => ({ ...t, canCreateEvents: can(a, "event:create", { type: "event", clubId: a.clubId, teamId: t.id }, now) }));
    }
    const kidIds = a ? [...visiblePlayerIds(a, now)] : [];
    const kids = kidIds.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players).where(inArray(s.players.id, kidIds)) : [];
    const clubRows = req.clubs.length
      ? await this.db.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs).where(inArray(s.clubs.id, req.clubs))
      : [];
    return {
      user: { id: req.user.id, name: req.user.name, email: req.user.email, notifyEmail: row?.notifyEmail ?? true, notifyPush: row?.notifyPush ?? true },
      clubIds: req.clubs,
      clubs: clubRows,
      activeClubId: a?.clubId ?? null,
      club,
      teams,
      canTransfer: !!a && all.some((t) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: t.id }, now)),
      isAdmin: !!a && can(a, "user:invite", { type: "club", clubId: a.clubId }, now),
      // M4: Stammdaten (Spieler/Kader) und Saisons/Teams; die Oberfläche blendet danach ein, der Server prüft weiter alles.
      canManagePlayers: !!a && can(a, "player:manage", { type: "club", clubId: a.clubId }, now),
      canManageTeams: !!a && can(a, "team:manage", { type: "club", clubId: a.clubId }, now),
      clubRoles: a?.clubRoles ?? [],
      staff: a?.staff ?? [],
      children: kidIds,
      /** Vornamen der eigenen Kinder bzw. des eigenen Spielers (für Auskunft und Einwilligung). */
      kids,
    };
  }

  /** Eigene Einstellung, kein Vereinsdatum: nur die eigene Zeile, kein Audit nötig. */
  @Patch("me/settings")
  async settings(@Body() body: unknown, @Req() req: any) {
    const input = parse(z.object({ notifyEmail: z.boolean().optional(), notifyPush: z.boolean().optional() })
      .refine((v) => v.notifyEmail !== undefined || v.notifyPush !== undefined, "Mindestens ein Schalter"), body);
    const set = { ...(input.notifyEmail !== undefined && { notifyEmail: input.notifyEmail }), ...(input.notifyPush !== undefined && { notifyPush: input.notifyPush }) };
    const [row] = await this.db.update(s.users).set(set).where(eq(s.users.id, req.user.id)).returning({ notifyEmail: s.users.notifyEmail, notifyPush: s.users.notifyPush });
    return row;
  }
}
