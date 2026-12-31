import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, inArray } from "drizzle-orm";
import { can, TEST_PROGRAM_TEMPLATE, testProgramSchema, type ActorContext, type TestProgramInput } from "@openhockey/shared";
import { schema as s, seedMetricTemplate, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

export interface ProgramView { id: string; name: string; ageFrom: number; ageTo: number; keys: string[]; template: boolean; prescribed: boolean }

/**
 * M21 Teil B: Programme je Altersklasse laden. Hat der Verein noch keine, kommen die mitgelieferten Vorschläge dazu
 * (auch wieder, wenn alle gelöscht wurden). Ausgeblendete Tests bleiben enthalten, die Oberfläche kennzeichnet sie.
 */
export async function programsOf(q: Db | Tx, clubId: string): Promise<ProgramView[]> {
  let rows = await q.select().from(s.testPrograms).where(eq(s.testPrograms.clubId, clubId)).orderBy(asc(s.testPrograms.ageFrom), asc(s.testPrograms.sort), asc(s.testPrograms.name));
  if (!rows.length) {
    await seedMetricTemplate(q, clubId);
    const ids = await testIds(q, clubId);
    for (const [i, t] of TEST_PROGRAM_TEMPLATE.entries()) {
      const [p] = await q.insert(s.testPrograms).values({ clubId, name: t.name, ageFrom: t.ageFrom, ageTo: t.ageTo, sort: i * 10, templateKey: t.templateKey })
        .onConflictDoNothing({ target: [s.testPrograms.clubId, s.testPrograms.templateKey] }).returning({ id: s.testPrograms.id });
      if (!p) continue;
      const metrics = t.keys.map((k, j) => ({ programId: p.id, metricId: ids.get(k), clubId, sort: j })).filter((m): m is typeof m & { metricId: string } => !!m.metricId);
      if (metrics.length) await q.insert(s.testProgramMetrics).values(metrics).onConflictDoNothing();
    }
    rows = await q.select().from(s.testPrograms).where(eq(s.testPrograms.clubId, clubId)).orderBy(asc(s.testPrograms.ageFrom), asc(s.testPrograms.sort), asc(s.testPrograms.name));
  }
  if (!rows.length) return [];
  const metrics = await q.select({ programId: s.testProgramMetrics.programId, key: s.metricDefinitions.key }).from(s.testProgramMetrics)
    .innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.testProgramMetrics.metricId))
    .where(and(inArray(s.testProgramMetrics.programId, rows.map((r) => r.id)), eq(s.metricDefinitions.category, "test")))
    .orderBy(asc(s.testProgramMetrics.sort));
  return rows.map((r) => ({
    id: r.id, name: r.name, ageFrom: r.ageFrom, ageTo: r.ageTo, template: r.templateKey !== null, prescribed: r.prescribed,
    keys: metrics.filter((m) => m.programId === r.id).map((m) => m.key),
  }));
}

/** Nicht archivierte Tests des Vereins nach Schlüssel. */
async function testIds(q: Db | Tx, clubId: string): Promise<Map<string, string>> {
  const rows = await q.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.key, archivedAt: s.metricDefinitions.archivedAt }).from(s.metricDefinitions)
    .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "test")));
  return new Map(rows.filter((r) => r.archivedAt === null).map((r) => [r.key, r.id]));
}

/** Testprogramme pflegen: vereinsweit wie der Katalog und die Richtwerte (`metric:manage`). Keine Personendaten. */
@ApiTags("tests")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("tests")
export class TestProgramsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private manage(a: ActorContext) {
    if (!can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
  }

  /** `programId`: Beim Bearbeiten dürfen ausgeblendete Tests bleiben, die schon im Testset stehen (#369); neu hinein kommen nur sichtbare. */
  private async metricRows(q: Db | Tx, clubId: string, v: TestProgramInput, programId?: string) {
    const ids = await testIds(q, clubId);
    if (programId) {
      const kept = await q.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.key }).from(s.testProgramMetrics)
        .innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.testProgramMetrics.metricId)).where(eq(s.testProgramMetrics.programId, programId));
      for (const m of kept) ids.set(m.key, m.id);
    }
    const unknown = v.keys.filter((k) => !ids.has(k));
    if (unknown.length) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: [`Unbekannter Test: ${unknown.join(", ")}`] });
    return [...new Set(v.keys)].map((k, i) => ({ metricId: ids.get(k)!, clubId, sort: i }));
  }

  @Get("tests/programs")
  async list(@Req() req: any) {
    const a = requireActor(req);
    return { programs: await programsOf(this.db, a.clubId), canManage: can(a, "metric:manage", { type: "club", clubId: a.clubId }, new Date()) };
  }

  @Post("tests/programs")
  async create(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const v = parse(testProgramSchema, body);
    await programsOf(this.db, a.clubId); // Vorschläge zuerst, sonst kämen sie nach dem ersten eigenen Programm nie
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_program_create", name: v.name }, async (tx) => {
      const rows = await this.metricRows(tx, a.clubId, v);
      const [p] = await tx.insert(s.testPrograms).values({ clubId: a.clubId, name: v.name, ageFrom: v.ageFrom, ageTo: v.ageTo, prescribed: v.prescribed, sort: 1000 }).returning({ id: s.testPrograms.id });
      await tx.insert(s.testProgramMetrics).values(rows.map((r) => ({ ...r, programId: p!.id })));
      return { id: p!.id };
    });
  }

  @Put("tests/programs/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    const v = parse(testProgramSchema, body);
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_program_update", programId: id }, async (tx) => {
      const [p] = await tx.update(s.testPrograms).set({ name: v.name, ageFrom: v.ageFrom, ageTo: v.ageTo, prescribed: v.prescribed })
        .where(and(eq(s.testPrograms.id, id), eq(s.testPrograms.clubId, a.clubId))).returning({ id: s.testPrograms.id });
      if (!p) throw new NotFoundException();
      const rows = await this.metricRows(tx, a.clubId, v, id);
      await tx.delete(s.testProgramMetrics).where(eq(s.testProgramMetrics.programId, id));
      await tx.insert(s.testProgramMetrics).values(rows.map((r) => ({ ...r, programId: id })));
      return { ok: true };
    });
  }

  @Delete("tests/programs/:id")
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    this.manage(a);
    return writeWithAudit(this.db, a, "metric:manage", { op: "test_program_delete", programId: id }, async (tx) => {
      const gone = await tx.delete(s.testPrograms).where(and(eq(s.testPrograms.id, id), eq(s.testPrograms.clubId, a.clubId))).returning({ id: s.testPrograms.id });
      if (!gone.length) throw new NotFoundException();
      return { ok: true };
    });
  }
}
