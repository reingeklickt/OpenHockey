"use client";
import type { ReactNode } from "react";
import { I18nProvider } from "react-aria-components";
import { ToastProvider } from "./ui/Toast";

/** Deutsche Texte und Formate in den React-Aria-Bausteinen, Meldungen mit Rückgängig für alle Seiten. */
export function Providers({ children }: { children: ReactNode }) {
  return <I18nProvider locale="de-DE"><ToastProvider>{children}</ToastProvider></I18nProvider>;
}
