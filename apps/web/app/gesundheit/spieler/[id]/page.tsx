"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Shell } from "../../../../lib/ui";
import { HealthDetail } from "../../../../lib/health/HealthDetail";
import a from "../../../ansichten.module.css";

/** v0.9.0 Teil J: Gesundheit eines Spielers für Berechtigte (`health:record`); jeder Aufruf steht im Protokoll des Spielers. */
export default function GesundheitSpieler() {
  const t = useTranslations("gesundheit");
  const tn = useTranslations("nav");
  const { id } = useParams<{ id: string }>();
  return (
    <Shell title={t("titel")} back={{ href: "/gesundheit", label: tn("eintrag.gesundheit") }}>
      <a href="/gesundheit" className={a.back}><ChevronLeft size={18} aria-hidden />{t("zurueck")}</a>
      <HealthDetail playerId={id} />
    </Shell>
  );
}
