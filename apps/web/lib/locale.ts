import { createTranslator, type Messages } from "next-intl";
import { DEFAULT_LOCALE, LOCALE_COOKIE, intlLocale, toLocale, translateServerText, type Locale } from "@openhockey/shared";
import de from "@openhockey/shared/messages/de.json";

/**
 * Sprache außerhalb von React-Komponenten (Formatfunktionen, Fehlertexte in `api()`).
 * Die Seite lädt beim Sprachwechsel neu, deshalb reicht es, die Sprache einmal je Seitenaufruf zu kennen:
 * im Browser aus `<html lang>` (setzt das Root-Layout), auf dem Server immer Deutsch (dort werden keine Daten formatiert,
 * sie kommen erst nach dem Laden im Browser).
 */
export function currentLocale(): Locale {
  return typeof document === "undefined" ? DEFAULT_LOCALE : toLocale(document.documentElement.lang);
}

/** Feste Katalogtexte, die die API auf Deutsch liefert (Rechte, Rollen, Module, Gruppenvorlagen), in der Sprache der Seite. */
export const serverText = (text: string): string => translateServerText(text, currentLocale());

/** Formatsprache für `Intl.DateTimeFormat` und `toLocale…String` (statt einer festen Sprache). */
export const appLocale = (): string => intlLocale(currentLocale());

let translator: ReturnType<typeof createTranslator<Messages>> | null = null;
/** Setzt `Providers` beim ersten Rendern im Browser; auf dem Server nie (sonst teilten sich Anfragen verschiedener Sprachen den Stand). */
export function setClientMessages(locale: Locale, messages: Messages) {
  if (typeof window === "undefined" || translator) return;
  translator = createTranslator({ locale, messages });
}
/** Übersetzer für Code ohne Hook. Vor dem ersten Rendern (z. B. in Tests) die deutschen Texte. */
export function tx() {
  return translator ?? (translator = createTranslator({ locale: DEFAULT_LOCALE, messages: de as Messages }));
}

/** Gewählte Sprache merken (Cookie für ein Jahr, nur diese Seite). Die Seite muss danach neu laden. */
export function setLocaleCookie(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${365 * 24 * 3600}; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
}
export function localeCookie(): string | null {
  return document.cookie.split("; ").find((c) => c.startsWith(`${LOCALE_COOKIE}=`))?.slice(LOCALE_COOKIE.length + 1) ?? null;
}
