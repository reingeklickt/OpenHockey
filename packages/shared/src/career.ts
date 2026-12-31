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

const text = z.string().trim().min(1).max(120);
const seasonName = z.string().trim().min(1).max(60);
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
  unit: z.string().trim().max(20).nullable(),
  valueType: z.string().max(20),
  better: z.enum(METRIC_BETTER),
  /** Welcher Versuch zählt (nur Tests). */
  pick: z.enum(TEST_PICKS).optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  /** Schlüssel aus der OpenHockey-Vorlage: überall gleich gemeint. */
  standard: z.boolean(),
});
const section = z.object({
  /** Kennung des Spielers im Verein, der die Angaben erhoben hat. Bleibt gleich, damit eine neuere Datei die ältere ersetzt. */
  id: z.uuid(),
  club: text,
  /** Zeitpunkt der Ausfuhr. */
  updatedAt: z.iso.datetime(),
  stations: z.array(station).max(200),
  metrics: z.record(metricKey, metric).refine((m) => Object.keys(m).length <= 300, { message: "Höchstens 300 Werte" }),
  seasonStats: z.array(z.object({ team: text, season: seasonName, position: z.enum(POSITIONS).optional(), values: z.record(metricKey, z.number()) })).max(100),
  tests: z.array(z.object({ metric: metricKey, heldOn: z.iso.date(), attempts: z.array(z.number()).min(1).max(TEST_MAX_ATTEMPTS) })).max(2000),
  honours: z.array(z.object({ title: text, season: seasonName.optional(), club: text.optional(), team: text.optional(), enteredBy })).max(100),
}).superRefine((s, ctx) => {
  const known = (key: string) => Object.hasOwn(s.metrics, key);
  s.tests.forEach((t, i) => { if (!known(t.metric)) ctx.addIssue({ code: "custom", path: ["tests", i, "metric"], message: "Wert ohne Beschreibung in metrics" }); });
  s.seasonStats.forEach((x, i) => {
    for (const key of Object.keys(x.values)) if (!known(key)) ctx.addIssue({ code: "custom", path: ["seasonStats", i, "values", key], message: "Wert ohne Beschreibung in metrics" });
  });
});
export type CareerSection = z.infer<typeof section>;

export const careerFileSchema = z.object({
  format: z.literal(CAREER_FORMAT),
  version: z.literal(CAREER_VERSION),
  exportedAt: z.iso.datetime(),
  player: z.object({ firstName: text, lastName: z.string().trim().max(120), birthDate: z.iso.date() }),
  sections: z.array(section).min(1).max(20),
});
export type CareerFile = z.infer<typeof careerFileSchema>;

/** Station bei einem anderen Verein oder Erfolg, von Hand eingetragen. Ohne `clubName` gilt der eigene Verein. */
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
export const CAREER_ENTRY_KINDS = ["station", "honour"] as const;
export const careerEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("station"), clubName: text, team: optionalText(120), season: optionalText(60) }).strict(),
  z.object({ kind: z.literal("honour"), title: text, clubName: optionalText(120), team: optionalText(120), season: optionalText(60) }).strict(),
]);
/** Obergrenze je Spieler und Art, damit die Karrieredatei in ihren Grenzen bleibt. */
export const CAREER_MAX_ENTRIES = 100;
