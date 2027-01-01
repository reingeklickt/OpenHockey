"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Landmark } from "lucide-react";
import { useMe } from "../../lib/api";
import { EmptyState, GroupedList, Loading, Row, Shell } from "../../lib/ui";
import { ADMIN_ENTRIES } from "../../lib/shell/admin-nav";
import a from "../ansichten.module.css";

/**
 * „Verein“ (Vereinfachung 21.12.2026): eine Sammelseite statt sieben Menüpunkten. Jede Zeile führt auf die bestehende Seite,
 * deren Adresse gültig bleibt (Links in Mails, Lesezeichen). Ob jemand die Seite wirklich sehen darf, prüft der Server.
 */
export default function Vereinsbereich() {
  const t = useTranslations("vereinsbereich");
  const tn = useTranslations("nav");
  const me = useMe();
  const router = useRouter();
  // Admins haben die Verwaltung; alte Lesezeichen führen dorthin.
  useEffect(() => { if (me?.isAdmin) router.replace("/verwaltung"); }, [me, router]);
  if (!me || me.isAdmin) return <Shell title={t("titel")}><Loading lines={5} /></Shell>;
  // Die Finanzen sind eine Zeile: Ihre Seiten stehen danach in der Seitenleiste.
  const tiles = ADMIN_ENTRIES.filter((x) => x.show(me)).filter((x, i, all) => x.section !== "finanzen" || all.findIndex((y) => y.section === "finanzen") === i);
  return (
    <Shell title={t("titel")}>
      {me.club && <p className={a.lead}>{me.club.name}</p>}
      {tiles.length === 0 ? <EmptyState icon={Landmark}>{t("leer")}</EmptyState> : (
        <GroupedList>
          {tiles.map((x) => <Row key={x.href} href={x.href} sub={t(`sub.${x.label as "stammdaten"}`)}>{tn(`eintrag.${x.label}`)}</Row>)}
        </GroupedList>
      )}
    </Shell>
  );
}
