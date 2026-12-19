"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { LOCALES, LOCALE_NAMES, type Locale } from "@openhockey/shared";
import { api } from "./api";
import { setLocaleCookie } from "./locale";
import { Notice, Section, Segmented } from "./ui";

/** Merker: Sprache wurde auf der Anmeldeseite gewählt und soll nach der Anmeldung ins Konto (nicht ein altes Cookie eines anderen Kontos). */
export const CHOSEN_BEFORE_LOGIN = "oh-locale-chosen";

const options = LOCALES.map((id) => ({ id, label: LOCALE_NAMES[id] }));

/** „Mein Konto“ → Sprache: speichert im Konto (gilt für Oberfläche, E-Mails und Push) und lädt die Seite in der neuen Sprache. */
export function LanguageSettings() {
  const t = useTranslations("sprache");
  const current = useLocale();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const choose = async (locale: Locale) => {
    if (locale === current || busy) return;
    setError(""); setBusy(true);
    try {
      await api("/me/settings", { method: "PATCH", body: { locale } });
      setLocaleCookie(locale); // erst nach dem Speichern, sonst liefen Konto und Cookie auseinander
      window.location.reload();
    } catch (e: any) { setError(e?.message ?? t("fehler")); setBusy(false); }
  };
  return (
    <Section title={t("titel")}>
      {error && <Notice tone="error">{error}</Notice>}
      <Segmented label={t("titel")} options={options} value={current} onChange={choose} />
      <p>{t("hinweis")}</p>
    </Section>
  );
}

/** Kleine Sprachauswahl auf der Anmeldeseite: setzt nur das Cookie; nach der Anmeldung übernimmt das Konto die Wahl. */
export function LanguageSwitch() {
  const t = useTranslations("sprache");
  const current = useLocale();
  return (
    <Segmented label={t("titel")} options={options} value={current} onChange={(locale) => {
      if (locale === current) return;
      sessionStorage.setItem(CHOSEN_BEFORE_LOGIN, locale);
      setLocaleCookie(locale);
      window.location.reload();
    }} />
  );
}
