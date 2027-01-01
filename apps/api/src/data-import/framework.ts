import { HttpException } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import Papa from "papaparse";
import { addDaysKeepLocalTime, localDate, localToUtc, type Action, type ActorContext, type ModuleId } from "@openhockey/shared";
import { ReleaseError, schema as s, type Tx } from "@openhockey/db";
import { extraCells, IMPORT_MAX_BYTES, parseDay } from "../csv-import";
import { pgCode } from "../http";

/**
 * „Daten importieren“ (docs/Datenimport.md): eine CSV je Bereich, für alle Bereiche dieselbe Mechanik. Ein Bereich beschreibt
 * seine Spalten und schreibt in der Transaktion des Aufrufers. Die Vorschau läuft durch denselben Code und wird zurückgerollt.
 * Ein weiterer Bereich ist ein weiterer Eintrag in `kinds.ts`, sonst ändert sich nichts.
 */
export const DATA_IMPORT_MAX_ROWS = 5000;
const CELL_MAX = 1000;

export interface ImportColumn { key: string; required?: boolean; /** Telefonnummern dürfen mit „+“ beginnen. */ phone?: boolean }
export interface ImportKind {
  id: string;
  columns: readonly ImportColumn[];
  /** Weitere Spalten mit diesem Anfang (eigene Felder). Ob es sie gibt, prüft `run`. */
  prefix?: string;
  /** Beispielzeilen der Vorlage (erfunden), in der Reihenfolge der Spalten. */
  sample: readonly (readonly string[])[];
  module?: ModuleId;
  /** Aktion für das Protokoll. */
  action: Action;
  run(ctx: ImportContext, rows: ImportRow[]): Promise<void>;
}
/** Zeile der Datei: Werte je Spaltenname, ohne Leerraum am Rand; fehlende Spalten sind leer. */
export interface ImportRow { line: number; /** Spalten der Datei. */ columns: readonly string[]; get(column: string): string }
export interface LineMessage { line: number; message: string }

/** Fehler einer Zeile. Der Import sammelt alle und schreibt am Ende nichts. */
export class RowError extends Error {}

type Season = typeof s.seasons.$inferSelect;
export type Team = typeof s.teams.$inferSelect & { season: Season };
export type Player = Pick<typeof s.players.$inferSelect, "id" | "firstName" | "lastName" | "birthDate" | "userId">;

const lower = (v: string) => v.toLocaleLowerCase("de-DE");
export const nameKey = (first: string, last: string) => `${lower(first)}|${lower(last)}`;

export class ImportContext {
  readonly errors: LineMessage[] = [];
  readonly warnings: LineMessage[] = [];
  readonly counts = { new: 0, updated: 0, exists: 0, invites: 0 };
  readonly now = new Date();
  tz = "Europe/Berlin";
  seasons: Season[] = [];
  teams: Team[] = [];
  venues: (typeof s.venues.$inferSelect)[] = [];
  private players: Player[] | null = null;

  constructor(readonly tx: Tx, readonly actor: ActorContext) {}

  async load() {
    const clubId = this.actor.clubId;
    const [club] = await this.tx.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, clubId));
    this.tz = club?.tz ?? this.tz;
    await this.loadTeams();
    this.venues = await this.tx.select().from(s.venues).where(and(eq(s.venues.clubId, clubId), isNull(s.venues.archivedAt)));
    return this;
  }
  async loadTeams() {
    this.seasons = await this.tx.select().from(s.seasons).where(eq(s.seasons.clubId, this.actor.clubId));
    const byId = new Map(this.seasons.map((x) => [x.id, x]));
    this.teams = (await this.tx.select().from(s.teams).where(eq(s.teams.clubId, this.actor.clubId))).map((t) => ({ ...t, season: byId.get(t.seasonId)! }));
  }

  /** Eine Zeile verarbeiten; eine übersprungene zählt nicht mit und braucht einen Hinweis (`warn`). `fn` läuft in einem Sicherungspunkt, damit ein Datenbankfehler die übrigen Zeilen nicht mitreißt. */
  async each(rows: ImportRow[], fn: (row: ImportRow, tx: Tx) => Promise<"new" | "updated" | "exists" | "skipped">) {
    for (const row of rows) {
      try {
        const r = await this.tx.transaction((tx) => fn(row, tx));
        if (r !== "skipped") this.counts[r]++;
      } catch (e) { this.errors.push({ line: row.line, message: rowMessage(e) }); }
    }
  }
  /** Zeilen nur prüfen und umrechnen (ohne Schreiben), für Bereiche mit vielen Zeilen. */
  check<T>(rows: ImportRow[], fn: (row: ImportRow) => T): T[] {
    const out: T[] = [];
    for (const row of rows) {
      try { out.push(fn(row)); } catch (e) { this.errors.push({ line: row.line, message: rowMessage(e) }); }
    }
    return out;
  }
  warn(row: ImportRow, message: string) { this.warnings.push({ line: row.line, message }); }

  // ---------- Werte aus Zellen ----------

  day(row: ImportRow, column: string): string | null {
    const v = row.get(column);
    if (!v) return null;
    const d = parseDay(v);
    if (!d || d < "1900-01-01" || d > "2100-12-31") throw new RowError(`Spalte ${column}: Datum als TT.MM.JJJJ angeben`);
    return d;
  }
  needDay(row: ImportRow, column: string): string {
    return this.day(row, column) ?? (() => { throw new RowError(`Spalte ${column} ist leer`); })();
  }
  /** Tag eines Termins: Tippfehler wie 2206 fallen auf. */
  eventDay(row: ImportRow, column = "datum"): string {
    const d = this.needDay(row, column);
    const latest = `${this.now.getUTCFullYear() + 3}-12-31`;
    if (d < "2000-01-01" || d > latest) throw new RowError(`Spalte ${column}: Datum liegt zu weit weg`);
    return d;
  }
  time(row: ImportRow, column: string): string | null {
    const v = row.get(column);
    if (!v) return null;
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(v)) throw new RowError(`Spalte ${column}: Uhrzeit als HH:MM angeben`);
    return v.padStart(5, "0");
  }
  int(row: ImportRow, column: string, min: number, max: number): number | null {
    const v = row.get(column);
    if (!v) return null;
    if (!/^\d{1,6}$/.test(v) || Number(v) < min || Number(v) > max) throw new RowError(`Spalte ${column}: ganze Zahl von ${min} bis ${max} angeben`);
    return Number(v);
  }
  text(row: ImportRow, column: string, max: number): string {
    const v = row.get(column);
    if (v.length > max) throw new RowError(`Spalte ${column}: höchstens ${max} Zeichen`);
    return v;
  }
  needText(row: ImportRow, column: string, max: number): string {
    const v = this.text(row, column, max);
    if (!v) throw new RowError(`Spalte ${column} ist leer`);
    return v;
  }
  /** Auswahl über die Bezeichnungen (`Heim`, `heim`, `h` …); leer ergibt `undefined`. */
  choice<T>(row: ImportRow, column: string, options: Readonly<Record<string, T>>): T | undefined {
    const v = lower(row.get(column));
    if (!v) return undefined;
    if (!Object.hasOwn(options, v)) throw new RowError(`Spalte ${column}: „${v.slice(0, 40)}“ gibt es nicht`);
    return options[v];
  }
  at(date: string, time: string): Date { return localToUtc(`${date}T${time}`, this.tz); }
  /** Beginn und Ende am selben Tag; ein Ende vor dem Beginn meint den nächsten Tag. */
  range(date: string, from: string, to: string | null, minutes: number): { startsAt: Date; endsAt: Date } {
    const startsAt = this.at(date, from);
    if (!to) return { startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60_000) };
    const endsAt = this.at(date, to);
    return { startsAt, endsAt: endsAt > startsAt ? endsAt : addDaysKeepLocalTime(endsAt, 1, this.tz) };
  }

  // ---------- Bezüge ----------

  /** Saison aus der Spalte `saison`, sonst die zum Tag, sonst die laufende. */
  season(row: ImportRow, date?: string): Season {
    const wanted = lower(row.get("saison"));
    const day = date ?? localDate(this.now, this.tz);
    const found = this.seasons.find((x) => (wanted ? lower(x.name.trim()) === wanted : x.startDate <= day && day <= x.endDate));
    if (found) return found;
    throw new RowError(wanted ? `Saison „${row.get("saison").slice(0, 60)}“ gibt es nicht` : `Zum ${dotted(day)} gibt es keine Saison`);
  }
  team(row: ImportRow, date?: string): Team {
    const name = this.needText(row, "team", 60);
    const season = this.season(row, date);
    const found = this.teams.filter((t) => t.seasonId === season.id && lower(t.name.trim()) === lower(name));
    if (found.length === 1) return found[0]!;
    throw new RowError(found.length ? `Team „${name}“ ist in der Saison ${season.name} nicht eindeutig` : `Team „${name}“ gibt es in der Saison ${season.name} nicht`);
  }
  /** Zeitraum eines Teams: ganze Saison, bei abgeschlossenen Saisons mit Ende. */
  teamPeriod(t: Team): { from: Date; to: Date | null } {
    return { from: this.at(t.season.startDate, "00:00"), to: t.archivedAt ?? (t.season.endDate < localDate(this.now, this.tz) ? this.at(nextDay(t.season.endDate), "00:00") : null) };
  }
  venue(name: string) { return this.venues.find((v) => lower(v.name) === lower(name)); }

  async allPlayers(tx: Tx = this.tx): Promise<Player[]> {
    return (this.players ??= await tx.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate, userId: s.players.userId })
      .from(s.players).where(and(eq(s.players.clubId, this.actor.clubId), isNull(s.players.anonymizedAt))));
  }
  /** Spieler aus vorname, nachname, geburtsdatum. Ohne Geburtsdatum nur, wenn der Name eindeutig ist. */
  player(row: ImportRow, all: Player[]): Player {
    const first = this.needText(row, "vorname", 60), last = this.needText(row, "nachname", 60);
    return pickPlayer(all, first, last, this.day(row, "geburtsdatum"));
  }
}

export function pickPlayer(all: Player[], first: string, last: string, birthDate: string | null): Player {
  const found = all.filter((p) => nameKey(p.firstName, p.lastName) === nameKey(first, last) && (!birthDate || p.birthDate === birthDate));
  if (found.length === 1) return found[0]!;
  throw new RowError(found.length ? `${first} ${last} gibt es mehrmals, bitte das Geburtsdatum angeben` : `${first} ${last} gibt es nicht im Verein. Bitte zuerst unter „Athleten, Kader und Eltern“ einlesen.`);
}
export const nextDay = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
/** Tag für Meldungen: 05.10.2026. */
export const dotted = (day: string) => day.split("-").reverse().join(".");
export const sameName = (a: string, b: string) => lower(a.trim()) === lower(b.trim());

/** Meldung zu einer Zeile. Unerwartete Fehler gehen weiter nach oben (500 mit Eintrag im Log). */
function rowMessage(e: unknown): string {
  if (e instanceof RowError || e instanceof ReleaseError) return e.message;
  if (e instanceof HttpException) {
    const r = e.getResponse() as { message?: string; details?: string[] };
    return r.details?.[0] ?? r.message ?? e.message;
  }
  const constraint = (e as { constraint?: string; cause?: { constraint?: string } })?.constraint ?? (e as { cause?: { constraint?: string } })?.cause?.constraint;
  switch (constraint) {
    case "team_memberships_one_primary": return "In diesem Zeitraum gibt es schon ein Stammteam. Bitte „zweitteam“ oder „gast“ angeben oder den Zeitraum ändern.";
    case "player_numbers_team_number_uq": return "Die Nummer ist im Team schon vergeben";
    case "address_entries_club_number_uq": return "Diese Mitgliedsnummer ist schon vergeben";
    case "seasons_transfer_window_chk": return "Wechselfrist: beide Tage angeben, der erste nicht nach dem zweiten";
  }
  const code = pgCode(e);
  if (code === "23P01") return "Überschneidung: Zeitraum ist schon belegt";
  if (code && /^2[23]/.test(code)) return "Die Angaben passen nicht zusammen";
  throw e;
}

/** Spaltenname, wie ihn `ImportRow.get` kennt: klein, Umlaute ausgeschrieben, Leerzeichen als `_`. */
export const columnKey = (h: string) => lower(h.trim()).replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[\s/-]+/g, "_").replace(/:_+/, ":").replace("e_mail", "email");

/** Datei lesen: Kopfzeile Pflicht, Trennzeichen `;`, `,` oder Tab, Reihenfolge der Spalten egal. Prüft nur die Datei selbst. */
export function parseImportCsv(csv: string, kind: Pick<ImportKind, "columns" | "prefix">): { rows: ImportRow[]; errors: LineMessage[] } {
  const stop = (message: string, line = 0) => ({ rows: [], errors: [{ line, message }] });
  if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) return stop("Datei ist größer als 1 MB");
  // Leere Zeilen erst hier überspringen, damit die Zeilennummern zur Datei passen.
  const parsed = Papa.parse<string[]>(csv.replace(/^\uFEFF/, "").trimEnd(), { delimitersToGuess: [";", ",", "\t"] });
  if (parsed.errors.some((e) => e.code !== "UndetectableDelimiter")) return stop("Datei ist keine gültige CSV (Anführungszeichen prüfen)");
  const [head, ...data] = parsed.data;
  if (!head || !csv.trim()) return stop("Datei ist leer");
  if (data.length > DATA_IMPORT_MAX_ROWS) return stop(`Höchstens ${DATA_IMPORT_MAX_ROWS} Zeilen je Import`);
  const header = head.map(columnKey);
  const known = new Set(kind.columns.map((c) => c.key));
  const missing = kind.columns.filter((c) => c.required && !header.includes(c.key)).map((c) => c.key);
  if (missing.length) return stop(`In der Kopfzeile fehlen Spalten: ${missing.join(", ")}`, 1);
  const unknown = header.filter((h) => h && !known.has(h) && !(kind.prefix && h.startsWith(kind.prefix)));
  if (unknown.length) return stop(`Unbekannte Spalten in der Kopfzeile: ${unknown.join(", ").slice(0, 200)}`, 1);
  const twice = header.find((h, i) => h && header.indexOf(h) !== i);
  if (twice) return stop(`Spalte ${twice} kommt doppelt vor`, 1);

  const phones = new Set(kind.columns.filter((c) => c.phone).map((c) => c.key));
  /** Formelzeichen am Anfang; `'` davor stammt aus einer heruntergeladenen Liste (`csvCell`). */
  const clean = (h: string, v: string) => (phones.has(h) ? v.replace(/^'(?=\+)/, "") : v);
  const formula = (h: string, v: string) => /^[=+\-@]/.test(v) && !(phones.has(h) && /^\+\d[\d\s()/-]*$/.test(v));
  const rows: ImportRow[] = [];
  const errors: LineMessage[] = [];
  data.forEach((cells, i) => {
    const line = i + 2;
    if (cells.every((c) => !c.trim())) return;
    const values = new Map(header.map((h, j) => [h, clean(h, (cells[j] ?? "").trim())]));
    const all = [...values.values()];
    const extra = extraCells(head, cells);
    if (extra) errors.push({ line, message: extra });
    else if ([...values].some(([h, v]) => formula(h, v))) errors.push({ line, message: "Zelle beginnt mit =, +, -, @ (nicht erlaubt)" });
    else if (all.some((v) => v.includes("\uFFFD"))) errors.push({ line, message: "Umlaute kaputt: Datei bitte als \"CSV UTF-8\" speichern" });
    else if (all.some((v) => v.length > CELL_MAX)) errors.push({ line, message: "Eintrag zu lang" });
    else rows.push({ line, columns: header, get: (column) => values.get(column) ?? "" });
  });
  if (!rows.length && !errors.length) return stop("Datei ist leer");
  return { rows, errors };
}
