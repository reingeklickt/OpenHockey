import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { can, fitnessPurpose, fitnessSource, FITNESS_ADAPTERS, FITNESS_CLOUD_NAMES, FITNESS_PURPOSES, type ActorContext, translateServerText, type FitnessAdapterId } from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, seedMetricTemplate, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { IMPORT_MAX_BYTES } from "./csv-import";
import { requestLocale } from "./i18n-filter";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { consentStates, offeredPurposes } from "./sensitive-consent";
import { csvFitnessAdapter } from "./adapters/fitness";
import { logSensitiveAccess } from "./sensitive-log";
import { DB } from "./tokens";

const csvBody = z.object({ csv: z.string().min(1).max(IMPORT_MAX_BYTES, "Datei ist größer als 1 MB") }).strict();
/** Nur die Datei wird über diese Wege übernommen; Anbieter mit Konto laufen über `fitness-cloud.controller.ts` (#171). */
const adapterSchema = z.enum(["csv"]);

/**
 * v0.9.0 Teil I Fitnessdaten (Modul `fitness`, zu #32). Übernehmen dürfen der Spieler selbst, ein Elternteil (`consent:answer`) und
 * im Team, wer `fitness:import` hat, aber immer nur mit gültiger Einwilligung des Spielers für genau diese Quelle. Die Werte
 * landen als Messwerte (Quelle `adapter:<id>`, Kennung `external_id`) und zählen wie alle anderen in Verlauf und Belastung.
 */
@ApiTags("fitness")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("fitness")
export class FitnessController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Wer für den Spieler handelt: selbst, Elternteil oder Trainerstab mit `fitness:import`; sonst 404 (Spieler bleibt verborgen). */
  private async access(a: ActorContext, playerId: string, now: Date) {
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    if (a.ownPlayer?.playerId === playerId || can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId, teamIds: [] }, now)) return p;
    const teamIds = await playerTeamIdsAt(this.db, playerId, now);
    if (teamIds.some((teamId) => can(a, "fitness:import", { type: "team", clubId: a.clubId, teamId }, now))) return p;
    throw new NotFoundException();
  }

  /** Bereiche, deren Spalten übernommen werden (Wellness, Belastung). */
  private targetModules(a: ActorContext) { return new Set(["wellness", "load"].filter((m) => a.modules.has(m as "wellness"))); }

  /** Stand je Quelle: Einwilligung, Anzahl Werte und letzte Übernahme. */
  @Get("players/:id/fitness")
  async status(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const p = await this.access(a, id, now);
    const out = [];
    const offered = await offeredPurposes(this.db, a.clubId, FITNESS_PURPOSES);
    const connections = await this.db.select().from(s.fitnessConnections).where(and(eq(s.fitnessConnections.playerId, id), eq(s.fitnessConnections.clubId, a.clubId)));
    for (const adapter of FITNESS_ADAPTERS.filter((x) => offered.includes(fitnessPurpose(x)))) {
      const state = (await consentStates(this.db, a.clubId, [p], fitnessPurpose(adapter), now)).get(p.id)!;
      const [c] = await this.db.select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${s.measurements.recordedAt})` }).from(s.measurements)
        .where(and(eq(s.measurements.playerId, id), eq(s.measurements.clubId, a.clubId), eq(s.measurements.source, fitnessSource(adapter))));
      const k = connections.find((x) => x.adapter === adapter);
      out.push({
        id: adapter, state, values: c?.n ?? 0, lastImport: c?.last ?? null,
        ...(adapter === "csv" ? {} : { cloud: { name: FITNESS_CLOUD_NAMES[adapter], connectedAt: k?.connectedAt ?? null, lastSyncAt: k?.lastSyncAt ?? null, error: k?.lastError ?? null } }),
      });
    }
    return { adapters: out, modules: [...this.targetModules(a)] };
  }

  private async read(a: ActorContext, id: string, adapterId: FitnessAdapterId, body: unknown, now: Date) {
    const p = await this.access(a, id, now);
    const v = parse(csvBody, body ?? {});
    if ((await consentStates(this.db, a.clubId, [p], fitnessPurpose(adapterId), now)).get(p.id) !== "ok") {
      throw new ForbiddenException("Ohne gültige Einwilligung werden keine Werte gespeichert.");
    }
    const modules = this.targetModules(a);
    if (!modules.size) throw invalidInput("Fitnessdaten brauchen den Bereich Wellness oder Belastung.");
    const res = await csvFitnessAdapter(v.csv).read(modules);
    await seedMetricTemplate(this.db, a.clubId);
    const keys = [...new Set(res.rows.flatMap((r) => Object.keys(r.values)))];
    const metrics = keys.length ? await this.db.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.templateKey, name: s.metricDefinitions.name, archivedAt: s.metricDefinitions.archivedAt })
      .from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, a.clubId), inArray(s.metricDefinitions.templateKey, keys))) : [];
    const byKey = new Map(metrics.filter((m) => !m.archivedAt && m.key).map((m) => [m.key!, m]));
    const hidden = keys.filter((k) => !byKey.has(k));
    return { p, res, byKey, hidden };
  }

  /** Vorschau: was übernommen würde, was schon da ist (gleiche Kennung) und welche Zeilen Fehler haben. Schreibt nichts. */
  @Post("players/:id/fitness/:adapter/preview")
  @HttpCode(200)
  async preview(@Param("id", uuidPipe()) id: string, @Param("adapter") rawAdapter: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const adapterId = parse(adapterSchema, rawAdapter, "adapter");
    const now = new Date();
    const { res, byKey, hidden } = await this.read(a, id, adapterId, body, now);
    // Die Werte stehen in der Datei, die der Trainerstab hochlädt: Er liest sie hier trotzdem im Klartext.
    if (res.rows.length) await logSensitiveAccess(this.db, a, "fitness:csv", "player", [id], now);
    const existing = await this.existing(a.clubId, id, adapterId, [...byKey.values()].map((m) => m.id));
    // Die Zeilenfehler stehen in einer erfolgreichen Antwort, der Ausnahmefilter übersetzt sie also nicht (#234).
    const locale = requestLocale(req);
    return {
      columns: [...byKey.values()].map((m) => ({ key: m.key, name: m.name })), hidden, errors: res.errors.map((e) => ({ ...e, message: translateServerText(e.message, locale) })), ignored: res.ignored,
      rows: res.rows.map((r) => ({ line: r.line, day: r.day, values: r.values, duplicate: Object.keys(r.values).every((k) => !byKey.has(k) || existing.has(`${byKey.get(k)!.id}|${r.externalId}`)) })),
    };
  }

  /** Übernehmen: nur fehlerfreie Zeilen, doppelte (gleiche Quelle, Messwert und Kennung) fallen heraus. */
  @Post("players/:id/fitness/:adapter/import")
  @HttpCode(200)
  async import(@Param("id", uuidPipe()) id: string, @Param("adapter") rawAdapter: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const adapterId = parse(adapterSchema, rawAdapter, "adapter");
    const now = new Date();
    const { res, byKey } = await this.read(a, id, adapterId, body, now);
    // Fehler der ganzen Datei oder der Kopfzeile (keine Spalte gelesen) stehen direkt in der Meldung.
    const head = res.columns.length ? undefined : res.errors[0];
    if (head) throw invalidInput(head.line ? `Zeile ${head.line}: ${head.message}` : head.message);
    if (res.errors.length) throw invalidInput("Die Datei hat Fehler. Bitte erst die Vorschau prüfen.");
    const values = res.rows.flatMap((r) => Object.entries(r.values).flatMap(([k, v]) => {
      const m = byKey.get(k);
      return m ? [{ clubId: a.clubId, metricId: m.id, playerId: id, measuredAt: new Date(`${r.day}T12:00:00Z`), value: String(v), source: fitnessSource(adapterId),
        externalId: r.externalId, recordedBy: a.userId }] : [];
    }));
    const inserted = await writeWithAudit(this.db, a, "fitness:import", { playerId: id, op: "import", adapter: adapterId, rows: res.rows.length }, async (tx) => {
      let n = 0;
      for (let i = 0; i < values.length; i += 500) {
        n += (await tx.insert(s.measurements).values(values.slice(i, i + 500)).onConflictDoNothing().returning({ id: s.measurements.id })).length;
      }
      return n;
    });
    return { inserted, duplicates: values.length - inserted };
  }

  private async existing(clubId: string, playerId: string, adapterId: FitnessAdapterId, metricIds: string[]) {
    if (!metricIds.length) return new Set<string>();
    const rows = await this.db.select({ m: s.measurements.metricId, e: s.measurements.externalId }).from(s.measurements)
      .where(and(eq(s.measurements.clubId, clubId), eq(s.measurements.playerId, playerId), eq(s.measurements.source, fitnessSource(adapterId)), inArray(s.measurements.metricId, metricIds)))
      .orderBy(desc(s.measurements.recordedAt));
    return new Set(rows.map((r) => `${r.m}|${r.e}`));
  }
}
