import { FITNESS_CSV_COLUMNS, FITNESS_MAX_ROWS, withSessionLoad, type FitnessAdapterId, type FitnessRow } from "@openhockey/shared";
import { csvLines, extraCells, IMPORT_MAX_BYTES, parseDay } from "../csv-import";

/**
 * v0.9.0 Teil I: austauschbare Schnittstelle für Fitnessdaten (Muster wie der Spielplan-Adapter aus M15). Jeder Adapter liefert
 * nur Tageswerte zu Schlüsseln des Wertekatalogs; der Aufrufer prüft Einwilligung, Module und schreibt die Messwerte mit
 * `source = 'adapter:<id>'` und `external_id` (doppelte Übernahme fällt heraus). Anbieter mit Kontozugang kommen später.
 */
/** `ignored`: Spalten der Kopfzeile, die kein Wert sind (außer datum und id); die Vorschau nennt sie, damit nichts still wegfällt. */
export interface FitnessResult { rows: FitnessRow[]; columns: string[]; errors: { line: number; message: string }[]; ignored: string[] }
export interface FitnessAdapter {
  readonly id: FitnessAdapterId;
  /** Liest die Werte; `modules` = eingeschaltete Bereiche, Spalten anderer Bereiche werden abgelehnt. */
  read(modules: ReadonlySet<string>): Promise<FitnessResult>;
}

export function csvFitnessAdapter(csv: string): FitnessAdapter {
  return { id: "csv", async read(modules) { return parseFitnessCsv(csv, modules); } };
}

const num = (v: string) => (/^-?\d+([.,]\d+)?$/.test(v) ? Number(v.replace(",", ".")) : null);

/**
 * Fitnessdaten als CSV: Spalte `datum` (TT.MM.JJJJ oder JJJJ-MM-TT), optional `id` (Kennung in der Quelle), dazu mindestens eine
 * Wertspalte: minuten, anstrengung, belastung, ruhepuls, schlaf_stunden. Leere Zellen bleiben leer. Kennung ohne `id`: das Datum
 * (ein Wert je Tag und Messwert). Hat eine Zeile Minuten und Anstrengung, aber keine Belastung, wird sie gerechnet.
 */
export function parseFitnessCsv(csv: string, modules: ReadonlySet<string>): FitnessResult {
  const errors: FitnessResult["errors"] = [];
  const none = (message: string, line = 0): FitnessResult => ({ rows: [], columns: [], errors: [{ line, message }], ignored: [] });
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) return none("Datei ist größer als 1 MB");
  const { data, errors: broken } = csvLines(csv);
  errors.push(...broken);
  if (data.length === 0) return none("Datei ist leer");
  const header = data[0]!.cells.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const dateCol = header.indexOf("datum");
  const idCol = header.indexOf("id");
  const valueCols = header.map((h, j) => ({ h, j, c: FITNESS_CSV_COLUMNS[h] })).filter((x) => x.c);
  // #356: Zwei gleich benannte Spalten (nach dem Angleichen) sind mehrdeutig. Unbekannte Zusatzspalten bleiben erlaubt.
  const known = header.filter((h) => h === "datum" || h === "id" || FITNESS_CSV_COLUMNS[h]);
  const twice = [...new Set(known.filter((h, i) => known.indexOf(h) !== i))];
  if (twice.length) return { rows: [], columns: [], errors: twice.map((h) => ({ line: data[0]!.line, message: `Spalte ${h} kommt doppelt vor` })), ignored: [] };
  const ignored = [...new Set(header.filter((h) => h && h !== "datum" && h !== "id" && !FITNESS_CSV_COLUMNS[h]))];
  if (dateCol < 0 || !valueCols.length) return none("Kopfzeile braucht die Spalte datum und mindestens eine dieser Spalten: minuten, anstrengung, belastung, ruhepuls, schlaf_stunden", data[0]!.line);
  const off = valueCols.filter((x) => !modules.has(x.c!.module));
  if (off.length) return none(`Diese Spalten gehören zu einem ausgeschalteten Bereich: ${off.map((x) => x.h).join(", ")}`, data[0]!.line);
  if (data.length - 1 > FITNESS_MAX_ROWS) return none(`Höchstens ${FITNESS_MAX_ROWS} Zeilen je Import`);

  const rows: FitnessRow[] = [];
  const seen = new Map<string, number>();
  data.slice(1).forEach(({ line, cells }) => {
    const fail = (message: string) => errors.push({ line, message });
    const cell = (j: number) => (cells[j] ?? "").trim();
    const extra = extraCells(data[0]!.cells, cells);
    if (extra) return fail(extra);
    if (cells.some((v) => /^[=+\-@\t\r]/.test(v.trim()) && num(v.trim()) === null)) return fail("Zelle beginnt mit =, +, -, @ (nicht erlaubt)");
    const day = parseDay(cell(dateCol));
    if (!day) return fail("Datum als TT.MM.JJJJ angeben");
    const ext = idCol >= 0 && cell(idCol) ? cell(idCol) : day;
    if (ext.length > 80) return fail("Eintrag zu lang");
    const values: Record<string, number> = {};
    for (const { h, j, c } of valueCols) {
      const raw = cell(j);
      if (!raw) continue;
      const v = num(raw);
      if (v === null || v < c!.min || v > c!.max) return fail(`${h}: Wert zwischen ${c!.min} und ${c!.max} angeben`);
      values[c!.key] = v;
    }
    if (!Object.keys(values).length) return fail("Zeile ohne Werte");
    if (seen.has(ext)) return fail(`Doppelt in der Datei (wie Zeile ${seen.get(ext)})`);
    seen.set(ext, line);
    rows.push({ line, day, externalId: ext, values: withSessionLoad(values) });
  });
  return { rows, columns: valueCols.map((x) => x.c!.key), errors, ignored };
}
