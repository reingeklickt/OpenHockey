import { z } from "zod";
import { daySchema, isoDateTime } from "./schemas";

/**
 * #93 Maßnahmen über mehrere Teams: Lehrgang, Turnier, Fahrt (oder Sonstiges). Ein Zeitraum mit eigenem Teilnehmerkreis
 * (Spieler und Trainerstab aus den gewählten Teams), eigenen Terminen und einer Aufgabenliste.
 * Die Arten sind nur eine Einordnung; was dazugehört, steht in Termin- und Aufgabenliste (erweiterbar ohne Umbau).
 */
export const MEASURE_KINDS = ["camp", "tournament", "trip", "other"] as const;
export type MeasureKind = (typeof MEASURE_KINDS)[number];
export const MEASURE_PARTICIPANT_STATUSES = ["invited", "confirmed", "declined"] as const;
export type MeasureParticipantStatus = (typeof MEASURE_PARTICIPANT_STATUSES)[number];
export const MEASURE_TASK_STATUSES = ["open", "in_progress", "done"] as const;
export type MeasureTaskStatus = (typeof MEASURE_TASK_STATUSES)[number];

/** Höchstens so lange darf eine Maßnahme dauern (eine Saisonvorbereitung mit Lehrgängen passt hinein). */
export const MEASURE_MAX_DAYS = 120;
export const MEASURE_MAX_TEAMS = 30;
export const MEASURE_MAX_PARTICIPANTS = 500;

const title = z.string().trim().min(1).max(120);
const text = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v)).nullable().optional();

const range = <T extends { startsOn?: string; endsOn?: string }>(v: T, ctx: z.RefinementCtx) => {
  if (!v.startsOn || !v.endsOn) return;
  if (v.endsOn < v.startsOn) ctx.addIssue({ code: "custom", path: ["endsOn"], message: "Das Ende liegt vor dem Beginn" });
  else if ((Date.parse(v.endsOn) - Date.parse(v.startsOn)) / 86_400_000 > MEASURE_MAX_DAYS) {
    ctx.addIssue({ code: "custom", path: ["endsOn"], message: `Eine Maßnahme darf höchstens ${MEASURE_MAX_DAYS} Tage dauern` });
  }
};

const measureFields = {
  title,
  kind: z.enum(MEASURE_KINDS),
  startsOn: daySchema,
  endsOn: daySchema,
  location: text(200),
  note: text(4000),
  teamIds: z.array(z.string().uuid()).min(1).max(MEASURE_MAX_TEAMS),
};

export const measureSchema = z.object(measureFields).superRefine(range);
export type MeasureInput = z.infer<typeof measureSchema>;
export const measureUpdateSchema = z.object(measureFields).partial().superRefine(range);

/** Teilnehmer ersetzen: Spieler und Trainerstab aus den Teams der Maßnahme. Antworten bleiben für alle, die dabei bleiben. */
export const measureParticipantsSchema = z.object({
  playerIds: z.array(z.string().uuid()).max(MEASURE_MAX_PARTICIPANTS),
  staff: z.array(z.object({ userId: z.string().uuid(), function: text(60) })).max(100),
});
export const measureParticipantStatusSchema = z.object({ status: z.enum(MEASURE_PARTICIPANT_STATUSES) });

export const measureEventSchema = z.object({
  title,
  startsAt: isoDateTime().transform((s) => new Date(s)),
  endsAt: isoDateTime().transform((s) => new Date(s)),
  location: text(200),
  note: text(2000),
}).superRefine((v, ctx) => {
  if (v.endsAt <= v.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Das Ende muss nach dem Beginn liegen" });
});

export const measureTaskSchema = z.object({
  title,
  assigneeUserId: z.string().uuid().nullable().optional(),
  dueOn: daySchema.nullable().optional(),
  status: z.enum(MEASURE_TASK_STATUSES).optional(),
  note: text(2000),
});
export const measureTaskUpdateSchema = measureTaskSchema.partial();

/** Fortschritt der Aufgabenliste: erledigt von gesamt, überfällig = offen und Fälligkeit vor heute (Vereinstag). */
export function taskProgress(tasks: { status: MeasureTaskStatus; dueOn: string | null }[], today: string) {
  return {
    total: tasks.length,
    done: tasks.filter((t) => t.status === "done").length,
    overdue: tasks.filter((t) => t.status !== "done" && t.dueOn !== null && t.dueOn < today).length,
  };
}
