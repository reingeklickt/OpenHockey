import { z } from "zod";
import { METRIC_BETTER, METRIC_KEY, POSITIONS, TEST_MAX_ATTEMPTS, TEST_PICKS } from "./metrics";

/**
 * M24 Karrieredatei (docs/Karrieredatei.md): Stationen, Saisonstatistik, Testergebnisse und Erfolge eines Spielers zum Mitnehmen.
 * Das Format ist öffentlich beschrieben. Neue freiwillige Felder ändern die Version nicht (Unbekanntes fällt beim Lesen weg),
 * eine neue Version gibt es nur, wenn sich die Bedeutung ändert. `docs/karrieredatei.schema.json` entsteht aus diesem Schema.
 */
export const CAREER_FORMAT = "openhockey-karriere";
export const CAREER_VERSION = 1;
export const CAREER_MAX_BYTES = 1024 * 1024;

/** Nullzeichen und halbe Ersatzzeichen kann Postgres nicht als JSON speichern. */
const storable = (v: string) => !/[\0]|\p{Surrogate}/u.test(v);
const UNSTORABLE = { message: "Unzulässiges Zeichen" };
const text = z.string().trim().min(1).max(120).refine(storable, UNSTORABLE);
const seasonName = z.string().trim().min(1).max(60).refine(storable, UNSTORABLE);
/** Weit über jedem echten Wert, aber klein genug, dass Mittelwerte nie überlaufen. */
const amount = z.number().min(-1e9).max(1e9);
const metricKey = z.string().regex(METRIC_KEY);
const membershipKind = z.enum(["primary", "secondary", "guest"]);
const enteredBy = z.enum(["family", "club"]);

const station = z.object({
  /** Nur bei Stationen in anderen Vereinen, die hier von Hand eingetragen sind. */
  club: text.optional(),
  team: text.optional(),
  season: seasonName.optional(),
  from: z.iso.date().optional(),
  /** Letzter Tag. Fehlt, solange die Station läuft. */
  to: z.iso.date().optional(),
  kind: membershipKind.optional(),
  position: z.enum(POSITIONS).optional(),
  enteredBy: enteredBy.optional(),
});
const metric = z.object({
  name: text,
  unit: z.string().trim().max(20).refine(storable, UNSTORABLE).nullable(),
  valueType: z.string().max(20).refine(storable, UNSTORABLE),
  better: z.enum(METRIC_BETTER),
  /** Welcher Versuch zählt (nur Tests). */
  pick: z.enum(TEST_PICKS).optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  /** Schlüssel aus der OpenHockey-Vorlage: überall gleich gemeint. */
  standard: z.boolean(),
});
export const careerSectionSchema = z.object({
  /** Kennung des Spielers im Verein, der die Angaben erhoben hat. Bleibt gleich, damit eine neuere Datei die ältere ersetzt. */
  id: z.uuid(),
  club: text,
  /** Zeitpunkt der Ausfuhr. */
  updatedAt: z.iso.datetime(),
  stations: z.array(station).max(200),
  metrics: z.record(metricKey, metric).refine((m) => Object.keys(m).length <= 300, { message: "Höchstens 300 Werte" }),
  seasonStats: z.array(z.object({ team: text, season: seasonName, position: z.enum(POSITIONS).optional(), values: z.record(metricKey, amount) })).max(100),
  tests: z.array(z.object({ metric: metricKey, heldOn: z.iso.date(), attempts: z.array(amount).min(1).max(TEST_MAX_ATTEMPTS) })).max(2000),
  honours: z.array(z.object({ title: text, season: seasonName.optional(), club: text.optional(), team: text.optional(), enteredBy })).max(100),
}).superRefine((s, ctx) => {
  const known = (key: string) => Object.hasOwn(s.metrics, key);
  s.tests.forEach((t, i) => { if (!known(t.metric)) ctx.addIssue({ code: "custom", path: ["tests", i, "metric"], message: "Wert ohne Beschreibung in metrics" }); });
  s.seasonStats.forEach((x, i) => {
    for (const key of Object.keys(x.values)) if (!known(key)) ctx.addIssue({ code: "custom", path: ["seasonStats", i, "values", key], message: "Wert ohne Beschreibung in metrics" });
  });
});
export type CareerSection = z.infer<typeof careerSectionSchema>;

export const careerFileSchema = z.object({
  format: z.literal(CAREER_FORMAT),
  version: z.literal(CAREER_VERSION),
  exportedAt: z.iso.datetime(),
  player: z.object({ firstName: text, lastName: z.string().trim().max(120).refine(storable, UNSTORABLE), birthDate: z.iso.date() }),
  sections: z.array(careerSectionSchema).min(1).max(20).refine((x) => new Set(x.map((s) => s.id)).size === x.length, { message: "Ein Abschnitt kommt doppelt vor" }),
});
export type CareerFile = z.infer<typeof careerFileSchema>;

export type CareerParsed = { ok: true; file: CareerFile } | { ok: false; message: string; details: string[]; /** Der Aufbau stimmt, nur Daten nicht. */ dates?: true };

/**
 * Prüft eine fremde Datei (oder die eigene vor der Ausgabe): Aufbau, Grenzen und Daten zwischen Geburtstag und heute. `today` im Verein,
 * mit einem Tag Spielraum für Zeitzonen. Unbekannte Felder fallen weg.
 */
export function parseCareer(input: unknown, today: string, error?: z.core.$ZodErrorMap): CareerParsed {
  const fail = (message: string, details: string[] = []): CareerParsed => ({ ok: false, message, details });
  const raw = typeof input === "object" && input !== null ? input as Record<string, unknown> : {};
  if (raw.format !== CAREER_FORMAT) {
    const isExport = raw.format === undefined && "exportedAt" in raw && ("player" in raw || "account" in raw);
    return fail(isExport ? "Das ist die Datenauskunft. Bitte die Karrieredatei wählen." : "Das ist keine Karrieredatei.");
  }
  if (typeof raw.version === "number" && raw.version > CAREER_VERSION) return fail("Diese Datei braucht eine neuere Version von OpenHockey.");
  const r = careerFileSchema.safeParse(input, error && { error });
  const where = (path: PropertyKey[], message: string) => `${path.join(".")}: ${message}`;
  const broken = "Die Karrieredatei ist beschädigt oder wurde verändert.";
  if (!r.success) return fail(broken, r.error.issues.slice(0, 3).map((i) => where(i.path, i.message)));

  const file = r.data;
  const last = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const wrong: string[] = [];
  const day = (value: string | undefined, from: string, ...path: PropertyKey[]) => {
    if (value !== undefined && (value < from || value > last)) wrong.push(where(path, `Datum ${value} liegt vor der Geburt oder in der Zukunft`));
  };
  const born = file.player.birthDate;
  day(born, "1900-01-01", "player", "birthDate");
  day(file.exportedAt.slice(0, 10), born, "exportedAt");
  file.sections.forEach((s, i) => {
    // Ein Stand in der Zukunft würde jede spätere, echte Datei als veraltet abweisen.
    day(s.updatedAt.slice(0, 10), born, "sections", i, "updatedAt");
    s.stations.forEach((x, k) => {
      day(x.from, born, "sections", i, "stations", k, "from");
      day(x.to, born, "sections", i, "stations", k, "to");
      if (x.from && x.to && x.to < x.from) wrong.push(where(["sections", i, "stations", k, "to"], "Ende muss nach dem Beginn liegen"));
    });
    s.tests.forEach((x, k) => day(x.heldOn, born, "sections", i, "tests", k, "heldOn"));
  });
  return wrong.length ? { ok: false, message: broken, details: wrong.slice(0, 3), dates: true } : { ok: true, file };
}

/** Was beim Übernehmen ausdrücklich bestätigt werden muss. `family`: Der Verein liest für die Familie ein. */
export const CAREER_CONFIRMATIONS = ["birthDate", "firstName", "family"] as const;
export type CareerConfirmation = (typeof CAREER_CONFIRMATIONS)[number];
export const careerImportSchema = z.object({ file: z.unknown(), apply: z.boolean(), confirmed: z.array(z.enum(CAREER_CONFIRMATIONS)).max(3).default([]) }).strict();

export interface CareerCounts { stations: number; seasons: number; tests: number; honours: number }
export interface CareerImportSection {
  club: string;
  updatedAt: string;
  /** `own`: Angaben dieses Vereins, die Originale sind schon hier. `older` und `same` ändern nichts. */
  status: "new" | "newer" | "same" | "older" | "own";
  counts: CareerCounts;
  /** Bisheriger Stand, nur bei `newer`. */
  before: CareerCounts | null;
  /** So viele bisherige Einträge fehlen im neueren Stand. */
  lost: number;
}
export interface CareerImportResult {
  player: CareerFile["player"];
  needs: CareerConfirmation[];
  /** Nur ein Hinweis: Nachnamen ändern sich. */
  lastNameDiffers: boolean;
  sections: CareerImportSection[];
}

/** Station bei einem anderen Verein oder Erfolg, von Hand eingetragen. Ohne `clubName` gilt der eigene Verein. */
const optionalText = (max: number) => z.string().trim().max(max).refine(storable, UNSTORABLE).optional().transform((v) => v || undefined);
export const CAREER_ENTRY_KINDS = ["station", "honour"] as const;
export const careerEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("station"), clubName: text, team: optionalText(120), season: optionalText(60) }).strict(),
  z.object({ kind: z.literal("honour"), title: text, clubName: optionalText(120), team: optionalText(120), season: optionalText(60) }).strict(),
]);
/** Obergrenze je Spieler und Art, damit die Karrieredatei in ihren Grenzen bleibt. */
export const CAREER_MAX_ENTRIES = 100;
/** Teil C: So viele Tage vor „Löschung fällig“ erinnert OpenHockey die Familie von selbst an die Karrieredatei. */
export const CAREER_REMINDER_LEAD_DAYS = 30;
/** So viele Tage hat die Familie nach einer Erinnerung, bevor das Anonymisieren ohne Hinweis geht. */
export const CAREER_REMINDER_FRESH_DAYS = 14;
