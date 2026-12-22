"use client";
import { useEffect, type ReactNode } from "react";
import { useLocale, useMessages } from "next-intl";
import { I18nProvider } from "react-aria-components";
import { intlLocale } from "@openhockey/shared";
import { ToastProvider } from "./ui/Toast";
import { ConfirmProvider } from "./ui/Confirm";
import { setClientMessages } from "./locale";
import { applyTheme, readContrast, readScheme } from "./theme";

/** Sprache und Formate in den React-Aria-Bausteinen, Meldungen mit Rückgängig und Rückfragen für alle Seiten. */
export function Providers({ children }: { children: ReactNode }) {
  const locale = useLocale();
  setClientMessages(locale, useMessages());
  // Theme 22.12.: Attribute setzt schon THEME_SCRIPT im <head>; hier noch die Farbe der Statusleiste zur eigenen Wahl.
  useEffect(() => { applyTheme(readScheme(), readContrast()); }, []);
  return <I18nProvider locale={intlLocale(locale)}><ToastProvider><ConfirmProvider>{children}</ConfirmProvider></ToastProvider></I18nProvider>;
}
