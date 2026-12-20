import type { Locale } from "./i18n";
import { SERVER_TEXTS_EN } from "./server-texts.en";

/**
 * Servermeldungen (Fehlertexte der API) in der Sprache der Person (Plan v0.9.0 Teil C). Die API schreibt ihre Meldungen weiter
 * auf Deutsch; der Ausnahmefilter übersetzt sie beim Antworten. Unbekannte Texte bleiben deutsch (lieber deutsch als leer).
 */
const TABLES: Partial<Record<Locale, Readonly<Record<string, string>>>> = { en: SERVER_TEXTS_EN };

type Template = { re: RegExp; target: string };
const compiled = new Map<Locale, Template[]>();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Vorlagen mit Platzhaltern, längste zuerst (die genauere Vorlage gewinnt, z. B. „Höchstens {0} Zeichen“ vor „Höchstens {0}“). */
function templates(locale: Locale): Template[] {
  let list = compiled.get(locale);
  if (list) return list;
  const table = TABLES[locale] ?? {};
  list = Object.keys(table).filter((k) => /\{\d\}/.test(k)).sort((a, b) => b.length - a.length).map((k) => ({
    re: new RegExp(`^${k.split(/\{\d\}/).map(escape).join("([\\s\\S]+?)")}$`),
    target: table[k]!,
  }));
  compiled.set(locale, list);
  return list;
}

function lookup(text: string, locale: Locale, depth: number): string | null {
  const table = TABLES[locale];
  if (!table) return null;
  const exact = table[text];
  if (exact !== undefined) return exact;
  for (const t of templates(locale)) {
    const m = t.re.exec(text);
    if (!m) continue;
    // Eingesetzte Werte können selbst Meldungen sein (z. B. ein Feldname), die werden mit übersetzt.
    return t.target.replace(/\{(\d)\}/g, (_, i: string) => {
      const v = m[Number(i) + 1] ?? "";
      return depth < 2 ? lookup(v, locale, depth + 1) ?? v : v;
    });
  }
  return null;
}

/** Übersetzt eine Meldung. „feld: Meldung“ (Details eines 400ers) behält den Feldnamen. Deutsch und Unbekanntes bleiben, wie sie sind. */
export function translateServerText(text: string, locale: Locale): string {
  if (locale === "de" || !text) return text;
  const whole = lookup(text, locale, 0);
  if (whole !== null) return whole;
  const m = /^([A-Za-z0-9_.]+): ([\s\S]+)$/.exec(text);
  if (m) {
    const rest = lookup(m[2]!, locale, 0);
    if (rest !== null) return `${m[1]}: ${rest}`;
  }
  return text;
}

/** Alle Schlüssel der Tabelle einer Sprache (für den Abdeckungstest der API). */
export const serverTextKeys = (locale: Locale): string[] => Object.keys(TABLES[locale] ?? {});
