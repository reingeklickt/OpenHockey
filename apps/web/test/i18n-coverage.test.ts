import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const WEB = join(__dirname, "..");

/**
 * Mehrsprachigkeit (docs/Mehrsprachigkeit-Plan.md): seit 0.9.0 laufen alle Seiten und Bausteine über die Sprachdateien.
 * Jede Datei unter app/ und lib/ wird geprüft; neue feste Texte fallen sofort auf.
 */
function walk(d: string): string[] {
  return readdirSync(d).flatMap((x) => {
    const p = join(d, x);
    if (x === "node_modules" || x === ".next") return [];
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(x) && !/\.test\.tsx?$/.test(x) ? [relative(WEB, p)] : [];
  });
}
/** Ausnahmen: englische Standardtexte von Nest, die `api.ts` erkennt und ersetzt (nie sichtbar). */
const EXCLUDED = new Set(["lib/api.ts"]);
const DONE = [...walk(join(WEB, "app")), ...walk(join(WEB, "lib"))].filter((f) => !EXCLUDED.has(f)).sort();
/** Eigennamen, die in jeder Sprache gleich bleiben. */
const ALLOWED = new Set(["OpenHockey"]);

/** Sichtbarer Text im Quelltext: Text zwischen JSX-Tags und Textattribute mit Buchstaben. Kommentare werden vorher entfernt. */
function fixedTexts(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  const jsx = [...code.matchAll(/(?<![=-])>([^<>{}]*[A-Za-zÄÖÜäöüß]{2,}[^<>{}]*)</g)].map((m) => m[1]!.trim()).filter((t) => !/[;=()]|\s\?\s|^:/.test(t));
  const attrs = [...code.matchAll(/\b(?:aria-label|placeholder|title|label|intro|hint|textValue)="([^"]*[A-Za-zÄÖÜäöüß][^"]*)"/g)].map((m) => m[1]!);
  // Zeichenketten mit Umlaut oder Leerzeichen zwischen Wörtern, außerhalb von Imports und Klassennamen (deutsche Sätze in Code).
  const strings = [...code.matchAll(/"([A-ZÄÖÜ][a-zäöüß]+(?: [a-zäöüßA-ZÄÖÜ]+)+[.!?]?)"/g)].map((m) => m[1]!);
  return [...jsx, ...attrs, ...strings].filter((t) => t && !ALLOWED.has(t));
}

describe("Mehrsprachigkeit: keine festen Texte in umgestellten Dateien", () => {
  for (const f of DONE) {
    it(f, () => {
      expect(fixedTexts(readFileSync(join(WEB, f), "utf8"))).toEqual([]);
    });
  }
  it("findet feste Texte (Selbsttest)", () => {
    expect(fixedTexts(`<Button aria-label="Menü">Speichern</Button>; setError("Das hat nicht geklappt.")`)).toEqual(["Speichern", "Menü", "Das hat nicht geklappt."]);
  });
});

describe("Formate richten sich nach der Sprache", () => {
  it("kein fest verdrahtetes de-DE mehr in der Web-App", () => {
    const hits = [...walk(join(WEB, "app")), ...walk(join(WEB, "lib"))].filter((p) => readFileSync(join(WEB, p), "utf8").includes('"de-DE"'));
    expect(hits).toEqual([]);
  });
});

/**
 * v0.9.0 (E2E-Fund): Der Regex-Test oben sieht keine Vorlagen (`${n} Min.`) und keine Texte als Argument (Toast-Meldungen).
 * Dieser Test liest den Syntaxbaum: jede Zeichenkette oder Vorlage mit deutschem Wort, die nicht Schlüssel einer Übersetzung ist.
 * Außerdem: `useTranslations` nur in Komponenten und Hooks (sonst stürzt die Seite beim Rendern ab).
 */
const GERMAN_WORD = /[äöüßÄÖÜ]|\b(nicht|bitte|kein|keine|nur|darf|ist|sind|oder|und|mit|für|ein|eine|der|die|das|von|bis|ab|am|im|zum|zur|Uhr|heute|ganzes|Termin|Spiel|Vorlage|ohne|Min|Neuer|Neue|Anlegen|gelöscht|entfernt|Spieler|Athlet|Athleten|Eltern|Funktion|Verein|Punkt|Punkte|Mitglied|Mitglieder|Recht|Rechte|Werte|Versuch|Versuche|Reihe|Zusage|einblenden|ausblenden|archivieren|verliehen|erfasst|erfassen|Leistungstest|eingewilligt)\b/;
const KEY_CALL = /^(t|tr|tq|tx\(\)|useTranslations|localizedAt|localized|[a-z]\w*\.(rich|raw|has))$/;
const PLAIN_ATTR = /^(className|href|id|name|type|autoComplete|inputMode|key|role|lang|accept|rel|target|method|value|form|htmlFor)$/;
function astFindings(file: string, src: string): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    let text: string | null = null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) text = n.text;
    else if (ts.isTemplateExpression(n)) text = n.head.text + n.templateSpans.map((s) => ` ${s.literal.text}`).join("");
    if (text !== null) {
      const p = n.parent;
      const skip = ts.isImportDeclaration(p) || ts.isExportDeclaration(p)
        || (ts.isCallExpression(p) && (KEY_CALL.test(p.expression.getText()) || /console\.|warn$|error$/.test(p.expression.getText())) && p.arguments[0] === n)
        || (ts.isJsxAttribute(p) && PLAIN_ATTR.test(p.name.getText()))
        // Schlüssel in Navigationslisten ({ label: "heute" } wird zu t(`nav.heute`)).
        || (ts.isPropertyAssignment(p) && /^(label|section|key)$/.test(p.name.getText()) && /^[a-z][A-Za-z0-9]*$/.test(text));
      if (!skip && GERMAN_WORD.test(text) && /[A-Za-zÄÖÜäöüß]{2,}/.test(text) && !/^\/|Europe\/Berlin/.test(text)) out.push(text.trim());
    }
    if (ts.isCallExpression(n) && /^use(Translations|Formatter)$/.test(n.expression.getText())) {
      let fn: ts.Node | undefined = n.parent;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      const name = fn && (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) ? fn.name?.getText()
        : fn && ts.isVariableDeclaration(fn.parent) ? fn.parent.name.getText() : undefined;
      if (name && (!/^([A-Z][a-z0-9]\w*|use[A-Z]\w*)$/.test(name))) out.push(`Hook außerhalb einer Komponente: ${name}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
describe("Mehrsprachigkeit: Syntaxbaum", () => {
  for (const f of DONE) it(f, () => expect(astFindings(f, readFileSync(join(WEB, f), "utf8"))).toEqual([]));
  it("findet Vorlagen, Argumente und Hooks in Hilfsfunktionen (Selbsttest)", () => {
    expect(astFindings("x.tsx", 'const a = `${n} Min.`; toast.show(`Spieler ${x} angelegt.`); t("schluessel"); const PLACE = () => { const t = useTranslations("a"); };'))
      .toEqual(["Min.", "Spieler   angelegt.", "Hook außerhalb einer Komponente: PLACE"]);
  });
});
