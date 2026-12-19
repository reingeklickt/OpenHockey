/**
 * Mehrsprachigkeit (Plan docs/Mehrsprachigkeit-Plan.md): die eine Liste der Sprachen und die Regel, welche gilt.
 * Eine neue Sprache = Eintrag hier + Datei `packages/shared/messages/<sprache>.json` mit allen Schlüsseln aus `de.json`.
 */
export const LOCALES = ["de", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "de";
/** Name jeder Sprache in ihrer eigenen Sprache (für die Auswahl). */
export const LOCALE_NAMES: Record<Locale, string> = { de: "Deutsch", en: "English" };
/** Cookie mit der gewählten Sprache (Web-App, auch vor der Anmeldung). */
export const LOCALE_COOKIE = "oh-locale";

/** Formatsprache für `Intl` und React Aria. Englisch mit britischem Format (Tag/Monat/Jahr, 24 Stunden). */
const INTL: Record<Locale, string> = { de: "de-DE", en: "en-GB" };

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && (LOCALES as readonly string[]).includes(v);

/** Unbekannte oder alte Werte (z. B. eine später entfernte Sprache) fallen auf Deutsch zurück, nie auf einen Fehler. */
export const toLocale = (v: unknown): Locale => (isLocale(v) ? v : DEFAULT_LOCALE);

export const intlLocale = (l: unknown): string => INTL[toLocale(l)];

/** Erste unterstützte Sprache aus einem `Accept-Language`-Kopf (Gewichte beachtet), sonst null. */
export function fromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null;
  const tags = header.split(",").map((part, i) => {
    const [tag, ...params] = part.trim().split(";");
    const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)?.[1]).find(Boolean);
    return { lang: (tag ?? "").trim().toLowerCase().split("-")[0]!, q: q === undefined ? 1 : Number(q), i };
  }).filter((t) => t.lang && t.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
  return tags.map((t) => t.lang).find(isLocale) ?? null;
}

/**
 * Welche Sprache gilt: gewählte Sprache (Cookie, nach der Anmeldung aus dem Konto gesetzt) vor Browsersprache vor Deutsch.
 * Das Konto selbst kennt nur die API; die Web-App gleicht das Cookie nach /me an (siehe apps/web/lib/api.ts).
 */
export function pickLocale(cookie: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  if (isLocale(cookie)) return cookie;
  return fromAcceptLanguage(acceptLanguage) ?? DEFAULT_LOCALE;
}
