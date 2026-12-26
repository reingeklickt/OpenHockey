"use client";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMe } from "../../../lib/api";
import { Loading, Notice, Shell } from "../../../lib/ui";
import { BEREICHE } from "../bereiche";
import k from "../konto.module.css";

/** Eine Unterseite von „Mein Konto“. Der Abschnitt bringt seinen eigenen Titel als Bereich mit (für Screenreader und Tests). */
export default function KontoBereich() {
  const { bereich } = useParams<{ bereich: string }>();
  const me = useMe();
  const t = useTranslations("konto");
  const b = BEREICHE.find((x) => x.slug === bereich);
  return (
    <Shell title={b ? t(`bereich.${b.slug}.titel`) : t("titel")} back={{ href: "/konto", label: t("titel") }}>
      {!b ? <Notice tone="error">{t("gibtEsNicht")}</Notice> : !me ? <Loading /> : <div className={k.sub}>{b.render(me)}</div>}
    </Shell>
  );
}
