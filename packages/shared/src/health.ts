import { z } from "zod";
import { daySchema } from "./schemas";

/**
 * v0.9.0 Teil J Gesundheit (Modul `health`, Standard aus, Plan docs/v0.9.0-Plan.md). Verletzungen, Erkrankungen und Behandlungen
 * sind Gesundheitsdaten (Art. 9 DSGVO): anlegen und lesen nur mit `health:record` (keine Standardrolle, der Admin vergibt es
 * über eine Gruppe, z. B. „Physio“), nur mit Einwilligung des Spielers bzw. eines Elternteils, und jeder Lesezugriff steht im
 * Protokoll, das die betroffene Person sieht. Der Trainerstab sieht nur die Spielfähigkeit (`health:status`), ohne Details.
 */
export const HEALTH_KINDS = ["injury", "illness", "other"] as const;
export type HealthKind = (typeof HEALTH_KINDS)[number];
export const FITNESS_STATUSES = ["fit", "limited", "unfit"] as const;
export type FitnessStatus = (typeof FITNESS_STATUSES)[number];
export const HEALTH_LOG_ACTIONS = ["view_list", "view_record", "export"] as const;
export type HealthLogAction = (typeof HEALTH_LOG_ACTIONS)[number];
export const HEALTH_PURPOSE = "health";
/** Abgeschlossene Einträge werden so lange nach dem Abschluss aufbewahrt; offene nie automatisch. Protokoll ebenso lange. */
export const HEALTH_RETENTION_DAYS = 365;

const text = (max: number) => z.string().trim().max(max);

export const healthRecordCreateSchema = z.object({
  kind: z.enum(HEALTH_KINDS),
  title: text(120).min(1, "Titel fehlt"),
  bodyRegion: text(60).nullable().optional(),
  occurredOn: daySchema,
  note: text(4000).default(""),
}).strict();
/** Ändern: jedes Feld einzeln (ohne Voreinstellungen, Zod-4-Falle), `closedOn` null = wieder offen. */
export const healthRecordPatchSchema = z.object({
  kind: z.enum(HEALTH_KINDS).optional(),
  title: text(120).min(1, "Titel fehlt").optional(),
  bodyRegion: text(60).nullable().optional(),
  occurredOn: daySchema.optional(),
  note: text(4000).optional(),
  closedOn: daySchema.nullable().optional(),
}).strict();
export const healthTreatmentSchema = z.object({ treatedOn: daySchema, note: text(4000).min(1, "Notiz fehlt") }).strict();
export const fitnessStatusSchema = z.object({ status: z.enum(FITNESS_STATUSES), until: daySchema.nullable().optional() }).strict()
  .refine((v) => v.status !== "fit" || !v.until, { message: "„Spielfähig“ braucht kein Datum", path: ["until"] });

/** Abschluss vor dem Beginn (#455): wird nie gespeichert, und der Löschlauf fasst alte Einträge mit diesem Widerspruch nicht an, bis ihn jemand klärt. */
export const healthDatesConflict = (r: { occurredOn: string; closedOn: string | null }) => r.closedOn !== null && r.closedOn < r.occurredOn;
