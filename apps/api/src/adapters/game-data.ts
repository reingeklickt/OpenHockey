import Papa from "papaparse";
import { addDaysKeepLocalTime, localToUtc } from "@openhockey/shared";
import { defaultLocation } from "../game-import";
import { extraCells, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, parseDay } from "../csv-import";

/**
 * M15 Teil C (Plan Abschnitt „Verbandsdaten“): austauschbare Schnittstelle für Spielplan und Spielberichte von außen.
 * Jeder Adapter liefert ein eigenes, neutrales Format; der Import ist idempotent über (club_id, source, external_id).
 * Eingebaut ist nur der CSV-Spielplan (Ersatzweg). Anbieter-Adapter kommen nach D1, wenn ein Verein einen Schlüssel hat.
 */
export interface Fixture {
  /** Kennung beim Anbieter bzw. in der Datei; bleibt bei erneutem Import gleich. */
  externalId: string;
  startsAt: Date;
  endsAt: Date;
  opponent: string;
  /** true = Heimspiel, false = Auswärts, null = neutral. */
  home: boolean | null;
  location: string;
  competition: string | null;
  /** Zeile in der Quelle (für Meldungen). */
  line: number;
}
export interface FixtureResult { fixtures: Fixture[]; errors: { line: number; message: string }[] }

export interface GameDataAdapter {
  /** Wert für `games.source`. */
  readonly source: "import";
  /** Präfix der Kennung, damit zwei Adapter sich nicht in die Quere kommen. */
  readonly prefix: string;
  listFixtures(): Promise<FixtureResult>;
}

const COLUMNS: Record<string, keyof Row> = {
  datum: "date", uhrzeit: "time", beginn: "time", ende: "end", gegner: "opponent", heim: "home", heim_auswaerts: "home", "heim_auswärts": "home",
  halle: "location", ort: "location", wettbewerb: "competition", spielnummer: "id", spiel_nr: "id", nummer: "id",
};
interface Row { date: string; time: string; end: string; opponent: string; home: string; location: string; competition: string; id: string }
const HOME: Record<string, boolean | null> = { heim: true, h: true, ja: true, auswärts: false, auswaerts: false, a: false, nein: false, neutral: null, n: null, "": null };
export const DEFAULT_GAME_MINUTES = 120;

const time = (v: string) => (/^([01]?\d|2[0-3]):([0-5]\d)$/.test(v) ? v.padStart(5, "0") : null);

/**
 * Spielplan als CSV: datum, uhrzeit, gegner, heim (heim/auswärts), halle; optional ende, wettbewerb, spielnummer.
 * Kennung: Spielnummer, sonst Datum + Gegner (eine verschobene Uhrzeit bleibt dasselbe Spiel). Grenzen wie der Spielerimport aus M4.
 */
export function csvFixtureAdapter(csv: string, tz: string): GameDataAdapter {
  return {
    source: "import",
    prefix: "csv",
    async listFixtures() { return parseFixtureCsv(csv, tz); },
  };
}

export function parseFixtureCsv(csv: string, tz: string): FixtureResult {
  const errors: FixtureResult["errors"] = [];
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) return { fixtures: [], errors: [{ line: 0, message: "Datei ist größer als 1 MB" }] };
  const parsed = Papa.parse<string[]>(csv.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t"] });
  for (const e of parsed.errors) if (e.code !== "UndetectableDelimiter") errors.push({ line: (e.row ?? 0) + 1, message: "Datei ist keine gültige CSV (Anführungszeichen prüfen)" });
  const data = parsed.data;
  if (data.length === 0) return { fixtures: [], errors: [{ line: 0, message: "Datei ist leer" }] };
  const header = data[0]!.map((h) => COLUMNS[h.trim().toLowerCase().replace(/[\s/-]+/g, "_")] ?? null);
  if (!["date", "time", "opponent"].every((c) => header.includes(c as keyof Row))) {
    return { fixtures: [], errors: [{ line: 1, message: "Kopfzeile braucht die Spalten datum, uhrzeit, gegner (optional: heim, halle, ende, wettbewerb, spielnummer)" }] };
  }
  if (data.length - 1 > IMPORT_MAX_ROWS) return { fixtures: [], errors: [{ line: 0, message: `Höchstens ${IMPORT_MAX_ROWS} Zeilen je Import` }] };
  const fixtures: Fixture[] = [];
  const seen = new Map<string, number>();
  data.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const r = { date: "", time: "", end: "", opponent: "", home: "", location: "", competition: "", id: "" } as Row;
    header.forEach((k, j) => { if (k) r[k] = (cells[j] ?? "").trim(); });
    const fail = (message: string) => errors.push({ line, message });
    const extra = extraCells(data[0]!, cells);
    if (extra) return fail(extra);
    if (Object.values(r).some((v) => /^[=+\-@\t\r]/.test(v))) return fail("Zelle beginnt mit =, +, -, @ (nicht erlaubt)");
    if (/\uFFFD/.test(Object.values(r).join(""))) return fail("Umlaute kaputt: Datei bitte als \"CSV UTF-8\" speichern");
    const day = parseDay(r.date);
    if (!day) return fail("Datum als TT.MM.JJJJ angeben");
    const start = time(r.time);
    if (!start) return fail("Uhrzeit als HH:MM angeben");
    if (!r.opponent) return fail("Gegner fehlt");
    if (r.opponent.length > 80 || r.location.length > 120 || r.competition.length > 80 || r.id.length > 60) return fail("Eintrag zu lang");
    const home = HOME[r.home.toLowerCase()];
    if (home === undefined) return fail("Heim als „heim“, „auswärts“ oder leer angeben");
    const startsAt = localToUtc(`${day}T${start}`, tz);
    let endsAt = new Date(startsAt.getTime() + DEFAULT_GAME_MINUTES * 60_000);
    if (r.end) {
      const end = time(r.end);
      if (!end) return fail("Ende als HH:MM angeben");
      endsAt = localToUtc(`${day}T${end}`, tz);
      if (endsAt <= startsAt) endsAt = addDaysKeepLocalTime(endsAt, 1, tz);
    }
    const externalId = r.id ? `id:${r.id}` : `${day}|${r.opponent.toLowerCase()}`;
    if (seen.has(externalId)) return fail(`Doppelt in der Datei (wie Zeile ${seen.get(externalId)})`);
    seen.set(externalId, line);
    fixtures.push({ externalId, startsAt, endsAt, opponent: r.opponent, home, location: r.location || defaultLocation(home, r.opponent), competition: r.competition || null, line });
  });
  return { fixtures, errors };
}
