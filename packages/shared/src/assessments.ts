import { z } from "zod";
import { daySchema } from "./schemas";

/**
 * Modul `assessments` (Standard aus): Einschätzung eines Spielers durch den Trainerstab zu einem Tag. Punkte zu Kriterien, die der
 * Verein selbst festlegt (Name, Hinweis, Skala), dazu Stärken, nächste Ziele und eine Notiz nur für den Trainerstab.
 * Kein Gesamtwert und keine Rangliste: Punkte dienen dem Gespräch mit dem Spieler, nicht dem Vergleich im Team.
 */
export const ASSESSMENT_SCALE = { min: 3, max: 10, default: 5 } as const;
export const ASSESSMENT_MAX_CRITERIA = 30;
/** Einschätzungen fallen 24 Monate nach ihrem Datum weg, wie Anwesenheit und Maßnahmen. */
export const ASSESSMENT_RETENTION_DAYS = 730;

/** Erlaubte Tage einer Einschätzung. Ältere löscht der stündliche Lauf sofort wieder, künftige blieben länger als zugesagt. */
export function assessmentDayRange(today: string): { min: string; max: string } {
  return { min: new Date(Date.parse(today) - ASSESSMENT_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10), max: today };
}

/** Vorschläge für den Start. Sie werden als eigene Kriterien des Vereins angelegt und sind danach frei änderbar. */
export const ASSESSMENT_SUGGESTIONS: readonly { name: string; hint: string }[] = [
  { name: "Schlittschuhlaufen", hint: "Tempo, Bögen, Bremsen, rückwärts" },
  { name: "Scheibenführung", hint: "Ruhig am Schläger, Kopf oben" },
  { name: "Passen und Annehmen", hint: "Genau, zur richtigen Zeit, beide Seiten" },
  { name: "Schuss", hint: "Schnell, platziert, aus der Bewegung" },
  { name: "Spielverständnis", hint: "Stellung, Entscheidungen, Überblick" },
  { name: "Zweikampf", hint: "Körperstellung, Schlägerarbeit, fair" },
  { name: "Einsatz", hint: "Arbeitet in Training und Spiel mit" },
  { name: "Miteinander", hint: "Hilft anderen, hält Absprachen ein" },
];

const name = z.string().trim().min(1).max(60);
const longText = z.string().trim().max(4000);

export const assessmentCriterionSchema = z.object({
  name,
  hint: z.string().trim().max(200).default(""),
  scaleMax: z.number().int().min(ASSESSMENT_SCALE.min).max(ASSESSMENT_SCALE.max).default(ASSESSMENT_SCALE.default),
}).strict();
export const assessmentCriterionPatchSchema = z.object({
  name: name.optional(),
  hint: z.string().trim().max(200).optional(),
  scaleMax: z.number().int().min(ASSESSMENT_SCALE.min).max(ASSESSMENT_SCALE.max).optional(),
  archived: z.boolean().optional(),
}).strict();
export const assessmentOrderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).strict();

const fields = {
  heldOn: daySchema,
  scores: z.array(z.object({ criterionId: z.string().uuid(), value: z.number().int().min(1).max(ASSESSMENT_SCALE.max) }).strict()).max(200),
  strengths: longText,
  goals: longText,
  /** Nur für den Trainerstab. In der Auskunft (Art. 15 DSGVO) steht sie trotzdem. */
  staffNote: longText,
  shared: z.boolean(),
};
const checked = <T extends { scores: { criterionId: string }[]; strengths: string; goals: string; staffNote: string }>(v: T, ctx: z.RefinementCtx) => {
  if (new Set(v.scores.map((x) => x.criterionId)).size !== v.scores.length) ctx.addIssue({ code: "custom", path: ["scores"], message: "Jedes Kriterium nur einmal" });
  if (!v.scores.length && !v.strengths && !v.goals && !v.staffNote) ctx.addIssue({ code: "custom", message: "Bitte mindestens ein Kriterium oder einen Text ausfüllen" });
};
/** Anlegen und Ändern schicken immer die ganze Einschätzung. */
export const assessmentCreateSchema = z.object({ teamId: z.string().uuid(), ...fields }).strict().superRefine(checked);
export const assessmentUpdateSchema = z.object({ ...fields, revision: z.number().int().min(1) }).strict().superRefine(checked);
export type AssessmentFields = Omit<z.infer<typeof assessmentUpdateSchema>, "revision">;
