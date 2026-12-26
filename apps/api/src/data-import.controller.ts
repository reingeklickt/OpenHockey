import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { can } from "@openhockey/shared";
import { writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { csvCell, IMPORT_MAX_BYTES } from "./csv-import";
import { ImportContext, parseImportCsv, type ImportKind, type LineMessage } from "./data-import/framework";
import { IMPORT_KINDS } from "./data-import/kinds";
import { parse, requireActor } from "./http";
import { assertModule } from "./module-key";
import { DB } from "./tokens";

const bodySchema = z.object({ csv: z.string().max(IMPORT_MAX_BYTES + 1024), apply: z.boolean() }).strict();
/** So viele Meldungen gehen höchstens an den Browser, die Gesamtzahl steht daneben. */
const SHOWN = 100;

export interface DataImportResult {
  applied: boolean;
  counts: ImportContext["counts"];
  errors: LineMessage[];
  errorCount: number;
  warnings: LineMessage[];
  warningCount: number;
}
/** Bricht die Transaktion ab (Vorschau oder Fehler in der Datei) und trägt das Ergebnis hinaus. */
class Rollback extends Error {
  constructor(readonly result: DataImportResult) { super("Vorschau"); }
}

/**
 * „Daten importieren“ (docs/Datenimport.md): je Bereich eine CSV mit Vorlage, Vorschau und Übernehmen. Nur Admins, weil ein Import
 * quer durch alle Teams schreibt. Alles oder nichts; was es schon gibt, bleibt unverändert, dieselbe Datei zweimal schadet also nicht.
 */
@ApiTags("admin")
@Controller()
@UseGuards(AuthGuard)
export class DataImportController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private admin(req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }
  private kind(id: string): ImportKind {
    const kind = IMPORT_KINDS.find((k) => k.id === id);
    if (!kind) throw new NotFoundException();
    return kind;
  }

  /** Bereiche mit ihren Spalten, in der Reihenfolge zum Einlesen. Ausgeschaltete Module fehlen. */
  @Get("imports")
  list(@Req() req: any) {
    const a = this.admin(req);
    return IMPORT_KINDS.filter((k) => !k.module || a.modules.has(k.module)).map((k) => ({ id: k.id, columns: k.columns.map((c) => ({ key: c.key, required: !!c.required })) }));
  }

  @Get("imports/:kind/template")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Cache-Control", "private, no-store")
  template(@Param("kind") id: string, @Req() req: any) {
    this.admin(req);
    const k = this.kind(id);
    return `\uFEFF${[k.columns.map((c) => c.key), ...k.sample].map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`;
  }

  @Post("imports/:kind")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard) // nur das Einlesen; auf der ganzen Klasse sperrte die knappe Passwortgrenze die Vorlagen nach wenigen Klicks
  @Throttle({ default: { limit: 60, ttl: 15 * 60_000 } })
  async import(@Param("kind") id: string, @Body() body: unknown, @Req() req: any): Promise<DataImportResult> {
    const a = this.admin(req);
    const kind = this.kind(id);
    if (kind.module) assertModule(a, kind.module);
    const { csv, apply } = parse(bodySchema, body);
    const { rows, errors } = parseImportCsv(csv, kind);
    const run = async (tx: Tx): Promise<DataImportResult> => {
      // Zwei Importe desselben Vereins nacheinander: sonst sehen beide die Zeilen des anderen nicht und legen alles doppelt an.
      if (apply) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`data-import:${a.clubId}`}))`);
      const ctx = await new ImportContext(tx, a).load();
      ctx.errors.push(...errors);
      if (rows.length) await kind.run(ctx, rows);
      const sorted = (list: LineMessage[]) => [...list].sort((x, y) => x.line - y.line).slice(0, SHOWN);
      const result = { applied: apply, counts: ctx.counts, errors: sorted(ctx.errors), errorCount: ctx.errors.length, warnings: sorted(ctx.warnings), warningCount: ctx.warnings.length };
      if (!apply || ctx.errors.length) throw new Rollback({ ...result, applied: false });
      return result;
    };
    try {
      return apply ? await writeWithAudit(this.db, a, kind.action, { op: "data_import", kind: kind.id, rows: rows.length }, run) : await this.db.transaction(run);
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
      if (!apply) return e.result;
      throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: e.result.errors.slice(0, 20).map((x) => (x.line ? `Zeile ${x.line}: ${x.message}` : x.message)) });
    }
  }
}
