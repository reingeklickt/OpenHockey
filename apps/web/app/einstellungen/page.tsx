"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loading, Shell } from "../../lib/ui";

/** Alte Adresse aus Lesezeichen und Mails. Mails zu gestörten Anschlüssen bis 0.12 nennen den Abschnitt als Anker. */
export default function Einstellungen() {
  const t = useTranslations("nav.eintrag");
  const router = useRouter();
  useEffect(() => {
    router.replace(["#anschluesse", "#connections"].includes(window.location.hash) ? "/verwaltung/module/connections" : "/verwaltung");
  }, [router]);
  return <Shell title={t("verwaltung")}><Loading /></Shell>;
}
