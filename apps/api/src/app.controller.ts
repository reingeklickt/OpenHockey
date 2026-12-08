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
    const [row] = await this.db.select({ notifyEmail: s.users.notifyEmail }).from(s.users).where(eq(s.users.id, req.user.id));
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
    const clubRows = req.clubs.length
      ? await this.db.select({ id: s.clubs.id, name: s.clubs.name }).from(s.clubs).where(inArray(s.clubs.id, req.clubs))
      : [];
    return {
      user: { id: req.user.id, name: req.user.name, email: req.user.email, notifyEmail: row?.notifyEmail ?? true },
      clubIds: req.clubs,
      clubs: clubRows,
      activeClubId: a?.clubId ?? null,
      club,
      teams,
      canTransfer: !!a && all.some((t) => can(a, "transfer:request", { type: "transfer", clubId: a.clubId, teamId: t.id }, now)),
      isAdmin: !!a && can(a, "user:invite", { type: "club", clubId: a.clubId }, now),
      clubRoles: a?.clubRoles ?? [],
      staff: a?.staff ?? [],
      children: a ? [...visiblePlayerIds(a, now)] : [],
    };
  }

  /** Eigene Einstellung, kein Vereinsdatum: nur die eigene Zeile, kein Audit nötig. */
  @Patch("me/settings")
  async settings(@Body() body: unknown, @Req() req: any) {
    const { notifyEmail } = parse(z.object({ notifyEmail: z.boolean() }), body);
    await this.db.update(s.users).set({ notifyEmail }).where(eq(s.users.id, req.user.id));
    return { notifyEmail };
  }
}
