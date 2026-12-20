import type { MetricTemplateEntry } from "./metrics";
import type { SurveyQuestionInput } from "./surveys";

/**
 * v0.9.0 Teil G Belastung (Modul `load`, Plan docs/v0.9.0-Plan.md). Nach Training und Spiel: Anstrengung (0–10) und Minuten,
 * daraus die Einheit (Anstrengung × Minuten). Tagesbelastung = Summe der Einheiten. Akut 7 Tage, chronisch 28 Tage,
 * Verhältnis akut zu chronisch exponentiell gewichtet (Standard) oder als gleitender Mittelwert. Reine Funktionen, gerechnet beim Lesen.
 */
export const LOAD_METHODS = ["ewma", "rolling"] as const;
export type LoadMethod = (typeof LOAD_METHODS)[number];
export const LOAD_ACUTE_DAYS = 7;
export const LOAD_CHRONIC_DAYS = 28;
/** Anzeige erst ab so vielen Tagen seit dem ersten Wert („noch zu wenig Daten“). */
export const LOAD_MIN_DAYS = 21;
export const LOAD_DEFAULT_ZONES = { low: 0.8, high: 1.3, veryHigh: 1.5 } as const;
export type LoadZones = { low: number; high: number; veryHigh: number };
export type LoadZone = "low" | "normal" | "high" | "very_high";
export const LOAD_KEYS = { rpe: "load_rpe", minutes: "load_minutes", session: "load_session" } as const;
export const LOAD_RETENTION_DAYS = 365;

export const LOAD_TEMPLATE: readonly MetricTemplateEntry[] = [
  { key: LOAD_KEYS.rpe, name: "Anstrengung", short: "Anstr", valueType: "scale", better: "none", category: "load", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "avg", min: 0, max: 10, decimals: 0 } },
  { key: LOAD_KEYS.minutes, name: "Dauer der Einheit", short: "Min", unit: "min", valueType: "number", better: "none", category: "load", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "sum", min: 0, max: 600, decimals: 0 } },
  { key: LOAD_KEYS.session, name: "Belastung der Einheit", short: "Bel", unit: "AU", valueType: "number", better: "none", category: "load", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "sum", min: 0, max: 6000, decimals: 0 } },
];

/** Fragen nach Training und Spiel. Minuten werden in der App mit der Termindauer vorbelegt. */
export function loadQuestions(metricIds: ReadonlyMap<string, string>): SurveyQuestionInput[] {
  const rpe = metricIds.get(LOAD_KEYS.rpe), min = metricIds.get(LOAD_KEYS.minutes);
  if (!rpe || !min) return [];
  return [
    { type: "scale", label: "Wie anstrengend war es?", min: 0, max: 10, minLabel: "gar nicht", maxLabel: "maximal", required: true, metricId: rpe },
    { type: "number", label: "Wie lange warst du dabei? (Minuten)", min: 0, max: 600, required: true, metricId: min },
  ];
}

/** Belastung einer Einheit: Anstrengung × Minuten. */
export const sessionLoad = (rpe: number, minutes: number) => Math.round(rpe * minutes);

const DAY = 86_400_000;
const dayIndex = (d: string) => Math.round(Date.parse(`${d}T12:00:00Z`) / DAY);

/** Tagesreihe von `from` bis `to` (je Kalendertag eine Summe, Tage ohne Einheit = 0). */
export function dailySeries(points: readonly { day: string; value: number }[], from: string, to: string): number[] {
  const start = dayIndex(from), end = dayIndex(to);
  const out = new Array<number>(Math.max(0, end - start + 1)).fill(0);
  for (const p of points) { const i = dayIndex(p.day) - start; if (i >= 0 && i < out.length) out[i]! += p.value; }
  return out;
}

export interface LoadRatio { acute: number; chronic: number; ratio: number | null }

/** Akut, chronisch und Verhältnis am letzten Tag der Reihe (älteste zuerst). */
export function loadRatio(daily: readonly number[], method: LoadMethod): LoadRatio {
  if (method === "rolling") {
    const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const acute = mean(daily.slice(-LOAD_ACUTE_DAYS));
    const chronic = mean(daily.slice(-LOAD_CHRONIC_DAYS));
    return { acute, chronic, ratio: chronic > 0 ? acute / chronic : null };
  }
  const la = 2 / (LOAD_ACUTE_DAYS + 1), lc = 2 / (LOAD_CHRONIC_DAYS + 1);
  let acute = daily[0] ?? 0, chronic = daily[0] ?? 0;
  for (const x of daily.slice(1)) { acute = la * x + (1 - la) * acute; chronic = lc * x + (1 - lc) * chronic; }
  return { acute, chronic, ratio: chronic > 0 ? acute / chronic : null };
}

export function loadZone(ratio: number | null, z: LoadZones = LOAD_DEFAULT_ZONES): LoadZone | null {
  if (ratio === null) return null;
  if (ratio < z.low) return "low";
  if (ratio > z.veryHigh) return "very_high";
  if (ratio > z.high) return "high";
  return "normal";
}

/**
 * Kennzahl für einen Spieler am Tag `to`: genug Daten, wenn der erste Wert mindestens 21 Tage zurückliegt.
 * Ohne genug Daten nur die Summen der letzten 7 Tage, kein Verhältnis.
 */
export function playerLoad(points: readonly { day: string; value: number }[], to: string, method: LoadMethod, zones: LoadZones = LOAD_DEFAULT_ZONES) {
  const first = points.length ? points.map((p) => p.day).sort()[0]! : null;
  const days = first ? dayIndex(to) - dayIndex(first) + 1 : 0;
  const from = new Date((dayIndex(to) - (LOAD_CHRONIC_DAYS * 2 - 1)) * DAY).toISOString().slice(0, 10);
  const daily = dailySeries(points, first && first > from ? first : from, to);
  const week = daily.slice(-LOAD_ACUTE_DAYS).reduce((a, b) => a + b, 0);
  if (days < LOAD_MIN_DAYS) return { enough: false as const, days, week, acute: null, chronic: null, ratio: null, zone: null };
  const r = loadRatio(daily, method);
  return { enough: true as const, days, week, acute: r.acute, chronic: r.chronic, ratio: r.ratio, zone: loadZone(r.ratio, zones) };
}

export const loadZonesValid = (z: LoadZones) => z.low > 0 && z.low < z.high && z.high < z.veryHigh && z.veryHigh <= 5;
