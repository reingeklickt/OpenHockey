import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { can, dependentsOf, isModuleId, isSensitiveModule, isSwitchable, MODULE_IDS, MODULES, type ModuleId } from "@openhockey/shared";
import { mfaEnforced, schema as s, seedMetricTemplate, writeWithAudit, type Db } from "@openhockey/db";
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

  @Get("club/modules")
  list(@Req() req: any) {
    const a = requireActor(req);
    const canEdit = can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());
    return {
      canEdit,
      modules: MODULE_IDS.map((id) => {
        const d = MODULES[id] as { name: string; description: string; always?: true; planned?: true; requires?: readonly ModuleId[] };
        return {
          id, name: d.name, description: d.description,
          state: d.always ? "always" : d.planned || !this.available(id) ? "planned" : "switchable",
          enabled: a.modules.has(id),
          requires: d.requires ?? [],
          // #324: Bereich mit sensiblen Daten, einschalten nur mit eigenem zweitem Faktor.
          needsTwoFactor: isSensitiveModule(id) && mfaEnforced() && !req.user.twoFactorEnabled,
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
    const d = MODULES[id] as { requires?: readonly ModuleId[] };
    if (enabled) {
      // #324: Wer hier schaltet, braucht ihn danach selbst. Ohne ihn ruhte die Admin-Rolle sofort, und niemand könnte es zurücknehmen.
      if (isSensitiveModule(id) && mfaEnforced() && !req.user.twoFactorEnabled) throw new ConflictException("In diesem Bereich liegen sensible Daten. Bitte zuerst unter „Mein Konto“ den zweiten Faktor einrichten.");
      const missing = (d.requires ?? []).filter((r) => !a.modules.has(r));
      if (missing.length) throw new ConflictException(`Erst einschalten: ${missing.map((m) => MODULES[m].name).join(", ")}`);
    } else {
      const deps = dependentsOf(id).filter((m) => a.modules.has(m));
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
      if (id === "video" && enabled && before && !before.enabled) await restartVideoReviews(tx, a.clubId, before.changedAt, now, { pushEnabled: pushEnabled(this.cfg) }); // #49
      return { id, enabled };
    });
  }
}
