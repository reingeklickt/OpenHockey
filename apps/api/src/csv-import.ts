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
 * Liest eine Spielerliste (CSV, Trennzeichen `;` oder `,`, Kopfzeile Pflicht). Prüft nur die Datei selbst;
 * Teams und vorhandene Spieler prüft der Aufrufer gegen die Datenbank.
 * Zellen mit `=`, `+`, `-`, `@` am Anfang werden abgelehnt (CSV-Injection beim späteren Öffnen in Excel).
 */
export function parsePlayerCsv(csv: string, today = new Date().toISOString().slice(0, 10)): CsvResult {
  const errors: CsvResult["errors"] = [];
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) return { rows: [], errors: [{ line: 0, message: "Datei ist größer als 1 MB" }] };
  const parsed = Papa.parse<string[]>(csv.replace(/^﻿/, ""), { skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t"] });
  const data = parsed.data;
  for (const e of parsed.errors) if (e.code !== "UndetectableDelimiter") errors.push({ line: (e.row ?? 0) + 1, message: "Datei ist keine gültige CSV (Anführungszeichen prüfen)" });
  if (data.length === 0) return { rows: [], errors: [{ line: 0, message: "Datei ist leer" }] };
  const header = data[0]!.map((h) => COLUMNS[h.trim().toLowerCase().replace(/[\s-]+/g, "_").replace("e_mail", "email")] ?? null);
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) return { rows: [], errors: [{ line: 1, message: "Kopfzeile braucht die Spalten vorname, nachname, geburtsdatum (optional: team, eltern_email_1, eltern_email_2, eltern_name_1, eltern_name_2)" }] };
  if (data.length - 1 > IMPORT_MAX_ROWS) return { rows: [], errors: [{ line: 0, message: `Höchstens ${IMPORT_MAX_ROWS} Zeilen je Import` }] };

  const rows: CsvPlayerRow[] = [];
  const seen = new Map<string, number>();
  data.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const rec: Record<string, string> = {};
    header.forEach((key, j) => { if (key) rec[key] = (cells[j] ?? "").trim(); });
    const fail = (message: string) => errors.push({ line, message });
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
