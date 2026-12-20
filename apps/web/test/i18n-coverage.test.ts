import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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
