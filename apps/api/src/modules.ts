import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { areaOf, can, isMfaModule, isModuleId, isSwitchable, MODULE_IDS, MODULES, parentOf, submodulesOf, type Action, type ModuleId } from "@openhockey/shared";
import { mfaEnforced, schema as s, seedAddressBook, seedFinance, seedMetricTemplate, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { pushEnabled, type Config } from "./config";
import { invalidInput, parse, requireActor } from "./http";
import type { ConnectionProviders } from "./adapters/connections/provider";
import { CONFIG, CONNECTION_PROVIDERS, DB } from "./tokens";
import { restartVideoReviews } from "./video-reviews";

const enabledSchema = z.object({ enabled: z.boolean() }).strict();

/** M11: Modulschalter je Verein. Lesen darf jede Person im Verein (Navigation), schalten nur `club:settings` (Admin). */
@ApiTags("modules")
@Controller()
@UseGuards(AuthGuard)
export class ModulesController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config,
    @Inject(CONNECTION_PROVIDERS) private readonly providers: ConnectionProviders) {}

  /** M23: „Anschlüsse“ kommt erst, wenn ein Anbieter eingebaut ist (sonst gäbe es nichts zu verbinden). */
  private available(id: ModuleId) { return id !== "connections" || this.providers.size > 0; }

  /** M27, M29: Wer nach dem Einschalten des Adressbuchs oder der Finanzen erst den zweiten Faktor einrichten muss. Der Dialog nennt die Namen vorher. */
  private async withoutTwoFactor(clubId: string, actions: Action[]) {
    const { groupMembers: m, groups: g, groupGrants: r, users: u, clubRoles: c } = s;
    const admins = await this.db.select({ id: u.id, name: u.name }).from(c).innerJoin(u, eq(u.id, c.userId)).where(and(eq(c.clubId, clubId), eq(c.role, "admin"), eq(u.twoFactorEnabled, false)));
    const others = await this.db.selectDistinct({ id: u.id, name: u.name }).from(m).innerJoin(g, eq(g.id, m.groupId)).innerJoin(u, eq(u.id, m.userId))
      .innerJoin(r, and(eq(r.groupId, g.id), or(isNull(r.functionId), eq(r.functionId, m.functionId))))
      .where(and(eq(g.clubId, clubId), inArray(r.action, actions), eq(u.twoFactorEnabled, false), or(isNull(m.validTo), gt(m.validTo, new Date())))).orderBy(asc(u.name));
    return [...new Map([...admins, ...others].map((x) => [x.id, x.name])).values()].sort((x, y) => x.localeCompare(y, "de"));
  }

  @Get("club/modules")
  async list(@Req() req: any) {
    const a = requireActor(req);
    const canEdit = can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());
    const pending: Partial<Record<ModuleId, string[]>> = {};
    for (const [id, actions] of [["members", ["member:view", "member:manage", "member:export"]], ["finance", ["finance:view", "finance:manage", "finance:bank"]]] as [ModuleId, Action[]][]) {
      pending[id] = canEdit && mfaEnforced() && !a.modules.has(id) ? await this.withoutTwoFactor(a.clubId, actions) : [];
    }
    return {
      canEdit,
      modules: MODULE_IDS.map((id) => {
        const d = MODULES[id] as { name: string; description: string; always?: true; planned?: true };
        return {
          id, name: d.name, description: d.description,
          state: d.always ? "always" : d.planned || !this.available(id) ? "planned" : "switchable",
          enabled: a.modules.has(id),
          parent: parentOf(id), area: areaOf(id),
          // #324: Bereich mit sensiblen Daten, einschalten nur mit eigenem zweitem Faktor.
          needsTwoFactor: isMfaModule(id) && mfaEnforced() && !req.user.twoFactorEnabled,
          ...(pending[id] ? { withoutTwoFactor: pending[id] } : {}),
        };
      }),
    };
  }

  @Put("club/modules/:id")
  async set(@Param("id") id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    if (!isModuleId(id)) throw new NotFoundException();
    if (!isSwitchable(id) || !this.available(id)) throw invalidInput("Dieser Bereich lässt sich nicht schalten.");
    const { enabled } = parse(enabledSchema, body);
    if (enabled) {
      // #324: Wer hier schaltet, braucht ihn danach selbst. Ohne ihn ruhte die Admin-Rolle sofort, und niemand könnte es zurücknehmen.
      if (isMfaModule(id) && mfaEnforced() && !req.user.twoFactorEnabled) throw new ConflictException("In diesem Bereich liegen sensible Daten. Bitte zuerst unter „Mein Konto“ den zweiten Faktor einrichten.");
      const parent = parentOf(id);
      if (parent && !a.modules.has(parent)) throw new ConflictException(`Erst einschalten: ${MODULES[parent].name}`);
    } else {
      const deps = submodulesOf(id).filter((m) => a.modules.has(m));
      if (deps.length) throw new ConflictException(`Wird gebraucht von: ${deps.map((m) => MODULES[m].name).join(", ")}`);
    }
    return writeWithAudit(this.db, a, "club:settings", { op: "module", module: id, enabled }, async (tx) => {
      const now = new Date();
      const [before] = await tx.select().from(s.clubModules).where(and(eq(s.clubModules.clubId, a.clubId), eq(s.clubModules.moduleId, id))).for("update");
      // Unverändert: Zeitpunkt behalten, er sagt, seit wann der Bereich aus ist.
      if (before?.enabled !== enabled) await tx.insert(s.clubModules).values({ clubId: a.clubId, moduleId: id, enabled, changedAt: now, changedBy: a.userId })
        .onConflictDoUpdate({ target: [s.clubModules.clubId, s.clubModules.moduleId], set: { enabled, changedAt: now, changedBy: a.userId } });
      // M15 Teil B: Beim Einschalten von „Spiele und Statistik“ die Vorlage Eishockey einspielen (idempotent).
      if ((id === "games" || id === "tests") && enabled) await seedMetricTemplate(tx, a.clubId);
      if (id === "members" && enabled) await seedAddressBook(tx, a.clubId);
      if (id === "finance" && enabled) await seedFinance(tx, a.clubId);
      if (id === "video" && enabled && before && !before.enabled) await restartVideoReviews(tx, a.clubId, before.changedAt, now, { pushEnabled: pushEnabled(this.cfg) }); // #49
      return { id, enabled };
    });
  }
}
