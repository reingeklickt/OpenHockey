import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LOCALE_COOKIE, pickLocale } from "@openhockey/shared";

/**
 * Mehrsprachigkeit ohne Sprach-URLs (Plan docs/Mehrsprachigkeit-Plan.md): die Sprache kommt aus dem Cookie (gewählt oder nach der
 * Anmeldung aus dem Konto gesetzt), sonst aus der Browsersprache, sonst Deutsch.
 */
export default getRequestConfig(async () => {
  const locale = pickLocale((await cookies()).get(LOCALE_COOKIE)?.value, (await headers()).get("accept-language"));
  return {
    locale,
    messages: (await import(`@openhockey/shared/messages/${locale}.json`)).default,
    // Zeitzone kommt in OpenHockey immer vom Verein und wird beim Formatieren mitgegeben; diese hier gilt nur als Rückfall.
    timeZone: "Europe/Berlin",
  };
});
