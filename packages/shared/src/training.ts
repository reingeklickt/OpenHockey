import { z } from "zod";

/**
 * M13 Training: Eingaben (zod) und die Vorbelegung der Anwesenheit als reine Funktion.
 * Eine Quelle für API und Web (Plan docs/M13-Plan.md).
 */

export const EXERCISE_TITLE_MAX = 120;
export const EXERCISE_DESCRIPTION_MAX = 5000;
export const EXERCISE_TAGS_MAX = 10;
export const EXERCISE_TAG_MAX = 30;
/** Dauer einer Übung bzw. eines Planpunkts in Minuten. */
export const DURATION_MAX = 240;
export const PLAN_ITEMS_MAX = 40;
/** Bild an einer Übung: höchstens so groß beim Hochladen (D1, Nico 16.12.). */
export const EXERCISE_IMAGE_UPLOAD_MAX = 5 * 1024 * 1024;
/** Bericht: längster Zeitraum in Tagen. */
export const REPORT_MAX_DAYS = 366;

/** Schlagworte: getrimmt, klein, ohne Dubletten, ohne leere. */
export function normalizeTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

const tagsSchema = z.array(z.string().max(EXERCISE_TAG_MAX)).max(EXERCISE_TAGS_MAX * 2).default([])
  .transform(normalizeTags)
  .refine((t) => t.length <= EXERCISE_TAGS_MAX, `Höchstens ${EXERCISE_TAGS_MAX} Schlagworte`);
const duration = z.number().int().min(1).max(DURATION_MAX);
const oneLine = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]*$/, "Nur eine Zeile");

export const EXERCISE_VISIBILITIES = ["private", "club"] as const;
export type ExerciseVisibility = (typeof EXERCISE_VISIBILITIES)[number];

export const exerciseSchema = z.object({
  title: oneLine(EXERCISE_TITLE_MAX),
  description: z.string().trim().max(EXERCISE_DESCRIPTION_MAX).default(""),
  durationMin: duration.nullable().default(null),
  tags: tagsSchema,
  visibility: z.enum(EXERCISE_VISIBILITIES).default("club"),
}).strict();

export const planItemSchema = z.object({
  /** Vorhandener Punkt beim Ändern: behält seine ID, damit spätere Daten am Punkt (z. B. Belastung, Video) nicht verloren gehen. */
  id: z.string().uuid().optional(),
  /** Übung aus dem Katalog; ohne Übung = freier Punkt (z. B. „Aufwärmen“). */
  exerciseId: z.string().uuid().nullable().default(null),
  /** Ohne Übung Pflicht; mit Übung übernimmt die API deren Titel. */
  title: z.string().trim().max(EXERCISE_TITLE_MAX).default(""),
  durationMin: duration.nullable().default(null),
  note: z.string().trim().max(500).default(""),
}).strict().refine((i) => i.exerciseId !== null || i.title.length > 0, { message: "Titel oder Übung angeben", path: ["title"] });

export const planSchema = z.object({
  /** Leer = Vereinsvorlage für alle Teams (nur als Vorlage, ohne Spielerliste). */
  teamId: z.string().uuid().nullable(),
  title: oneLine(120),
  note: z.string().trim().max(2000).default(""),
  /** Vorlage: ohne Termin, zum Wiederverwenden. */
  isTemplate: z.boolean().default(false),
  eventId: z.string().uuid().nullable().default(null),
  /** Leer = ganzes Team; sonst Teilgruppe oder Einzelne. */
  playerIds: z.array(z.string().uuid()).max(60).default([]),
  visibleToPlayers: z.boolean().default(false),
  items: z.array(planItemSchema).max(PLAN_ITEMS_MAX).default([]),
}).strict().refine((p) => { const ids = p.items.flatMap((i) => (i.id ? [i.id] : [])); return new Set(ids).size === ids.length; }, { message: "Jeder Planpunkt nur einmal", path: ["items"] })
  .refine((p) => !(p.isTemplate && p.eventId), { message: "Eine Vorlage hängt an keinem Termin", path: ["eventId"] })
  .refine((p) => p.teamId !== null || (p.isTemplate && p.playerIds.length === 0), { message: "Ohne Team nur als Vorlage für den ganzen Verein", path: ["teamId"] });

export const ATTENDANCE_STATUSES = ["present", "excused", "unexcused"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_DE: Readonly<Record<AttendanceStatus, string>> = { present: "anwesend", excused: "entschuldigt", unexcused: "unentschuldigt" };

export const attendanceSchema = z.object({
  entries: z.array(z.object({ playerId: z.string().uuid(), status: z.enum(ATTENDANCE_STATUSES) }).strict()).max(80),
}).strict().refine((a) => new Set(a.entries.map((e) => e.playerId)).size === a.entries.length, "Jeder Spieler nur einmal");

/** Ein Tag, den es gibt (2026-02-30 nicht): sonst bricht die Abfrage in Postgres mit 500 ab. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Datum als JJJJ-MM-TT", abort: true })
  .refine((d) => { const t = new Date(`${d}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d; }, "Dieses Datum gibt es nicht");
export const reportQuerySchema = z.object({ from: day, to: day })
  .refine((q) => q.from <= q.to, "Ende muss nach dem Beginn liegen")
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < REPORT_MAX_DAYS, `Höchstens ${REPORT_MAX_DAYS} Tage`);

/** Vorbelegung: `null` = offen, muss gewählt werden. */
export type Prefill = AttendanceStatus | null;

/**
 * Vorbelegung der Anwesenheit aus Zusagen und Ausfallmeldungen (Plan M13, Teil C):
 * „ja“ → anwesend; „nein“ oder Ausfallmeldung, die bis zum Termintag reicht → entschuldigt; sonst offen.
 * Eine Ausfallmeldung schlägt ein „ja“ nicht: wer zugesagt hat, wird als anwesend vorgeschlagen.
 * `eventDay` und `unavailableUntil` als JJJJ-MM-TT in der Zeitzone des Vereins.
 */
export function prefillAttendance(
  rsvp: "yes" | "no" | "maybe" | null | undefined,
  unavailableUntil: string | null | undefined,
  eventDay: string,
): Prefill {
  if (rsvp === "yes") return "present";
  if (rsvp === "no") return "excused";
  if (unavailableUntil && unavailableUntil >= eventDay) return "excused";
  return null;
}
