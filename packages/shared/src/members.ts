import { z } from "zod";
import { daySchema, isPhoneText, PHONE_TEXT } from "./schemas";

/**
 * M27 Mitglieder und Adressen (docs/Mitglieder-Plan.md). Ein Adresseintrag ist eine Person oder eine Organisation; Mitglied ist, wer einen
 * laufenden Zeitraum hat. `userId` nimmt bewusst kein Schema an (alle sind strict): Ein Konto hängt nur über eine bestätigte Einladung am Eintrag.
 */
export const GENDERS = ["f", "m", "d"] as const;
export type Gender = (typeof GENDERS)[number];
export const ENTRY_KINDS = ["person", "organization"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const ENTRY_FIELD_TYPES = ["text", "number", "date", "boolean", "choice"] as const;
export type EntryFieldType = (typeof ENTRY_FIELD_TYPES)[number];
/** Eigene Felder je Verein, damit das Adressbuch nicht zur Sammelstelle wird. */
export const MAX_ENTRY_FIELDS = 30;
/** Löschfrist ab dem Tag, an dem der Zweck weggefallen ist (Plan Abschnitt 6, gleiche Frist wie das Konto-Archiv). */
export const ADDRESS_RETENTION_DAYS = 365;
export const ADDRESS_PAGE_SIZE = 50;
/**
 * Auswahl der Liste. `members`: laufende Mitgliedschaft; `future`: beginnt erst; `former`: nur beendete; `others`: nie Mitglied.
 */
export const ENTRY_STATUSES = ["members", "future", "former", "others", "all"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v)).nullable().optional();
const name = z.string().trim().min(1).max(60);
const title = z.string().trim().min(1).max(60);
const email = z.union([z.literal("").transform(() => null), z.string().trim().toLowerCase().email().max(200)]).nullable().optional();
const birthDate = daySchema.refine((d) => d >= "1900-01-01" && d <= new Date().toISOString().slice(0, 10), "Ungültiges Datum").nullable().optional();
const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Land als zwei Buchstaben, z. B. DE");

/** Wert eines eigenen Felds; ob er zum Typ passt, prüft `entryFieldValue`. `null` entfernt ihn. */
const extra = z.record(uuid, z.union([z.string().max(500), z.number(), z.boolean(), z.null()]));
const range = { validFrom: daySchema, validTo: daySchema.nullable().optional() };
const ordered = (v: { validFrom?: string | null; validTo?: string | null }) => !v.validFrom || !v.validTo || v.validTo >= v.validFrom;
const ORDER_TEXT = { message: "Das Ende liegt vor dem Beginn" };

export const membershipSchema = z.object({ typeId: uuid, ...range }).strict().refine(ordered, ORDER_TEXT);
export const membershipUpdateSchema = z.object({ typeId: uuid, ...range }).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" }).refine(ordered, ORDER_TEXT);
export const entryAreaSchema = z.object({ areaId: uuid, ...range }).strict().refine(ordered, ORDER_TEXT);
export const entryAreaUpdateSchema = z.object(range).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" }).refine(ordered, ORDER_TEXT);
const labels = z.array(z.object({ labelId: uuid, until: daySchema.nullable().default(null) }).strict()).max(50)
  .refine((v) => new Set(v.map((x) => x.labelId)).size === v.length, { message: "Jedes Kennzeichen nur einmal" });

const contact = {
  street: text(120), postalCode: text(12), city: text(80), country: country.optional(), email, phone: text(40).refine((v) => !v || isPhoneText(v), PHONE_TEXT),
  memberNumber: text(20), hideAddress: z.boolean().optional(), extra: extra.optional(),
};
const person = { firstName: name, lastName: name, birthDate, gender: z.enum(GENDERS).nullable().optional() };
/** Neuer Eintrag. Ohne Zweck (Mitgliedschaft, Kennzeichen oder Kind) lehnt die API ab. */
const purpose = { membership: membershipSchema.optional(), areaIds: z.array(uuid).max(30).optional(), labels: labels.optional() };
export const addressEntrySchema = z.union([
  z.object({ kind: z.literal("person"), ...person, ...contact, ...purpose, /** Sorgeberechtigt für dieses Kind. */ guardianOf: uuid.optional(), familyWith: uuid.optional() }).strict(),
  // Mit Spieler: Name und Geburtsdatum kommen von dort.
  z.object({ kind: z.literal("person"), playerId: uuid, gender: person.gender, ...contact, ...purpose, familyWith: uuid.optional() }).strict(),
  z.object({ kind: z.literal("organization"), orgName: z.string().trim().min(1).max(120), ...contact, labels: labels.optional() }).strict(),
]);
export type AddressEntryInput = z.output<typeof addressEntrySchema>;

export const addressEntryUpdateSchema = z.object({
  firstName: name, lastName: name, birthDate, gender: person.gender, orgName: z.string().trim().min(1).max(120), ...contact, labels,
  /** Spieler verknüpfen, `null` löst die Verknüpfung (Name und Geburtsdatum gehen dann an den Eintrag). */
  playerId: uuid.nullable(),
  /** In die Familie dieses Eintrags aufnehmen, `null`: aus der Familie nehmen. */
  familyWith: uuid.nullable(), familyName: title,
  /** Sorgeberechtigte vollständig, selbst Einträge. */
  guardianIds: z.array(uuid).max(4),
  /** Anschrift auch für diese Familienmitglieder übernehmen. Niemand ist vorausgewählt (Umzug nach Trennung). */
  addressAlsoFor: z.array(uuid).max(20),
}).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

/** Filter der Liste. Herunterladen und Sammeländerung nehmen denselben, damit sie genau die gezeigten Einträge treffen. */
export const addressFilterSchema = z.object({
  q: z.string().trim().max(80).optional(), status: z.enum(ENTRY_STATUSES).default("members"),
  typeId: uuid.optional(), areaId: uuid.optional(), labelId: uuid.optional(),
});
export type AddressFilter = z.output<typeof addressFilterSchema>;
export const addressListSchema = addressFilterSchema.extend({ page: z.coerce.number().int().min(1).max(10_000).default(1) });

export const memberSettingsSchema = z.object({ nextNumber: z.number().int().min(1).max(99_999_999) }).strict();
const sort = z.number().int().min(0).max(9999).optional();
/** Mitgliedsarten und Kennzeichen. */
export const namedItemSchema = z.object({ name: title }).strict();
export const namedItemUpdateSchema = z.object({ name: title, sort, archived: z.boolean() }).partial().strict().refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

const options = z.array(title).max(30).refine((v) => new Set(v).size === v.length, { message: "Jede Auswahl nur einmal" });
const fieldFlags = { selfVisible: z.boolean(), selfEditable: z.boolean(), deleteAtExit: z.boolean() };
export const entryFieldSchema = z.object({
  name: title, type: z.enum(ENTRY_FIELD_TYPES), options: options.default([]),
  selfVisible: fieldFlags.selfVisible.default(false), selfEditable: fieldFlags.selfEditable.default(false), deleteAtExit: fieldFlags.deleteAtExit.default(false),
}).strict().refine((v) => (v.type === "choice") === (v.options.length > 0), { message: "Eine Auswahl braucht mindestens einen Eintrag, andere Felder keinen" });
/** Der Typ bleibt fest: Vorhandene Werte passten sonst nicht mehr. */
export const entryFieldUpdateSchema = z.object({ name: title, options, ...fieldFlags, sort, archived: z.boolean() }).partial().strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Keine Änderung angegeben" });

/** Passt `value` zum Feld? Ergebnis ist der gespeicherte Wert, `undefined` = passt nicht. */
export function entryFieldValue(f: { type: EntryFieldType; options: readonly string[] }, value: string | number | boolean): string | number | boolean | undefined {
  if (f.type === "boolean") return typeof value === "boolean" ? value : undefined;
  if (f.type === "number") return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (f.type === "date") return daySchema.safeParse(v).success ? v : undefined;
  if (f.type === "choice") return f.options.includes(v) ? v : undefined;
  return v || undefined;
}

/** Spieler mit Adresseintrag anonymisieren: nur die sportlichen Daten (Eintrag bleibt mit Name) oder die ganze Person. */
export const anonymizeSchema = z.object({ keepEntry: z.boolean().default(false) }).strict();
