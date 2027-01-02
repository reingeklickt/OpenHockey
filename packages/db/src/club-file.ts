import { eq, getTableColumns, getTableName, inArray, sql, type Column } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { createSchemaFactory } from "drizzle-zod";
import { z } from "zod";
import {
  addDaysKeepLocalTime, careerSectionSchema, accentColorsSchema, AGE_LIMIT_MAX, AGE_LIMIT_MIN, formerReviewSchema, licensesSchema, localDate, metricDefinitionSchema, restDayId, SELF_EDIT_FIELDS, surveyRulesSchema, testClubSettingsSchema,
  videoSettingsSchema, passSchema,
} from "@openhockey/shared";
import type { Db } from "./client";
import * as s from "./schema";
import { recordClosedRatings } from "./test-ratings";
import type { Tx } from "./write";

/**
 * Vereinsdatei (docs/Testverein-Datei.md): ein kompletter Testverein als JSON, zum Einlesen über den Browser.
 *
 * Sicherheit: Die Datei kommt aus dem Browser und legt Zeilen in vielen Tabellen an. Deshalb gilt:
 * - Kennungen in der Datei sind nur laufende Nummern. Jede bekommt beim Einlesen eine neue UUID, eine Nummer ohne Gegenstück
 *   wird abgelehnt. Die Datei kann also nie auf Zeilen eines anderen Vereins oder auf vorhandene Konten zeigen.
 * - Nur Adressen, die es im Netz nicht geben kann (`isTestEmail`). Echte Personen lassen sich so nicht anlegen.
 * - Keine Passwörter, Sitzungen, Einwilligungen, Gesundheitsdaten, Protokolle oder Dateien (`NOT_IN_FILE`).
 * - Hintergrundaufgaben fragen alle Vereine in einer Anweisung ab. Ein Wert, mit dem Postgres nicht rechnen kann, würde sie für alle
 *   abbrechen. Deshalb gelten für Datumswerte, Vereinseinstellungen und Umfragen dieselben Grenzen wie in der Oberfläche.
 */
export const CLUB_FILE_FORMAT = "openhockey-testverein";
export const CLUB_FILE_VERSION = 1;
const MAX_ROWS = 60_000;
const MAX_TEXT = 5_000;

/** Tabellen der Datei in Einfügereihenfolge: Bezüge zeigen nur auf Tabellen weiter vorn. */
const TABLES: readonly PgTable[] = [
  s.users, s.clubs, s.clubSettings, s.clubRoles, s.clubModules, s.seasons, s.areas, s.partners, s.venues, s.teams, s.players, s.playerNumbers, s.playerLoans, s.playerClubTransfers, s.playerPasses, s.careerEntries, s.careerSections,
  s.personProfiles,
  s.teamMemberships, s.teamSubgroups, s.teamSubgroupMembers, s.staffAssignments, s.parentPlayerLinks,
  s.groups, s.groupFunctions, s.groupMembers, s.groupGrants, s.iceSlots,
  s.events, s.eventNominations, s.rsvps, s.availabilityNotices, s.helperTasks, s.helperSignups, s.carpools, s.carpoolRiders, s.transferRequests,
  s.announcements, s.announcementTargets, s.announcementReads, s.pollOptions, s.pollBallots, s.pollVotes,
  s.exercises, s.trainingPlans, s.trainingPlanItems, s.trainingPlanPlayers, s.attendance,
  s.competitions, s.games, s.gameLineups, s.gameEvents, s.gameEventPlayers, s.teamStatSettings,
  s.metricDefinitions, s.testDays, s.testDayMetrics, s.testPrograms, s.testProgramMetrics, s.testSettings, s.metricTargets,
  s.surveys, s.surveyQuestions, s.surveyRounds, s.surveyResponses, s.surveyAnswers, s.measurements,
  s.measures, s.measureTeams, s.measureParticipants, s.measureEvents, s.measureTasks,
];
export const CLUB_FILE_TABLES: readonly string[] = TABLES.map((t) => getTableName(t));

/** Bewusst nicht in der Datei. Ein Test verlangt, dass jede Tabelle des Schemas hier oder in `TABLES` steht. */
export const NOT_IN_FILE: Readonly<Record<string, string>> = {
  sessions: "Anmeldung", accounts: "Passwörter", verifications: "Anmeldung", two_factors: "Anmeldung", push_subscriptions: "Geräte", calendar_feeds: "geheime Abo-Links",
  club_invitations: "geheime Einladungen", notifications: "Postausgang", audit_log: "Protokoll", health_access_log: "Protokoll", vital_access_log: "Protokoll", sensitive_access_log: "Protokoll",
  reminder_runs: "Planer", poll_reminder_runs: "Planer", age_limit_notices: "Planer",
  consents: "Einwilligungen gibt nur die Person selbst", health_records: "Gesundheit", health_treatments: "Gesundheit", player_fitness_status: "Gesundheit",
  fitness_providers: "geheime Zugangsdaten", fitness_connections: "geheime Zugangsdaten", fitness_oauth_states: "Anmeldung beim Anbieter",
  connections: "geheime Zugangsdaten", connection_team_links: "Anschlüsse richtet der Verein selbst ein", connection_game_links: "Anschlüsse richtet der Verein selbst ein",
  club_extensions: "Erweiterungen bestätigt der Verein selbst", extension_launches: "Anmeldung", extension_events: "Postausgang",
  office_accounts: "geheime Zugangsdaten", office_identities: "Anmeldung", office_states: "Anmeldung", office_pending_sign_ins: "Anmeldung",
  office_calendars: "geheime Zugangsdaten", office_calendar_events: "Kennungen beim Anbieter",
  test_attempt_clears: "Zählstand geleerter Testversuche, ohne Messwert",
  test_target_versions: "entsteht beim Einlesen neu", test_ratings: "entsteht beim Einlesen neu",
  load_settings: "Belastung (nur mit Einwilligung)",
  club_logos: "Dateien", exercise_images: "Dateien", videos: "Dateien", video_analyses: "Video", video_reviews: "Video", video_buttons: "Video", video_markers: "Video", video_drawings: "Video", video_marker_players: "Video",
  video_clips: "Video", video_playlists: "Video", video_playlist_items: "Video", video_comments: "Video", video_shares: "Video",
  game_preps: "interne Notizen des Trainerstabs", assessment_criteria: "Einschätzungen", assessments: "Einschätzungen zu Personen", assessment_scores: "Einschätzungen zu Personen",
  partner_contacts: "Kontaktdaten externer Personen", partner_agreements: "Absprachen mit Partnern",
  address_entries: "Anschriften", families: "Anschriften", club_memberships: "Adressbuch", membership_areas: "Adressbuch", entry_guardians: "Adressbuch", entry_labels: "Adressbuch",
  member_requests: "Anträge von Mitgliedern", consent_purposes: "Adressbuch", entry_consents: "Einwilligungen gibt nur die Person selbst",
  membership_types: "Adressbuch", address_labels: "Adressbuch", entry_fields: "Adressbuch", member_settings: "Adressbuch", entry_lists: "Adressbuch",
  member_applications: "Aufnahmeanträge", application_confirmations: "Aufnahmeanträge", application_texts: "Aufnahmeanträge", entry_applications: "Aufnahmeanträge", member_figures: "Zahlen aus dem Adressbuch",
  squad_plans: "Entwurf mit Kennungen im Text",
  finance_settings: "Bankdaten des Vereins", money_accounts: "Bankdaten des Vereins", finance_tax_status: "Finanzen", fiscal_years: "Finanzen", finance_parties: "Anschriften", finance_categories: "Finanzen", number_series: "Finanzen",
  claims: "Finanzen", claim_lines: "Finanzen", claim_adjustments: "Finanzen", payments: "Finanzen", payment_allocations: "Finanzen", invoices: "Finanzen", invoice_lines: "Finanzen",
  finance_files: "Dateien", finance_log: "Protokoll", finance_requests: "Schutz vor doppelten Vorgängen",
};
/** Spalten, die nie in die Datei kommen und beim Einlesen abgelehnt werden. */
const HIDDEN: Readonly<Record<string, readonly string[]>> = {
  users: ["emailVerified", "image", "notifyEmail", "notifyPush", "notifyReminders", "archivedAt", "twoFactorEnabled", "createdAt", "updatedAt"],
  club_settings: ["hockeydataApiKeyEncrypted", "hockeydataEnabled", "formerReviewSetAt"],
  players: ["careerRemindedAt"],
  // Lizenzen des Trainerstabs ja, Kontaktdaten und Freigaben nie: die gibt nur die Person selbst frei.
  person_profiles: ["phone", "sharePhone", "shareEmail", "shareInOrg", "updatedAt"],
};
/** Zeitangaben, die beim Verschieben stehen bleiben: Geburtsdatum, Saison und Zeiträume, die mit der Saison beginnen. */
const FIXED_DATES = new Set(["birthDate", "startDate", "endDate", "validFrom", "validTo", "transferFrom", "transferTo", "transferredOn"]);

/** Adressen, die nach RFC 2606 niemandem gehören können. */
export const isTestEmail = (email: string) => /^[^\s@]+@([a-z0-9-]+\.)*[a-z0-9-]+\.(test|example|invalid)$/i.test(email);

/** Fehler in der Datei, mit Meldung für die Person, die sie hochlädt. */
export class ClubFileError extends Error {}
/** Verein oder Konten der Datei gibt es schon. */
export class ClubFileConflict extends Error {}

const cell = z.union([z.string().max(MAX_TEXT), z.number(), z.boolean(), z.null(), z.array(z.unknown()), z.record(z.string(), z.unknown())]);
type Cell = z.infer<typeof cell>;
export const clubFileSchema = z.object({
  format: z.literal(CLUB_FILE_FORMAT, "Das ist keine Testverein-Datei"),
  version: z.literal(CLUB_FILE_VERSION, "Diese Version der Testverein-Datei kennt OpenHockey nicht"),
  /** Tag, auf den sich die Termine beziehen. Beim Einlesen rücken sie um ganze Wochen nach. */
  referenceDate: z.iso.date(),
  tables: z.record(z.string(), z.object({ columns: z.array(z.string()).max(60), rows: z.array(z.array(cell)).max(MAX_ROWS) }).strict()),
}).strict();
export type ClubFile = z.infer<typeof clubFileSchema>;

export interface ClubFileResult {
  clubId: string;
  name: string;
  /** Um so viele Wochen sind die Termine nachgerückt. */
  shiftedWeeks: number;
  counts: { users: number; teams: number; players: number; events: number; games: number; measurements: number };
  /** Konten mit Vereinsrolle: damit meldet man sich zuerst an. */
  admins: { name: string; email: string }[];
}

const { createInsertSchema } = createSchemaFactory({ coerce: { date: true } });

interface TableInfo {
  table: PgTable; name: string; columns: Record<string, Column>; ids: Map<string, "own" | "ref" | "free">; follows: string[]; calendar: string[]; dates: string[]; times: string[]; schema: z.ZodType;
}
const isKind = (c: Column, kind: string) => c.columnType === kind;
const INFO: readonly TableInfo[] = TABLES.map((table) => {
  const name = getTableName(table);
  const all = getTableColumns(table) as Record<string, Column>;
  const columns = Object.fromEntries(Object.entries(all).filter(([k]) => !HIDDEN[name]?.includes(k)));
  const refs = new Set(getTableConfig(table).foreignKeys.flatMap((f) => f.reference().columns.map((c) => c.name)));
  const ids = new Map<string, "own" | "ref" | "free">();
  for (const [k, c] of Object.entries(columns)) if (isKind(c, "PgUUID")) ids.set(k, k === "id" ? "own" : refs.has(c.name) ? "ref" : "free");
  const movable = (kind: string) => Object.entries(columns).filter(([k, c]) => isKind(c, kind) && !FIXED_DATES.has(k)).map(([k]) => k);
  const calendar = Object.keys(columns).filter((k) => isKind(columns[k]!, "PgDateString") || isKind(columns[k]!, "PgTimestamp"));
  const follows = [...ids].filter(([, kind]) => kind === "ref").map(([k]) => k);
  return { table, name, columns, ids, follows, calendar, dates: movable("PgDateString"), times: movable("PgTimestamp"), schema: createInsertSchema(table) as z.ZodType };
});

/** `p:<Kennung>` bzw. `u:<Kennung>`: wer abgestimmt hat (einziger Bezug, der als Text gespeichert ist). */
const mapVoterKey = (key: unknown, map: (id: string) => string) => {
  const m = /^([pu]):(.+)$/.exec(String(key));
  if (!m) throw new ClubFileError("Ungültige Stimme in einer Abstimmung");
  return `${m[1]}:${map(m[2]!)}`;
};

/** Verein als Datei ausgeben. Nur für Testvereine: bricht ab, sobald ein Konto eine echte Adresse hat. */
export async function exportClubFile(db: Db, clubId: string, now = new Date()): Promise<ClubFile> {
  const [club] = await db.select().from(s.clubs).where(eq(s.clubs.id, clubId));
  if (!club) throw new Error("Verein nicht gefunden.");
  const data = new Map<string, Record<string, unknown>[]>([["clubs", [club]]]);
  for (const t of INFO) {
    if (t.name === "users" || t.name === "clubs") continue;
    if (t.columns.clubId) { data.set(t.name, await db.select().from(t.table).where(eq(t.columns.clubId, clubId))); continue; }
    // Ohne eigene Vereinsspalte: über den ersten Bezug auf eine schon gelesene Tabelle.
    const fk = getTableConfig(t.table).foreignKeys.map((f) => f.reference()).find((r) => r.columns.length === 1 && data.has(getTableName(r.foreignTable)));
    if (!fk) throw new Error(`Tabelle ${t.name} hat keinen Bezug zum Verein`);
    const parents = data.get(getTableName(fk.foreignTable))!.map((r) => r.id as string);
    data.set(t.name, parents.length ? await db.select().from(t.table).where(inArray(fk.columns[0]!, parents)) : []);
  }
  const userIds = new Set<string>();
  for (const t of INFO) {
    for (const f of getTableConfig(t.table).foreignKeys) {
      const r = f.reference();
      if (getTableName(r.foreignTable) !== "users") continue;
      const key = Object.keys(t.columns).find((k) => t.columns[k]!.name === r.columns[0]!.name);
      if (key) for (const row of data.get(t.name) ?? []) if (row[key]) userIds.add(row[key] as string);
    }
  }
  const users = await db.select().from(s.users).where(inArray(s.users.id, [...userIds]));
  if (users.some((u) => !isTestEmail(u.email))) throw new Error("Der Verein hat Konten mit echten Adressen. Nur Testvereine lassen sich ausgeben.");
  data.set("users", users);

  const numbers = new Map<string, number>();
  const short = (id: string) => { if (!numbers.has(id)) numbers.set(id, numbers.size + 1); return numbers.get(id)!; };
  const tables: ClubFile["tables"] = {};
  for (const t of INFO) {
    const rows = data.get(t.name)!;
    // Spalten, die überall leer sind, sparen wir uns.
    const columns = Object.keys(t.columns).filter((k) => rows.some((r) => r[k] !== null));
    if (!rows.length) continue;
    tables[t.name] = {
      columns,
      rows: rows.map((r) => columns.map((k): Cell => {
        const v = r[k];
        if (v === null || v === undefined) return null;
        if (t.ids.has(k)) return short(v as string);
        if (k === "voterKey") return mapVoterKey(v, (id) => String(short(id)));
        return v instanceof Date ? v.toISOString() : (v as Cell);
      })),
    };
  }
  return { format: CLUB_FILE_FORMAT, version: CLUB_FILE_VERSION, referenceDate: localDate(now, club.timezone), tables };
}

const TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));
/** Grenzen der Vereinseinstellungen wie in den Einstellungen selbst. Fehlende Werte bekommen den Standard der Datenbank. */
const clubSettingsRules = z.object({
  color: z.string().regex(/^#[0-9a-f]{6}$/i).nullish(),
  accentColors: accentColorsSchema.optional(),
  parentProxyAgeLimit: z.number().int().min(AGE_LIMIT_MIN).max(AGE_LIMIT_MAX).optional(),
  reminderRsvpHours: z.number().int().min(0).max(336).optional(),
  reminderHelperHours: z.number().int().min(0).max(336).optional(),
  reminderOpenHours: z.number().int().min(0).max(336).optional(),
  selfEditFields: z.array(z.enum(SELF_EDIT_FIELDS)).optional(),
  formerReviewMonths: formerReviewSchema.shape.months.optional(),
  testAgeBasis: testClubSettingsSchema.shape.ageBasis.optional(),
  ageClasses: testClubSettingsSchema.shape.ageClasses.optional(),
  videoQuotaGb: videoSettingsSchema.shape.quotaGb.optional(),
  videoRetentionMonths: videoSettingsSchema.shape.retentionMonths.optional(),
  videoAnalysis: videoSettingsSchema.shape.analysis,
});
const isoDate = z.iso.date();
const plausibleYear = (year: number) => year >= 1900 && year <= 2100;
/** Kalendertag oder Zeitpunkt zwischen 1900 und 2100. Der Spaltentyp allein ließe auch Unsinn und „infinity“ durch. */
const isPlausibleDate = (v: unknown) => (v instanceof Date ? plausibleYear(v.getUTCFullYear()) : isoDate.safeParse(v).success && plausibleYear(Number(String(v).slice(0, 4))));

/** Regeln, die weder Spaltentyp noch Datenbank prüfen, die Oberfläche oder die Hintergrundaufgaben aber voraussetzen. */
function rowProblem(table: string, r: Record<string, any>): string | null {
  switch (table) {
    case "users": return isTestEmail(r.email) && r.name.trim() ? null : `Nur erfundene Konten mit Adressen auf .test, .example oder .invalid (${r.email})`;
    case "clubs": return !r.name.trim() || r.name.length > 120 ? "Vereinsname fehlt oder ist zu lang" : TIMEZONES.has(r.timezone ?? "Europe/Berlin") ? null : "Unbekannte Zeitzone";
    case "club_settings": {
      const bad = clubSettingsRules.safeParse(r).error?.issues[0];
      return bad ? `Ungültige Vereinseinstellung „${String(bad.path[0])}“` : null;
    }
    case "surveys": return surveyRulesSchema.safeParse(r).success ? null : "Ungültiger Zeitplan einer Umfrage";
    case "metric_definitions": return metricDefinitionSchema.safeParse(r.definition).success ? null : `Ungültiger Wert im Katalog (${r.key})`;
    case "player_passes": return passSchema.safeParse({ association: r.association, number: r.number, validFrom: r.validFrom, validTo: r.validTo }).success ? null : "Ungültiger Spielerpass";
    case "career_sections": return careerSectionSchema.safeParse(r.content).data?.id === r.sectionId ? null : "Ungültiger Abschnitt einer Karrieredatei";
    case "person_profiles": return licensesSchema.safeParse({ licenses: r.licenses ?? [] }).success ? null : "Ungültige Lizenz im Trainerstab";
    default: return null;
  }
}

/**
 * Datei prüfen und als neuen Verein anlegen (in der Transaktion des Aufrufers). `passwordHash` gilt für alle Konten der Datei;
 * E-Mail und Push sind bei ihnen aus, weil die Adressen nicht existieren.
 */
export async function importClubFile(tx: Tx, file: ClubFile, passwordHash: string, now = new Date()): Promise<ClubFileResult> {
  for (const name of Object.keys(file.tables)) if (!CLUB_FILE_TABLES.includes(name)) throw new ClubFileError(`Unbekannter Abschnitt „${name}“`);
  if (Object.values(file.tables).reduce((n, t) => n + t.rows.length, 0) > MAX_ROWS) throw new ClubFileError("Die Datei hat zu viele Einträge");
  const clubTable = file.tables.clubs;
  if (clubTable?.rows.length !== 1) throw new ClubFileError("Die Datei muss genau einen Verein enthalten");
  const timezone = String(clubTable.rows[0]![clubTable.columns.indexOf("timezone")] ?? "Europe/Berlin");
  const zone = TIMEZONES.has(timezone) ? timezone : "Europe/Berlin"; // falsche Zeitzone meldet rowProblem
  const passed = (Date.parse(localDate(now, zone)) - Date.parse(file.referenceDate)) / 86_400_000;
  const shiftedWeeks = Math.max(0, Math.floor(passed / 7));
  const days = shiftedWeeks * 7;
  if (shiftedWeeks > 520) throw new ClubFileError("Der Stichtag der Datei ist zu alt");

  // Erst alle eigenen Kennungen vergeben, dann übersetzen. So fällt jeder Bezug ins Leere auf.
  const uuids = new Map<string, string>();
  const free = new Map<string, string>();
  for (const t of INFO) {
    const src = file.tables[t.name];
    const at = src?.columns.indexOf("id") ?? -1;
    if (!src || at < 0) continue;
    for (const row of src.rows) {
      const id = String(row[at]);
      if (uuids.has(id)) throw new ClubFileError(`Kennung ${id} kommt doppelt vor`);
      uuids.set(id, crypto.randomUUID());
    }
  }
  const lookup = (v: unknown) => uuids.get(String(v)) ?? (() => { throw new ClubFileError(`Bezug auf unbekannte Kennung ${String(v).slice(0, 40)}`); })();

  // Zeitzonenrechnung ist teuer, viele Zeilen teilen sich dieselbe Zeit.
  const moved = new Map<number, Date>();
  const move = (d: Date): Date => {
    if (!days || Number.isNaN(d.getTime())) return d;
    if (!moved.has(d.getTime())) moved.set(d.getTime(), addDaysKeepLocalTime(d, days, zone));
    return moved.get(d.getTime())!;
  };
  const parsed = new Map<string, Record<string, any>[]>();
  // Abgeschlossene Saisons bleiben, wo sie waren: archivierte Teams und alles, was an ihnen hängt, rücken nicht nach.
  const settled = new Set<string>();
  for (const t of INFO) {
    const src = file.tables[t.name];
    if (!src) continue;
    const unknown = src.columns.find((c) => !Object.hasOwn(t.columns, c));
    if (unknown !== undefined || new Set(src.columns).size !== src.columns.length) throw new ClubFileError(`Unbekannte Spalte „${unknown ?? "doppelt"}“ in „${t.name}“`);
    parsed.set(t.name, src.rows.map((row, i) => {
      if (row.length !== src.columns.length) throw new ClubFileError(`${t.name}, Zeile ${i + 1}: falsche Zahl von Werten`);
      const raw: Record<string, unknown> = {};
      src.columns.forEach((k, c) => {
        const v = row[c];
        if (v === null) return;
        const kind = t.ids.get(k);
        if (kind === "free") { const key = String(v); if (!free.has(key)) free.set(key, crypto.randomUUID()); raw[k] = free.get(key); }
        else if (kind) raw[k] = lookup(v);
        else raw[k] = k === "voterKey" ? mapVoterKey(v, lookup) : v;
      });
      const r = t.schema.safeParse(raw);
      if (!r.success) throw new ClubFileError(`${t.name}, Zeile ${i + 1}: ungültiger Wert bei „${String(r.error.issues[0]?.path[0] ?? "?")}“`);
      const out = r.data as Record<string, any>;
      const badDate = t.calendar.find((k) => out[k] != null && !isPlausibleDate(out[k]));
      if (badDate) throw new ClubFileError(`${t.name}, Zeile ${i + 1}: ungültiger Wert bei „${badDate}“`);
      const problem = rowProblem(t.name, out);
      if (problem) throw new ClubFileError(problem);
      const isSettled = t.name === "teams" ? out.archivedAt != null : t.follows.some((k) => settled.has(out[k]));
      if (isSettled) { if (out.id) settled.add(out.id); return out; }
      for (const k of t.times) if (out[k]) out[k] = move(out[k]);
      for (const k of t.dates) if (out[k]) out[k] = new Date(Date.parse(out[k]) + days * 86_400_000).toISOString().slice(0, 10);
      // Bestätigte Ruhetage tragen ihren Tag auch in der Kennung (#280).
      if (t.name === "measurements" && /^rest:\d{4}-\d{2}-\d{2}$/.test(out.externalId ?? "")) {
        out.externalId = restDayId(new Date(Date.parse(out.externalId.slice(5)) + days * 86_400_000).toISOString().slice(0, 10));
      }
      return out;
    }));
  }
  const rowsOf = (name: string) => parsed.get(name) ?? [];
  const club = rowsOf("clubs")[0]!;
  const adminIds = new Set(rowsOf("club_roles").filter((r) => r.role === "admin").map((r) => r.userId));
  if (!adminIds.size) throw new ClubFileError("In der Datei fehlt ein Admin des Vereins");
  for (const u of rowsOf("users")) Object.assign(u, { email: u.email.toLowerCase(), emailVerified: true, notifyEmail: false, notifyPush: false });

  // Node und Postgres kennen nicht dieselben Zeitzonen (alte Namen), Hintergrundaufgaben rechnen in beiden.
  const known = await tx.execute(sql`select 1 from pg_timezone_names where name = ${zone}`);
  if (!known.rows.length) throw new ClubFileError("Unbekannte Zeitzone");

  const taken = await tx.select({ email: s.users.email }).from(s.users).where(inArray(s.users.email, rowsOf("users").map((u) => u.email))).limit(1);
  const names = await tx.select({ name: s.clubs.name }).from(s.clubs);
  if (taken.length || names.some((c) => c.name.trim().toLowerCase() === club.name.trim().toLowerCase())) {
    throw new ClubFileConflict(`Den Verein „${club.name}“ oder Konten aus der Datei gibt es hier schon. Nichts angelegt.`);
  }
  for (const t of INFO) {
    const rows = rowsOf(t.name);
    // Postgres erlaubt höchstens 65.535 Parameter je Anweisung.
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(t.table).values(rows.slice(i, i + 1000) as never);
    if (t.name === "users" && rows.length) {
      await tx.insert(s.accounts).values(rows.map((u) => ({ userId: u.id, accountId: u.id, providerId: "credential", password: passwordHash })));
    }
  }
  // #321: Der Maßstab steht nicht in der Datei. Für die erfundenen Testtage gilt der, den die Datei mitbringt.
  await recordClosedRatings(tx, club.id);
  if (!rowsOf("club_settings").length) await tx.insert(s.clubSettings).values({ clubId: club.id });
  return {
    clubId: club.id, name: club.name, shiftedWeeks,
    counts: {
      users: rowsOf("users").length, teams: rowsOf("teams").length, players: rowsOf("players").length, events: rowsOf("events").length,
      games: rowsOf("games").length, measurements: rowsOf("measurements").length,
    },
    admins: rowsOf("users").filter((u) => adminIds.has(u.id)).map((u) => ({ name: u.name, email: u.email })),
  };
}
