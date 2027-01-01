import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { serverTextKeys } from "@openhockey/shared";

/**
 * v0.9.0 Teil C: Jede deutsche Meldung, die die API oder die gemeinsamen Schemas als Fehler zurückgeben können, braucht einen
 * Eintrag in packages/shared/src/server-texts.en.ts. Gesucht werden Zeichenketten mit deutschem Satz an den Stellen, an denen
 * Meldungen entstehen (Exceptions, `message:`, Zod-Meldungen, return). Vorlagen `${…}` werden zu `{0}`, `{1}`.
 */
const root = new URL("../../../", import.meta.url).pathname;
const ROOTS = ["apps/api/src", "packages/shared/src"].map((r) => join(root, r));
/** Dateien ohne Fehlertexte an die Person: Mails, Push und Kalender haben eigene Übersetzungen, Konfiguration nur im Log. */
const SKIP_FILE = /\.test\.ts$|mail-texts\.ts$|invoice-pdf\.ts$|member-mail\.ts$|application-mail\.ts$|notifications\.ts$|push\.ts$|calendar-feed\.ts$|club-create\.ts$|mfa-reset\.ts$|player-export\.ts$|erasures-apply\.ts$|vapid-generate\.ts$|reminders\.ts$|poll-reminders\.ts$|i18n\.ts$|labels|permission-labels|server-texts|metric-templates\.ts$|config\.ts$|^samples\.ts$|export-testverein-csv\.ts$/;
/** Texte, die keine Fehlermeldungen sind (Namen in Daten, Kopfzeilen, Swagger-Titel) oder nur intern im Log landen. */
const NOT_MESSAGES = new Set(["diesem Verein", "ganzer Verein", "Deine Stimme", "Für {0}", "Dein Verein", "Katalogeintrag {0} fehlt im Verein {1}",
  "private, max-age=900", "private, max-age=3600", "private, max-age=14400", "private, no-store", "OpenHockey API", "Ehemalige Person", "einen Versuch", "Gelöschtes Konto", "Sportliche Leitung",
  "no key update", "key share", // Sperrarten der Datenbank
  // Nur auf der Kommandozeile (Testverein ausgeben)
  "Verein nicht gefunden.", "Tabelle {0} hat keinen Bezug zum Verein", "Der Verein hat Konten mit echten Adressen. Nur Testvereine lassen sich ausgeben.",
  "Zeitpunkt (UTC)", "Time (UTC)", "Switched on", // Kopfzeile der Protokolldatei, dort je Sprache
  // Stehen in der Datei der Auskunft (Schlüssel und Texte dort sind nicht übersetzt)
  "Antworten auf Fragebögen zu Wellness und Belastung", "Protokoll der Zugriffe darauf"]);
const GERMAN = /[äöüßÄÖÜ]|^[A-ZÄÖÜ][a-zäöüß]+[ ,:]|\b(nicht|bitte|kein|keine|nur|darf|ist|sind|oder|und|mit|für|ein|eine|der|die|das)\b/i;

function walk(d: string): string[] {
  return readdirSync(d).flatMap((x) => { const p = join(d, x); return statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(x) && !SKIP_FILE.test(x) ? [p] : []; });
}
const files = [...ROOTS.flatMap(walk), join(root, "packages/db/src/club-file.ts")];
function template(n: ts.Node): string | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((sp, i) => `{${i}}${sp.literal.text}`).join("");
  return null;
}
function isLog(n: ts.Node): boolean {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && /(^|\.)(log|warn|error|info|debug)$|console\.|logger/.test(p.expression.getText())) return true;
    if (ts.isBlock(p)) break;
  }
  return false;
}
function messages(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
    (function visit(n: ts.Node) {
      const t = template(n);
      if (t !== null && /[A-Za-zÄÖÜäöüß]{3,}/.test(t) && GERMAN.test(t) && /\s/.test(t) && !isLog(n)) {
        const p = n.parent;
        const at = ts.isNewExpression(p) || (ts.isCallExpression(p) && p.expression !== n) || (ts.isPropertyAssignment(p) && /^(message|error)$/.test(p.name.getText()))
          || ts.isReturnStatement(p) || ts.isConditionalExpression(p) || ts.isArrayLiteralExpression(p)
          || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken);
        if (at && !ts.isImportDeclaration(p) && !out.has(t)) out.set(t, `${relative(root, f)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
  return out;
}

describe("Servermeldungen auf Englisch", () => {
  it("hat für jede deutsche Meldung einen englischen Eintrag", () => {
    const known = new Set(serverTextKeys("en"));
    const missing = [...messages()].filter(([t]) => !known.has(t) && !known.has(t.replace(/^[A-Za-z]+: /, "")) && !NOT_MESSAGES.has(t)).map(([t, at]) => `${at}  ${t}`);
    expect(missing).toEqual([]);
  });
});
