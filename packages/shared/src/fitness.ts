import type { MetricTemplateEntry } from "./metrics";
import { LOAD_KEYS, sessionLoad } from "./load";

/**
 * v0.9.0 Teil I Fitnessdaten (zu #32, Plan docs/v0.9.0-Plan.md). Werte von außen (Uhr, Brustgurt, App) kommen über austauschbare
 * Adapter und landen immer als Messwerte im Wertekatalog (Kategorien `wellness` und `load`), nie in eigenen Tabellen. Jeder Adapter
 * hat eine eigene Quelle (`measurements.source = 'adapter:<id>'`) und eine eigene Einwilligung je Spieler (`consents.purpose =
 * 'fitness:<id>'`); der Widerruf löscht nur die Werte dieser Quelle. Erster Adapter: Datei-Import (CSV).
 */
export const FITNESS_ADAPTERS = ["csv"] as const;
export type FitnessAdapterId = (typeof FITNESS_ADAPTERS)[number];
export const fitnessPurpose = (id: FitnessAdapterId) => `fitness:${id}` as const;
export const fitnessSource = (id: FitnessAdapterId) => `adapter:${id}` as const;
/** Höchstens so viele Zeilen je Datei (gut ein Jahr täglicher Werte). */
export const FITNESS_MAX_ROWS = 400;

/** Zusätzliche Vorlage: Ruhepuls (oft von Uhren gemessen), Kategorie Wellness, niedriger ist besser. */
export const FITNESS_KEYS = { restingHr: "wellness_resting_hr" } as const;
export const FITNESS_TEMPLATE: readonly MetricTemplateEntry[] = [
  { key: FITNESS_KEYS.restingHr, name: "Ruhepuls", short: "Puls", unit: "bpm", valueType: "number", better: "lower", category: "wellness", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "avg", min: 25, max: 150, decimals: 0 } },
];

/** Spalten der Datei (Kopfzeile, Groß-/Kleinschreibung egal) → Messwert und Modul, ohne das die Spalte nicht übernommen wird. */
export const FITNESS_CSV_COLUMNS: Readonly<Record<string, { key: string; module: "wellness" | "load"; min: number; max: number }>> = {
  minuten: { key: LOAD_KEYS.minutes, module: "load", min: 0, max: 600 },
  anstrengung: { key: LOAD_KEYS.rpe, module: "load", min: 0, max: 10 },
  belastung: { key: LOAD_KEYS.session, module: "load", min: 0, max: 6000 },
  ruhepuls: { key: FITNESS_KEYS.restingHr, module: "wellness", min: 25, max: 150 },
  schlaf_stunden: { key: "wellness_sleep_hours", module: "wellness", min: 0, max: 16 },
};

export interface FitnessRow { line: number; day: string; externalId: string; values: Record<string, number> }

/**
 * Ergänzt die Belastung der Einheit, wenn die Datei Minuten und Anstrengung, aber keine Belastung hat (wie beim Fragebogen:
 * Anstrengung × Minuten). So rechnet der Belastungswert aus Teil G die Adapterwerte mit.
 */
export function withSessionLoad(values: Record<string, number>): Record<string, number> {
  const rpe = values[LOAD_KEYS.rpe], min = values[LOAD_KEYS.minutes];
  if (values[LOAD_KEYS.session] === undefined && rpe !== undefined && min !== undefined) return { ...values, [LOAD_KEYS.session]: sessionLoad(rpe, min) };
  return values;
}
