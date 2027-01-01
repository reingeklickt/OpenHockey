"use client";
import { loadMinAcute, type LoadSettings } from "@openhockey/shared";
import { useTranslations } from "next-intl";
import { decimalText } from "./decimal";
import { appLocale } from "./locale";

/** #319: Nach welchem Team und welcher Methode gerechnet ist. `team` leer = Spieler ohne Team, Voreinstellung. `minimum` nennt auch die nötige Abdeckung. */
export function LoadBasis({ team, settings, minimum, className }: { team: string | null; settings: LoadSettings; minimum?: boolean; className?: string }) {
  const t = useTranslations("belastung");
  const values = {
    methode: t(settings.method === "rolling" ? "methodeRolling" : "methodeEwma"),
    von: decimalText(settings.zones.low, appLocale()), bis: decimalText(settings.zones.high, appLocale()),
  };
  return (
    <p className={className}>
      {team ? t("grundlage", { ...values, team }) : t("grundlageOhneTeam", values)}
      {minimum && <> {t("grundlageMindestens", { tage: settings.minDays, akut: loadMinAcute(settings.minDays) })}</>}
    </p>
  );
}
