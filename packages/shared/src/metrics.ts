import { z } from "zod";

/**
 * M15 Teil B: Wertekatalog als Daten (Plan docs/M15-Plan.md, „Werte als Daten“). Keine Formelsprache: Jede Definition ist eine
 * von wenigen festen Arten mit festen Feldern. Der Rechenkern (Teil C) liest nur diese Arten. Eine Quelle für API und Oberfläche.
 */

export const GAME_EVENT_TYPES = ["goal", "shot", "faceoff", "penalty", "block", "goalie_change", "tally"] as const;
export type GameEventType = (typeof GAME_EVENT_TYPES)[number];
export const GAME_EVENT_ROLES = [
  "scorer", "assist1", "assist2", "shooter", "faceoff_win", "faceoff_loss", "penalized", "blocker", "goalie_in", "goalie_out", "on_ice", "goalie_on_ice", "actor",
] as const;
export type GameEventRole = (typeof GAME_EVENT_ROLES)[number];
export const STRENGTHS = ["even", "pp", "sh"] as const;
export const SHOT_KINDS = ["regular", "penalty_shot", "shootout"] as const;
export const SHOT_RESULTS = ["goal", "saved", "missed", "blocked"] as const;
export const PENALTY_KINDS = ["minor", "double_minor", "major", "misconduct", "game_misconduct", "match"] as const;
export type PenaltyKind = (typeof PENALTY_KINDS)[number];

export const METRIC_VALUE_TYPES = ["count", "number", "time", "percent", "scale", "bool"] as const;
export const METRIC_BETTER = ["higher", "lower", "none"] as const;
export const METRIC_CATEGORIES = ["game", "test", "body", "wellness", "load", "vital"] as const;
/** Gesundheitsdaten (v0.9.0): nur über Wellness-Check-in und Belastungsabfrage mit Einwilligung, nie über einen eigenen Fragebogen. */
export const SENSITIVE_METRIC_CATEGORIES: readonly string[] = ["wellness", "load", "vital"];
export const METRIC_ORIGINS = ["event", "computed", "recorded", "adapter"] as const;
export const METRIC_SCOPES = ["player", "goalie", "team"] as const;
export const POSITIONS = ["goalie", "defense", "forward"] as const;

export const METRIC_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** M16: Präfixe der mitgelieferten Vorlagen für Tests und Körpermaße. Eigene Werte dürfen sie nicht nutzen (sonst Kollision beim Einspielen). */
export const RESERVED_METRIC_PREFIX = /^(test|body|wellness|load|vital)_/;
const key = z.string().regex(METRIC_KEY, "Schlüssel: Kleinbuchstaben, Ziffern und _ (höchstens 40)");
const ownKey = key.refine((k) => !RESERVED_METRIC_PREFIX.test(k), "Schlüssel mit test_, body_, wellness_, load_ oder vital_ sind für Vorlagen reserviert");
const nonEmpty = <T extends readonly [string, ...string[]]>(vals: T) => z.array(z.enum(vals)).min(1).max(vals.length);

/** Zählt Ereignisse (oder summiert Strafminuten), gefiltert nach Typ, Rolle, Seite und Umständen. */
const eventCount = z.object({
  kind: z.literal("event_count"),
  type: z.enum(GAME_EVENT_TYPES),
  /** Mit Rolle: je Spieler mit dieser Rolle. Ohne: Ereignisse fürs Team. */
  role: nonEmpty(GAME_EVENT_ROLES).optional(),
  side: z.enum(["for", "against"]).optional(),
  strength: nonEmpty(STRENGTHS).optional(),
  shotKind: nonEmpty(SHOT_KINDS).optional(),
  shotResult: nonEmpty(SHOT_RESULTS).optional(),
  emptyNet: z.boolean().optional(),
  penaltyKind: nonEmpty(PENALTY_KINDS).optional(),
  coincidental: z.boolean().optional(),
  /** Bei `tally`: Schlüssel des vereinseigenen Knopfs. */
  tallyKey: key.optional(),
  sum: z.literal("penalty_minutes").optional(),
}).strict();

/** Plus/Minus nach der üblichen Regel (eingebaut, siehe Plan). */
const plusMinus = z.object({ kind: z.literal("plus_minus") }).strict();

/** Spiele aus Aufstellung oder Torhütereinsatz, optional nur Siege, Niederlagen usw. */
const games = z.object({
  kind: z.literal("games"),
  from: z.enum(["lineup", "goalie", "goalie_start", "team"]),
  filter: z.enum(["win", "tie", "loss", "otl", "shutout"]).optional(),
}).strict();

/** Rechnet mit anderen Werten desselben Vereins (nur Schlüssel, keine Ausdrücke). */
const combine = z.object({
  kind: z.literal("combine"),
  /** `inv_ratio` = 1 − a ÷ b (z. B. Unterzahlquote). */
  op: z.enum(["sum", "diff", "ratio", "inv_ratio", "per60"]),
  terms: z.array(key).min(1).max(5),
  scale: z.number().positive().max(1000).optional(),
}).strict().superRefine((d, ctx) => {
  if ((d.op === "ratio" || d.op === "inv_ratio" || d.op === "diff") && d.terms.length !== 2) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Verhältnis und Differenz brauchen genau zwei Werte", path: ["terms"] });
  if (d.op === "per60" && d.terms.length !== 2) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "„je 60 Minuten“ braucht Wert und Minuten", path: ["terms"] });
});

/** M16: welcher Versuch eines Tests zählt. `avg_best2` = Mittel der zwei besten. */
export const TEST_PICKS = ["best", "avg", "last", "avg_best2"] as const;
export type TestPick = (typeof TEST_PICKS)[number];
/** M16: Untergruppen der Kategorie Test (Anzeige). Körpermaße sind eine eigene Kategorie (`body`). */
export const TEST_GROUPS = ["ice", "athletic", "endurance", "strength", "balance", "technique"] as const;
export type TestGroup = (typeof TEST_GROUPS)[number];
export const TEST_MAX_ATTEMPTS = 10;

/**
 * Von Hand oder vom Gerät erfasst (Tabelle measurements), je Spiel verdichtet.
 * M16: Tests und Körpermaße nutzen dieselbe Art mit Zusatzfeldern (Versuche, welcher zählt, Plausibilität, Nachkommastellen).
 */
const recorded = z.object({
  kind: z.literal("recorded"),
  agg: z.enum(["sum", "avg", "last"]),
  attempts: z.number().int().min(1).max(TEST_MAX_ATTEMPTS).optional(),
  pick: z.enum(TEST_PICKS).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  group: z.enum(TEST_GROUPS).optional(),
  /** v0.9.0 Teil N: Laufstrecke in m bei Zeittests; daraus zeigt die App die mittlere Geschwindigkeit (m/s). */
  distance: z.number().int().min(1).max(10_000).optional(),
}).strict().refine((d) => d.min === undefined || d.max === undefined || d.min < d.max, { message: "Kleinster Wert muss unter dem größten liegen", path: ["max"] });

/**
 * Eingebaute Werte, die sich nicht als einfache Zählung schreiben lassen (Torhüterminuten aus Wechseln und Drittellänge,
 * Siegtore aus Endstand und Reihenfolge). Feste Liste, der Rechenkern kennt jeden Namen.
 */
const builtin = z.object({ kind: z.literal("builtin"), name: z.enum(["goalie_minutes", "game_winning_goals"]) }).strict();

export const metricDefinitionSchema = z.union([eventCount, plusMinus, games, combine, recorded, builtin]);
export type MetricDefinition = z.infer<typeof metricDefinitionSchema>;

export interface MetricTemplateEntry {
  key: string;
  name: string;
  short: string;
  unit?: string;
  valueType: (typeof METRIC_VALUE_TYPES)[number];
  better: (typeof METRIC_BETTER)[number];
  category: (typeof METRIC_CATEGORIES)[number];
  origin: (typeof METRIC_ORIGINS)[number];
  scope: (typeof METRIC_SCOPES)[number];
  positions: (typeof POSITIONS)[number][];
  definition: MetricDefinition;
}

/**
 * Prüft einen ganzen Katalog: `combine` zeigt nur auf vorhandene Schlüssel, keine Zyklen, Tiefe höchstens 3.
 * Gibt die erste Meldung zurück oder null. Archivierte Einträge zählen mit (sie rechnen weiter).
 */
export function catalogProblem(entries: readonly { key: string; definition: MetricDefinition }[]): string | null {
  const byKey = new Map(entries.map((e) => [e.key, e.definition]));
  if (byKey.size !== entries.length) return "Jeder Schlüssel nur einmal";
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const visit = (k: string): number | string => {
    const known = depth.get(k);
    if (known !== undefined) return known;
    if (visiting.has(k)) return `Kreis über „${k}“`;
    const d = byKey.get(k);
    if (!d) return `Unbekannter Wert „${k}“`;
    if (d.kind !== "combine") { depth.set(k, 0); return 0; }
    visiting.add(k);
    let max = 0;
    for (const t of d.terms) {
      const r = visit(t);
      if (typeof r === "string") return r;
      max = Math.max(max, r + 1);
    }
    visiting.delete(k);
    if (max > 3) return `„${k}“ ist zu tief verschachtelt (höchstens 3 Stufen)`;
    depth.set(k, max);
    return max;
  };
  for (const e of entries) {
    const r = visit(e.key);
    if (typeof r === "string") return r;
  }
  return null;
}

/** Eigener Wert anlegen (Teil C pflegt den Katalog; die API prüft dasselbe Schema). */
export const metricCreateSchema = z.object({
  key: ownKey,
  name: z.string().trim().min(1).max(80),
  short: z.string().trim().min(1).max(8),
  unit: z.string().trim().min(1).max(20).nullable().default(null),
  valueType: z.enum(METRIC_VALUE_TYPES),
  better: z.enum(METRIC_BETTER).default("higher"),
  scope: z.enum(METRIC_SCOPES).default("player"),
  positions: z.array(z.enum(POSITIONS)).max(3).default([]),
  definition: metricDefinitionSchema,
}).strict();

/**
 * M15 Teil C: Eintrag ändern. Nur Anzeige und Ordnung, nie die Rechenregel: Standardwerte bleiben Standard,
 * eigene Werte behalten ihre Definition, damit alte Zahlen nicht still etwas anderes bedeuten (neuer Wert statt Umbau).
 */
export const metricPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  short: z.string().trim().min(1).max(8).optional(),
  positions: z.array(z.enum(POSITIONS)).max(3).optional(),
  sort: z.number().int().min(0).max(100_000).optional(),
  archived: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, "Nichts zu ändern");

/** Woher ein Wert kommt (für die Anzeige im Katalog), abgeleitet aus der Rechenart. */
export function originOf(d: MetricDefinition): (typeof METRIC_ORIGINS)[number] {
  if (d.kind === "event_count" || d.kind === "plus_minus" || d.kind === "games") return "event";
  if (d.kind === "recorded") return "recorded";
  return "computed";
}
