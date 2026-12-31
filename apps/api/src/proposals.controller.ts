import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq } from "drizzle-orm";
import { applyProposalsSchema, can, dismissProposalsSchema, translateServerText, type Action, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { applyProposals, dismissProposals, listProposals, proposalTeam } from "./connection-proposals";
import { parse, requireActor, uuidPipe } from "./http";
import { requestLocale } from "./i18n-filter";
import { RequiresModule } from "./module-key";
import { CONFIG, DB } from "./tokens";

type ActorRequest = Parameters<typeof requireActor>[0] & Parameters<typeof requestLocale>[0];

/**
 * M23 Teil B: Vorschläge aus einem Anschluss (Einrichtung in `connections.controller.ts`). Entscheiden darf, wer Spiele des Teams
 * pflegt; neue Spiele brauchen dazu `event:create`, geänderte Zeiten und Orte `event:update`.
 */
@ApiTags("connections")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("connections")
export class ProposalsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private may(a: ActorContext, action: Action, teamId: string) {
    return can(a, action, { type: action === "game:manage" ? "team" : "event", clubId: a.clubId, teamId }, new Date());
  }
  private async tz(clubId: string) {
    const [c] = await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, clubId));
    return c!.tz;
  }

  @Get("teams/:id/game-proposals")
  async list(@Param("id", uuidPipe()) teamId: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team) throw new NotFoundException();
    if (!this.may(a, "game:manage", teamId)) throw new ForbiddenException();
    return {
      canCreate: this.may(a, "event:create", teamId), canUpdateEvent: this.may(a, "event:update", teamId),
      proposals: await listProposals(this.db, a.clubId, team, await this.tz(a.clubId), new Date()),
    };
  }

  @Post("game-proposals/apply")
  @HttpCode(200)
  async apply(@Body() body: unknown, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const v = parse(applyProposalsSchema, body ?? {});
    const team = await proposalTeam(this.db, a.clubId, v.items.map((i) => i.id));
    if (!this.may(a, "game:manage", team.id)) throw new NotFoundException();
    if (v.items.some((i) => i.action === "create") && !this.may(a, "event:create", team.id)) throw new ForbiddenException();
    if (v.items.some((i) => i.action === "update" && (i.fields.includes("time") || i.fields.includes("location"))) && !this.may(a, "event:update", team.id)) throw new ForbiddenException();
    const tz = await this.tz(a.clubId);
    const audit: Record<string, unknown> = { op: "proposals_apply", teamId: team.id };
    const r = await writeWithAudit(this.db, a, "game:manage", audit, (tx) => applyProposals(tx, a, team, v.items, v.allowConflict, tz, pushEnabled(this.cfg), audit));
    // Die Gründe stehen in einer erfolgreichen Antwort, der Ausnahmefilter übersetzt sie also nicht.
    return { applied: r.applied, skipped: r.skipped.map((x) => ({ ...x, message: translateServerText(x.message, requestLocale(req)) })) };
  }

  @Post("game-proposals/dismiss")
  @HttpCode(200)
  async dismiss(@Body() body: unknown, @Req() req: ActorRequest) {
    const a = requireActor(req);
    const v = parse(dismissProposalsSchema, body ?? {});
    const team = await proposalTeam(this.db, a.clubId, v.items.map((i) => i.id));
    if (!this.may(a, "game:manage", team.id)) throw new NotFoundException();
    const tz = await this.tz(a.clubId);
    return writeWithAudit(this.db, a, "game:manage", { op: "proposals_dismiss", teamId: team.id, count: v.items.length }, async (tx) => ({ dismissed: await dismissProposals(tx, a, team, v.items, tz) }));
  }
}
