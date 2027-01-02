import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { BODY_KEYS, BODY_KINDS, type BodyKind } from "@openhockey/shared";
import { schema as s, seedMetricTemplate, type Db, type Tx } from "@openhockey/db";

/**
 * M16 Teil A: Größe und Gewicht als Messungen mit Datum (Kategorie `body`). Plan docs/M16-Plan.md, „Körpermaße als Verlauf“.
 * Die alten Spalten `players.height_cm`/`weight_kg` schreibt der Server bis zum Rückbau mit (letzter Wert), damit ein Rollback
 * auf 0.7.1 nichts verliert; gelesen wird nur noch aus `measurements`.
 */

/** Datum ohne Uhrzeit als Mittag UTC speichern: bleibt in jeder Zeitzone derselbe Kalendertag. */
export const dayToMeasuredAt = (day: string) => new Date(`${day}T12:00:00Z`);

/** Katalog-IDs der Körpermaße eines Vereins (spielt die Vorlage bei Bedarf ein). */
export async function bodyMetricIds(q: Db | Tx, clubId: string): Promise<Record<BodyKind, string>> {
  const find = () => q.select({ id: s.metricDefinitions.id, templateKey: s.metricDefinitions.templateKey }).from(s.metricDefinitions)
    .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "body"), inArray(s.metricDefinitions.templateKey, Object.values(BODY_KEYS))));
  let rows = await find();
  if (rows.length < BODY_KINDS.length) { await seedMetricTemplate(q, clubId); rows = await find(); }
  const out = {} as Record<BodyKind, string>;
  for (const k of BODY_KINDS) {
    const r = rows.find((x) => x.templateKey === BODY_KEYS[k]);
    if (!r) throw new Error(`Katalogeintrag ${BODY_KEYS[k]} fehlt im Verein ${clubId}`);
    out[k] = r.id;
  }
  return out;
}

export interface BodyEntry { id: string; value: number; measuredOn: string }

/** Verlauf je Maß, neuester zuerst. */
export async function bodyHistory(q: Db | Tx, clubId: string, playerId: string): Promise<Record<BodyKind, BodyEntry[]>> {
  const ids = await bodyMetricIds(q, clubId);
  const rows = await q.select({ id: s.measurements.id, metricId: s.measurements.metricId, value: s.measurements.value, measuredAt: s.measurements.measuredAt })
    .from(s.measurements).where(and(eq(s.measurements.playerId, playerId), inArray(s.measurements.metricId, Object.values(ids))))
    .orderBy(desc(s.measurements.measuredAt), desc(s.measurements.recordedAt));
  const out = Object.fromEntries(BODY_KINDS.map((k) => [k, []])) as unknown as Record<BodyKind, BodyEntry[]>;
  for (const k of BODY_KINDS) {
    out[k] = rows.filter((r) => r.metricId === ids[k]).map((r) => ({ id: r.id, value: Number(r.value), measuredOn: r.measuredAt.toISOString().slice(0, 10) }));
  }
  return out;
}

/** Letzter Wert je Maß (für das Profil). */
export async function latestBody(q: Db | Tx, clubId: string, playerId: string): Promise<{ heightCm: number | null; weightKg: number | null; heightOn: string | null; weightOn: string | null }> {
  const h = await bodyHistory(q, clubId, playerId);
  return { heightCm: h.height[0]?.value ?? null, weightKg: h.weight[0]?.value ?? null, heightOn: h.height[0]?.measuredOn ?? null, weightOn: h.weight[0]?.measuredOn ?? null };
}

/**
 * Neuen Wert eintragen. Gibt es am selben Tag schon einen Wert desselben Maßes, wird er ersetzt (ein Wert je Tag).
 * Danach die alte Spalte auf den jüngsten Wert setzen (Rollback-Schutz, gerundet wie früher auf ganze Zahlen).
 */
export async function addBodyEntry(tx: Tx, clubId: string, playerId: string, kind: BodyKind, value: number, day: string, userId: string): Promise<BodyEntry> {
  const ids = await bodyMetricIds(tx, clubId);
  const at = dayToMeasuredAt(day);
  await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId), eq(s.measurements.metricId, ids[kind]), eq(s.measurements.measuredAt, at)));
  const [m] = await tx.insert(s.measurements).values({ clubId, metricId: ids[kind], playerId, measuredAt: at, value: String(value), source: "manual", recordedBy: userId }).returning();
  await syncLegacyColumns(tx, clubId, playerId);
  return { id: m!.id, value, measuredOn: day };
}

/** Einen Wert löschen (nur Körpermaße dieses Spielers). `false`, wenn es ihn nicht gibt. */
export async function removeBodyEntry(tx: Tx, clubId: string, playerId: string, measurementId: string): Promise<boolean> {
  const ids = await bodyMetricIds(tx, clubId);
  const rows = await tx.delete(s.measurements).where(and(eq(s.measurements.id, measurementId), eq(s.measurements.playerId, playerId), inArray(s.measurements.metricId, Object.values(ids))))
    .returning({ id: s.measurements.id });
  if (rows.length) await syncLegacyColumns(tx, clubId, playerId);
  return rows.length > 0;
}

async function syncLegacyColumns(tx: Tx, clubId: string, playerId: string) {
  const l = await latestBody(tx, clubId, playerId);
  await tx.update(s.players).set({
    heightCm: l.heightCm === null ? null : Math.round(l.heightCm),
    weightKg: l.weightKg === null ? null : Math.round(l.weightKg),
  }).where(eq(s.players.id, playerId));
}

/** Vereinsschalter aus: alle Körpermaße des Vereins löschen (Messungen und alte Spalten). Gibt die Zahl betroffener Spieler zurück. */
export async function clearClubBody(tx: Tx, clubId: string): Promise<number> {
  const deleted = await tx.delete(s.measurements).where(and(eq(s.measurements.clubId, clubId),
    inArray(s.measurements.metricId, tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, "body"))))))
    .returning({ playerId: s.measurements.playerId });
  const cleared = await tx.update(s.players).set({ heightCm: null, weightKg: null })
    .where(and(eq(s.players.clubId, clubId), sql`(${s.players.heightCm} is not null or ${s.players.weightKg} is not null)`)).returning({ id: s.players.id });
  return new Set([...deleted.map((r) => r.playerId), ...cleared.map((r) => r.id)]).size;
}

/** Anonymisieren (M16, Plan „Datenschutz“; M21 auch Vitalwerte): Tests, Körpermaße und Vitalwerte werden gelöscht, nicht am anonymisierten Spieler behalten. */
export async function deleteTestAndBodyMeasurements(tx: Tx, playerId: string) {
  // Gesperrt: Ein Testtag, der gerade abgeschlossen wird, hielte sonst Alter und Position nach dem Löschen wieder fest.
  await tx.select({ id: s.testDays.id }).from(s.testDays).where(inArray(s.testDays.id,
    tx.select({ id: s.measurements.testDayId }).from(s.measurements).where(and(eq(s.measurements.playerId, playerId), isNotNull(s.measurements.testDayId))))).orderBy(s.testDays.id).for("update");
  await tx.delete(s.testRatings).where(eq(s.testRatings.playerId, playerId)); // #321: Maßstäbe mit Alter und Position der Person
  await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId),
    inArray(s.measurements.metricId, tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(inArray(s.metricDefinitions.category, ["test", "body", "vital"])))));
}
