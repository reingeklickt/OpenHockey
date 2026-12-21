import { mean, median, quantileSorted } from "simple-statistics";
import type { TargetVerdict } from "./tests";

/**
 * M21 Teil C (docs/M21-Plan.md, 4.7): Soll-Ist-Auswertung. Kennzahlen mit `simple-statistics` (ISC). Verteilungen im Verein erst ab
 * `MIN_GROUP` Spielern, damit sich aus Median und Perzentilen nicht auf einzelne Kinder schließen lässt.
 */
export const MIN_GROUP = 5;

export interface Distribution { n: number; mean: number; median: number; p10: number; p25: number; p75: number; p90: number; min: number; max: number }

/** Verteilung der Werte; `null` unter `MIN_GROUP` Werten. */
export function distribution(values: readonly number[], minGroup = MIN_GROUP): Distribution | null {
  if (values.length < minGroup) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length, mean: mean(sorted), median: median(sorted),
    p10: quantileSorted(sorted, 0.1), p25: quantileSorted(sorted, 0.25), p75: quantileSorted(sorted, 0.75), p90: quantileSorted(sorted, 0.9),
    min: sorted[0]!, max: sorted[sorted.length - 1]!,
  };
}

export interface VerdictCounts { n: number; reached: number; onTrack: number; missed: number; noTarget: number; meanGapPct: number | null }

/** „Ziel erreicht x von y“ und mittlerer Abstand zum Ziel (positiv = besser als das Ziel, schon nach „besser ist“ gerichtet). */
export function verdictCounts(rows: readonly { verdict: TargetVerdict | null; gapPct: number | null }[]): VerdictCounts {
  const gaps = rows.map((r) => r.gapPct).filter((g): g is number => g !== null);
  return {
    n: rows.length,
    reached: rows.filter((r) => r.verdict === "reached").length,
    onTrack: rows.filter((r) => r.verdict === "on_track").length,
    missed: rows.filter((r) => r.verdict === "missed").length,
    noTarget: rows.filter((r) => r.verdict === null).length,
    meanGapPct: gaps.length ? Math.round(mean(gaps) * 10) / 10 : null,
  };
}
