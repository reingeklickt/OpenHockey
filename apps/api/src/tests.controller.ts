import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import {
  can, METRIC_KEY, metricTargetsSchema, minValueProblem, testClubSettingsSchema, testCreateSchema, testPatchSchema, testValueProblem,
  type ActorContext, type MetricDefinition, type TargetRow, type TestCreateInput,
} from "@openhockey/shared";
import { schema as s, seedMetricTemplate, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";
import { targetsOf, testClubSettings } from "./test-targets";

type Row = typeof s.metricDefinitions.$inferSelect;
type Recorded = Extract<MetricDefinition, { kind: "recorded" }>;

const invalid = (detail: string) => new BadRequestException({ message: "Bitte Eingaben prüfen.", details: [detail] });

/** Neue Katalogzeile für einen eigenen Test (von Hand oder aus einem Testpaket). */
export function testRow(clubId: string, v: TestCreateInput, sort: number): typeof s.metricDefinitions.$inferInsert {
  const definition: Recorded = {
    kind: "recorded", agg: "last", attempts: v.attempts, pick: v.pick, decimals: v.decimals, group: v.group,
    ...(v.min === null ? {} : { min: v.min }), ...(v.max === null ? {} : { max: v.max }),
  };
  return {
    clubId, key: v.key, name: v.name, short: v.short, unit: v.unit, valueType: v.valueType, better: v.better,
    category: "test", origin: "recorded", scope: "player", positions: [], definition, templateKey: null, sort,
    prescribed: v.prescribed, ageFrom: v.ageFrom, ageTo: v.ageTo,
  };
}

/** Eigene Tests stehen hinter der Vorlage. */
export async function nextTestSort(q: Db | Tx, clubId: string): Promise<number> {
  const [top] = await q.select({ sort: max(s.metricDefinitions.sort) }).from(s.metricDefinitions)
    .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "test")));
  return Math.max(10_000, top?.sort ?? 0) + 10;
}

/** Passt ein Richtwert zum Test (Wertebereich, Nachkommastellen, Mindestwert auf der schlechteren Seite)? Meldung oder null. */
export function targetProblem(
  m: { valueType: string; unit?: string | null; better?: string | null; definition: unknown },
  t: { ageFrom: number; ageTo: number; value: number; minValue: number | null },
): string | null {
  if (m.better === "none") return "Ohne „besser ist“ gibt es keinen Richtwert";
  const d = m.definition as Recorded;
  const check = { valueType: m.valueType, min: d.min, max: d.max, decimals: d.decimals, unit: m.unit };
  const problem = testValueProblem(t.value, check) ?? (t.minValue !== null ? testValueProblem(t.minValue, check) : null);
  if (problem) return `Richtwert ${t.ageFrom}–${t.ageTo}: ${problem}`;
  if (!minValueProblem(t, m.better as "higher" | "lower")) return null;
  return m.better === "higher"
    ? `Richtwert ${t.ageFrom}–${t.ageTo}: Mindestwert muss unter dem Zielwert liegen`
    : `Richtwert ${t.ageFrom}–${t.ageTo}: Mindestwert muss über dem Zielwert liegen`;
}

/**
 * M16 Teil A: Testkatalog (Plan docs/M16-Plan.md). Tests sind Einträge im gemeinsamen Wertekatalog mit Kategorie `test` und Rechenart
 * `recorded`. Lesen: alle im Verein (keine Personendaten). Pflegen: `metric:manage` (Wertekatalog, Admin, an Gruppen vergebbar).
 * Einheit, „besser ist“ und welcher Versuch zählt bleiben nach dem Anlegen fest; ein anders gemessener Test ist ein neuer Eintrag.
 */
@ApiTags("tests")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("tests")
export class TestsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private manage(a: ActorContext) {
    if (!can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
  }

  private async rows(clubId: string) {
    await seedMetricTemplate(this.db, clubId);
    return this.db.select().from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "test")))
      .orderBy(asc(s.metricDefinitions.sort), asc(s.metricDefinitions.key));
  }

  private view(m: Row, targets: TargetRow[] = []) {
    const d = m.definition as Recorded;
    return {
      key: m.key, name: m.name, short: m.short, unit: m.unit, valueType: m.valueType, better: m.better,
      attempts: d.attempts ?? 1, pick: d.pick ?? "best", min: d.min ?? null, max: d.max ?? null, decimals: d.decimals ?? 0, group: d.group ?? null, distance: d.distance ?? null,
      sort: m.sort, standard: m.templateKey !== null, archived: m.archivedAt !== null, targets,
      prescribed: m.prescribed, ageFrom: m.ageFrom, ageTo: m.ageTo,
    };
  }

  @Get("tests/catalog")
  async catalog(@Req() req: any) {
    const a = requireActor(req);
    const rows = await this.rows(a.clubId);
    const targets = await targetsOf(this.db, rows.map((m) => m.id));
    const areas = await this.db.select({ id: s.areas.id, name: s.areas.name, archived: s.areas.archivedAt }).from(s.areas)
      .where(eq(s.areas.clubId, a.clubId)).orderBy(asc(s.areas.sort), asc(s.areas.name));
    return {
      tests: rows.map((m) => this.view(m, targets.get(m.id))), canManage: can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date()),
      settings: await testClubSettings(this.db, a.clubId),
      areas: areas.map((x) => ({ id: x.id, name: x.name, archived: x.archived !== null })),
    };
  }

  @Post("tests/catalog")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const v = parse(testCreateSchema, body);
    const sort = await nextTestSort(this.db, a.clubId);
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_create", key: v.key }, async (tx) => {
      const [m] = await tx.insert(s.metricDefinitions).values(testRow(a.clubId, v, sort))
        .onConflictDoNothing({ target: [s.metricDefinitions.clubId, s.metricDefinitions.key] }).returning();
      if (!m) throw new ConflictException("Diesen Schlüssel gibt es schon");
      return this.view(m);
    });
  }

  @Patch("tests/catalog/:key")
  async patch(@Param("key") key: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    if (!METRIC_KEY.test(key)) throw new NotFoundException();
    const v = parse(testPatchSchema, body);
    const [m] = await this.db.select().from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.key, key), eq(s.metricDefinitions.category, "test")));
    if (!m) throw new NotFoundException();
    const d = m.definition as Recorded;
    const next: Recorded = { ...d };
    if (v.attempts !== undefined) next.attempts = v.attempts;
    if (v.decimals !== undefined) next.decimals = v.decimals;
    if (v.group !== undefined) next.group = v.group;
    if (v.min !== undefined) { if (v.min === null) delete next.min; else next.min = v.min; }
    if (v.max !== undefined) { if (v.max === null) delete next.max; else next.max = v.max; }
    if (next.min !== undefined && next.max !== undefined && next.min >= next.max) throw invalid("Kleinster Wert muss unter dem größten liegen");
    if (m.valueType === "count" && (next.decimals ?? 0) !== 0) throw invalid("Anzahlen haben keine Nachkommastellen");
    if (v.attempts !== undefined && v.attempts < (d.attempts ?? 1)) {
      // Weniger Versuche nur, wenn keiner der wegfallenden schon erfasst ist (sonst verschwänden Zahlen still aus der Wertung).
      const [hi] = await this.db.select({ n: max(s.measurements.attempt) }).from(s.measurements).where(eq(s.measurements.metricId, m.id));
      if ((hi?.n ?? 0) > v.attempts) throw invalid(`Versuch ${hi!.n} ist schon erfasst; weniger Versuche geht nicht mehr`);
    }
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_update", key, ...v }, async (tx) => {
      const [r] = await tx.update(s.metricDefinitions).set({
        name: v.name, short: v.short, sort: v.sort, definition: next, prescribed: v.prescribed, ageFrom: v.ageFrom, ageTo: v.ageTo,
        archivedAt: v.archived === undefined ? undefined : v.archived ? (m.archivedAt ?? new Date()) : null,
      }).where(eq(s.metricDefinitions.id, m.id)).returning();
      return this.view(r!, (await targetsOf(this.db, [m.id])).get(m.id));
    });
  }

  /**
   * D2: Richtwerte eines Tests je Altersspanne setzen (ersetzt alle bisherigen). Teil des Testkatalogs, darum `metric:manage`
   * (vereinsweit; `test:manage` gilt je Team und passt nicht zu vereinsweiten Richtwerten).
   */
  @Put("tests/catalog/:key/targets")
  async putTargets(@Param("key") key: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    if (!METRIC_KEY.test(key)) throw new NotFoundException();
    const v = parse(metricTargetsSchema, body);
    const [m] = await this.db.select().from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, a.clubId), eq(s.metricDefinitions.key, key), eq(s.metricDefinitions.category, "test")));
    if (!m) throw new NotFoundException();
    const areaIds = [...new Set(v.targets.map((t) => t.areaId).filter((x): x is string => !!x))];
    if (areaIds.length) {
      const found = await this.db.select({ id: s.areas.id }).from(s.areas).where(and(eq(s.areas.clubId, a.clubId), inArray(s.areas.id, areaIds)));
      if (found.length !== areaIds.length) throw invalid("Bereich nicht gefunden");
    }
    for (const t of v.targets) {
      const problem = targetProblem(m, t);
      if (problem) throw invalid(problem);
    }
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_targets", key, count: v.targets.length }, async (tx) => {
      // Sperre auf den Test: zwei gleichzeitige Speichervorgänge ersetzen nacheinander, statt sich überschneidende Spannen zu mischen.
      await tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(eq(s.metricDefinitions.id, m.id)).for("update");
      await tx.delete(s.metricTargets).where(eq(s.metricTargets.metricId, m.id));
      if (v.targets.length) {
        await tx.insert(s.metricTargets).values(v.targets.map((t) => ({ clubId: a.clubId, metricId: m.id, ageFrom: t.ageFrom, ageTo: t.ageTo, value: String(t.value),
          minValue: t.minValue === null ? null : String(t.minValue), position: t.position, areaId: t.areaId, label: t.label })));
      }
      return { targets: v.targets };
    });
  }

  /** M21 Teil A: Altersbezug (Jahrgang oder Testtag) und Raster der Altersklassen. Vereinsweit wie die Richtwerte, darum `metric:manage`. */
  @Put("tests/settings")
  async putSettings(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const v = parse(testClubSettingsSchema, body);
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_club_settings", ageBasis: v.ageBasis, classes: v.ageClasses?.length ?? 0 }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId, testAgeBasis: v.ageBasis, ageClasses: v.ageClasses })
        .onConflictDoUpdate({ target: s.clubSettings.clubId, set: { testAgeBasis: v.ageBasis, ageClasses: v.ageClasses } });
      return { settings: await testClubSettings(tx, a.clubId) };
    });
  }
}
