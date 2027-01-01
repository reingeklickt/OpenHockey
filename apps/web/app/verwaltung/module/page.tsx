"use client";
import { useTranslations } from "next-intl";
import { ModuleSettings } from "../../../lib/ModuleSettings";
import { AdminPage } from "../AdminPage";

/** Alle Module des Vereins mit Schaltern. */
export default function Module() {
  const t = useTranslations("nav.eintrag");
  return <AdminPage title={t("module")}>{() => <ModuleSettings />}</AdminPage>;
}
