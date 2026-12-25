import { z } from "zod";
import { localDate, localToUtc } from "./time";

/**
 * v0.9.0 Teil D: Fragebögen (Modul `surveys`, Plan docs/v0.9.0-Plan.md). Ein Fragebogen gehört zu einem Team (optional einer
 * Teilgruppe), hat Fragen und einen Zeitplan; der Worker legt daraus Durchgänge an. Wellness (Teil E) und Belastung (Teil G)
 * sind Fragebögen eigener Art (`kind`), ihre Zahlen landen als Messwerte im gemeinsamen Wertekatalog.
 */
export const SURVEY_KINDS = ["survey", "wellness", "session_load"] as const;
export type SurveyKind = (typeof SURVEY_KINDS)[number];
export const SURVEY_SCHEDULES = ["once", "daily", "weekly", "after_event"] as const;
export type SurveySchedule = (typeof SURVEY_SCHEDULES)[number];
export const SURVEY_RESULTS = ["staff", "staff_and_team"] as const;
export const QUESTION_TYPES = ["scale", "number", "choice", "yesno", "text"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const SURVEY_EVENT_TYPES = ["training", "game", "tournament"] as const;

/** Ergebnisse anonymer Fragebögen erst ab so vielen Antworten im Durchgang (bei zwei wäre eine Zuordnung möglich). */
export const ANONYMOUS_MIN_RESPONSES = 3;
/** Antworten werden so lange nach Schluss des Durchgangs aufbewahrt (wie Mitteilungen, Nico 16.12.). */
export const SURVEY_RETENTION_DAYS = 365;
export const SURVEY_MAX_QUESTIONS = 30;
export const SURVEY_TEXT_MAX = 1000;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Datum als JJJJ-MM-TT", abort: true })
  .refine((d) => { const t = Date.parse(`${d}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d); }, "Ungültiges Datum");
const timeLocal = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Uhrzeit als HH:MM", abort: true });
const label = z.string().trim().min(1).max(200);

export const surveyQuestionSchema = z.object({
  type: z.enum(QUESTION_TYPES),
  label,
  min: z.number().int().min(-100).max(1000).nullable().optional(),
  max: z.number().int().min(-100).max(10000).nullable().optional(),
  /** Beschriftung der Skalenenden („sehr schlecht“ … „sehr gut“). */
  minLabel: z.string().trim().max(60).nullable().optional(),
  maxLabel: z.string().trim().max(60).nullable().optional(),
  options: z.array(z.string().trim().min(1).max(100)).max(10).optional(),
  required: z.boolean().optional(),
  /** Zahl → Messwert im Wertekatalog (nur Skala und Zahl, nie bei anonymen Fragebögen). */
  metricId: z.string().uuid().nullable().optional(),
}).superRefine((q, ctx) => {
  if (q.type === "scale") {
    if (q.min == null || q.max == null) ctx.addIssue({ code: "custom", path: ["min"], message: "Skala braucht Anfang und Ende" });
    else if (q.max <= q.min) ctx.addIssue({ code: "custom", path: ["max"], message: "Ende muss größer als der Anfang sein" });
    else if (q.max - q.min > 10) ctx.addIssue({ code: "custom", path: ["max"], message: "Skala mit 2 bis 11 Stufen" });
  }
  if (q.type === "number" && q.min != null && q.max != null && q.max < q.min) ctx.addIssue({ code: "custom", path: ["max"], message: "Ende muss größer als der Anfang sein" });
  if (q.type === "choice" && (q.options?.length ?? 0) < 2) ctx.addIssue({ code: "custom", path: ["options"], message: "Mindestens 2 Antworten zur Auswahl" });
  if (q.metricId && q.type !== "scale" && q.type !== "number") ctx.addIssue({ code: "custom", path: ["metricId"], message: "Messwert nur bei Skala oder Zahl" });
});
export type SurveyQuestionInput = z.infer<typeof surveyQuestionSchema>;

const surveyBase = {
  title: z.string().trim().min(1).max(120),
  anonymous: z.boolean(),
  results: z.enum(SURVEY_RESULTS),
  schedule: z.enum(SURVEY_SCHEDULES),
  /** Wochentage für `weekly`: 1 = Montag … 7 = Sonntag (ISO). */
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  timeLocal: timeLocal.optional(),
  /** Wie lange ein Durchgang offen ist. */
  openHours: z.number().int().min(1).max(168),
  startsOn: day,
  endsOn: day.nullable().optional(),
  eventTypes: z.array(z.enum(SURVEY_EVENT_TYPES)).max(3).optional(),
};

function checkSurvey(v: { anonymous: boolean; schedule: SurveySchedule; weekdays?: number[]; timeLocal?: string; startsOn: string; endsOn?: string | null; eventTypes?: string[]; questions?: SurveyQuestionInput[] }, ctx: z.RefinementCtx) {
  if (v.schedule === "weekly" && !(v.weekdays?.length)) ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Mindestens ein Wochentag" });
  if (v.schedule !== "after_event" && !v.timeLocal) ctx.addIssue({ code: "custom", path: ["timeLocal"], message: "Pflichtfeld fehlt" });
  if (v.schedule === "after_event" && !(v.eventTypes?.length)) ctx.addIssue({ code: "custom", path: ["eventTypes"], message: "Mindestens eine Terminart" });
  if (v.endsOn && v.endsOn < v.startsOn) ctx.addIssue({ code: "custom", path: ["endsOn"], message: "Ende muss nach dem Beginn liegen" });
  if (v.anonymous && v.questions?.some((q) => q.metricId)) ctx.addIssue({ code: "custom", path: ["questions"], message: "Anonyme Fragebögen schreiben keine Messwerte" });
}

/** Regeln eines Fragebogens ohne Bezüge und Fragen, wie sie auch für eine eingelesene Datei gelten. */
export const surveyRulesSchema = z.object({ ...surveyBase, kind: z.enum(SURVEY_KINDS).optional() }).superRefine(checkSurvey);

export const surveyCreateSchema = z.object({
  ...surveyBase,
  teamId: z.string().uuid(),
  subgroupId: z.string().uuid().nullable().optional(),
  questions: z.array(surveyQuestionSchema).min(1).max(SURVEY_MAX_QUESTIONS),
}).superRefine(checkSurvey);
export type SurveyCreateInput = z.infer<typeof surveyCreateSchema>;

/** Ändern: Titel, Ende und Archiv immer; Zeitplan und Fragen nur, solange es keine Antworten gibt (prüft die API). */
export const surveyPatchSchema = z.object({
  title: surveyBase.title.optional(),
  endsOn: day.nullable().optional(),
  archived: z.boolean().optional(),
}).strict();

const answerValue = z.union([z.number().finite(), z.string().max(SURVEY_TEXT_MAX), z.boolean()]);
export const surveyAnswerSchema = z.object({
  playerId: z.string().uuid(),
  answers: z.array(z.object({ questionId: z.string().uuid(), value: answerValue.nullable() })).max(SURVEY_MAX_QUESTIONS),
});
export type SurveyAnswerInput = z.infer<typeof surveyAnswerSchema>;

export interface SurveyQuestion {
  id: string; type: QuestionType; label: string; min: number | null; max: number | null; minLabel: string | null; maxLabel: string | null;
  options: string[]; required: boolean; metricId: string | null;
}

/** Prüft eine Antwort gegen die Frage. Ergebnis: Zahl, Text oder null (leer); `error` bei ungültigem Wert. */
export function checkAnswer(q: SurveyQuestion, value: unknown): { num?: number; text?: string; error?: string } {
  if (value === null || value === undefined || value === "") return q.required ? { error: "Pflichtfeld fehlt" } : {};
  switch (q.type) {
    case "scale":
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return { error: "Ungültiger Wert" };
      if (q.type === "scale" && !Number.isInteger(value)) return { error: "Ungültiger Wert" };
      if (q.min !== null && value < q.min) return { error: `Mindestens ${q.min}` };
      if (q.max !== null && value > q.max) return { error: `Höchstens ${q.max}` };
      return { num: value };
    }
    case "yesno":
      return typeof value === "boolean" ? { num: value ? 1 : 0 } : { error: "Ungültiger Wert" };
    case "choice":
      return typeof value === "string" && q.options.includes(value) ? { text: value } : { error: "Ungültige Auswahl" };
    case "text":
      return typeof value === "string" ? (value.trim() ? { text: value.trim() } : q.required ? { error: "Pflichtfeld fehlt" } : {}) : { error: "Ungültiger Wert" };
  }
}

/** ISO-Wochentag (1 = Montag) eines Kalendertags. */
const isoWeekday = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface SurveyPlan { schedule: SurveySchedule; weekdays: number[]; timeLocal: string | null; openHours: number; startsOn: string; endsOn: string | null }

/**
 * Durchgänge nach Zeitplan (nicht `after_event`), die zu `now` offen sind: Öffnung ≤ now < Öffnung + offene Stunden.
 * Die Uhrzeit gilt in der Vereinszeitzone (Sommerzeit: `localToUtc` nimmt in der Lücke die nächste gültige Zeit).
 * Ein ausgefallener Worker holt so offene Durchgänge nach, aber keine schon geschlossenen.
 */
export function openRoundsAt(p: SurveyPlan, now: Date, tz: string): { opensAt: Date; closesAt: Date }[] {
  if (p.schedule === "after_event" || !p.timeLocal) return [];
  const today = localDate(now, tz);
  const out: { opensAt: Date; closesAt: Date }[] = [];
  // Höchstens 168 Stunden offen: 8 Tage zurück reichen für jeden Zeitplan.
  for (let i = 8; i >= 0; i--) {
    const d = addDay(today, -i);
    if (d < p.startsOn || (p.endsOn && d > p.endsOn)) continue;
    if (p.schedule === "once" && d !== p.startsOn) continue;
    if (p.schedule === "weekly" && !p.weekdays.includes(isoWeekday(d))) continue;
    const opensAt = localToUtc(`${d}T${p.timeLocal}`, tz);
    const closesAt = new Date(opensAt.getTime() + p.openHours * 3600_000);
    if (opensAt <= now && now < closesAt) out.push({ opensAt, closesAt });
  }
  return out;
}

export interface QuestionSummary {
  questionId: string; count: number;
  /** Skala, Zahl, Ja/Nein: Mittel; Ja/Nein als Anteil „ja“ (0–1). */
  mean: number | null;
  /** Verteilung je Wert (Skala, Ja/Nein, Auswahl). */
  counts: Record<string, number>;
  /** Freitext: Antworten ohne Zuordnung (Reihenfolge gemischt, wenn anonym). */
  texts: string[];
}

/** Zusammenfassung je Frage aus den Einzelantworten. Gemischt wird außerhalb (anonym). */
export function summarize(questions: SurveyQuestion[], answers: { questionId: string; num: number | null; text: string | null }[]): QuestionSummary[] {
  return questions.map((q) => {
    const mine = answers.filter((a) => a.questionId === q.id && (a.num !== null || a.text !== null));
    const counts: Record<string, number> = {};
    const nums = mine.map((a) => a.num).filter((n): n is number => n !== null);
    if (q.type === "scale" || q.type === "yesno") for (const n of nums) counts[String(n)] = (counts[String(n)] ?? 0) + 1;
    if (q.type === "choice") for (const a of mine) if (a.text) counts[a.text] = (counts[a.text] ?? 0) + 1;
    return {
      questionId: q.id, count: mine.length,
      mean: (q.type === "scale" || q.type === "number" || q.type === "yesno") && nums.length ? nums.reduce((x, y) => x + y, 0) / nums.length : null,
      counts, texts: q.type === "text" ? mine.map((a) => a.text!) : [],
    };
  });
}
