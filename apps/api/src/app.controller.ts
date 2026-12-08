import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { can, visiblePlayerIds } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import { AuthService } from "./auth.service";
import { AuthGuard, COOKIE } from "./auth.guard";
import { CONFIG, DB } from "./tokens";
import type { Config } from "./config";

const LoginBody = z.object({ email: z.string().email(), password: z.string().min(1) });

@ApiTags("system")
@Controller()
export class HealthController {
  @Get("health") health() { return { status: "ok" }; }
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(CONFIG) private readonly cfg: Config) {}

  @Post("login") @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: any) {
    const parsed = LoginBody.safeParse(body);
    if (!parsed.success) throw new BadRequestException("E-Mail und Passwort erforderlich");
    const session = await this.auth.login(parsed.data.email, parsed.data.password);
    if (!session) throw new UnauthorizedException("E-Mail oder Passwort falsch");
    res.cookie(COOKIE, session.token, {
      httpOnly: true, sameSite: "lax", secure: this.cfg.NODE_ENV === "production", expires: session.expiresAt, path: "/",
    });
    return { ok: true };
  }

  @Post("logout") @HttpCode(204)
  async logout(@Req() req: any, @Res({ passthrough: true }) res: any) {
    if (req.cookies?.[COOKIE]) await this.auth.logout(req.cookies[COOKIE]);
    res.clearCookie(COOKIE, { path: "/" });
  }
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
