import type de from "@openhockey/shared/messages/de.json";
import type { Locale } from "@openhockey/shared";

// Schlüssel und Platzhalter werden gegen die deutsche Quelldatei geprüft (Tippfehler fallen im Typecheck auf).
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof de;
  }
}
