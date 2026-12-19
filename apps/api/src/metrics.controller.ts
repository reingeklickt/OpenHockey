import { Body, ConflictException, Controller, ForbiddenException, Inject, NotFoundException, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq } from "drizzle-orm";
import { can, catalogProblem, METRIC_KEY, metricCreateSchema, metricPatchSchema, originOf, type ActorContext, type MetricDefinition } from "@openhockey/shared";
import { schema as s, seedMetricTemplate, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, requireActor } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Row = typeof s.metricDefinitions.$inferSelect;

/**
 * M15 Teil C: Wertekatalog des Vereins pflegen (`metric:manage`, Admin, an Gruppen vergebbar).
 * Standardwerte der Vorlage: nur umbenennen, Positionen, Reihenfolge, ausblenden. Eigene Werte: anlegen, dasselbe ändern.
 * Lesen: `GET metrics` (game-events.controller, für alle im Verein, keine Personendaten).
 * Die Rechenregel ändert sich nie (Plan M15, Sicherheit); ein anders gerechneter Wert ist ein neuer Eintrag.
 */
@ApiTags("metrics")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("games")
export class MetricsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private manage(a: ActorContext) {
    if (!can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
  }

  private async rows(clubId: string) {
    await seedMetricTemplate(this.db, clubId);
    // M16: der Spielkatalog pflegt nur Spielwerte; Tests haben `tests/catalog`.
    return this.db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "game")))
      .orderBy(asc(s.metricDefinitions.sort), asc(s.metricDefinitions.key));
  }

  private view(m: Row) {
    return {
      key: m.key, name: m.name, short: m.short, unit: m.unit, valueType: m.valueType, better: m.better, scope: m.scope,
      positions: m.positions, origin: m.origin, sort: m.sort, standard: m.templateKey !== null, archived: m.archivedAt !== null,
      definition: m.definition,
    };
  }

  @Post("metrics")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const input = parse(metricCreateSchema, body);
    const d = input.definition as MetricDefinition;
    // Eigener Knopf: zählt Ereignisse „Eigener Wert“ mit seinem eigenen Schlüssel, nicht die eines anderen Eintrags.
    if (d.kind === "event_count" && d.type === "tally" && d.tallyKey !== input.key) throw invalidInput("Ein eigener Knopf zählt nur sich selbst (tallyKey = key)");
    if (d.kind === "event_count" && d.type !== "tally") throw invalidInput("Eigene Zählwerte nur als eigener Knopf; Standardereignisse zählt die Vorlage");
    if (d.kind === "builtin") throw invalidInput("Eingebaute Rechenarten gibt es nur in der Vorlage");
    const cat = await this.rows(a.clubId);
    if (cat.some((m) => m.key === input.key)) throw new ConflictException("Diesen Schlüssel gibt es schon");
    // Formeln rechnen nur mit Spielwerten (Prüfung gegen `cat`); den Schlüssel prüft die Datenbank vereinsweit (unten, 409).
    const problem = catalogProblem([...cat.map((m) => ({ key: m.key, definition: m.definition as MetricDefinition })), { key: input.key, definition: d }]);
    if (problem) throw invalidInput(problem);
    const sort = Math.max(0, ...cat.map((m) => m.sort)) + 10;
    return writeWithAudit(this.db, a, "metric:manage", { op: "metric_create", key: input.key }, async (tx) => {
      const [m] = await tx.insert(s.metricDefinitions).values({
        clubId: a.clubId, key: input.key, name: input.name, short: input.short, unit: input.unit, valueType: d.kind === "event_count" ? "count" : input.valueType,
        better: input.better, category: "game", origin: originOf(d), scope: input.scope, positions: input.positions, definition: d, templateKey: null, sort,
      }).onConflictDoNothing({ target: [s.metricDefinitions.clubId, s.metricDefinitions.key] }).returning();
      if (!m) throw new ConflictException("Diesen Schlüssel gibt es schon");
      return this.view(m);
    });
  }

  @Patch("metrics/:key")
  async patch(@Param("key") key: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    if (!METRIC_KEY.test(key)) throw new NotFoundException();
    const input = parse(metricPatchSchema, body);
    const [m] = await this.db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.key, key), eq(s.metricDefinitions.category, "game")));
    if (!m) throw new NotFoundException();
    return writeWithAudit(this.db, a, "metric:manage", { op: "metric_update", key, ...input }, async (tx) => {
      const [r] = await tx.update(s.metricDefinitions).set({
        name: input.name, short: input.short, positions: input.positions, sort: input.sort,
        archivedAt: input.archived === undefined ? undefined : input.archived ? (m.archivedAt ?? new Date()) : null,
      }).where(eq(s.metricDefinitions.id, m.id)).returning();
      return this.view(r!);
    });
  }
}
