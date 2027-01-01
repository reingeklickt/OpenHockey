import { z } from "zod";

/**
 * #95: Kader- und Personenliste als CSV mit Feldauswahl. Feste Feldliste mit dem Recht, das jedes Feld braucht.
 * Der Server prüft jedes gewählte Feld für jedes Team der Liste; was die Person nicht sehen darf, gibt es nicht (403).
 * Neue Felder kommen hier dazu (Schlüssel bleiben stabil, damit gespeicherte Auswahlen weiter passen).
 *
 * - `team`: alle mit `rsvp:view_names` im Team (wie der Kader: Name, Nummer, Position, Art, Teilgruppen).
 * - `manage`: zusätzlich `player:manage` im Verein (Geburtsdatum, Eltern, Konto, wie im Spielerprofil).
 * - `contacts`: Modul Kontakte und `contacts:view` im Team, nur freigegebene Telefonnummern und E-Mails (wie die Kontaktliste).
 */
export const ROSTER_FIELD_NEEDS = ["team", "manage", "contacts"] as const;
export type RosterFieldNeed = (typeof ROSTER_FIELD_NEEDS)[number];

export interface RosterField { key: string; part: "player" | "staff"; need: RosterFieldNeed }

export const ROSTER_FIELDS = [
  { key: "team", part: "player", need: "team" },
  { key: "last_name", part: "player", need: "team" },
  { key: "first_name", part: "player", need: "team" },
  { key: "number", part: "player", need: "team" },
  { key: "position", part: "player", need: "team" },
  { key: "kind", part: "player", need: "team" },
  { key: "subgroups", part: "player", need: "team" },
  { key: "birth_year", part: "player", need: "manage" },
  { key: "birth_date", part: "player", need: "manage" },
  { key: "player_email", part: "player", need: "manage" },
  { key: "parents", part: "player", need: "manage" },
  { key: "parent_emails", part: "player", need: "manage" },
  { key: "shared_contacts", part: "player", need: "contacts" },
  { key: "staff_team", part: "staff", need: "team" },
  { key: "staff_name", part: "staff", need: "team" },
  { key: "staff_role", part: "staff", need: "team" },
  { key: "staff_title", part: "staff", need: "team" },
  { key: "staff_since", part: "staff", need: "team" },
  { key: "staff_email", part: "staff", need: "manage" },
  { key: "staff_shared_contacts", part: "staff", need: "contacts" },
] as const satisfies readonly RosterField[];

export type RosterFieldKey = (typeof ROSTER_FIELDS)[number]["key"];
export const ROSTER_FIELD_KEYS = ROSTER_FIELDS.map((f) => f.key) as unknown as readonly [RosterFieldKey, ...RosterFieldKey[]];

/** Kopfzeile der CSV (Deutsch, wie die Vorlagen des CSV-Imports; Englisch kommt über die Server-Texte). */
export const ROSTER_FIELD_HEADERS: Readonly<Record<RosterFieldKey, string>> = {
  team: "Team", last_name: "Nachname", first_name: "Vorname", number: "Nummer", position: "Position", kind: "Art",
  subgroups: "Teilgruppen", birth_year: "Jahrgang", birth_date: "Geburtsdatum", player_email: "E-Mail Athletenkonto",
  parents: "Eltern", parent_emails: "E-Mail Eltern", shared_contacts: "Freigegebene Kontakte",
  staff_team: "Team", staff_name: "Name", staff_role: "Rolle", staff_title: "Funktion", staff_since: "Seit",
  staff_email: "E-Mail", staff_shared_contacts: "Freigegebene Kontakte",
};

const fieldList = z.string().max(600).transform((v, ctx) => {
  const keys = v.split(",").map((x) => x.trim()).filter(Boolean);
  const bad = keys.filter((k) => !(ROSTER_FIELD_KEYS as readonly string[]).includes(k));
  if (bad.length) { ctx.addIssue({ code: "custom", message: `Unbekanntes Feld: ${bad.join(", ")}` }); return z.NEVER; }
  return [...new Set(keys)] as RosterFieldKey[];
});

/** Abfrage für den Export: ein Team oder eine Abteilung, Felder als Komma-Liste. Mindestens ein Feld. */
export const rosterExportQuerySchema = z.object({
  teamId: z.string().uuid().optional(),
  areaId: z.string().uuid().optional(),
  fields: fieldList,
}).strict()
  .refine((q) => (q.teamId ? 1 : 0) + (q.areaId ? 1 : 0) === 1, { message: "Genau ein Team oder eine Abteilung angeben", path: ["teamId"] })
  .refine((q) => q.fields.length > 0, { message: "Mindestens ein Feld wählen", path: ["fields"] });
export type RosterExportQuery = z.infer<typeof rosterExportQuerySchema>;

/** Welche Felder bei diesen Rechten erlaubt sind. */
export function allowedRosterFields(may: Readonly<Record<RosterFieldNeed, boolean>>): RosterFieldKey[] {
  return ROSTER_FIELDS.filter((f) => may[f.need]).map((f) => f.key);
}

export const ROSTER_FIELD_HEADERS_EN: Readonly<Record<RosterFieldKey, string>> = {
  team: "Team", last_name: "Last name", first_name: "First name", number: "Number", position: "Position", kind: "Type",
  subgroups: "Subgroups", birth_year: "Year of birth", birth_date: "Date of birth", player_email: "Athlete account email",
  parents: "Parents", parent_emails: "Parents' email", shared_contacts: "Shared contacts",
  staff_team: "Team", staff_name: "Name", staff_role: "Role", staff_title: "Title", staff_since: "Since",
  staff_email: "Email", staff_shared_contacts: "Shared contacts",
};

/** Werte in der CSV in der Sprache der Person. */
export const ROSTER_VALUE_LABELS = {
  de: {
    position: { goalie: "Torhüter", defense: "Verteidigung", forward: "Sturm" },
    kind: { primary: "Stammteam", secondary: "Zweitteam", guest: "Gast" },
    role: { head_coach: "Cheftrainer", assistant_coach: "Co-Trainer", team_manager: "Teammanager", caretaker: "Betreuer" },
  },
  en: {
    position: { goalie: "Goalie", defense: "Defence", forward: "Forward" },
    kind: { primary: "Main team", secondary: "Second team", guest: "Guest" },
    role: { head_coach: "Head coach", assistant_coach: "Assistant coach", team_manager: "Team manager", caretaker: "Caretaker" },
  },
} as const;
