import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVITE_VALID_MS } from "./admin.controller";
import { RESET_TOKEN_EXPIRES_S, SESSION_EXPIRES_S, TRUST_DEVICE_S } from "./auth";
import { FEED_IDLE_DAYS } from "./calendar-feed";
import { OUTBOX_RETENTION_MS } from "./notifications";
import { ERASURE_REQUEST_DEDUP_MS } from "./privacy.controller";
import { ACCOUNT_ARCHIVE_DAYS, ANNOUNCEMENT_RETENTION_DAYS, ATTENDANCE_RETENTION_DAYS, AUDIT_RETENTION_DAYS, SURVEY_RETENTION_DAYS, WELLNESS_RETENTION_DAYS, LOAD_RETENTION_DAYS, HEALTH_RETENTION_DAYS, VITAL_RETENTION_DAYS, VITAL_LOG_RETENTION_DAYS, SENSITIVE_LOG_RETENTION_DAYS, AVAILABILITY_RETENTION_DAYS, PROOF_RETENTION_YEARS } from "./retention";
import { ADDRESS_RETENTION_DAYS, FINANCE_LOG_RETENTION_YEARS, FINANCE_PARTY_RETENTION_DAYS, FINANCE_REQUEST_RETENTION_DAYS, INVOICE_DRAFT_RETENTION_DAYS, INVOICE_RETENTION_YEARS, APPLICATION_CONFIRM_DAYS, APPLICATION_DECLINED_DAYS, APPLICATION_OPEN_DAYS, MEMBER_REQUEST_RETENTION_DAYS, ASSESSMENT_RETENTION_DAYS, PASS_RETENTION_DAYS, MODULE_IDS, MODULES, OFFICE_SESSION_HOURS, type ModuleDef } from "@openhockey/shared";

/**
 * M8: Die Fristen im Löschkonzept müssen zum Code passen. Ändert jemand eine Frist nur an einer Stelle, schlägt dieser Test fehl.
 * Gelesen werden die Zeilen der Tabelle über ihren festen Schlüssel (erste Spalte), verglichen wird die Spalte "Frist".
 */
const root = new URL("../../../", import.meta.url);
const doc = readFileSync(new URL("docs/datenschutz/Loeschkonzept.md", root), "utf8");
const compose = readFileSync(new URL("docker-compose.yml", root), "utf8");

const HOUR = 3600_000, DAY = 24 * HOUR;
const UNIT_MS: Record<string, number> = { Jahr: 365 * DAY, Jahre: 365 * DAY, Stunde: HOUR, Stunden: HOUR, Tag: DAY, Tage: DAY, Woche: 7 * DAY, Wochen: 7 * DAY, Monat: 30 * DAY, Monate: 30 * DAY };

function frist(key: string): { n: number; unit: string } {
  const row = doc.split("\n").find((l) => l.startsWith(`| ${key} |`));
  if (!row) throw new Error(`Zeile "${key}" fehlt im Löschkonzept`);
  const cell = row.split("|")[3]!.trim();
  const m = /^(\d+) (Stunden?|Tage?|Wochen?|Monate?|Jahre?)$/.exec(cell);
  if (!m) throw new Error(`Frist "${cell}" in Zeile "${key}" nicht lesbar (erwartet z. B. "7 Tage")`);
  return { n: Number(m[1]), unit: m[2]! };
}
const fristMs = (key: string) => { const f = frist(key); return f.n * UNIT_MS[f.unit]!; };
function composeDefault(name: string): number {
  const m = new RegExp(`${name}: \\$\\{${name}:-(\\d+)\\}`).exec(compose);
  if (!m) throw new Error(`${name} mit Voreinstellung fehlt in docker-compose.yml`);
  return Number(m[1]);
}

describe("Löschkonzept passt zum Code", () => {
  it("Sitzung, Passwort-Link, Einladung", () => {
    expect(fristMs("sitzung")).toBe(SESSION_EXPIRES_S * 1000);
    expect(fristMs("sitzung_vereinskonto")).toBe(OFFICE_SESSION_HOURS * HOUR);
    expect(fristMs("passwort_link")).toBe(RESET_TOKEN_EXPIRES_S * 1000);
    expect(fristMs("vertrautes_geraet")).toBe(TRUST_DEVICE_S * 1000);
    expect(fristMs("einladung")).toBe(INVITE_VALID_MS);
  });
  it("Outbox, Kalender-Abo, Löschantrag", () => {
    expect(fristMs("outbox")).toBe(OUTBOX_RETENTION_MS);
    expect(fristMs("kalender_abo")).toBe(FEED_IDLE_DAYS * DAY);
    expect(fristMs("loeschantrag_sperre")).toBe(ERASURE_REQUEST_DEDUP_MS);
  });
  it("Audit-Log, Nachweise, Einwilligungen, Ausfallmeldungen, Konto-Archiv (Löschfristen 15.12.)", () => {
    expect(fristMs("audit_log")).toBe(AUDIT_RETENTION_DAYS * DAY);
    expect(frist("nachweise")).toEqual({ n: PROOF_RETENTION_YEARS, unit: "Jahre" });
    expect(frist("einwilligung_widerrufen")).toEqual({ n: PROOF_RETENTION_YEARS, unit: "Jahre" });
    expect(fristMs("ausfallmeldung")).toBe(AVAILABILITY_RETENTION_DAYS * DAY);
    expect(fristMs("konto_archiv")).toBe(ACCOUNT_ARCHIVE_DAYS * DAY);
  });
  it("Mitteilungen (M12, D2)", () => {
    expect(fristMs("mitteilungen")).toBe(ANNOUNCEMENT_RETENTION_DAYS * DAY);
  });
  it("Fragebögen (v0.9.0 Teil D)", () => {
    expect(fristMs("frageboegen")).toBe(SURVEY_RETENTION_DAYS * DAY);
    expect(fristMs("wellness")).toBe(WELLNESS_RETENTION_DAYS * DAY);
    expect(fristMs("belastung")).toBe(LOAD_RETENTION_DAYS * DAY);
    expect(fristMs("gesundheit")).toBe(HEALTH_RETENTION_DAYS * DAY);
    expect(fristMs("vitalwerte")).toBe(VITAL_RETENTION_DAYS * DAY);
    expect(fristMs("vitalwerte_protokoll")).toBe(VITAL_LOG_RETENTION_DAYS * DAY);
    expect(fristMs("leseprotokoll")).toBe(SENSITIVE_LOG_RETENTION_DAYS * DAY);
  });
  it("Anwesenheit (M13, D3)", () => {
    expect(fristMs("anwesenheit")).toBe(ATTENDANCE_RETENTION_DAYS * DAY);
  });
  it("Spielerpass (M23)", () => {
    expect(fristMs("spielerpass")).toBe(PASS_RETENTION_DAYS * DAY);
  });
  it("Adressbuch (M27)", () => {
    expect(fristMs("adressbuch")).toBe(ADDRESS_RETENTION_DAYS * DAY);
    expect(fristMs("mitgliederantrag")).toBe(MEMBER_REQUEST_RETENTION_DAYS * DAY);
    expect(fristMs("aufnahmeantrag_unbestaetigt")).toBe(APPLICATION_CONFIRM_DAYS * DAY);
    expect(fristMs("aufnahmeantrag_abgelehnt")).toBe(APPLICATION_DECLINED_DAYS * DAY);
    expect(fristMs("aufnahmeantrag_offen")).toBe(APPLICATION_OPEN_DAYS * DAY);
  });
  it("Finanzen (M29)", () => {
    expect(frist("rechnungen")).toEqual({ n: INVOICE_RETENTION_YEARS, unit: "Jahre" });
    expect(frist("finanz_protokoll")).toEqual({ n: FINANCE_LOG_RETENTION_YEARS, unit: "Jahre" });
    expect(fristMs("rechnungsentwurf")).toBe(INVOICE_DRAFT_RETENTION_DAYS * DAY);
    expect(fristMs("zahler")).toBe(FINANCE_PARTY_RETENTION_DAYS * DAY);
    expect(fristMs("finanz_vorgang")).toBe(FINANCE_REQUEST_RETENTION_DAYS * DAY);
  });
  it("Einschätzungen", () => {
    expect(fristMs("einschaetzungen")).toBe(ASSESSMENT_RETENTION_DAYS * DAY);
  });
  it("Sicherungen (Voreinstellungen in docker-compose.yml)", () => {
    expect(frist("sicherung_taeglich")).toEqual({ n: composeDefault("BACKUP_KEEP_DAYS"), unit: "Tage" });
    expect(frist("sicherung_woechentlich")).toEqual({ n: composeDefault("BACKUP_KEEP_WEEKS"), unit: "Wochen" });
    expect(frist("sicherung_monatlich")).toEqual({ n: composeDefault("BACKUP_KEEP_MONTHS"), unit: "Monate" });
  });
});

describe("Löschkonzept kennt jedes Modul (M11)", () => {
  it("jede Tabelle eines Moduls steht im Abschnitt „Daten je Modul“", () => {
    const start = doc.indexOf("## Daten je Modul");
    expect(start).toBeGreaterThan(-1);
    const section = doc.slice(start, doc.indexOf("\n## ", start + 5));
    for (const id of MODULE_IDS) {
      for (const table of (MODULES[id] as ModuleDef).tables ?? []) expect(section, `${id}: ${table}`).toContain(`\`${table}\``);
    }
  });
});

describe("Versionen (#9)", () => {
  it("alle package.json des Workspaces tragen die Version aus VERSION", () => {
    const version = readFileSync(new URL("VERSION", root), "utf8").trim();
    for (const p of ["package.json", "apps/api/package.json", "apps/web/package.json", "apps/e2e/package.json", "packages/db/package.json", "packages/shared/package.json"]) {
      expect(`${p}: ${JSON.parse(readFileSync(new URL(p, root), "utf8")).version}`).toBe(`${p}: ${version}`);
    }
  });
});

describe("Migration 0020 (Sortierwert alter Gruppen)", () => {
  it("nennt die Vorlagen in derselben Reihenfolge wie GROUP_TEMPLATES", async () => {
    const { GROUP_TEMPLATES } = await import("@openhockey/shared");
    const sql = readFileSync(new URL("packages/db/drizzle/0020_gruppen_sortierung.sql", root), "utf8");
    const pairs = [...sql.matchAll(/WHEN '([^']+)' THEN (\d+)/g)].map((m) => [m[1], Number(m[2])]);
    // Spätere Vorlagen (z. B. Physiotherapie) stehen hinten an und kommen in der Migration nicht vor.
    expect(pairs).toEqual(GROUP_TEMPLATES.slice(0, pairs.length).map((t, i) => [t.label, i]));
    expect(pairs.length).toBe(5);
  });
});
