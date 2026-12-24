"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { Shell } from "../../../../lib/ui";
import { HealthDetail } from "../../../../lib/health/HealthDetail";

/** v0.9.0 Teil J: Gesundheit eines Spielers für Berechtigte (`health:record`); jeder Aufruf steht im Protokoll des Spielers. */
export default function GesundheitSpieler() {
  const t = useTranslations("gesundheit");
  const tn = useTranslations("nav");
  const { id } = useParams<{ id: string }>();
  return (
    <Shell title={t("titel")} back={{ href: "/gesundheit", label: tn("eintrag.gesundheit") }}>
      <HealthDetail playerId={id} />
    </Shell>
  );
}
