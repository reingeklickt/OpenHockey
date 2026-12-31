import Papa from "papaparse";
import { createHash } from "node:crypto";
import { z } from "zod";

/** Grenzen für einen Import: genug für einen großen Verein, klein genug für eine Transaktion. */
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 1024 * 1024;

export interface CsvPlayerRow {
  line: number;
  firstName: string;
  lastName: string;
  birthDate: string;
  team: string;
  parents: { email: string; name: string }[];
}
export interface CsvResult { rows: CsvPlayerRow[]; errors: { line: number; message: string }[] }

const COLUMNS: Record<string, string> = {
  vorname: "firstName", nachname: "lastName", geburtsdatum: "birthDate", team: "team",
  eltern_email_1: "email1", eltern_email_2: "email2", eltern_name_1: "name1", eltern_name_2: "name2",
};
const REQUIRED = ["firstName", "lastName", "birthDate"];
const email = z.string().trim().toLowerCase().email().max(200);

export const csvHash = (csv: string) => createHash("sha256").update(csv).digest("hex");

/** TT.MM.JJJJ (auch T.M.JJJJ) oder JJJJ-MM-TT -> JJJJ-MM-TT; `null` bei ungültigem Datum. */
export function parseDay(v: string): string | null {
  let y: number, m: number, d: number;
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (de) [d, m, y] = [+de[1]!, +de[2]!, +de[3]!];
  else if (iso) [y, m, d] = [+iso[1]!, +iso[2]!, +iso[3]!];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Einträge rechts neben der letzten benannten Spalte gehören zu nichts und fielen sonst still weg, etwa bei „Weg 1; Hof“ ohne
 * Anführungszeichen (#264). Leere Zellen am Ende sind erlaubt. Liefert die Meldung für die Zeile oder `null`.
 */
export function extraCells(head: readonly string[], cells: readonly string[]): string | null {
  const width = head.reduce((n, h, i) => (h.trim() ? i + 1 : n), 0);
  return cells.slice(width).some((c) => c.trim())
    ? `Mehr Einträge als Spalten in der Kopfzeile (${width}). Text mit Trennzeichen bitte in Anführungszeichen setzen.` : null;
}

/**
 * Zerlegt eine CSV-Datei (Trennzeichen `;`, `,` oder Tab). Leere Zeilen fallen weg, zählen aber für `line` mit: Die Zeilennummer
 * in einer Meldung ist die der Tabelle.
 */
export function csvLines(csv: string): { data: { line: number; cells: string[] }[]; errors: { line: number; message: string }[] } {
  const text = csv.replace(/^\uFEFF/, "");
  // Das Trennzeichen ohne leere Zeilen bestimmen: Sie zählten sonst beim Raten mit, und ein Dezimalkomma gewänne gegen `;`.
  const { delimiter } = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t"], preview: 1 }).meta;
  const parsed = Papa.parse<string[]>(text, { delimiter });
  return {
    data: parsed.data.map((cells, i) => ({ line: i + 1, cells })).filter((x) => x.cells.some((c) => c.trim())),
    errors: parsed.errors.filter((e) => e.code !== "UndetectableDelimiter").map((e) => ({ line: (e.row ?? 0) + 1, message: "Datei ist keine gültige CSV (Anführungszeichen prüfen)" })),
  };
}

/**
 * Liest eine Spielerliste (CSV, Trennzeichen `;` oder `,`, Kopfzeile Pflicht). Prüft nur die Datei selbst;
 * Teams und vorhandene Spieler prüft der Aufrufer gegen die Datenbank.
 * Zellen mit `=`, `+`, `-`, `@` am Anfang werden abgelehnt (CSV-Injection beim späteren Öffnen in Excel).
 */
export function parsePlayerCsv(csv: string, today = new Date().toISOString().slice(0, 10)): CsvResult {
  const errors: CsvResult["errors"] = [];
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) return { rows: [], errors: [{ line: 0, message: "Datei ist größer als 1 MB" }] };
  const { data, errors: broken } = csvLines(csv);
  errors.push(...broken);
  if (data.length === 0) return { rows: [], errors: [{ line: 0, message: "Datei ist leer" }] };
  const header = data[0]!.cells.map((h) => COLUMNS[h.trim().toLowerCase().replace(/[\s-]+/g, "_").replace("e_mail", "email")] ?? null);
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) return { rows: [], errors: [{ line: data[0]!.line, message: "Kopfzeile braucht die Spalten vorname, nachname, geburtsdatum (optional: team, eltern_email_1, eltern_email_2, eltern_name_1, eltern_name_2)" }] };
  if (data.length - 1 > IMPORT_MAX_ROWS) return { rows: [], errors: [{ line: 0, message: `Höchstens ${IMPORT_MAX_ROWS} Zeilen je Import` }] };

  const rows: CsvPlayerRow[] = [];
  const seen = new Map<string, number>();
  data.slice(1).forEach(({ line, cells }) => {
    const rec: Record<string, string> = {};
    header.forEach((key, j) => { if (key) rec[key] = (cells[j] ?? "").trim(); });
    const fail = (message: string) => errors.push({ line, message });
    const extra = extraCells(data[0]!.cells, cells);
    if (extra) return fail(extra);
    if (Object.values(rec).some((v) => /^[=+\-@\t\r]/.test(v))) return fail("Zelle beginnt mit =, +, -, @ (nicht erlaubt)");
    if (!rec.firstName || !rec.lastName) return fail("Vor- und Nachname fehlen");
    if (rec.firstName.length > 60 || rec.lastName.length > 60 || (rec.team ?? "").length > 60) return fail("Name zu lang (höchstens 60 Zeichen)");
    if (/�/.test(rec.firstName + rec.lastName + (rec.team ?? ""))) return fail("Umlaute kaputt: Datei bitte als \"CSV UTF-8\" speichern");
    const birthDate = parseDay(rec.birthDate ?? "");
    if (!birthDate) return fail("Geburtsdatum als TT.MM.JJJJ angeben");
    if (birthDate < "1900-01-01" || birthDate > today) return fail("Geburtsdatum liegt außerhalb des gültigen Bereichs");
    const parents: CsvPlayerRow["parents"] = [];
    for (const n of ["1", "2"]) {
      const e = rec[`email${n}`];
      if (!e) continue;
      const ok = email.safeParse(e);
      if (!ok.success) return fail(`E-Mail ${n} ist ungültig`);
      const name = (rec[`name${n}`] || `Eltern von ${rec.firstName}`).slice(0, 120);
      if (!parents.some((p) => p.email === ok.data)) parents.push({ email: ok.data, name });
    }
    const key = `${rec.firstName.toLowerCase()}|${rec.lastName.toLowerCase()}|${birthDate}`;
    if (seen.has(key)) return fail(`Doppelt in der Datei (wie Zeile ${seen.get(key)})`);
    seen.set(key, line);
    rows.push({ line, firstName: rec.firstName, lastName: rec.lastName, birthDate, team: rec.team ?? "", parents });
  });
  return { rows, errors };
}

// ---------- M16 Teil B: Testwerte am Testtag ----------

export interface CsvTestRow {
  line: number;
  playerId: string | null;
  number: number | null;
  name: string;
  values: { key: string; attempt: number; value: number }[];
}
export interface CsvTestResult { rows: CsvTestRow[]; errors: { line: number; message: string }[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** „12,3“ oder „12.3“ -> 12.3; leer -> null; sonst NaN. Tausenderpunkte gibt es bei Testwerten nicht. */
export function parseDecimal(v: string): number | null {
  const t = v.trim();
  if (t === "") return null;
  if (!/^-?\d+([.,]\d+)?$/.test(t)) return Number.NaN;
  return Number(t.replace(",", "."));
}

/**
 * Liest die ausgefüllte Vorlage eines Testtags: `spieler_id;nummer;vorname;nachname` plus je Test und Versuch `<schlüssel>_<n>`.
 * Unbekannte Spalten werden ignoriert, die Zuordnung zu Spielern und die Prüfung der Werte macht der Aufrufer.
 * Zellen mit `=`, `+`, `@` am Anfang werden abgelehnt (CSV-Injection), Werte dürfen kein Vorzeichen haben.
 */
export function parseTestCsv(csv: string, tests: readonly { key: string; attempts: number }[]): CsvTestResult {
  const errors: CsvTestResult["errors"] = [];
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) return { rows: [], errors: [{ line: 0, message: "Datei ist größer als 1 MB" }] };
  const { data, errors: broken } = csvLines(csv);
  errors.push(...broken);
  if (data.length === 0) return { rows: [], errors: [{ line: 0, message: "Datei ist leer" }] };
  if (data.length - 1 > IMPORT_MAX_ROWS) return { rows: [], errors: [{ line: 0, message: `Höchstens ${IMPORT_MAX_ROWS} Zeilen je Import` }] };
  const valueCols = new Map<string, { key: string; attempt: number }>();
  for (const t of tests) for (let n = 1; n <= t.attempts; n++) valueCols.set(`${t.key}_${n}`, { key: t.key, attempt: n });
  const header = data[0]!.cells.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  if (!header.includes("spieler_id") && !header.includes("nummer")) return { rows: [], errors: [{ line: data[0]!.line, message: "Kopfzeile braucht spieler_id oder nummer (bitte die Vorlage des Testtags verwenden)" }] };
  if (!header.some((h) => valueCols.has(h))) return { rows: [], errors: [{ line: data[0]!.line, message: "Keine Spalte passt zu einem Test dieses Testtags (bitte die Vorlage verwenden)" }] };

  const rows: CsvTestRow[] = [];
  data.slice(1).forEach(({ line, cells }) => {
    const fail = (message: string) => errors.push({ line, message });
    const rec: Record<string, string> = {};
    header.forEach((h, j) => { rec[h] = (cells[j] ?? "").trim(); });
    const extra = extraCells(data[0]!.cells, cells);
    if (extra) return fail(extra);
    if (Object.values(rec).some((v) => /^[=+@\t\r]/.test(v))) return fail("Zelle beginnt mit =, +, @ (nicht erlaubt)");
    const idRaw = rec.spieler_id ?? "";
    if (idRaw && !UUID.test(idRaw)) return fail("spieler_id ist ungültig (bitte aus der Vorlage übernehmen)");
    const numRaw = rec.nummer ?? "";
    const number = numRaw === "" ? null : /^\d{1,3}$/.test(numRaw) ? Number(numRaw) : Number.NaN;
    if (Number.isNaN(number)) return fail("Nummer ist ungültig");
    const values: CsvTestRow["values"] = [];
    for (const [col, target] of valueCols) {
      const raw = rec[col];
      if (raw === undefined) continue;
      const v = parseDecimal(raw);
      if (v === null) continue;
      if (Number.isNaN(v) || v < 0) return fail(`Spalte ${col}: „${raw.slice(0, 20)}“ ist keine Zahl`);
      values.push({ ...target, value: v });
    }
    if (values.length === 0) return; // Zeile ohne Werte: nichts zu tun (Spieler fehlte)
    if (!idRaw && number === null) return fail("spieler_id oder Nummer fehlt");
    const name = `${(rec.vorname ?? "").slice(0, 60)} ${(rec.nachname ?? "").slice(0, 60)}`.trim();
    rows.push({ line, playerId: idRaw ? idRaw.toLowerCase() : null, number, name, values });
  });
  return { rows, errors };
}

/** Zelle für eine CSV, die in einer Tabellenkalkulation geöffnet wird: Formelzeichen entschärfen, `;` und Anführungszeichen quoten. */
export function csvCell(v: string | number | null): string {
  if (v === null) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;,"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
