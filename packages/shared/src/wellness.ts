import { ageOn } from "./permissions";
import type { MetricTemplateEntry } from "./metrics";
import type { SurveyQuestionInput } from "./surveys";

/**
 * v0.9.0 Teil E Wellness (Modul `wellness`, Plan docs/v0.9.0-Plan.md). Ein täglicher Check-in je Team, jede Frage ist ein Messwert
 * der Kategorie `wellness`. Gesundheitsdaten (Art. 9 DSGVO): nur mit Einwilligung, Minderjährige nur mit Vereinsschalter,
 * Widerruf löscht die Werte, lesen nur Cheftrainer und Co-Trainer des Teams (`wellness:view`) und die betroffene Person.
 */

/** Zwecke mit eigener Einwilligung je Spieler (`consents.purpose`). Teil G ergänzt `load`, Teil I je Fitness-Adapter `fitness:<id>`, M21 `vital`. */
export const SENSITIVE_PURPOSES = ["wellness", "load", "fitness:csv", "fitness:polar", "vital"] as const;
export type SensitivePurpose = (typeof SENSITIVE_PURPOSES)[number];
/** Wellness-Werte werden so lange nach der Messung aufbewahrt (Verlauf und Belastungswert brauchen keine älteren). */
export const WELLNESS_RETENTION_DAYS = 365;
export const ADULT_AGE = 18;

/** Wellness-Vorlage: Skalen 1–5, 5 ist jeweils der gute Zustand (einheitlich lesbar), dazu Schlafdauer in Stunden. */
type Row = [key: string, name: string, short: string, question: string, low: string | null, high: string | null, unit: string | null, min: number, max: number, decimals: number];
const rows: Row[] = [
  ["wellness_sleep_quality", "Schlafqualität", "Schlaf", "Wie hast du geschlafen?", "sehr schlecht", "sehr gut", null, 1, 5, 0],
  ["wellness_sleep_hours", "Schlafdauer", "Std", "Wie viele Stunden hast du geschlafen?", null, null, "h", 0, 16, 1],
  ["wellness_freshness", "Frische", "Frisch", "Wie frisch fühlst du dich?", "sehr müde", "sehr frisch", null, 1, 5, 0],
  ["wellness_soreness", "Muskelkater", "Muskel", "Wie stark ist dein Muskelkater?", "sehr stark", "keiner", null, 1, 5, 0],
  ["wellness_stress", "Stress", "Stress", "Wie gestresst bist du?", "sehr gestresst", "entspannt", null, 1, 5, 0],
  ["wellness_mood", "Stimmung", "Laune", "Wie ist deine Stimmung?", "sehr schlecht", "sehr gut", null, 1, 5, 0],
];

export const WELLNESS_TEMPLATE: readonly MetricTemplateEntry[] = rows.map(([key, name, short, , , , unit, min, max, decimals]) => ({
  key, name, short, ...(unit ? { unit } : {}), valueType: unit ? "number" : "scale", better: unit ? "none" : "higher",
  category: "wellness", origin: "recorded", scope: "player", positions: [],
  definition: { kind: "recorded", agg: "avg", min, max, decimals },
}));

/** Fragen des Check-ins zu den Messwerten des Vereins (Schlüssel → id). Ausgeblendete Werte fehlen in `metricIds` und entfallen. */
export function wellnessQuestions(metricIds: ReadonlyMap<string, string>): SurveyQuestionInput[] {
  return rows.flatMap(([key, , , question, low, high, unit, min, max]) => {
    const metricId = metricIds.get(key);
    if (!metricId) return [];
    return [unit
      ? { type: "number" as const, label: question, min, max, required: true, metricId }
      : { type: "scale" as const, label: question, min, max, minLabel: low, maxLabel: high, required: true, metricId }];
  });
}

export type ConsentState = "ok" | "minors_off" | "needs_own" | "needs_parent" | "needs_account";

/**
 * Gilt die Einwilligung für einen Spieler? Volljährige stimmen selbst zu (eigenes Konto nötig). Minderjährige nur, wenn der
 * Verein den Schalter eingeschaltet hat und ein Elternteil zugestimmt hat; mit eigenem Konto stimmt der Jugendliche zusätzlich zu.
 */
export function consentState(p: { birthDate: Date; hasAccount: boolean; own: boolean; parent: boolean }, minorsAllowed: boolean, now: Date): ConsentState {
  if (ageOn(p.birthDate, now) >= ADULT_AGE) return !p.hasAccount ? "needs_account" : p.own ? "ok" : "needs_own";
  if (!minorsAllowed) return "minors_off";
  if (!p.parent) return "needs_parent";
  if (p.hasAccount && !p.own) return "needs_own";
  return "ok";
}

/** Wer zustimmen darf: der Spieler selbst immer; ein Elternteil nur für Minderjährige. */
export function mayGrantAs(p: { birthDate: Date }, as: "own" | "parent", now: Date): boolean {
  return as === "own" || ageOn(p.birthDate, now) < ADULT_AGE;
}

/** v0.9.0 Teil F: Vergleich mit dem eigenen Mittel der letzten 28 Tage (keine festen Normwerte), erst ab 5 Werten. */
export const WELLNESS_BASELINE_DAYS = 28;
export const WELLNESS_MIN_BASELINE = 5;
export type Deviation = "worse" | "better" | "unusual";

/**
 * Weicht der Wert deutlich vom eigenen Mittel ab? Deutlich = mindestens eine Stufe (`step`) und mindestens eine
 * Standardabweichung. Bei „besser ist höher/niedriger“ als besser oder schlechter, sonst nur „ungewöhnlich“.
 */
export function wellnessDeviation(history: readonly number[], value: number, better: "higher" | "lower" | "none", step = 1): Deviation | null {
  if (history.length < WELLNESS_MIN_BASELINE) return null;
  const mean = history.reduce((a, b) => a + b, 0) / history.length;
  const sd = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / history.length);
  const diff = value - mean;
  if (Math.abs(diff) < Math.max(step, sd) - 1e-9) return null;
  if (better === "none") return "unusual";
  return (diff > 0) === (better === "higher") ? "better" : "worse";
}
