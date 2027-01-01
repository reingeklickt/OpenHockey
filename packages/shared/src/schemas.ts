import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { utcToLocal } from "./time";
import { STAFF_ROLES } from "./permissions";

/**
 * Zeitpunkt mit Zeitzone (Z oder Versatz), wie ihn die API bis v0.8.0 mit Zod 3 annahm: Sekunden und Bruchteile optional,
 * Versatz mit oder ohne Doppelpunkt (`2027-01-10T18:00+01:00`, `…T17:00Z`, `…T18:00:00.000+0100`), Schaltjahre geprüft.
 * Zod 4 verlangt bei `datetime()` Sekunden und den Doppelpunkt (QA v0.8.1 ISSUE-004). Ein Fehler heißt „Ungültiges Format“.
 */
const DATE_PART = "((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|02-(0[1-9]|1\\d|2[0-8])))";
export const ISO_DATETIME = new RegExp(`^${DATE_PART}T([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?(Z|[+-]\\d{2}:?\\d{2})$`);
// `abort`: Bei ungültiger Zeit laufen die Prüfungen am ganzen Objekt nicht mehr (Zod 4 ruft sie sonst mit dem rohen Text statt
// eines Datums auf, etwa eventRangeError → 500, QA v0.8.1 ISSUE-001). Fehler der anderen Felder kommen weiterhin alle.
export const isoDateTime = () => z.string().regex(ISO_DATETIME, { abort: true });
const iso = isoDateTime().transform((s) => new Date(s));

export const eventTypeSchema = z.enum(["training", "game", "tournament"]);
export const rsvpStatusSchema = z.enum(["yes", "no", "maybe"]);

/** Grenzen für sinnvolle Termine: nicht vor 2020, höchstens 3 Jahre voraus, höchstens 14 Tage lang. */
export function eventRangeError(startsAt: Date, endsAt: Date, now = new Date(), weeklyCount = 1): string | null {
  const latest = new Date(now);
  latest.setFullYear(latest.getFullYear() + 3);
  if (startsAt < new Date("2020-01-01T00:00:00Z") || startsAt > latest) return "Beginn muss zwischen 2020 und drei Jahren in der Zukunft liegen";
  if (endsAt.getTime() - startsAt.getTime() > 14 * 24 * 3600 * 1000) return "Ein Termin darf höchstens 14 Tage dauern";
  // Bei Serien zählt der letzte Termin (7 Tage Abstand, Sommerzeit-Abweichung von einer Stunde bleibt unerheblich).
  if (startsAt.getTime() + 7 * 24 * 3600 * 1000 * (weeklyCount - 1) > latest.getTime()) return "Der letzte Termin der Serie darf höchstens drei Jahre in der Zukunft liegen";
  return null;
}

export const createEventSchema = z
  .object({
    type: eventTypeSchema,
    startsAt: iso,
    endsAt: iso,
    /** Freitext-Ort; mit Halle optional (dann gilt der Hallenname). */
    location: z.string().trim().min(1).max(200).optional(),
    note: z.string().trim().max(1000).optional(),
    /** Wöchentliche Serie: Anzahl Termine insgesamt (inkl. erstem), höchstens 52. */
    weeklyCount: z.number().int().min(1).max(52).default(1),
    /** M10: Halle des Vereins (nicht archiviert). */
    venueId: z.string().uuid().optional(),
    /** M10: trotz Überschneidung in der Halle anlegen (nach der Warnung). */
    allowConflict: z.boolean().default(false),
    /** M14: nur für eine Teilgruppe des Teams. */
    subgroupId: z.string().uuid().nullish(),
    /** Nur nominierte Spieler einladen (Kader für ein Spiel oder Turnier). */
    nominatedOnly: z.boolean().default(false),
  })
  .refine((v) => !(v.nominatedOnly && v.subgroupId), { message: "Entweder eine Teilgruppe oder nur nominierte Athleten", path: ["nominatedOnly"] })
  .refine((v) => v.location !== undefined || v.venueId !== undefined, { message: "Ort oder Halle angeben", path: ["location"] })
  .refine((v) => v.endsAt > v.startsAt, { message: "Ende muss nach dem Beginn liegen", path: ["endsAt"] })
  .superRefine((v, ctx) => {
    const m = v.endsAt > v.startsAt ? eventRangeError(v.startsAt, v.endsAt, new Date(), v.weeklyCount) : null;
    if (m) ctx.addIssue({ code: "custom", message: m, path: ["startsAt"] });
  });
export type CreateEventInput = z.infer<typeof createEventSchema>;

export const updateEventSchema = z.object({
  type: eventTypeSchema.optional(),
  startsAt: iso.optional(),
  endsAt: iso.optional(),
  location: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  /** M10: Halle wählen oder entfernen (null). */
  venueId: z.string().uuid().nullable().optional(),
  allowConflict: z.boolean().default(false),
  /** M14: Teilgruppe setzen oder entfernen (null = ganzes Team). */
  subgroupId: z.string().uuid().nullable().optional(),
  /** Nur nominierte Spieler einladen. */
  nominatedOnly: z.boolean().optional(),
});
export type UpdateEventInput = z.infer<typeof updateEventSchema>;

/** `ageMs`: vor wie vielen Millisekunden die Person getippt hat (ohne Netz gegebene Antwort). Eine Dauer statt einer Uhrzeit, damit eine falsch gestellte Geräteuhr nichts verfälscht. */
export const RSVP_MAX_AGE_MS = 365 * 86_400_000;
export const rsvpSchema = z.object({ status: rsvpStatusSchema, ageMs: z.number().int().min(0).max(RSVP_MAX_AGE_MS).optional() });

export const inviteUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(1).max(120),
  clubRole: z.enum(["admin", "squad_manager"]).optional(),
  staff: z.array(z.object({ teamId: z.string().uuid(), role: z.enum(STAFF_ROLES) })).max(20).default([]),
  parentOfPlayerIds: z.array(z.string().uuid()).max(10).default([]),
  /** M7: das Konto wird das eigene Spielerkonto dieses Spielers (ab 14). */
  playerSelfId: z.string().uuid().optional(),
  /** M11: in Gruppen aufnehmen (z. B. neues Vorstandsmitglied ohne andere Rolle). Amtszeit beginnt mit der Bestätigung. */
  groups: z.array(z.object({ groupId: z.string().uuid(), functionId: z.string().uuid().nullable().default(null) })).max(10).default([]),
}).refine((x) => x.clubRole !== undefined || x.staff.length > 0 || x.parentOfPlayerIds.length > 0 || x.playerSelfId !== undefined || x.groups.length > 0, {
  message: "Mindestens eine Rolle, ein Team, ein Kind, den eigenen Athleten oder eine Gruppe angeben",
}).refine((x) => !x.playerSelfId || !x.parentOfPlayerIds.includes(x.playerSelfId), {
  message: "Ein Athlet kann nicht sein eigener Elternteil sein",
});
export type InviteUserInput = z.infer<typeof inviteUserSchema>;

/** Vereinsrolle direkt geben oder entziehen (nur Personen, die der Verein schon kennt). */
export const clubRoleChangeSchema = z.object({ role: z.enum(["admin", "squad_manager"]) });

export const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Datum als JJJJ-MM-TT", abort: true }).refine((d) => { const t = Date.parse(d); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; }, "Ungültiges Datum");
const day = daySchema;

/** Ausfallmeldung: nur ein Datum, bewusst kein Freitext (DSGVO Art. 9). */
export const availabilitySchema = z.object({ until: day });

export const helperTaskSchema = z.object({
  kind: z.string().trim().min(1).max(60),
  slots: z.number().int().min(1).max(50).default(1),
  note: z.string().trim().max(300).optional(),
  /** M12: Dienst gehört einer Gruppe (z. B. Kampfgericht): nur deren Mitglieder tragen sich ein. null = alle im Team. */
  groupId: z.string().uuid().nullable().optional(),
});

export const carpoolSchema = z.object({
  seats: z.number().int().min(1).max(8),
  departurePlace: z.string().trim().min(1).max(200),
  departsAt: iso,
  note: z.string().trim().max(300).optional(),
});

export const transferRequestSchema = z.object({
  playerId: z.string().uuid(),
  fromTeamId: z.string().uuid(),
  toTeamId: z.string().uuid(),
  note: z.string().trim().max(300).optional(),
});

export const transferDecisionSchema = z.object({
  approve: z.boolean(),
  /** Ab wann der Wechsel gilt; Standard jetzt. */
  effectiveAt: iso.optional(),
});

// ---- M4 Stammdaten ----
const name60 = z.string().trim().min(1).max(60);
/** Geburtsdatum: echtes Datum, nicht in der Zukunft, nicht vor 1900. */
const birthDay = day.refine((d) => d >= "1900-01-01" && d <= new Date().toISOString().slice(0, 10), "Geburtsdatum liegt außerhalb des gültigen Bereichs");

/** Wechselfrist einer Saison (vom Verein eingetragen, optional): beide Tage oder keiner. */
const transferWindow = { transferFrom: day.nullable().optional(), transferTo: day.nullable().optional() };
const windowOk = (v: { transferFrom?: string | null; transferTo?: string | null }) => (v.transferFrom ? !!v.transferTo && v.transferFrom <= v.transferTo : !v.transferTo);
const windowProblem = { message: "Wechselfrist: beide Tage angeben, der erste nicht nach dem zweiten", path: ["transferTo"] };
export const seasonSchema = z.object({ name: name60, startDate: day, endDate: day, ...transferWindow })
  .refine((v) => v.endDate > v.startDate, { message: "Ende muss nach dem Beginn liegen", path: ["endDate"] }).refine(windowOk, windowProblem);
export const seasonUpdateSchema = z.object({ name: name60.optional(), startDate: day.optional(), endDate: day.optional(), ...transferWindow }).refine(windowOk, windowProblem);

export const teamSchema = z.object({ seasonId: z.string().uuid(), name: name60, ageGroup: z.string().trim().min(1).max(20), areaId: z.string().uuid().nullable().optional() });
export const teamUpdateSchema = z.object({ name: name60.optional(), ageGroup: z.string().trim().min(1).max(20).optional(), archived: z.boolean().optional(), areaId: z.string().uuid().nullable().optional() });

/** M14: Bereich des Vereins (z. B. Nachwuchs). */
export const areaSchema = z.object({ name: name60 }).strict();
export const areaUpdateSchema = z.object({ name: name60.optional(), sort: z.number().int().min(0).max(1000).optional(), archived: z.boolean().optional() }).strict();
/** M14: Kalendertag JJJJ-MM-TT (Beginn/Ende im Trainerstab, gilt ab 0 Uhr Vereinszeit). */
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Datum im Format JJJJ-MM-TT", abort: true }).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Ungültiges Datum");
/** M10: Funktion im Team (Freitext), z. B. „Torwarttrainer“. */
const staffTitle = z.string().trim().min(1).max(60);
export const staffAssignSchema = z.object({ userId: z.string().uuid(), role: z.enum(STAFF_ROLES), title: staffTitle.nullable().optional() });
/** M14: Trainerstab mit Zeitraum. Ohne `from` ab jetzt, ohne `to` offen. */
export const staffAddSchema = staffAssignSchema.extend({ from: calendarDay.optional(), to: calendarDay.nullable().optional() })
  .refine((x) => !x.from || !x.to || x.to > x.from, { message: "Ende muss nach dem Beginn liegen", path: ["to"] });
/** M14: Trainerstab herausnehmen: ohne `at` sofort, sonst zum Ende dieses Tages (Vereinszeit). */
export const staffEndSchema = staffAssignSchema.pick({ userId: true, role: true }).extend({ at: calendarDay.optional() });
export const staffTitleSchema = z.object({ title: staffTitle.nullable() }).strict();

export const playerSchema = z.object({ firstName: name60, lastName: name60, birthDate: birthDay, teamId: z.string().uuid().optional() });
export const playerUpdateSchema = z.object({ firstName: name60.optional(), lastName: name60.optional(), birthDate: birthDay.optional() });

/** M14: Art, Termine und Position im Team. Ohne `kind`: Stammteam, wenn keins läuft, sonst Zweitteam mit allen Terminen (Verhalten wie vor M14). */
export const memberAddSchema = z.object({
  playerId: z.string().uuid(), from: iso.optional(),
  kind: z.enum(["primary", "secondary", "guest"]).optional(), eventsScope: z.enum(["all", "nominated"]).optional(),
  position: z.enum(["goalie", "defense", "forward"]).nullable().optional(),
});
/** M14: Art, Termine oder Position einer laufenden Zugehörigkeit ändern. */
export const memberUpdateSchema = z.object({
  kind: z.enum(["primary", "secondary", "guest"]).optional(), eventsScope: z.enum(["all", "nominated"]).optional(),
  position: z.enum(["goalie", "defense", "forward"]).nullable().optional(),
}).strict();
export const memberEndSchema = z.object({ at: iso.optional() });

/** Saisonwechsel: je altem Team ein Nachfolger (oder `skip`), dazu Abweichungen je Spieler (Aufrücken, Austritt). */
export const rolloverSchema = z.object({
  targetSeasonId: z.string().uuid(),
  teams: z.array(z.object({
    fromTeamId: z.string().uuid(),
    name: name60,
    ageGroup: z.string().trim().min(1).max(20),
    copyStaff: z.boolean().default(true),
    /** Teilgruppen (z. B. „1. Reihe“) mit den Spielern übernehmen, die ins neue Team wechseln. */
    copySubgroups: z.boolean().default(true),
    skip: z.boolean().default(false),
  })).max(100),
  /** `toFromTeamId`: altes Team, dessen Nachfolger der Spieler bekommt. `null`: Austritt. */
  moves: z.array(z.object({ playerId: z.string().uuid(), fromTeamId: z.string().uuid(), toFromTeamId: z.string().uuid().nullable() })).max(2000).default([]),
  /** #94: Personen des laufenden Trainerstabs, die beim Übernehmen nicht mitgehen (Team, Person, Funktion). */
  staffDrop: z.array(z.object({ fromTeamId: z.string().uuid(), userId: z.string().uuid(), role: z.enum(STAFF_ROLES) })).max(500).default([]),
  /** #94: neue Personen im Trainerstab des Nachfolgers von `fromTeamId` (auch ohne „Trainerstab übernehmen“). Braucht team:manage. */
  staffAdd: z.array(z.object({ fromTeamId: z.string().uuid(), userId: z.string().uuid(), role: z.enum(STAFF_ROLES), title: z.string().trim().max(60).nullable().optional() })).max(500).default([]),
});
export type RolloverInput = z.infer<typeof rolloverSchema>;

/** #94 Kaderplanung: Entwurf des Saisonwechsels, über Wochen gespeichert und am Stichtag ausgeführt. */
export const rolloverPlanQuerySchema = z.object({ targetSeasonId: z.string().uuid() }).strict();

export const consentTextSchema = z.object({ text: z.string().trim().min(20).max(10_000).nullable() });
export const accountDeleteSchema = z.object({ password: z.string().min(1).max(200) });

/** M7: Spieler erlaubt oder entzieht einem Elternteil den Zugriff. */
export const parentAccessSchema = z.object({ optIn: z.boolean() });

/** M7: Altersgrenze der Eltern-Stellvertretung je Verein (14 bis 18). */
export const ageLimitSchema = z.object({ limit: z.number().int().min(14).max(18) });

/** Personenliste der Verwaltung: Suche, Filter, seitenweise. Ohne Parameter liefert die API wie bisher alle Personen. */
export const userListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  teamId: z.string().uuid().optional(),
  /** staff = Trainerstab irgendeines Teams, parent = Elternteil, player = eigenes Spielerkonto, member = über eine Mitgliedschaft (M27 Teil C). */
  role: z.enum(["admin", "squad_manager", "staff", "parent", "player", "member"]).optional(),
  status: z.enum(["active", "invited"]).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const BULK_USER_LIMIT = 200;
/** Massenaktion auf ausgewählte Personen, alles in einer Transaktion. */
export const bulkUserActionSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("reinvite"), userIds: z.array(z.string().uuid()).min(1).max(BULK_USER_LIMIT) }).strict(),
  z.object({ op: z.literal("remove"), userIds: z.array(z.string().uuid()).min(1).max(BULK_USER_LIMIT) }).strict(),
  z.object({ op: z.literal("club-role:add"), role: z.enum(["admin", "squad_manager"]), userIds: z.array(z.string().uuid()).min(1).max(BULK_USER_LIMIT) }).strict(),
  z.object({ op: z.literal("club-role:remove"), role: z.enum(["admin", "squad_manager"]), userIds: z.array(z.string().uuid()).min(1).max(BULK_USER_LIMIT) }).strict(),
]);
export type BulkUserAction = z.infer<typeof bulkUserActionSchema>;

// ---- M10 Kader und Profile ----

/** Positionen im Eishockey (bewusst grob für den Nachwuchs). Eine Liste für API und Oberfläche. */
export const PLAYER_POSITIONS = ["goalie", "defense", "forward"] as const;
export type PlayerPosition = (typeof PLAYER_POSITIONS)[number];
export const POSITION_DE: Readonly<Record<PlayerPosition, string>> = { goalie: "Torhüter", defense: "Verteidigung", forward: "Sturm" };
export const SHOOTS = ["left", "right"] as const;
export type Shoots = (typeof SHOOTS)[number];
export const SHOOTS_DE: Readonly<Record<Shoots, string>> = { left: "links", right: "rechts" };

/** Felder, die ein Verein zur Selbstpflege freigeben kann. `body` = Größe und Gewicht zusammen. Rückennummer vergibt immer der Trainerstab. */
export const SELF_EDIT_FIELDS = ["position", "shoots", "body"] as const;
export type SelfEditField = (typeof SELF_EDIT_FIELDS)[number];
export const SELF_EDIT_DE: Readonly<Record<SelfEditField, string>> = { position: "Position", shoots: "Schusshand", body: "Größe und Gewicht" };

export const HEIGHT_RANGE = { min: 80, max: 230 } as const;
export const WEIGHT_RANGE = { min: 15, max: 150 } as const;

/** Sportliche Angaben ändern. `null` löscht ein Feld, fehlende Felder bleiben unverändert. */
export const playerSportSchema = z.object({
  position: z.enum(PLAYER_POSITIONS).nullable().optional(),
  shoots: z.enum(SHOOTS).nullable().optional(),
  heightCm: z.number().int().min(HEIGHT_RANGE.min, `Größe zwischen ${HEIGHT_RANGE.min} und ${HEIGHT_RANGE.max} cm`).max(HEIGHT_RANGE.max, `Größe zwischen ${HEIGHT_RANGE.min} und ${HEIGHT_RANGE.max} cm`).nullable().optional(),
  weightKg: z.number().int().min(WEIGHT_RANGE.min, `Gewicht zwischen ${WEIGHT_RANGE.min} und ${WEIGHT_RANGE.max} kg`).max(WEIGHT_RANGE.max, `Gewicht zwischen ${WEIGHT_RANGE.min} und ${WEIGHT_RANGE.max} kg`).nullable().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });
export type PlayerSportInput = z.infer<typeof playerSportSchema>;

/** Welche Freigabe-Gruppen eine Änderung berührt (für die Selbstpflege). */
export function sportFieldGroups(input: PlayerSportInput): SelfEditField[] {
  const g = new Set<SelfEditField>();
  if ("position" in input) g.add("position");
  if ("shoots" in input) g.add("shoots");
  if ("heightCm" in input || "weightKg" in input) g.add("body");
  return [...g];
}

/** Rückennummer im Team; `null` entfernt sie. */
export const jerseyNumberSchema = z.object({ number: z.number().int().min(0, "Nummer zwischen 0 und 99").max(99, "Nummer zwischen 0 und 99").nullable() }).strict();

/** Vereinseinstellungen zu Profilen (nur Admin). */
export const profileSettingsSchema = z.object({
  bodyMetricsEnabled: z.boolean(),
  selfEditFields: z.array(z.enum(SELF_EDIT_FIELDS)).max(SELF_EDIT_FIELDS.length).transform((a) => [...new Set(a)]),
}).strict();

/** Telefonnummer prüfen und einheitlich als E.164 speichern. Ohne Ländervorwahl gilt Deutschland. */
export function normalizePhone(raw: string): string | null {
  const p = parsePhoneNumberFromString(raw.trim(), "DE");
  return p && p.isValid() ? p.number : null;
}

/**
 * Telefon eines fremden Kontakts, den jemand abschreibt (Adressbuch): bleibt, wie es geschrieben ist, auch ohne Vorwahl, darf aber kein
 * anderer Text sein. Leer ist erlaubt. Die eigene Nummer prüft `contactSchema` strenger.
 */
export const isPhoneText = (v: string) => /^[\d\s()/.+–-]*$/.test(v) && (!v || /\d/.test(v));
export const PHONE_TEXT = { message: "Telefonnummer prüfen (z. B. 0171 0000000 oder +43 …)" };

/** Telefonnummer zum Anzeigen: deutsche Nummern national („0171 0000000“), andere international. */
export function formatPhone(e164: string): string {
  const p = parsePhoneNumberFromString(e164);
  if (!p) return e164;
  if (p.country !== "DE") return p.formatInternational();
  // Design-Review M10: Die kleinen Metadaten kennen nicht jedes deutsche Rufnummernmuster; dann fehlt die führende 0.
  const n = p.formatNational();
  return n.startsWith("0") ? n : `0${n}`;
}

/** Eigene Kontaktdaten je Verein. Freigabe je Angabe, Standard: nichts freigegeben. */
export const contactSchema = z.object({
  phone: z.string().trim().max(40).nullable().transform((v, ctx) => {
    if (v === null || v === "") return null;
    const n = normalizePhone(v);
    if (!n) { ctx.addIssue({ code: "custom", message: "Telefonnummer prüfen (z. B. 0171 0000000 oder +43 …)" }); return z.NEVER; }
    return n;
  }),
  sharePhone: z.boolean(),
  shareEmail: z.boolean(),
  /** M11: freigegebene Angaben auch im Organigramm zeigen. Fehlt das Feld, bleibt es aus. */
  shareInOrg: z.boolean().default(false),
}).strict().refine((v) => !v.sharePhone || v.phone !== null, { message: "Ohne Telefonnummer kann keine freigegeben werden", path: ["sharePhone"] });

/** Trainerlizenzen: höchstens 10, Name frei (z. B. „C-Lizenz Leistungssport“), Ablauf optional. */
export const licensesSchema = z.object({
  licenses: z.array(z.object({ name: z.string().trim().min(1).max(100), validUntil: day.nullable().optional() }).strict()).max(10),
}).strict();
export type License = z.infer<typeof licensesSchema>["licenses"][number];

/** Leihe: Richtung, anderer Verein, Zeitraum (Tage inklusive). */
export const LOAN_DIRECTIONS = ["in", "out"] as const;
export const LOAN_DE: Readonly<Record<(typeof LOAN_DIRECTIONS)[number], string>> = { in: "ausgeliehen von", out: "verliehen an" };
export const loanSchema = z.object({
  direction: z.enum(LOAN_DIRECTIONS),
  otherClub: z.string().trim().min(1).max(100),
  startsOn: day,
  endsOn: day,
  note: z.string().trim().max(300).optional(),
}).strict().refine((v) => v.endsOn >= v.startsOn, { message: "Ende darf nicht vor dem Beginn liegen", path: ["endsOn"] });

/** Vereinswechsel: Zugang von oder Abgang zu einem anderen Verein, an einem Tag. */
export const clubTransferSchema = z.object({
  direction: z.enum(LOAN_DIRECTIONS),
  otherClub: z.string().trim().min(1).max(100),
  transferredOn: day,
  note: z.string().trim().max(300).optional(),
}).strict();

/** Hinweis „zur Löschung fällig“ für Ehemalige nach so vielen Monaten ohne Team; null = aus. */
export const formerReviewSchema = z.object({ months: z.number().int().min(6, "Frist zwischen 6 und 120 Monaten").max(120, "Frist zwischen 6 und 120 Monaten").nullable() }).strict();

/** Ehemalige gesammelt anonymisieren (Admin). */
export const bulkAnonymizeSchema = z.object({ playerIds: z.array(z.string().uuid()).min(1).max(200) }).strict();

/** Ab wann ein Ehemaliger als „zur Löschung fällig“ gilt (YYYY-MM-DD): Ende der letzten Mitgliedschaft plus Monate. */
export function formerReviewDue(formerSince: string, months: number): string {
  const [y, m, d] = formerSince.split("-").map(Number) as [number, number, number];
  const due = new Date(Date.UTC(y, m - 1 + months, d));
  return due.toISOString().slice(0, 10);
}

/** M10: Hallen und Eisflächen. */
export const VENUE_KINDS = ["ice", "hall", "other"] as const;
export type VenueKind = (typeof VENUE_KINDS)[number];
export const VENUE_KIND_DE: Record<VenueKind, string> = { ice: "Eisfläche", hall: "Halle", other: "Sonstiges" };
export const venueSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(VENUE_KINDS).default("ice"),
  address: z.string().trim().max(200).nullable().optional(),
  /** M22: Betreiber der Halle. */
  partnerId: z.string().uuid().nullable().optional(),
}).strict();
export const venueUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(VENUE_KINDS).optional(),
  address: z.string().trim().max(200).nullable().optional(),
  /** M22: Betreiber der Halle. */
  partnerId: z.string().uuid().nullable().optional(),
  archived: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });
/** Belegung höchstens 45 Tage auf einmal. */
export const OCCUPANCY_MAX_DAYS = 45;

/** M10 Teil E: Eiszeit-Kontingente (wöchentliche Blöcke je Halle, einem Team zugeteilt). Zeiten in Vereinszeit. */
export const WEEKDAY_DE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit als HH:MM");
export const iceSlotSchema = z.object({
  teamId: z.string().uuid(),
  weekday: z.number().int().min(1).max(7),
  startsAt: hhmm,
  endsAt: hhmm,
  validFrom: day,
  validTo: day.nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
}).strict()
  .refine((v) => v.endsAt > v.startsAt, { message: "Ende muss nach dem Beginn liegen", path: ["endsAt"] })
  .refine((v) => !v.validTo || v.validTo >= v.validFrom, { message: "„Gültig bis“ liegt vor „gültig ab“", path: ["validTo"] });
export type IceSlotInput = z.infer<typeof iceSlotSchema>;

export interface IceSlotLike { teamId: string; weekday: number; startsAt: string; endsAt: string; validFrom: string; validTo: string | null }

/**
 * Liegt ein Termin (UTC) vollständig in einem Block des Teams? Ortszeit über `tz`, Uhrzeiten "HH:MM" (Sekunden werden ignoriert).
 * Termine über Mitternacht liegen nie in einem Block (Blöcke enden spätestens 23:59).
 */
export function inIceSlot(range: { startsAt: Date; endsAt: Date }, teamId: string, slots: IceSlotLike[], tz: string): boolean {
  const s = utcToLocal(range.startsAt, tz), e = utcToLocal(range.endsAt, tz);
  const date = s.slice(0, 10);
  if (e.slice(0, 10) !== date) return false;
  const from = s.slice(11, 16), to = e.slice(11, 16);
  const wd = ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return slots.some((x) => x.teamId === teamId && x.weekday === wd && x.validFrom <= date && (!x.validTo || x.validTo >= date)
    && x.startsAt.slice(0, 5) <= from && x.endsAt.slice(0, 5) >= to);
}

/** M12: Ziel einer Mitteilung (genau eines der Felder). */
const announcementTargetSchema = z.union([
  z.object({ teamId: z.string().uuid() }).strict(),
  z.object({ groupId: z.string().uuid() }).strict(),
  z.object({ club: z.literal(true) }).strict(),
  /** M14: Teilgruppe eines Teams. */
  z.object({ subgroupId: z.string().uuid() }).strict(),
]);
export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 5000;
export const POLL_OPTIONS_MAX = 10;
/** M12: Ergebnis einer anonymen Abstimmung erst ab so vielen Stimmen (sonst ist eine Einzelstimme ablesbar). */
export const ANONYMOUS_RESULT_MIN = 3;
export const announcementTargetsSchema = z.object({ targets: z.array(announcementTargetSchema).min(1, "Mindestens ein Empfänger").max(30) }).strict();
export const announcementCreateSchema = z.object({
  targets: z.array(announcementTargetSchema).min(1, "Mindestens ein Empfänger").max(30),
  title: z.string().trim().min(1).max(ANNOUNCEMENT_TITLE_MAX).regex(/^[^\r\n]*$/, "Titel nur in einer Zeile"),
  body: z.string().trim().min(1).max(ANNOUNCEMENT_BODY_MAX),
  /** Gegen doppeltes Senden (Doppelklick): gleiche Kennung vom selben Absender = dieselbe Mitteilung. */
  clientId: z.string().uuid(),
  poll: z.object({
    question: z.string().trim().min(1).max(200),
    options: z.array(z.string().trim().min(1).max(80)).min(2, "Mindestens zwei Antworten").max(POLL_OPTIONS_MAX),
    multi: z.boolean().default(false),
    anonymous: z.boolean().default(false),
    closesAt: iso.nullable().optional(),
  }).strict().optional(),
}).strict();
export const pollVoteSchema = z.object({
  /** Bei Team-Abstimmungen: für welchen Spieler (Eltern stimmen stellvertretend). Sonst leer = für sich selbst. */
  playerId: z.string().uuid().optional(),
  optionIds: z.array(z.string().uuid()).min(1, "Bitte eine Antwort wählen").max(POLL_OPTIONS_MAX),
}).strict();
export const searchQuerySchema = z.object({ q: z.string().trim().min(2, "Mindestens 2 Zeichen").max(80) });
