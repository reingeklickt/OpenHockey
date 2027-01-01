"use client";
import type { ReactNode } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ClubColorSetting } from "../../../lib/ClubColor";
import { ClubLogoSetting } from "../../../lib/ClubLogoSetting";
import { ExtensionSettings } from "../../../lib/ExtensionSettings";
import { TestClubImport } from "../../../lib/TestClubImport";
import { Notice } from "../../../lib/ui";
import { AdminPage } from "../AdminPage";
import { AgeLimitSetting, ConsentText, FormerReview, ProfileSettings } from "../einstellungen";
import { PrivacyStatus } from "../PrivacyStatus";

/** Einstellungen des Vereins, die zu keinem Modul gehören (die eines Moduls stehen auf dessen Seite, `module.tsx`). */
const AREAS = {
  auftritt: { label: "auftritt", render: () => <><ClubLogoSetting /><ClubColorSetting /></> },
  regeln: { label: "regeln", render: () => <><AgeLimitSetting /><ProfileSettings /></> },
  datenschutz: { label: "datenschutz", render: () => <><PrivacyStatus /><ConsentText /><FormerReview /></> },
  erweiterungen: { label: "erweiterungenVerwalten", render: () => <ExtensionSettings /> },
  testverein: { label: "testverein", render: () => <TestClubImport /> },
} as const satisfies Record<string, { label: string; render: () => ReactNode }>;

export default function VerwaltungsBereich() {
  const { bereich } = useParams<{ bereich: string }>();
  const t = useTranslations("nav.eintrag");
  const tk = useTranslations("konto");
  const area = Object.hasOwn(AREAS, bereich) ? AREAS[bereich as keyof typeof AREAS] : null;
  return <AdminPage title={t(area?.label ?? "verwaltung")} back={{ href: "/verwaltung", label: t("verwaltung") }}>{() => area?.render() ?? <Notice tone="error">{tk("gibtEsNicht")}</Notice>}</AdminPage>;
}
