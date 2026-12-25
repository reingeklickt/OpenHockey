import { and, eq, gt, inArray, isNull, lte, ne, or, type SQL } from "drizzle-orm";
import { consentState, type ConsentState, type SensitivePurpose } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

type Q = Db | Tx;
type P = { id: string; birthDate: string | Date; userId: string | null };

/**
 * Was ein Widerruf löscht: bei Wellness und Belastung die Werte der Kategorie aus Fragebögen, Rechnung und Hand; bei einem
 * Fitness-Adapter (Teil I) alle Werte genau dieser Quelle, egal in welcher Kategorie.
 */
export const PURPOSE_DELETES: Record<SensitivePurpose, { category: string; sources: string[] } | { source: string }> = {
  wellness: { category: "wellness", sources: ["survey", "derived", "manual"] },
  load: { category: "load", sources: ["survey", "derived", "manual"] },
  "fitness:csv": { source: "adapter:csv" },
  vital: { category: "vital", sources: ["manual"] },
};

/**
 * M21 (D3): Vitalwerte brauchen keinen Vereinsschalter für Minderjährige, nur die Einwilligung eines Elternteils (wie Gesundheit),
 * dafür erst ab 14 Jahren (`VITAL_MIN_AGE`). Für alle anderen Zwecke gilt der Wellness-Schalter des Vereins.
 */
export async function minorsAllowedFor(q: Q, clubId: string, purpose: SensitivePurpose): Promise<boolean> {
  return purpose === "vital" ? true : minorsAllowed(q, clubId);
}

export async function minorsAllowed(q: Q, clubId: string): Promise<boolean> {
  const [cs] = await q.select({ v: s.clubSettings.wellnessMinors }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return cs?.v ?? false;
}

/**
 * v0.9.0 Teil E: Stand der Einwilligung je Spieler für einen Zweck (`consents.purpose`). Wer zugestimmt hat, steht in
 * `guardian_user_id`: das Spielerkonto selbst oder ein Elternteil mit gültiger Verknüpfung. Grundlage für „wer wird gefragt“
 * und „darf gespeichert werden“ (immer im Server geprüft).
 */
export async function consentStates(q: Q, clubId: string, players: readonly P[], purpose: SensitivePurpose | "health" | "video", now: Date,
  /** Gesundheit (Teil J): Minderjährige brauchen keinen Vereinsschalter, nur die Einwilligung eines Elternteils. */
  minorsOverride?: boolean): Promise<Map<string, ConsentState>> {
  const out = new Map<string, ConsentState>();
  if (!players.length) return out;
  const ids = players.map((p) => p.id);
  const minors = minorsOverride ?? (purpose === "vital" ? true : await minorsAllowed(q, clubId));
  const rows = await q.select({ playerId: s.consents.playerId, by: s.consents.guardianUserId }).from(s.consents)
    .where(and(inArray(s.consents.playerId, ids), eq(s.consents.purpose, purpose), isNull(s.consents.revokedAt)));
  const links = await q.select({ playerId: s.parentPlayerLinks.playerId, parent: s.parentPlayerLinks.parentUserId }).from(s.parentPlayerLinks)
    .where(and(inArray(s.parentPlayerLinks.playerId, ids), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  for (const p of players) {
    const by = rows.filter((r) => r.playerId === p.id).map((r) => r.by);
    const parents = new Set(links.filter((l) => l.playerId === p.id).map((l) => l.parent));
    out.set(p.id, consentState({
      birthDate: new Date(p.birthDate), hasAccount: !!p.userId, own: !!p.userId && by.includes(p.userId), parent: by.some((u) => !!u && parents.has(u)),
    }, minors, now));
  }
  return out;
}

export async function consentedIds(q: Q, clubId: string, players: readonly P[], purpose: SensitivePurpose, now: Date): Promise<Set<string>> {
  const st = await consentStates(q, clubId, players, purpose, now);
  return new Set([...st].filter(([, v]) => v === "ok").map(([k]) => k));
}

/**
 * Welche Wellness- bzw. Belastungswerte der Trainerstab lesen darf: nur solche mit gültiger Einwilligung (Stand jetzt), je Quelle
 * der eigene Zweck: Werte aus Fitnessdateien brauchen `fitness:csv`, alle anderen `wellness` bzw. `load` (wie `PURPOSE_DELETES`).
 */
export async function staffReadable(q: Q, clubId: string, players: readonly P[], purpose: "wellness" | "load", now: Date): Promise<SQL> {
  const [own, csv] = await Promise.all([consentedIds(q, clubId, players, purpose, now), consentedIds(q, clubId, players, "fitness:csv", now)]);
  const fromCsv = PURPOSE_DELETES["fitness:csv"] as { source: string };
  return or(
    and(ne(s.measurements.source, fromCsv.source), inArray(s.measurements.playerId, [...own])),
    and(eq(s.measurements.source, fromCsv.source), inArray(s.measurements.playerId, [...csv])),
  )!;
}

/** Widerruf: alle Zustimmungen des Zwecks enden, die Werte des Zwecks (siehe `PURPOSE_DELETES`) werden gelöscht. */
export async function revokeAndDelete(tx: Tx, clubId: string, playerId: string, purpose: SensitivePurpose, now: Date): Promise<number> {
  await tx.update(s.consents).set({ revokedAt: now }).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, purpose), isNull(s.consents.revokedAt)));
  const d = PURPOSE_DELETES[purpose];
  if ("source" in d) {
    const gone = await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId), eq(s.measurements.clubId, clubId), eq(s.measurements.source, d.source)))
      .returning({ id: s.measurements.id });
    return gone.length;
  }
  const metricIds = (await tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions)
    .where(and(eq(s.metricDefinitions.clubId, clubId), eq(s.metricDefinitions.category, d.category)))).map((m) => m.id);
  if (!metricIds.length) return 0;
  const gone = await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId), inArray(s.measurements.metricId, metricIds),
    inArray(s.measurements.source, d.sources))).returning({ id: s.measurements.id });
  return gone.length;
}
