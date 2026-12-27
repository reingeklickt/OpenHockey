import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { ageOn, can, localDate, schedulePlayerIds, VITAL_KEYS, VITAL_MIN_AGE, VITAL_RANGE, vitalEntrySchema, type ActorContext } from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, seedMetricTemplate, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { dayToMeasuredAt } from "./body-metrics";
import { clubTimezone } from "./event-access";
import { parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { consentStates } from "./sensitive-consent";
import { DB } from "./tokens";

/** Protokoll-Aktion: Trainerstab schreibt mit `test:manage`, Spieler und Eltern mit `profile:self`. */
const auditAction = (staff: boolean) => (staff ? "test:manage" : "profile:self") as "test:manage" | "profile:self";
const invalid = (detail: string) => new BadRequestException({ message: "Bitte Eingaben prüfen.", details: [detail] });

/**
 * M21 Teil B (docs/M21-Plan.md, 4.4): Körper- und Vitalwerte (Kategorie `vital`). Gesundheitsdaten:
 * - Sehen und eintragen: der Spieler selbst bzw. seine Eltern und der Trainerstab mit `test:manage` in einem aktuellen Team des Spielers
 *   (mit Teambezug, ein Admin ohne Teambezug sieht nichts).
 *   Andere Spieler nie, auch nicht mit dem Teamschalter der Leistungstests. Jeder Lesezugriff des Trainerstabs steht im Protokoll.
 * - Speichern nur mit gültiger Einwilligung (Zweck `vital`) und erst ab 14 Jahren am Messtag (Nico 21.12., D3).
 * - Widerruf löscht alle Werte (`revokeAndDelete`), Anonymisieren auch, der nächtliche Lauf nach zwei Jahren.
 */
@ApiTags("vitals")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("vital")
export class VitalsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async metricIds(q: Db | Tx, clubId: string): Promise<Map<string, string>> {
    const find = () => q.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.key }).from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "vital"), inArray(s.metricDefinitions.key, VITAL_KEYS)));
    let rows = await find();
    if (rows.length < VITAL_KEYS.length) { await seedMetricTemplate(q, clubId); rows = await find(); }
    return new Map(rows.map((r) => [r.key, r.id]));
  }

  /** Wer darf? `own`: Spieler selbst oder Elternteil; `staff`: `test:manage` in einem aktuellen Team. Sonst 404 (verrät nichts). */
  private async access(a: ActorContext, playerId: string) {
    const now = new Date();
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const own = schedulePlayerIds(a, now).has(playerId);
    const teamIds = await playerTeamIdsAt(this.db, playerId, now);
    // Wie bei Wellness: nur mit Bezug zum Team (Trainerstab oder Teamgruppe). Ein Admin ohne Teambezug sieht nichts.
    const inTeam = (teamId: string) => a.staff.some((x) => x.teamId === teamId) || a.groupGrants.some((g) => g.teamId === teamId && g.actions.has("test:manage"));
    // #324: ohne zweiten Faktor ruht der Zugriff des Trainerstabs auf Vitalwerte (`test:manage` selbst bleibt für Testtage).
    const staff = !a.mfaMissing && teamIds.some((teamId) => inTeam(teamId) && can(a, "test:manage", { type: "team", clubId: a.clubId, teamId }, now));
    if (!own && !staff) throw new NotFoundException();
    const consent = (await consentStates(this.db, a.clubId, [p], "vital", now)).get(p.id)!;
    return { p, own, staff, now, consent, oldEnough: ageOn(new Date(p.birthDate), now) >= VITAL_MIN_AGE };
  }

  /** Zuerst die Spielerzeile, wie beim Widerruf (`revokeAndDelete`): Sonst warten beide aufeinander, oder ein Wert entsteht nach dem Löschen. */
  private async lock(tx: Tx, clubId: string, playerId: string) {
    const [p] = await tx.select().from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt))).for("key share");
    if (!p) throw new NotFoundException();
    return p;
  }

  private async log(q: Db | Tx, a: ActorContext, playerId: string, action: "view" | "add" | "remove") {
    await q.insert(s.vitalAccessLog).values({ clubId: a.clubId, playerId, actorUserId: a.userId, action });
  }

  @Get("players/:id/vitals")
  async list(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { own, staff, consent, oldEnough } = await this.access(a, id);
    const ids = await this.metricIds(this.db, a.clubId);
    const defs = await this.db.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.key, name: s.metricDefinitions.name, unit: s.metricDefinitions.unit, sort: s.metricDefinitions.sort })
      .from(s.metricDefinitions).where(inArray(s.metricDefinitions.id, [...ids.values()])).orderBy(asc(s.metricDefinitions.sort));
    // Gilt die Einwilligung nicht mehr (z. B. neues eigenes Spielerkonto), sieht nur die betroffene Seite die Werte, bis der Löschlauf sie entfernt.
    const rows = consent !== "ok" && !own ? [] : await this.db.select({ id: s.measurements.id, metricId: s.measurements.metricId, value: s.measurements.value, measuredAt: s.measurements.measuredAt })
      .from(s.measurements).where(and(eq(s.measurements.playerId, id), eq(s.measurements.clubId, a.clubId), inArray(s.measurements.metricId, [...ids.values()])))
      .orderBy(desc(s.measurements.measuredAt));
    if (staff && !own && rows.length) await this.log(this.db, a, id, "view");
    const keyOf = new Map(defs.map((d) => [d.id, d.key]));
    return {
      consent, oldEnough, canEdit: consent === "ok" && oldEnough,
      definitions: defs.map((d) => ({ key: d.key, name: d.name, unit: d.unit, ...VITAL_RANGE[d.key] })),
      entries: rows.map((r) => ({ id: r.id, key: keyOf.get(r.metricId)!, value: Number(r.value), measuredOn: r.measuredAt.toISOString().slice(0, 10) })),
    };
  }

  /** Eine Messung mit einem oder mehreren Werten. Gibt es am Tag schon einen Wert desselben Maßes, wird er ersetzt. */
  @Post("players/:id/vitals")
  async add(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { p, consent, now, staff } = await this.access(a, id);
    const v = parse(vitalEntrySchema, body);
    if (consent !== "ok") throw new ForbiddenException("Für Vitalwerte fehlt die Einwilligung.");
    const today = localDate(now, await clubTimezone(this.db, a.clubId));
    const day = v.measuredOn ?? today;
    if (day > today) throw invalid("Das Datum liegt in der Zukunft");
    if (ageOn(new Date(p.birthDate), dayToMeasuredAt(day)) < VITAL_MIN_AGE) throw invalid("Vitalwerte gibt es erst ab 14 Jahren");
    const ids = await this.metricIds(this.db, a.clubId);
    const at = dayToMeasuredAt(day);
    // Kein Wert im Protokoll, nur welche Maße an welchem Tag.
    return writeWithAudit(this.db, a, auditAction(staff), { op: "vital:add", playerId: id, day, keys: Object.keys(v.values) }, async (tx) => {
      const player = await this.lock(tx, a.clubId, id);
      if ((await consentStates(tx, a.clubId, [player], "vital", now)).get(id) !== "ok") throw new ForbiddenException("Für Vitalwerte fehlt die Einwilligung.");
      for (const [key, value] of Object.entries(v.values)) {
        const metricId = ids.get(key)!;
        await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, id), eq(s.measurements.metricId, metricId), eq(s.measurements.measuredAt, at)));
        await tx.insert(s.measurements).values({ clubId: a.clubId, metricId, playerId: id, measuredAt: at, value: String(value), source: "manual", recordedBy: a.userId });
      }
      await this.log(tx, a, id, "add");
      return { ok: true, measuredOn: day };
    });
  }

  @Delete("players/:id/vitals/:measurementId")
  async remove(@Param("id", uuidPipe()) id: string, @Param("measurementId", uuidPipe()) measurementId: string, @Req() req: any) {
    const a = requireActor(req);
    const { staff } = await this.access(a, id);
    const ids = await this.metricIds(this.db, a.clubId);
    return writeWithAudit(this.db, a, auditAction(staff), { op: "vital:remove", playerId: id, measurementId }, async (tx) => {
      await this.lock(tx, a.clubId, id);
      const gone = await tx.delete(s.measurements).where(and(eq(s.measurements.id, measurementId), eq(s.measurements.playerId, id), inArray(s.measurements.metricId, [...ids.values()])))
        .returning({ metricId: s.measurements.metricId, at: s.measurements.measuredAt });
      if (!gone.length) throw new NotFoundException();
      // Blutdruck gibt es nur als Paar (wie beim Eintragen): der andere Wert derselben Messung geht mit.
      const bp = ["vital_bp_sys", "vital_bp_dia"].map((k) => ids.get(k)!);
      if (bp.includes(gone[0]!.metricId)) {
        await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, id), eq(s.measurements.measuredAt, gone[0]!.at), inArray(s.measurements.metricId, bp)));
      }
      await this.log(tx, a, id, "remove");
      return { ok: true };
    });
  }
}
