import { z } from "zod";
import { METRIC_KEY, RESERVED_METRIC_PREFIX, TEST_GROUPS, TEST_MAX_ATTEMPTS, TEST_PICKS, type TestPick } from "./metrics";
import { HEIGHT_RANGE, WEIGHT_RANGE } from "./schemas";

/**
 * M16 Leistungstests (Plan docs/M16-Plan.md). Tests und Körpermaße sind Einträge im gemeinsamen Wertekatalog
 * (Kategorie `test` bzw. `body`, Rechenart `recorded`); jeder Versuch ist eine Zeile in `measurements`.
 */

/** Vorlagenschlüssel der Körpermaße (template_key). */
export const BODY_KEYS = { height: "body_height", weight: "body_weight", sittingHeight: "body_sitting_height" } as const;
export type BodyKind = keyof typeof BODY_KEYS;
export const BODY_KINDS = Object.keys(BODY_KEYS) as BodyKind[];
export const BODY_DE: Record<BodyKind, { label: string; unit: string }> = {
  height: { label: "Größe", unit: "cm" },
  weight: { label: "Gewicht", unit: "kg" },
  sittingHeight: { label: "Sitzhöhe", unit: "cm" },
};
export const BODY_RANGE: Record<BodyKind, { min: number; max: number; decimals: number }> = {
  height: { ...HEIGHT_RANGE, decimals: 0 },
  weight: { ...WEIGHT_RANGE, decimals: 1 },
  // M21 Teil B: Sitzhöhe (Scheitel bis Sitzfläche), hilft im Wachstum; Grenzen grob wie bei der Größe.
  sittingHeight: { min: 40, max: 130, decimals: 0 },
};

/** M21 Teil B: BMI aus Größe (cm) und Gewicht (kg), eine Nachkommastelle. Nur Anzeige, wird nicht gespeichert. */
export function bodyBmi(heightCm: number | null | undefined, weightKg: number | null | undefined): number | null {
  if (!heightCm || !weightKg || heightCm <= 0) return null;
  return Math.round((weightKg / (heightCm / 100) ** 2) * 10) / 10;
}

export const TEST_PICK_DE: Record<TestPick, string> = {
  best: "bester Versuch", avg: "Mittel aller Versuche", last: "letzter Versuch", avg_best2: "Mittel der zwei besten",
};
export const TEST_GROUP_DE: Record<(typeof TEST_GROUPS)[number], string> = { ice: "Eis", athletic: "Athletik", endurance: "Ausdauer", strength: "Kraft", balance: "Gleichgewicht und Beweglichkeit", technique: "Technik" };
export const TEST_VALUE_TYPES = ["time", "number", "count"] as const;
export const TEST_VALUE_TYPE_DE: Record<(typeof TEST_VALUE_TYPES)[number], string> = { time: "Zeit", number: "Zahl", count: "Anzahl" };

/**
 * v0.9.0 Teil N: mittlere Geschwindigkeit in m/s aus Strecke und Zeit (z. B. 300-m-Pendellauf).
 * Beim Pendellauf über die volle Strecke gilt das als Schätzung der maximalen aeroben Geschwindigkeit.
 */
export function testSpeed(distanceM: number | null | undefined, seconds: number | null | undefined): number | null {
  if (!distanceM || !seconds || !(seconds > 0) || !Number.isFinite(seconds)) return null;
  return Math.round((distanceM / seconds) * 100) / 100;
}

/** Hat ein Wert höchstens `decimals` Nachkommastellen? (gegen Rundungsrauschen mit kleiner Toleranz) */
export function fitsDecimals(v: number, decimals: number): boolean {
  const f = 10 ** decimals;
  return Math.abs(Math.round(v * f) - v * f) < 1e-6;
}

const key = z.string().regex(METRIC_KEY, "Schlüssel: Kleinbuchstaben, Ziffern und _ (höchstens 40)")
  .refine((k) => !RESERVED_METRIC_PREFIX.test(k), "Schlüssel mit test_, body_, wellness_, load_ oder vital_ sind für Vorlagen reserviert");
const bound = z.number().finite().min(-1_000_000).max(1_000_000);

/** Altersklasse, für die ein Test gedacht ist (Jahrgangsalter von–bis). Beide leer = für jedes Alter. */
const TEST_AGE_PAIR = "Alter von und Alter bis gehören zusammen";
const TEST_AGE_ORDER = "Alter von muss kleiner oder gleich Alter bis sein";
const testAgeField = z.number().int().min(4).max(99).nullable();
type AgePair = { ageFrom?: number | null; ageTo?: number | null };
function checkAges(v: AgePair, ctx: z.RefinementCtx) {
  if ((v.ageFrom ?? null) === null !== ((v.ageTo ?? null) === null)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: TEST_AGE_PAIR, path: ["ageTo"] });
  else if (typeof v.ageFrom === "number" && typeof v.ageTo === "number" && v.ageFrom > v.ageTo) ctx.addIssue({ code: z.ZodIssueCode.custom, message: TEST_AGE_ORDER, path: ["ageTo"] });
}
/** Passt ein Test oder Testset zu einer Altersklasse? Ohne Altersangabe immer. */
export function fitsAgeClass(t: AgePair, c: { ageFrom: number; ageTo: number }): boolean {
  if (typeof t.ageFrom !== "number" || typeof t.ageTo !== "number") return true;
  return t.ageFrom <= c.ageTo && c.ageFrom <= t.ageTo;
}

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
  /** Vom Verband vorgegeben: nur eine Kennzeichnung zum Finden und Filtern, vom Verein gesetzt. */
  prescribed: z.boolean().default(false),
  ageFrom: testAgeField.default(null),
  ageTo: testAgeField.default(null),
}).strict().superRefine((v, ctx) => {
  checkAges(v, ctx);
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
  prescribed: z.boolean().optional(),
  ageFrom: testAgeField.optional(),
  ageTo: testAgeField.optional(),
}).strict().superRefine(checkAges).refine((v) => Object.keys(v).length > 0, "Nichts zu ändern");
export type TestPatchInput = z.infer<typeof testPatchSchema>;

/** Neuer Körpermaß-Wert mit Datum (Standard heute). */
export const bodyEntrySchema = z.object({
  kind: z.enum(["height", "weight", "sittingHeight"]),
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

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Datum als JJJJ-MM-TT", abort: true })
  .refine((d) => { const x = new Date(`${d}T12:00:00Z`); return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d; }, "Ungültiges Datum");
/** Höchstens so viele Tests je Testtag und Testset: dieselbe Grenze, sonst ließe sich ein großes Testset nie verwenden (QA 25.12.). */
export const TEST_SET_MAX = 40;
const metricKeys = z.array(z.string().regex(METRIC_KEY)).min(1, "Mindestens einen Test wählen").max(TEST_SET_MAX)
  .refine((ks) => new Set(ks).size === ks.length, "Test doppelt gewählt");

/** M16 Teil B: Testtag anlegen. Teilnehmer: Eingeladene des Termins, sonst Kader zum Datum (oder Teilgruppe). */
export const testDayCreateSchema = z.object({
  teamId: z.string().uuid(),
  heldOn: day,
  name: z.string().trim().min(1).max(80),
  subgroupId: z.string().uuid().nullable().default(null),
  eventId: z.string().uuid().nullable().default(null),
  metricKeys,
  // #382: genau eine Teilnehmerquelle. Die Teilgruppe eines Termins gilt über dessen Einladungen.
}).strict().refine((v) => !(v.subgroupId && v.eventId), "Entweder eine Teilgruppe oder ein Termin");
export type TestDayCreateInput = z.infer<typeof testDayCreateSchema>;

/** Testtag ändern. `closed`: abschließen (true) oder wieder öffnen (false). */
export const testDayPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  heldOn: day.optional(),
  metricKeys: metricKeys.optional(),
  closed: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, "Nichts zu ändern");
export type TestDayPatchInput = z.infer<typeof testDayPatchSchema>;

/** Ein Versuch. `baseRevision`: Stand, den das Gerät kannte (fehlt beim ersten Eintrag). */
export const testAttemptSchema = z.object({
  value: z.number().finite().min(-1_000_000).max(1_000_000),
  /** Stand, den die Person gesehen hat; `0`: Das Feld war leer, ein vorhandener Wert ist dann ein Konflikt (#431). */
  baseRevision: z.number().int().min(0).optional(),
  /** Datum des Testtags bei der Eingabe: Ein wartender Wert landet so nicht still auf einem verschobenen Tag (#382). */
  heldOn: day.optional(),
}).strict();
export type TestAttemptInput = z.infer<typeof testAttemptSchema>;

/** CSV-Upload am Testtag: erst Vorschau (ohne `hash`), dann Übernehmen mit dem Hash der Vorschau. */
export const testImportSchema = z.object({
  csv: z.string().max(1024 * 1024 + 1024),
  overwrite: z.boolean().default(false),
  hash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** Datum des Testtags, das die Person beim Übernehmen sieht (#382). */
  heldOn: day.optional(),
}).strict();
export type TestImportInput = z.infer<typeof testImportSchema>;

/** Passt ein Wert zu den Einstellungen eines Tests? Gibt eine Meldung zurück oder null. */
export function testValueProblem(v: number, t: { valueType: string; min?: number | null; max?: number | null; decimals?: number | null; unit?: string | null }): string | null {
  const unit = t.unit ? ` ${t.unit}` : "";
  if (t.min !== undefined && t.min !== null && v < t.min) return `Wert unter ${t.min}${unit} (Tippfehler?)`;
  if (t.max !== undefined && t.max !== null && v > t.max) return `Wert über ${t.max}${unit} (Tippfehler?)`;
  const dec = t.valueType === "count" ? 0 : (t.decimals ?? 0);
  if (!fitsDecimals(v, dec)) return dec === 0 ? "Bitte als ganze Zahl" : `Höchstens ${dec} Nachkommastellen`;
  if (t.valueType === "count" && v < 0) return "Anzahl kann nicht negativ sein";
  return null;
}

// ---------- Teil C: Sichtbarkeit (D1) und Richtwerte (D2) ----------

/** D1: Was Spieler und Eltern im Team sehen. Standard „own“: nur eigene Werte bzw. die der Kinder. Körpermaße anderer nie. */
export const TEST_VISIBILITIES = ["own", "team"] as const;
export type TestVisibility = (typeof TEST_VISIBILITIES)[number];
export const testSettingsSchema = z.object({ playerVisibility: z.enum(TEST_VISIBILITIES) }).strict();
export type TestSettingsInput = z.infer<typeof testSettingsSchema>;

/**
 * D2 (M16) und M21 Teil A: Richtwert eines Tests für eine Altersspanne, vom Verein eingetragen (keine mitgelieferten Normwerte, M21 D4).
 * `value` ist der Zielwert, `minValue` optional der Mindestwert (auf der schlechteren Seite des Ziels). Optional nur für eine Position
 * (Feldspieler oder Torhüter) oder einen Bereich (z. B. Damen, M21 D1). Das Alter zählt nach der Vereinseinstellung `test_age_basis`.
 */
export const TARGET_AGE = { min: 4, max: 99 } as const;
export const TARGET_POSITIONS = ["all", "skater", "goalie"] as const;
export type TargetPosition = (typeof TARGET_POSITIONS)[number];
export const metricTargetSchema = z.object({
  ageFrom: z.number().int().min(TARGET_AGE.min).max(TARGET_AGE.max),
  ageTo: z.number().int().min(TARGET_AGE.min).max(TARGET_AGE.max),
  value: z.number().finite().min(-1_000_000).max(1_000_000),
  minValue: z.number().finite().min(-1_000_000).max(1_000_000).nullable().default(null),
  position: z.enum(TARGET_POSITIONS).default("all"),
  areaId: z.string().uuid().nullable().default(null),
  label: z.string().trim().min(1).max(40).nullable().default(null),
}).strict().refine((t) => t.ageFrom <= t.ageTo, "Alter von muss kleiner oder gleich Alter bis sein");
export type MetricTarget = z.infer<typeof metricTargetSchema>;
/** Gespeicherter Richtwert, wie API und Auswertung ihn nutzen. */
export interface TargetRow { ageFrom: number; ageTo: number; value: number; minValue: number | null; position: TargetPosition; areaId: string | null; label: string | null }

/**
 * Alle Richtwerte eines Tests auf einmal (ersetzt die bisherigen). Altersspannen dürfen sich innerhalb derselben Position und desselben
 * Bereichs nicht überschneiden.
 */
export const metricTargetsSchema = z.object({ targets: z.array(metricTargetSchema).max(120) }).strict()
  .refine((v) => targetOverlap(v.targets) === null, "Altersspannen überschneiden sich");

/** Liegt der Mindestwert auf der schlechteren Seite des Ziels? (sonst ergibt die Einstufung keinen Sinn) */
export function minValueProblem(t: { value: number; minValue?: number | null }, better: "higher" | "lower" | "none"): boolean {
  if (t.minValue === null || t.minValue === undefined || better === "none") return false;
  return better === "higher" ? t.minValue > t.value : t.minValue < t.value;
}

/** Erstes Paar sich überschneidender Altersspannen (Indizes) oder null. Nur innerhalb derselben Position und desselben Bereichs. */
export function targetOverlap(targets: readonly { ageFrom: number; ageTo: number; position?: string; areaId?: string | null }[]): [number, number] | null {
  const scope = (t: { position?: string; areaId?: string | null }) => `${t.position ?? "all"}|${t.areaId ?? ""}`;
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      if (scope(targets[i]!) !== scope(targets[j]!)) continue;
      if (targets[i]!.ageFrom <= targets[j]!.ageTo && targets[j]!.ageFrom <= targets[i]!.ageTo) return [i, j];
    }
  }
  return null;
}

/** Position eines Spielers für die Richtwerte (Profilfeld; ohne Angabe Feldspieler). */
export const targetPositionOf = (position: string | null | undefined): Exclude<TargetPosition, "all"> => (position === "goalie" ? "goalie" : "skater");

/**
 * Richtwert für ein Alter (oder null). Mit `ctx` gewinnt der genaueste Treffer: Bereich und Position, dann Bereich, dann Position,
 * dann allgemein. Ohne `ctx` zählen nur allgemeine Richtwerte (wie in M16).
 */
export function targetFor<T extends { ageFrom: number; ageTo: number; position?: string; areaId?: string | null }>(
  targets: readonly T[], age: number | null, ctx?: { position?: "skater" | "goalie" | null; areaId?: string | null },
): T | null {
  if (age === null) return null;
  const inAge = targets.filter((t) => age >= t.ageFrom && age <= t.ageTo);
  const pos = (t: T) => t.position ?? "all";
  const fits = (t: T) => (pos(t) === "all" || pos(t) === ctx?.position) && (!t.areaId || t.areaId === ctx?.areaId);
  const rank = (t: T) => (t.areaId ? 2 : 0) + (pos(t) !== "all" ? 1 : 0);
  return inAge.filter(fits).sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

/**
 * Einstufung nach „besser ist“: `reached` (Ziel erreicht), `on_track` (Mindestwert erreicht, Ziel noch nicht), `missed` (darunter;
 * ohne Mindestwert alles unter dem Ziel). Ohne Richtung kein Urteil.
 */
export type TargetVerdict = "reached" | "on_track" | "missed";
export function targetVerdict(value: number, target: number, better: "higher" | "lower" | "none", minValue?: number | null): TargetVerdict | null {
  if (better === "none") return null;
  const atLeast = (v: number, x: number) => (better === "higher" ? v >= x - 1e-9 : v <= x + 1e-9);
  if (atLeast(value, target)) return "reached";
  if (minValue !== null && minValue !== undefined && atLeast(value, minValue)) return "on_track";
  return "missed";
}

/** Abstand zum Ziel in Prozent des Ziels, positiv = besser als das Ziel (nach „besser ist“). Null bei Ziel 0 oder ohne Richtung. */
export function targetGapPct(value: number, target: number, better: "higher" | "lower" | "none"): number | null {
  if (better === "none" || Math.abs(target) < 1e-9) return null;
  const raw = ((value - target) / Math.abs(target)) * 100;
  return Math.round((better === "higher" ? raw : -raw) * 10) / 10;
}

/**
 * M21 Teil A (D2): Welches Alter für Richtwerte zählt. `class`: Jahrgang, also das Alter, das der Spieler im Kalenderjahr des
 * Saisonbeginns erreicht (alle eines Jahrgangs landen in derselben Altersklasse). `day`: Alter am Testtag (Verhalten aus M16).
 */
export const TEST_AGE_BASES = ["class", "day"] as const;
export type TestAgeBasis = (typeof TEST_AGE_BASES)[number];
export function testAge(birthDate: string, heldOn: string, basis: TestAgeBasis, seasonStart: string | null): number {
  const birth = new Date(`${birthDate}T12:00:00Z`);
  if (basis === "class") {
    const year = Number((seasonStart ?? heldOn).slice(0, 4));
    return year - birth.getUTCFullYear();
  }
  const on = new Date(`${heldOn}T12:00:00Z`);
  let age = on.getUTCFullYear() - birth.getUTCFullYear();
  if (on.getUTCMonth() < birth.getUTCMonth() || (on.getUTCMonth() === birth.getUTCMonth() && on.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

/**
 * #321: Angaben eines festgehaltenen Maßstabs, die sich einzeln berichtigen lassen. Nur das Gewählte kommt von heute: Wer eine falsche
 * Position berichtigt, führt damit keine neueren Richtwerte rückwirkend ein.
 */
export const RATING_PARTS = ["targets", "age", "position", "area"] as const;
export type RatingPart = (typeof RATING_PARTS)[number];
const ratingParts = z.array(z.enum(RATING_PARTS)).min(1).max(RATING_PARTS.length).refine((v) => new Set(v).size === v.length, "Jede Angabe nur einmal");
export const ratingPreviewSchema = z.object({ parts: ratingParts }).strict();
export const ratingCorrectionSchema = z.object({
  parts: ratingParts, playerIds: z.array(z.uuid()).min(1).max(200), reason: z.string().trim().min(3).max(300), hash: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

/**
 * Nach welchem Maßstab ein Wert bewertet ist: `recorded` festgehalten beim Abschließen, `provisional` Testtag noch offen (heutiger
 * Maßstab), `unknown` abgeschlossen, bevor Maßstäbe festgehalten wurden.
 */
export type RatingState = "recorded" | "provisional" | "unknown";

/** Altersklassen des Vereins für das Richtwert-Raster (Name, Jahrgangsalter von–bis). Standard nach üblicher Einteilung im Nachwuchs. */
export const ageClassSchema = z.object({
  name: z.string().trim().min(1).max(20),
  ageFrom: z.number().int().min(TARGET_AGE.min).max(TARGET_AGE.max),
  ageTo: z.number().int().min(TARGET_AGE.min).max(TARGET_AGE.max),
}).strict().refine((c) => c.ageFrom <= c.ageTo, "Alter von muss kleiner oder gleich Alter bis sein");
export type AgeClass = z.infer<typeof ageClassSchema>;
export const DEFAULT_AGE_CLASSES: readonly AgeClass[] = [
  { name: "U9", ageFrom: 4, ageTo: 8 }, { name: "U11", ageFrom: 9, ageTo: 10 }, { name: "U13", ageFrom: 11, ageTo: 12 },
  { name: "U15", ageFrom: 13, ageTo: 14 }, { name: "U17", ageFrom: 15, ageTo: 16 }, { name: "U20", ageFrom: 17, ageTo: 19 },
  { name: "Erwachsene", ageFrom: 20, ageTo: 99 },
];
/** Vereinseinstellungen der Leistungsdiagnostik. `ageClasses: null` = Standardraster. */
export const testClubSettingsSchema = z.object({
  ageBasis: z.enum(TEST_AGE_BASES),
  ageClasses: z.array(ageClassSchema).min(1).max(15).nullable(),
}).strict().refine((v) => !v.ageClasses || targetOverlap(v.ageClasses) === null, "Altersklassen überschneiden sich")
  .refine((v) => !v.ageClasses || new Set(v.ageClasses.map((c) => c.name.toLowerCase())).size === v.ageClasses.length, "Name einer Altersklasse doppelt");
export type TestClubSettings = z.infer<typeof testClubSettingsSchema>;

/** Veränderung zum vorherigen Wert mit Richtung nach „besser ist“ (für Pfeil und Farbe). */
export function testChange(latest: number | null, previous: number | null, better: "higher" | "lower" | "none"): { diff: number; trend: "better" | "worse" | "same" | "neutral" } | null {
  if (latest === null || previous === null) return null;
  const diff = latest - previous;
  if (Math.abs(diff) < 1e-9) return { diff: 0, trend: "same" };
  if (better === "none") return { diff, trend: "neutral" };
  return { diff, trend: (better === "higher") === diff > 0 ? "better" : "worse" };
}

/**
 * Nachkommastellen für ein gerechnetes Ergebnis (Mittel mehrerer Versuche) oder eine Veränderung (#359): die der Eingabe, wenn sie den
 * Wert genau zeigen, sonst bis zu `extra` mehr. Ein Wert ungleich 0 bekommt immer so viele Stellen, dass er nicht als 0 erscheint.
 */
export function resultDecimals(value: number, decimals: number, extra = 2): number {
  const rounded = (d: number) => Math.round(Math.abs(value) * 10 ** d) / 10 ** d;
  let d = decimals;
  while (d < decimals + extra && Math.abs(rounded(d) - Math.abs(value)) >= 1e-9) d++;
  while (d < decimals + 6 && Math.abs(value) >= 1e-9 && rounded(d) === 0) d++;
  return d;
}

/**
 * M21 Teil B (docs/M21-Plan.md, 4.6): Testprogramme je Altersklasse. Mitgelieferte Vorschläge mit neutralen Namen, im Verein änderbar.
 * Kraft mit Zusatzgewicht erst ab U17, Kreuzheben erst ab 17 Jahren. Programme enthalten nur Tests, keine Personendaten.
 */
export interface TestProgramTemplate { templateKey: string; name: string; ageFrom: number; ageTo: number; keys: readonly string[] }
const KIDS = ["test_sprint_30", "test_broad_jump", "test_plank", "test_sprint_ice_fwd", "test_tech_transition", "test_tech_edges", "test_tech_puck"];
const U13 = [...KIDS, "test_shuttle_300_off", "test_pullups", "test_pushups_cadence"];
const U15 = [...U13, "test_jump_cmj", "test_hop_single", "test_balance_y", "test_shuttle_300_ice", "test_tech_skater"];
const U17 = [...U15, "test_squat_3rm", "test_bench_3rm", "test_intermittent_run"];
const ADULT = [...U17, "test_deadlift_3rm", "test_jump_sj", "test_core_chain", "test_ankle_wall"];
export const TEST_PROGRAM_TEMPLATE: readonly TestProgramTemplate[] = [
  { templateKey: "program_kids", name: "Grundlagen Kinder", ageFrom: 4, ageTo: 10, keys: KIDS },
  { templateKey: "program_u13", name: "Grundlagen U13", ageFrom: 11, ageTo: 12, keys: U13 },
  { templateKey: "program_u15", name: "Aufbau U15", ageFrom: 13, ageTo: 14, keys: U15 },
  { templateKey: "program_u17", name: "Aufbau U17", ageFrom: 15, ageTo: 16, keys: U17 },
  { templateKey: "program_adult", name: "Leistung ab U20", ageFrom: 17, ageTo: 99, keys: ADULT },
];

const programShape = {
  name: z.string().trim().min(1).max(80),
  ageFrom: z.number().int().min(3).max(99),
  ageTo: z.number().int().min(3).max(99),
  keys: z.array(z.string().min(1).max(64)).min(1, "Mindestens einen Test wählen").max(TEST_SET_MAX),
  prescribed: z.boolean().default(false),
};
export const testProgramSchema = z.object(programShape).strict().refine((v) => v.ageFrom <= v.ageTo, { message: TEST_AGE_ORDER, path: ["ageTo"] });
export type TestProgramInput = z.infer<typeof testProgramSchema>;

/** Welches Programm passt zu den Altern im Team? Das mit den meisten Spielern im Altersbereich, bei Gleichstand das engere, dann das vom Verband. */
export function suggestProgram<T extends { id: string; ageFrom: number; ageTo: number; prescribed?: boolean }>(programs: readonly T[], ages: readonly number[]): T | null {
  let best: T | null = null, bestN = 0;
  for (const p of programs) {
    const n = ages.filter((a) => a >= p.ageFrom && a <= p.ageTo).length;
    const width = (x: T) => x.ageTo - x.ageFrom;
    const tie = n === bestN && n > 0 && best !== null
      && (width(p) < width(best) || (width(p) === width(best) && !!p.prescribed && !best.prescribed));
    if (n > bestN || tie) { best = p; bestN = n; }
  }
  return best;
}

/**
 * Testpaket (docs/Testpakete.md): Tests, Testsets und Richtwerte aus einer Datei, z. B. Vorgaben eines Verbands. OpenHockey liefert
 * selbst keine Verbandswerte mit; der Verein lädt die Datei hoch, sieht eine Vorschau und übernimmt sie. Keine Personendaten.
 */
export const TEST_PACKAGE_FORMAT = "openhockey-testpaket";
/** Kennzeichnung eines vorhandenen Tests (z. B. aus der Vorlage), ohne neue Definition. */
const packageMarkSchema = z.object({
  key: z.string().regex(METRIC_KEY), existing: z.literal(true), prescribed: z.boolean().default(true),
  ageFrom: testAgeField.default(null), ageTo: testAgeField.default(null),
}).strict().superRefine(checkAges);
const packageTargetSchema = z.object({
  test: z.string().regex(METRIC_KEY),
  /** `women`: gilt nur für den Bereich, den der Verein beim Übernehmen dafür wählt (es gibt kein Geschlechtsfeld im Profil). */
  variant: z.enum(["general", "women"]).default("general"),
  ageFrom: z.number().int().min(TARGET_AGE.min).max(TARGET_AGE.max),
  ageTo: z.number().int().min(TARGET_AGE.min).max(TARGET_AGE.max),
  value: bound,
  minValue: bound.nullable().default(null),
  position: z.enum(TARGET_POSITIONS).default("all"),
}).strict().refine((t) => t.ageFrom <= t.ageTo, TEST_AGE_ORDER);
export type PackageTarget = z.infer<typeof packageTargetSchema>;
export const testPackageSchema = z.object({
  format: z.literal(TEST_PACKAGE_FORMAT),
  version: z.literal(1),
  name: z.string().trim().min(1).max(80),
  source: z.string().trim().max(300).default(""),
  tests: z.array(z.union([packageMarkSchema, testCreateSchema])).max(60).default([]),
  programs: z.array(z.object({ ...programShape, key: z.string().regex(METRIC_KEY) }).strict().refine((g) => g.ageFrom <= g.ageTo, { message: TEST_AGE_ORDER, path: ["ageTo"] })).max(30).default([]),
  targets: z.array(packageTargetSchema).max(2000).default([]),
}).strict().superRefine((v, ctx) => {
  const twice = (xs: string[]) => xs.find((x, i) => xs.indexOf(x) !== i);
  const t = twice(v.tests.map((x) => x.key));
  if (t) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Test doppelt im Paket: ${t}`, path: ["tests"] });
  const p = twice(v.programs.map((x) => x.key));
  if (p) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Testset doppelt im Paket: ${p}`, path: ["programs"] });
  for (const k of new Set(v.targets.map((x) => x.test))) {
    const rows = v.targets.filter((x) => x.test === k).map((x) => ({ ...x, areaId: x.variant }));
    if (targetOverlap(rows)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Altersspannen überschneiden sich: ${k}`, path: ["targets"] });
  }
});
export type TestPackage = z.infer<typeof testPackageSchema>;
/** `apply: false` = nur Vorschau. `womenAreaId`: Bereich für die Werte `women`; ohne Auswahl bleiben sie weg. */
export const testPackageImportSchema = z.object({
  package: testPackageSchema, womenAreaId: z.string().uuid().nullable().default(null), apply: z.boolean().default(false),
}).strict();
export interface TestPackageResult {
  name: string; source: string; applied: boolean;
  /** Namen: neu angelegt, vorhanden und gekennzeichnet, vorher ausgeblendet und wieder sichtbar. */
  newTests: string[]; markedTests: string[]; shownTests: string[];
  newPrograms: string[]; replacedPrograms: string[];
  targets: number;
  /** Tests, deren vorhandene Richtwerte ersetzt werden. */
  replacedTargets: string[];
  /** Werte für Frauen und Mädchen: im Paket vorhanden, ohne gewählten Bereich ausgelassen. */
  womenTargets: number; womenSkipped: boolean;
}
