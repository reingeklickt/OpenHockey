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
/**
 * #280: Verhältnis und Bereich erst, wenn genug der letzten 28 Tage bekannt sind (Einheit erfasst oder Ruhetag bestätigt), je Team
 * einstellbar. Für die letzten 7 Tage gilt derselbe Anteil. Ein Tag ohne Angabe ist unbekannt und zählt nie als Belastung 0.
 */
export const LOAD_MIN_DAYS = 21;
export const LOAD_MIN_DAYS_RANGE = { min: 14, max: LOAD_CHRONIC_DAYS } as const;
export const loadMinAcute = (minDays: number) => Math.round((minDays * LOAD_ACUTE_DAYS) / LOAD_CHRONIC_DAYS);
export const LOAD_DEFAULT_ZONES = { low: 0.8, high: 1.3, veryHigh: 1.5 } as const;
export type LoadZones = { low: number; high: number; veryHigh: number };
/** Einstellungen der Berechnung, je Team. */
export interface LoadSettings { method: LoadMethod; zones: LoadZones; minDays: number }
export type LoadZone = "low" | "normal" | "high" | "very_high";
export const LOAD_KEYS = { rpe: "load_rpe", minutes: "load_minutes", session: "load_session" } as const;
/** Einheit der Belastung (Anstrengung × Minuten), „arbitrary units“. */
export const LOAD_UNIT = "AU";
export const LOAD_RETENTION_DAYS = 365;

export const LOAD_TEMPLATE: readonly MetricTemplateEntry[] = [
  { key: LOAD_KEYS.rpe, name: "Anstrengung", short: "Anstr", valueType: "scale", better: "none", category: "load", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "avg", min: 0, max: 10, decimals: 0 } },
  { key: LOAD_KEYS.minutes, name: "Dauer der Einheit", short: "Min", unit: "min", valueType: "number", better: "none", category: "load", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "sum", min: 0, max: 600, decimals: 0 } },
  { key: LOAD_KEYS.session, name: "Belastung der Einheit", short: "Bel", unit: LOAD_UNIT, valueType: "number", better: "none", category: "load", origin: "recorded", scope: "player", positions: [],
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

/** Bestätigter Ruhetag: ein eigener Messwert „Belastung der Einheit = 0“ mit fester Kennung je Tag (Quelle `manual`). */
export const restDayId = (day: string) => `rest:${day}`;

/** Tagesreihe von `from` bis `to`: je Kalendertag die Summe, 0 = Ruhetag, `null` = keine Angabe. */
export function dailySeries(points: readonly { day: string; value: number }[], from: string, to: string): (number | null)[] {
  const start = dayIndex(from), end = dayIndex(to);
  const out = new Array<number | null>(Math.max(0, end - start + 1)).fill(null);
  for (const p of points) { const i = dayIndex(p.day) - start; if (i >= 0 && i < out.length) out[i] = (out[i] ?? 0) + p.value; }
  return out;
}

export interface LoadRatio { acute: number; chronic: number; ratio: number | null }

/**
 * Akut, chronisch und Verhältnis am letzten Tag der Reihe (älteste zuerst). Beides sind Mittel über die bekannten Tage: beim
 * gleitenden Mittelwert alle gleich gewichtet, sonst nach Alter mit (1 − λ)^Tage, λ = 2 / (N + 1). Geteilt wird durch die Summe der
 * Gewichte der bekannten Tage. So zieht weder ein Tag ohne Angabe noch der erste Wert der Reihe das Ergebnis (docs/Belastung.md).
 */
export function loadRatio(daily: readonly (number | null)[], method: LoadMethod): LoadRatio {
  const mean = (days: number) => {
    let sum = 0, weights = 0;
    for (let age = 0; age < daily.length; age++) {
      const x = daily[daily.length - 1 - age];
      if (x === null || x === undefined) continue;
      const w = method === "rolling" ? (age < days ? 1 : 0) : (1 - 2 / (days + 1)) ** age;
      sum += w * x; weights += w;
    }
    return weights ? sum / weights : 0;
  };
  const acute = mean(LOAD_ACUTE_DAYS), chronic = mean(LOAD_CHRONIC_DAYS);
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
 * Kennzahl für einen Spieler am Tag `to`. `known` von 28 und `knownAcute` von 7 Tagen sind bekannt, davon `rest` mit Summe 0 (bestätigter Ruhetag oder Einheit mit Belastung 0).
 * Reicht das nicht (`minDays`), nur die Summe der letzten 7 Tage, kein Verhältnis und kein Bereich.
 */
export function playerLoad(points: readonly { day: string; value: number }[], to: string, method: LoadMethod, zones: LoadZones = LOAD_DEFAULT_ZONES, minDays: number = LOAD_MIN_DAYS) {
  const daily = dailySeries(points, new Date((dayIndex(to) - (LOAD_CHRONIC_DAYS * 2 - 1)) * DAY).toISOString().slice(0, 10), to);
  const known = (days: number) => daily.slice(-days).filter((x) => x !== null);
  const month = known(LOAD_CHRONIC_DAYS), acuteDays = known(LOAD_ACUTE_DAYS);
  const base = {
    known: month.length, rest: month.filter((x) => x === 0).length, knownAcute: acuteDays.length, minDays, minAcute: loadMinAcute(minDays),
    week: acuteDays.reduce((a, b) => a + b, 0),
  };
  if (base.known < minDays || base.knownAcute < base.minAcute) return { enough: false as const, ...base, acute: null, chronic: null, ratio: null, zone: null };
  const r = loadRatio(daily, method);
  return { enough: true as const, ...base, acute: r.acute, chronic: r.chronic, ratio: r.ratio, zone: loadZone(r.ratio, zones) };
}

export const loadZonesValid = (z: LoadZones) => z.low > 0 && z.low < z.high && z.high < z.veryHigh && z.veryHigh <= 5;

/**
 * #319: Teams, mit deren Einstellungen ein Spieler gerechnet werden kann, das Standardteam zuerst: Stammteam vor Zweitteam vor
 * Gast, bei gleicher Art die ältere Zuordnung, sonst die Team-ID. So hängt das Ergebnis nie von der Reihenfolge der Datenbank ab.
 * Einstellungen mehrerer Teams werden nie gemischt.
 */
export function loadContextTeams(memberships: readonly { id: string; name: string; kind: "primary" | "secondary" | "guest"; validFrom: Date }[]): { id: string; name: string }[] {
  const rank = { primary: 0, secondary: 1, guest: 2 };
  const sorted = [...memberships].sort((x, y) => rank[x.kind] - rank[y.kind] || x.validFrom.getTime() - y.validFrom.getTime() || (x.id < y.id ? -1 : 1));
  return sorted.filter((m, i) => sorted.findIndex((x) => x.id === m.id) === i).map(({ id, name }) => ({ id, name }));
}
