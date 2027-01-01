import { z } from "zod";
import { addressFilterSchema, type Gender } from "./members";
import { daySchema } from "./schemas";

/**
 * M27 Teil B: Listen herunterladen, mehrere Einträge ändern, doppelte zusammenführen (docs/Mitglieder-Plan.md, Abschnitt 7).
 */
const uuid = z.string().uuid();

// ---------- Herunterladen ----------

/** Feste Spalten in der Reihenfolge der Datei. Schlüssel bleiben stabil, damit gespeicherte Listen weiter passen. */
export const ADDRESS_EXPORT_FIELDS = [
  "member_number", "last_name", "first_name", "organization", "birth_date", "gender", "street", "postal_code", "city", "country", "email", "phone",
  "type", "joined", "left", "areas", "family", "guardians", "guardian_contacts", "labels",
] as const;
export type AddressExportField = (typeof ADDRESS_EXPORT_FIELDS)[number];
/** Kopfzeile. Wo es die Spalte im Import gibt, heißt sie gleich (Groß- und Kleinschreibung und Umlaute zählen dort nicht). */
export const ADDRESS_EXPORT_HEADERS: Readonly<Record<"de" | "en", Readonly<Record<AddressExportField, string>>>> = {
  de: {
    member_number: "Mitgliedsnummer", last_name: "Nachname", first_name: "Vorname", organization: "Organisation", birth_date: "Geburtsdatum", gender: "Geschlecht", street: "Straße", postal_code: "PLZ", city: "Ort",
    country: "Land", email: "E-Mail", phone: "Telefon", type: "Mitgliedsart", joined: "Eintritt", left: "Austritt", areas: "Abteilungen", family: "Familie", guardians: "Sorgeberechtigte",
    guardian_contacts: "Kontakt Sorgeberechtigte", labels: "Kennzeichen",
  },
  en: {
    member_number: "Member number", last_name: "Last name", first_name: "First name", organization: "Organisation", birth_date: "Date of birth", gender: "Gender", street: "Street", postal_code: "Postcode", city: "Town",
    country: "Country", email: "Email", phone: "Phone", type: "Membership type", joined: "Joined", left: "Left", areas: "Departments", family: "Family", guardians: "Legal guardians",
    guardian_contacts: "Guardian contact details", labels: "Labels",
  },
};
export const ADDRESS_GENDER_LABELS: Readonly<Record<"de" | "en", Readonly<Record<Gender, string>>>> = {
  de: { f: "weiblich", m: "männlich", d: "divers" }, en: { f: "female", m: "male", d: "non-binary" },
};
/** Spalte eines eigenen Felds: `field:<ID>`. */
export const exportFieldId = (key: string) => (key.startsWith("field:") ? key.slice(6) : null);
const columns = z.array(z.union([z.enum(ADDRESS_EXPORT_FIELDS), z.string().regex(/^field:[0-9a-f-]{36}$/)])).min(1, "Bitte mindestens ein Feld auswählen").max(60)
  .refine((v) => new Set(v).size === v.length, { message: "Jedes Feld nur einmal" });
export const addressExportSchema = z.object({ filter: addressFilterSchema.strict(), fields: columns }).strict();

/** Gespeicherte Liste: nur Auswahl und Spalten, nie Personen. Deshalb ohne Suchtext, der meist ein Name ist. */
export const entryListSchema = z.object({ name: z.string().trim().min(1).max(60), filter: addressFilterSchema.omit({ q: true }).strict(), fields: columns }).strict();
export const MAX_ENTRY_LISTS = 50;

// ---------- Sammeländerung ----------

/** Genau eine Änderung je Lauf. `validFrom` ist der erste, `validTo` der letzte Tag. */
export const bulkChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("type"), typeId: uuid, validFrom: daySchema }).strict(),
  z.object({ kind: z.literal("area-add"), areaId: uuid, validFrom: daySchema }).strict(),
  z.object({ kind: z.literal("area-end"), areaId: uuid, validTo: daySchema }).strict(),
  z.object({ kind: z.literal("label-add"), labelId: uuid, until: daySchema.nullable().default(null) }).strict(),
  z.object({ kind: z.literal("label-remove"), labelId: uuid }).strict(),
  z.object({ kind: z.literal("field"), fieldId: uuid, value: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]) }).strict(),
]);
export type BulkChange = z.output<typeof bulkChangeSchema>;
export const bulkSchema = z.object({
  filter: addressFilterSchema.strict(), change: bulkChangeSchema,
  /** Prüfsumme der Vorschau. Ohne sie bleibt es bei der Vorschau. */
  checksum: z.string().length(64).optional(),
}).strict();

// ---------- Aus dem Kader übernehmen ----------

export const adoptSchema = z.object({
  players: z.array(z.object({ playerId: uuid, /** Vorhandener Eintrag, der dazugehört; sonst entsteht ein neuer. */ entryId: uuid.nullable().default(null) }).strict()).min(1).max(1000)
    .refine((v) => new Set(v.map((x) => x.playerId)).size === v.length, { message: "Jeder Spieler nur einmal" }),
  /** Für neue Einträge. Ohne `validFrom` zählt der erste Tag im Kader. */
  typeId: uuid, validFrom: daySchema.nullable().default(null),
}).strict();

// ---------- Zusammenführen ----------

/** Angaben, zwischen denen man wählt, wenn beide Einträge etwas anderes sagen. `name` und `address` gehören je zusammen. */
export const MERGE_FIELDS = ["name", "birthDate", "gender", "address", "email", "phone", "memberNumber"] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export const mergeSchema = z.object({
  keepId: uuid, dropId: uuid,
  /** Felder, bei denen der aufgelöste Eintrag gilt (auch `field:<ID>`). Sonst gilt der behaltene; was dort leer ist, kommt immer vom anderen. */
  take: z.array(z.union([z.enum(MERGE_FIELDS), z.string().regex(/^field:[0-9a-f-]{36}$/)])).max(60).default([]),
}).strict().refine((v) => v.keepId !== v.dropId, { message: "Bitte zwei verschiedene Einträge wählen" });

export interface DayRange { key: string; from: string; to: string | null }
const dayAfter = (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10);
const dayBefore = (d: string) => new Date(Date.parse(d) - 86_400_000).toISOString().slice(0, 10);

/**
 * Zeiträume zweier Einträge ohne Überschneidung (letzter Tag zählt mit, `null` = läuft). Wo sich beide überschneiden, gilt `keep`; der Rest von
 * `drop` bleibt stehen. Lückenlos aufeinander folgende Zeiträume mit gleichem `key` werden einer. `exclusive`: Auch verschiedene Schlüssel dürfen
 * sich nicht überschneiden (Mitgliedschaft), sonst nur gleiche (Abteilungen).
 */
export function mergeRanges(keep: readonly DayRange[], drop: readonly DayRange[], exclusive: boolean): DayRange[] {
  const rest = drop.flatMap((d) => keep.filter((k) => exclusive || k.key === d.key).reduce<DayRange[]>((parts, k) => parts.flatMap((p) => {
    if ((p.to !== null && p.to < k.from) || (k.to !== null && k.to < p.from)) return [p];
    return [
      ...(p.from < k.from ? [{ ...p, to: dayBefore(k.from) }] : []),
      ...(k.to !== null && (p.to === null || p.to > k.to) ? [{ ...p, from: dayAfter(k.to) }] : []),
    ];
  }), [d]));
  const out: DayRange[] = [];
  for (const r of [...keep, ...rest].sort((a, b) => a.key.localeCompare(b.key) || a.from.localeCompare(b.from))) {
    const last = out.at(-1);
    if (last && last.key === r.key && last.to !== null && dayAfter(last.to) === r.from) last.to = r.to;
    else out.push({ ...r });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/** Name zum Vergleichen: klein, ohne Akzente, Umlaute ausgeschrieben, nur Buchstaben und Ziffern. */
export const plainName = (v: string) => v.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "");

export interface DuplicateCandidate { id: string; kind: "person" | "organization"; firstName: string | null; lastName: string | null; orgName: string | null; birthDate: string | null; email: string | null }
/**
 * Wahrscheinlich doppelte Einträge: gleicher Name und kein Widerspruch beim Geburtsdatum, oder gleiche E-Mail und ähnlicher Vorname.
 * Geschwister teilen sich oft eine E-Mail, verschiedene Geburtsdaten schließen ein Paar deshalb immer aus.
 */
export function findDuplicates(entries: readonly DuplicateCandidate[]): [string, string][] {
  const groups = new Map<string, DuplicateCandidate[]>();
  const add = (key: string, x: DuplicateCandidate) => { const g = groups.get(key); if (g) g.push(x); else groups.set(key, [x]); };
  for (const x of entries) {
    add(x.kind === "organization" ? `o|${plainName(x.orgName!)}` : `p|${plainName(x.lastName!)}|${plainName(x.firstName!)}`, x);
    if (x.email) add(x.kind === "organization" ? `oe|${x.email}` : `pe|${x.email}|${plainName(x.firstName!).slice(0, 3)}`, x);
  }
  const pairs = new Map<string, [string, string]>();
  for (const g of groups.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const a = g[i]!, b = g[j]!;
    if (a.birthDate && b.birthDate && a.birthDate !== b.birthDate) continue;
    const ids = [a.id, b.id].sort() as [string, string];
    pairs.set(ids.join("|"), ids);
  }
  return [...pairs.values()];
}
