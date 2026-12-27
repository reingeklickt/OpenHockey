import { z } from "zod";
import type { MetricTemplateEntry } from "./metrics";

/**
 * M21 Teil B (docs/M21-Plan.md, 4.4): Körper- und Vitalwerte als eigenes Modul `vital`, Kategorie `vital` im Wertekatalog.
 * Körperfett, Muskelmasse, Puls und Blutdruck lassen auf den Gesundheitszustand schließen (Art. 9 DSGVO): speichern nur mit
 * Einwilligung je Spieler (`consents.purpose = 'vital'`, Eltern für Minderjährige), erst ab 14 Jahren am Messtag (Nico 21.12., D3),
 * Widerruf löscht alle Vitalwerte. Sehen nur der Spieler, seine Eltern und der Trainerstab mit `test:manage`; jeder Lesezugriff
 * im Protokoll. Größe, Sitzhöhe und Gewicht bleiben Körpermaße (`body`) mit dem Vereinsschalter aus M16.
 */
export const VITAL_MIN_AGE = 14;
/** Aufbewahrung nach der Messung: zwei Jahre, damit sich zwei Saisons vergleichen lassen; danach löscht der nächtliche Lauf. */
export const VITAL_RETENTION_DAYS = 730;
/** Protokoll der Lesezugriffe auf Vitalwerte: 12 Monate nach dem Zugriff. */
export const VITAL_LOG_RETENTION_DAYS = 365;
/** #325: Protokoll der Lesezugriffe auf Wellness, Belastung und Fitnessdaten, gerechnet ab dem letzten Zugriff des Tages. */
export const SENSITIVE_LOG_RETENTION_DAYS = 365;

type Row = [key: string, name: string, short: string, unit: string, better: "higher" | "lower" | "none", min: number, max: number, decimals: number];
// Kein Wert trägt „besser“: Auch ein niedriger Ruhepuls ist nicht pauschal gut (#281, docs/Belastung.md).
const rows: Row[] = [
  ["vital_body_fat", "Körperfettanteil", "KF", "%", "none", 2, 60, 1],
  ["vital_muscle_mass", "Muskelmasse", "MM", "kg", "none", 5, 100, 1],
  ["vital_resting_hr", "Ruhepuls", "RP", "1/min", "none", 25, 150, 0],
  ["vital_bp_sys", "Blutdruck oberer Wert", "RRs", "mmHg", "none", 60, 250, 0],
  ["vital_bp_dia", "Blutdruck unterer Wert", "RRd", "mmHg", "none", 30, 150, 0],
  ["vital_max_hr", "Höchster Puls im Ausdauertest", "HFmax", "1/min", "none", 100, 240, 0],
];
export const VITAL_KEYS = rows.map((r) => r[0]);
export type VitalKey = (typeof VITAL_KEYS)[number];
export const VITAL_RANGE: Readonly<Record<string, { min: number; max: number; decimals: number; unit: string }>> =
  Object.fromEntries(rows.map(([k, , , unit, , min, max, decimals]) => [k, { min, max, decimals, unit }]));

export const VITAL_TEMPLATE: readonly MetricTemplateEntry[] = rows.map(([key, name, short, unit, better, min, max, decimals]) => ({
  key, name, short, unit, valueType: "number", better, category: "vital", origin: "recorded", scope: "player", positions: [],
  definition: { kind: "recorded", agg: "last", min, max, decimals },
}));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Datum als JJJJ-MM-TT", abort: true })
  .refine((d) => { const x = new Date(`${d}T12:00:00Z`); return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d; }, "Ungültiges Datum");

/** Eine Messung mit einem oder mehreren Werten am selben Tag (z. B. Blutdruck oben und unten zusammen). */
export const vitalEntrySchema = z.object({
  measuredOn: day.optional(),
  values: z.record(z.string(), z.number().finite()).refine((v) => Object.keys(v).length > 0, "Mindestens einen Wert eintragen"),
}).strict().superRefine((v, ctx) => {
  for (const [k, x] of Object.entries(v.values)) {
    const r = VITAL_RANGE[k];
    if (!r) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Unbekannter Wert", path: ["values", k] }); continue; }
    if (x < r.min || x > r.max) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Wert zwischen ${r.min} und ${r.max} ${r.unit}`, path: ["values", k] });
    const f = 10 ** r.decimals;
    if (Math.abs(Math.round(x * f) - x * f) > 1e-6) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.decimals ? `Höchstens ${r.decimals} Nachkommastelle` : "Bitte als ganze Zahl", path: ["values", k] });
  }
  const sys = v.values.vital_bp_sys, dia = v.values.vital_bp_dia;
  if ((sys === undefined) !== (dia === undefined)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Blutdruck mit oberem und unterem Wert eintragen", path: ["values"] });
  else if (sys !== undefined && dia !== undefined && dia >= sys) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Der untere Blutdruckwert muss unter dem oberen liegen", path: ["values"] });
});
export type VitalEntryInput = z.infer<typeof vitalEntrySchema>;
