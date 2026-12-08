import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq } from "drizzle-orm";
import { can, visiblePlayerIds } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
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
  me(@Req() req: any) {
    const a = req.actor;
    return {
      user: { id: req.user.id, name: req.user.name, email: req.user.email },
      clubIds: req.clubs,
      activeClubId: a?.clubId ?? null,
      clubRoles: a?.clubRoles ?? [],
      staff: a?.staff ?? [],
      children: a ? [...visiblePlayerIds(a, new Date())] : [],
    };
  }

  /** Beispiel für die Rechteprüfung mit can(); in M1 kommen Anlegen und Zusagen dazu. */
  @Get("teams/:id/events")
  async events(@Param("id", new ParseUUIDPipe()) teamId: string, @Req() req: any) {
    const a = req.actor;
    if (!a) throw new ForbiddenException();
    const [team] = await this.db.select().from(s.teams).where(eq(s.teams.id, teamId));
    // Fremder Verein und unbekanntes Team sehen gleich aus: kein Hinweis auf Existenz.
    if (!team || !can(a, "event:view", { type: "event", clubId: team.clubId, teamId }, new Date())) {
      throw new NotFoundException();
    }
    return this.db.select().from(s.events).where(and(eq(s.events.teamId, teamId))).orderBy(asc(s.events.startsAt));
  }
}
