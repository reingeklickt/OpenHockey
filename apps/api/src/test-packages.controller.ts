import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, inArray } from "drizzle-orm";
import { can, testPackageImportSchema, type MetricDefinition, type TestPackage, type TestPackageResult } from "@openhockey/shared";
import { schema as s, seedMetricTemplate, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor } from "./http";
import { RequiresModule } from "./module-key";
import { programsOf } from "./test-programs.controller";
import { nextTestSort, targetProblem, testRow } from "./tests.controller";
import { DB } from "./tokens";

type Recorded = Extract<MetricDefinition, { kind: "recorded" }>;
const invalid = (detail: string) => new BadRequestException({ message: "Bitte Eingaben prüfen.", details: [detail] });
/** Bricht die Transaktion der Vorschau ab und trägt das Ergebnis hinaus. */
class Preview extends Error {
  constructor(readonly result: TestPackageResult) { super("Vorschau"); }
}

/**
 * Testpaket übernehmen (docs/Testpakete.md): Tests, Testsets und Richtwerte aus einer Datei, z. B. Vorgaben eines Verbands.
 * Vereinsweit wie Katalog und Richtwerte, darum `metric:manage`. Die Vorschau läuft durch denselben Code und wird zurückgerollt,
 * damit sie nichts anderes verspricht als das Übernehmen.
 */
@ApiTags("tests")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("tests")
export class TestPackagesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post("tests/packages")
  @HttpCode(200)
  async import(@Body() body: unknown, @Req() req: any): Promise<TestPackageResult> {
    const a = requireActor(req);
    if (!can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(testPackageImportSchema, body);
    if (v.womenAreaId) {
      const [area] = await this.db.select({ id: s.areas.id }).from(s.areas).where(and(eq(s.areas.id, v.womenAreaId), eq(s.areas.clubId, a.clubId)));
      if (!area) throw invalid("Bereich nicht gefunden");
    }
    await programsOf(this.db, a.clubId); // Vorschläge zuerst, sonst kämen sie nach dem ersten eigenen Testset nie
    if (!v.apply) {
      try {
        await this.db.transaction(async (tx) => { throw new Preview(await this.run(tx, a.clubId, v.package, v.womenAreaId, false)); });
      } catch (e) {
        if (e instanceof Preview) return e.result;
        throw e;
      }
    }
    return writeWithAudit(this.db, a, "metric:manage",
      { op: "test_package_import", name: v.package.name, tests: v.package.tests.length, programs: v.package.programs.length, targets: v.package.targets.length },
      (tx) => this.run(tx, a.clubId, v.package, v.womenAreaId, true));
  }

  private async run(tx: Tx, clubId: string, p: TestPackage, womenAreaId: string | null, applied: boolean): Promise<TestPackageResult> {
    const out: TestPackageResult = {
      name: p.name, source: p.source, applied, newTests: [], markedTests: [], shownTests: [], newPrograms: [], replacedPrograms: [],
      targets: 0, replacedTargets: [], womenTargets: p.targets.filter((t) => t.variant === "women").length, womenSkipped: false,
    };
    out.womenSkipped = out.womenTargets > 0 && !womenAreaId;
    await seedMetricTemplate(tx, clubId);
    // Sperre auf den Verein: zwei gleichzeitige Importe laufen nacheinander.
    await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, clubId)).for("update");
    const load = async () => new Map((await tx.select().from(s.metricDefinitions).where(eq(s.metricDefinitions.clubId, clubId))).map((m) => [m.key, m]));
    const before = await load();

    let sort = await nextTestSort(tx, clubId);
    for (const t of p.tests) {
      const old = before.get(t.key);
      if (old && old.category !== "test") throw invalid(`Schlüssel schon für einen anderen Wert vergeben: ${t.key}`);
      if (!old) {
        if ("existing" in t) throw invalid(`Unbekannter Test: ${t.key}`);
        await tx.insert(s.metricDefinitions).values(testRow(clubId, t, sort));
        sort += 10;
        out.newTests.push(t.name);
        continue;
      }
      if (!("existing" in t)) {
        // Einheit, Richtung und Zählregel stehen fest: Ein anders gemessener Test darf nicht unter demselben Schlüssel landen.
        const d = old.definition as Recorded;
        if (old.unit !== t.unit || old.better !== t.better || old.valueType !== t.valueType || (d.pick ?? "best") !== t.pick) {
          throw invalid(`Test wird im Verein anders gemessen als im Paket: ${old.name}`);
        }
      }
      await tx.update(s.metricDefinitions).set({ prescribed: t.prescribed, ageFrom: t.ageFrom, ageTo: t.ageTo, archivedAt: null }).where(eq(s.metricDefinitions.id, old.id));
      (old.archivedAt ? out.shownTests : out.markedTests).push(old.name);
    }
    const metrics = await load();
    const metric = (key: string) => {
      const m = metrics.get(key);
      if (!m || m.category !== "test") throw invalid(`Unbekannter Test: ${key}`);
      return m;
    };

    for (const [i, g] of p.programs.entries()) {
      const templateKey = `package_${g.key}`;
      const values = { name: g.name, ageFrom: g.ageFrom, ageTo: g.ageTo, prescribed: g.prescribed };
      const [old] = await tx.update(s.testPrograms).set(values).where(and(eq(s.testPrograms.clubId, clubId), eq(s.testPrograms.templateKey, templateKey))).returning({ id: s.testPrograms.id });
      const id = old?.id ?? (await tx.insert(s.testPrograms).values({ clubId, templateKey, sort: 500 + i, ...values }).returning({ id: s.testPrograms.id }))[0]!.id;
      if (old) await tx.delete(s.testProgramMetrics).where(eq(s.testProgramMetrics.programId, id));
      await tx.insert(s.testProgramMetrics).values([...new Set(g.keys)].map((k, j) => ({ programId: id, clubId, metricId: metric(k).id, sort: j })));
      (old ? out.replacedPrograms : out.newPrograms).push(g.name);
    }

    const wanted = p.targets.filter((t) => t.variant === "general" || womenAreaId);
    const areaOf = (t: { variant: string }) => (t.variant === "women" ? womenAreaId : null);
    const scope = (t: { position: string; areaId: string | null }) => `${t.position}|${t.areaId ?? ""}`;
    for (const key of new Set(wanted.map((t) => t.test))) {
      const m = metric(key);
      const rows = wanted.filter((t) => t.test === key).map((t) => ({ ...t, areaId: areaOf(t) }));
      for (const t of rows) {
        const problem = targetProblem(m, t);
        if (problem) throw invalid(`${m.key}: ${problem}`);
      }
      // Ersetzt nur Richtwerte derselben Position und desselben Bereichs; eigene Werte für andere bleiben stehen.
      const scopes = new Set(rows.map(scope));
      // Dieselbe Sperre wie beim Speichern im Editor (PUT targets), sonst könnten sich Altersspannen mischen.
      await tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(eq(s.metricDefinitions.id, m.id)).for("update");
      const old = await tx.select().from(s.metricTargets).where(eq(s.metricTargets.metricId, m.id));
      const gone = old.filter((o) => scopes.has(scope(o)));
      if (gone.length) {
        await tx.delete(s.metricTargets).where(inArray(s.metricTargets.id, gone.map((o) => o.id)));
        out.replacedTargets.push(m.name);
      }
      if (old.length - gone.length + rows.length > 120) throw invalid(`Zu viele Richtwerte: ${m.name}`);
      await tx.insert(s.metricTargets).values(rows.map((t) => ({
        clubId, metricId: m.id, ageFrom: t.ageFrom, ageTo: t.ageTo, value: String(t.value), minValue: t.minValue === null ? null : String(t.minValue),
        position: t.position, areaId: t.areaId, label: null,
      })));
      out.targets += rows.length;
    }
    return out;
  }
}
