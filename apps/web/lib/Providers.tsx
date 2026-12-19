"use client";
import type { ReactNode } from "react";
import { useLocale, useMessages } from "next-intl";
import { I18nProvider } from "react-aria-components";
import { intlLocale } from "@openhockey/shared";
import { ToastProvider } from "./ui/Toast";
import { ConfirmProvider } from "./ui/Confirm";
import { setClientMessages } from "./locale";

/** Sprache und Formate in den React-Aria-Bausteinen, Meldungen mit Rückgängig und Rückfragen für alle Seiten. */
export function Providers({ children }: { children: ReactNode }) {
  const locale = useLocale();
  setClientMessages(locale, useMessages());
  return <I18nProvider locale={intlLocale(locale)}><ToastProvider><ConfirmProvider>{children}</ConfirmProvider></ToastProvider></I18nProvider>;
}
