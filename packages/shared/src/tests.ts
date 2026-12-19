import { z } from "zod";
import { METRIC_KEY, RESERVED_METRIC_PREFIX, TEST_GROUPS, TEST_MAX_ATTEMPTS, TEST_PICKS, type TestPick } from "./metrics";
import { HEIGHT_RANGE, WEIGHT_RANGE } from "./schemas";

/**
 * M16 Leistungstests (Plan docs/M16-Plan.md). Tests und Körpermaße sind Einträge im gemeinsamen Wertekatalog
 * (Kategorie `test` bzw. `body`, Rechenart `recorded`); jeder Versuch ist eine Zeile in `measurements`.
 */

/** Vorlagenschlüssel der Körpermaße (template_key). */
export const BODY_KEYS = { height: "body_height", weight: "body_weight" } as const;
export type BodyKind = keyof typeof BODY_KEYS;
export const BODY_KINDS = Object.keys(BODY_KEYS) as BodyKind[];
export const BODY_DE: Record<BodyKind, { label: string; unit: string }> = {
  height: { label: "Größe", unit: "cm" },
  weight: { label: "Gewicht", unit: "kg" },
};
export const BODY_RANGE: Record<BodyKind, { min: number; max: number; decimals: number }> = {
  height: { ...HEIGHT_RANGE, decimals: 0 },
  weight: { ...WEIGHT_RANGE, decimals: 1 },
};

export const TEST_PICK_DE: Record<TestPick, string> = {
  best: "bester Versuch", avg: "Mittel aller Versuche", last: "letzter Versuch", avg_best2: "Mittel der zwei besten",
};
export const TEST_GROUP_DE: Record<(typeof TEST_GROUPS)[number], string> = { ice: "Eis", athletic: "Athletik", endurance: "Ausdauer" };
export const TEST_VALUE_TYPES = ["time", "number", "count"] as const;
export const TEST_VALUE_TYPE_DE: Record<(typeof TEST_VALUE_TYPES)[number], string> = { time: "Zeit", number: "Zahl", count: "Anzahl" };

/** Hat ein Wert höchstens `decimals` Nachkommastellen? (gegen Rundungsrauschen mit kleiner Toleranz) */
export function fitsDecimals(v: number, decimals: number): boolean {
  const f = 10 ** decimals;
  return Math.abs(Math.round(v * f) - v * f) < 1e-6;
}

const key = z.string().regex(METRIC_KEY, "Schlüssel: Kleinbuchstaben, Ziffern und _ (höchstens 40)")
  .refine((k) => !RESERVED_METRIC_PREFIX.test(k), "Schlüssel mit test_ oder body_ sind für Vorlagen reserviert");
const bound = z.number().finite().min(-1_000_000).max(1_000_000);

/** Eigenen Test anlegen. Einheit, „besser ist“ und welcher Versuch zählt stehen danach fest (alte Zahlen sollen nichts anderes bedeuten). */
export const testCreateSchema = z.object({
  key,
  name: z.string().trim().min(1).max(80),
  short: z.string().trim().min(1).max(8),
  unit: z.string().trim().min(1).max(20),
  valueType: z.enum(TEST_VALUE_TYPES),
  better: z.enum(["higher", "lower"]),
  attempts: z.number().int().min(1).max(TEST_MAX_ATTEMPTS).default(1),
  pick: z.enum(TEST_PICKS).default("best"),
  min: bound.nullable().default(null),
  max: bound.nullable().default(null),
  decimals: z.number().int().min(0).max(3).default(0),
  group: z.enum(TEST_GROUPS),
}).strict().superRefine((v, ctx) => {
  if (v.min !== null && v.max !== null && v.min >= v.max) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Kleinster Wert muss unter dem größten liegen", path: ["max"] });
  if (v.valueType === "count" && v.decimals !== 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Anzahlen haben keine Nachkommastellen", path: ["decimals"] });
});
export type TestCreateInput = z.infer<typeof testCreateSchema>;

/** Test ändern: Anzeige, Ordnung, Versuche, Plausibilität, Nachkommastellen. Nie Einheit, Richtung oder Zählregel. */
export const testPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  short: z.string().trim().min(1).max(8).optional(),
  sort: z.number().int().min(0).max(100_000).optional(),
  archived: z.boolean().optional(),
  attempts: z.number().int().min(1).max(TEST_MAX_ATTEMPTS).optional(),
  min: bound.nullable().optional(),
  max: bound.nullable().optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  group: z.enum(TEST_GROUPS).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, "Nichts zu ändern");
export type TestPatchInput = z.infer<typeof testPatchSchema>;

/** Neuer Körpermaß-Wert mit Datum (Standard heute). */
export const bodyEntrySchema = z.object({
  kind: z.enum(["height", "weight"]),
  value: z.number().finite(),
  measuredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-TT").optional(),
}).strict().superRefine((v, ctx) => {
  const r = BODY_RANGE[v.kind];
  const label = BODY_DE[v.kind];
  if (v.value < r.min || v.value > r.max) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label.label} zwischen ${r.min} und ${r.max} ${label.unit}`, path: ["value"] });
  else if (!fitsDecimals(v.value, r.decimals)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.decimals ? `${label.label} mit höchstens ${r.decimals} Nachkommastelle` : `${label.label} als ganze Zahl`, path: ["value"] });
  const d = v.measuredOn ? new Date(`${v.measuredOn}T12:00:00Z`) : null;
  if (d && (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v.measuredOn)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Ungültiges Datum", path: ["measuredOn"] });
});
export type BodyEntryInput = z.infer<typeof bodyEntrySchema>;

/**
 * Welcher Versuch zählt (eine Quelle für API, Profil, Teamvergleich und CSV-Vorschau).
 * `values`: Werte der erfassten Versuche (fehlende weglassen). Ohne Wert: null.
 * `last` braucht die Reihenfolge: `values` muss nach Versuchsnummer sortiert sein.
 * Bei „besser ist“ = keine Richtung zählt für `best` der letzte Versuch.
 */
export function testResult(values: readonly number[], pick: TestPick, better: "higher" | "lower" | "none"): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => (better === "lower" ? a - b : b - a));
  const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  switch (pick) {
    case "last": return values[values.length - 1]!;
    case "avg": return mean(values);
    case "best": return better === "none" ? values[values.length - 1]! : sorted[0]!;
    case "avg_best2": return better === "none" ? mean(values.slice(-2)) : mean(sorted.slice(0, 2));
  }
}
