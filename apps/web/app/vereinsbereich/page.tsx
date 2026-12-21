"use client";
import { useTranslations } from "next-intl";
import { Landmark } from "lucide-react";
import { useMe } from "../../lib/api";
import { EmptyState, GroupedList, Loading, Row, Shell } from "../../lib/ui";
import { CLUB_TILES } from "../../lib/shell/nav";
import a from "../ansichten.module.css";

/**
 * „Verein“ (Vereinfachung 21.12.2026): eine Sammelseite statt sieben Menüpunkten. Jede Zeile führt auf die bestehende Seite,
 * deren Adresse gültig bleibt (Links in Mails, Lesezeichen). Ob jemand die Seite wirklich sehen darf, prüft der Server.
 */
export default function Vereinsbereich() {
  const t = useTranslations("vereinsbereich");
  const tn = useTranslations("nav");
  const me = useMe();
  if (!me) return <Shell title={t("titel")}><Loading lines={5} /></Shell>;
  const tiles = CLUB_TILES.filter((x) => x.show(me));
  return (
    <Shell title={t("titel")}>
      {me.club && <p className={a.lead}>{me.club.name}</p>}
      {tiles.length === 0 ? <EmptyState icon={Landmark}>{t("leer")}</EmptyState> : (
        <GroupedList>
          {tiles.map((x) => <Row key={x.href} href={x.href} sub={t(`sub.${x.label as "verwaltung"}`)}>{tn(`eintrag.${x.label}`)}</Row>)}
        </GroupedList>
      )}
    </Shell>
  );
}
