import { Controller, Get, Inject, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { visiblePlayerIds } from "@openhockey/shared";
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
}
