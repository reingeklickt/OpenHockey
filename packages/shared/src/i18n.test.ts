import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { createTranslator } from "use-intl";
import { fromAcceptLanguage, intlLocale, LOCALES, pickLocale, toLocale } from "./i18n";

type Tree = { [k: string]: string | Tree };
const load = (l: string): Tree => JSON.parse(readFileSync(join(__dirname, "../messages", `${l}.json`), "utf8"));
const flat = (t: Tree, prefix = ""): Record<string, string> =>
  Object.fromEntries(Object.entries(t).flatMap(([k, v]) => (typeof v === "string" ? [[`${prefix}${k}`, v]] : Object.entries(flat(v, `${prefix}${k}.`)))));

/** Platzhalter und Markierungen einer Nachricht (z. B. {count}, <b>), sortiert. */
function args(els: MessageFormatElement[], out = new Set<string>()): Set<string> {
  for (const e of els) {
    if (e.type === TYPE.argument || e.type === TYPE.number || e.type === TYPE.date || e.type === TYPE.time) out.add(e.value);
    if (e.type === TYPE.plural || e.type === TYPE.select) { out.add(e.value); for (const o of Object.values(e.options)) args(o.value, out); }
    if (e.type === TYPE.tag) { out.add(`<${e.value}>`); args(e.children, out); }
  }
  return out;
}

const DE = flat(load("de"));

describe("Sprachdateien", () => {
  for (const locale of LOCALES) {
    const msgs = flat(load(locale));
    it(`${locale}: genau die Schlüssel der deutschen Quelle`, () => {
      expect(Object.keys(msgs).sort()).toEqual(Object.keys(DE).sort());
    });
    it(`${locale}: jede Nachricht ist gültiges ICU, nicht leer, mit denselben Platzhaltern wie Deutsch`, () => {
      for (const [key, text] of Object.entries(msgs)) {
        expect(text.trim(), key).not.toBe("");
        const mine = [...args(parse(text))].sort();
        expect(mine, key).toEqual([...args(parse(DE[key]!))].sort());
      }
    });
    it(`${locale}: lässt sich mit use-intl formatieren`, () => {
      const errors: string[] = [];
      const t = createTranslator({ locale, messages: load(locale), onError: (e) => errors.push(e.message) }) as unknown as (k: string, v?: Record<string, unknown>) => string;
      for (const [key, text] of Object.entries(msgs)) {
        const values = Object.fromEntries([...args(parse(text))].filter((a) => !a.startsWith("<")).map((a) => [a, a === "count" || a === "minutes" ? 2 : "x"]));
        if (![...args(parse(text))].some((a) => a.startsWith("<"))) t(key, values);
      }
      expect(errors).toEqual([]);
    });
  }
});

describe("Welche Sprache gilt", () => {
  it("gewählte Sprache vor Browser vor Deutsch", () => {
    expect(pickLocale("en", "de-DE,de;q=0.9")).toBe("en");
    expect(pickLocale(null, "en-US,en;q=0.9,de;q=0.8")).toBe("en");
    expect(pickLocale(undefined, "fr-FR,fr;q=0.9")).toBe("de");
    expect(pickLocale(undefined, undefined)).toBe("de");
  });
  it("unbekannte Werte fallen auf Deutsch, nie auf einen Fehler", () => {
    expect(pickLocale("fr", null)).toBe("de");
    expect(toLocale("xx")).toBe("de");
    expect(toLocale(null)).toBe("de");
    expect(intlLocale("en")).toBe("en-GB");
    expect(intlLocale("fr")).toBe("de-DE");
  });
  it("Accept-Language: Gewichte zählen, q=0 heißt nie", () => {
    expect(fromAcceptLanguage("fr;q=1, de;q=0.5, en;q=0.8")).toBe("en");
    expect(fromAcceptLanguage("en;q=0, de")).toBe("de");
    expect(fromAcceptLanguage("EN-gb")).toBe("en");
    expect(fromAcceptLanguage("*")).toBeNull();
    expect(fromAcceptLanguage("")).toBeNull();
  });
});
