"use client";
import type { ReactNode } from "react";
import { I18nProvider } from "react-aria-components";
import { ToastProvider } from "./ui/Toast";
import { ConfirmProvider } from "./ui/Confirm";

/** Deutsche Texte und Formate in den React-Aria-Bausteinen, Meldungen mit Rückgängig und Rückfragen für alle Seiten. */
export function Providers({ children }: { children: ReactNode }) {
  return <I18nProvider locale="de-DE"><ToastProvider><ConfirmProvider>{children}</ConfirmProvider></ToastProvider></I18nProvider>;
}
