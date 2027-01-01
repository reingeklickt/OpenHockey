import { z } from "zod";
import { GRANTABLE_ACTIONS, type Action } from "./permissions";

/**
 * M11: Gruppen und Funktionen. Rechte nur aus der Positivliste GRANTABLE_ACTIONS (permissions.ts).
 * Sichtbarkeit im Organigramm: `group` nur Mitglieder und Admins (Standard), `team` alle mit Bezug zum Team, `club` alle im Verein.
 */
export const GROUP_VISIBILITIES = ["group", "team", "club"] as const;
export type GroupVisibility = (typeof GROUP_VISIBILITIES)[number];

const name = z.string().trim().min(1).max(80);
const actions = z.array(z.enum(GRANTABLE_ACTIONS as [Action, ...Action[]], { error: (issue) => `„${String(issue.input ?? "")}“ ist kein Recht, das eine Gruppe bekommen kann. Möglich sind nur die Rechte aus der Liste.` })).max(GRANTABLE_ACTIONS.length);

export const groupCreateSchema = z.object({
  name,
  teamId: z.string().uuid().nullable().default(null),
  /** M14: Bereichsgruppe. Ihre Rechte gelten für alle Teams des Bereichs (eine Ebene, kein Baum). Nie zugleich mit `teamId`. */
  areaId: z.string().uuid().nullable().default(null),
  description: z.string().trim().max(300).nullable().default(null),
  visibility: z.enum(GROUP_VISIBILITIES).default("group"),
  template: z.string().max(40).optional(),
  /** M22: Gruppe gehört zu diesem Partner (z. B. Physiopraxis). */
  partnerId: z.string().uuid().nullable().optional(),
}).strict()
  .refine((g) => g.teamId === null || g.areaId === null, { message: "Eine Gruppe gehört entweder zu einem Team oder zu einer Abteilung", path: ["areaId"] })
  .refine((g) => g.visibility !== "team" || g.teamId !== null, { message: "„Team“ als Sichtbarkeit gibt es nur bei Gruppen eines Teams", path: ["visibility"] });

export const groupUpdateSchema = z.object({
  name: name.optional(),
  description: z.string().trim().max(300).nullable().optional(),
  visibility: z.enum(GROUP_VISIBILITIES).optional(),
  sort: z.number().int().min(0).max(999).optional(),
  partnerId: z.string().uuid().nullable().optional(),
}).strict();

export const groupFunctionSchema = z.object({ name, sort: z.number().int().min(0).max(999).optional() }).strict();

/** Ganzes Bündel einer Gruppe: je Eintrag die Gruppe selbst (functionId null) oder eine Funktion. Ersetzt alles. */
export const groupGrantsSchema = z.object({
  grants: z.array(z.object({ functionId: z.string().uuid().nullable(), actions })).max(50),
}).strict();

/** JJJJ-MM-TT und ein echtes Kalenderdatum (sonst wird aus dem 31.02. still der 03.03.). */
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { abort: true }).refine((d) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}, { message: "Kein gültiges Datum" });

export const groupMemberSchema = z.object({
  userId: z.string().uuid(),
  functionId: z.string().uuid().nullable().default(null),
  /** Beginn der Amtszeit (JJJJ-MM-TT). Ohne Angabe: jetzt. */
  validFrom: isoDay.optional(),
}).strict();

export const groupMemberEndSchema = z.object({
  /** Ende der Amtszeit (JJJJ-MM-TT, gilt ab Tagesbeginn). Ohne Angabe: jetzt. */
  validTo: isoDay.optional(),
}).strict();

export interface GroupTemplate {
  id: string;
  label: string;
  scope: "club" | "team";
  visibility: GroupVisibility;
  description: string;
  functions: string[];
  /** Bündel für alle Mitglieder der Gruppe. */
  actions: Action[];
}

const VIEW: Action[] = ["team:view", "event:view", "rsvp:view_names", "player:view", "availability:view", "helper:view", "carpool:view_riders", "transfer:view"];

/** Vorlagen beim Anlegen, damit wenig Arbeit bleibt. Der Admin kann danach alles ändern. */
export const GROUP_TEMPLATES: readonly GroupTemplate[] = [
  { id: "board", label: "Vorstand", scope: "club", visibility: "club", description: "Gewählter Vorstand des Vereins.", functions: ["1. Vorsitz", "2. Vorsitz", "Kasse", "Schriftführung"], actions: [] },
  { id: "youth", label: "Jugendleitung", scope: "club", visibility: "club", description: "Sieht alle Teams, Termine, Zusagen und Athleten.", functions: ["Jugendleitung", "Stellvertretung"], actions: VIEW },
  { id: "sport", label: "Sportliche Leitung", scope: "club", visibility: "club", description: "Plant Termine aller Teams, pflegt sportliche Angaben, sieht Anwesenheit und Trainingsberichte und beantragt Teamwechsel.", functions: ["Sportliche Leitung"], actions: [...VIEW, "event:create", "event:update", "profile:sport", "transfer:request", "attendance:view"] },
  { id: "officials", label: "Kampfgericht", scope: "club", visibility: "club", description: "Zeitnahme, Strafbank, Anschreiber.", functions: ["Zeitnahme", "Strafbank", "Anschreiber"], actions: [] },
  { id: "parents", label: "Elternrat", scope: "club", visibility: "group", description: "Vertretung der Eltern.", functions: ["Sprecher"], actions: [] },
  { id: "physio", label: "Physiotherapie", scope: "club", visibility: "club", description: "Erfasst Verletzungen, Behandlungen und Spielfähigkeit (Modul Gesundheit). Jeder Lesezugriff steht im Protokoll.", functions: ["Physiotherapie"], actions: ["team:view", "player:view", "health:record", "health:status"] },
];
