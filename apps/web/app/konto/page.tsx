"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { api, useMe } from "../../lib/api";
import { GroupedList, Loading, Row, Shell, WhoSees } from "../../lib/ui";
import { BEREICHE } from "./bereiche";
import k from "./konto.module.css";

/**
 * „Mein Konto“ als Übersicht (Designkonzept 18.12.): oben wer du bist, dann die Spielerprofile der eigenen Kinder bzw. das eigene,
 * dann je Bereich eine Zeile mit dem aktuellen Stand. Die Einstellungen selbst stehen auf Unterseiten.
 */
export default function Konto() {
  const me = useMe();
  const t = useTranslations("konto");
  const [parentAccess, setParentAccess] = useState(false);
  useEffect(() => {
    if (!me?.club) return;
    api<{ player: unknown }>("/me/parent-access").then((i) => setParentAccess(!!i.player)).catch(() => setParentAccess(false));
  }, [me?.club]);

  return (
    <Shell title={t("titel")}>
      {!me ? <Loading /> : <>
        <div className={k.who}>
          <span className={k.initials} aria-hidden>{me.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}</span>
          <p className={k.whoText}><b>{me.user.name}</b><span>{me.user.email}</span>{me.club && <span>{me.club.name}</span>}</p>
        </div>
        {me.club && me.kids.length > 0 && (
          // QA M10 ISSUE-001: Eltern und Spieler mit eigenem Konto kommen hier zum Profil (sportliche Angaben selbst pflegen).
          <section aria-label={t("spielerprofil")}>
            <GroupedList title={t("spielerprofil")} footer={<WhoSees>{t("spielerprofilWer")}</WhoSees>}>
              {me.kids.map((x) => <Row key={x.id} href={`/spieler/${x.id}`}>{x.firstName}</Row>)}
            </GroupedList>
          </section>
        )}
        <GroupedList title={t("einstellungen")}>
          {BEREICHE.filter((b) => b.show(me, { parentAccess })).map((b) => (
            <Row key={b.slug} href={`/konto/${b.slug}`} leading={<b.icon size={20} aria-hidden className={k.icon} />} sub={b.summary(me, t)}>{t(`bereich.${b.slug}.titel`)}</Row>
          ))}
        </GroupedList>
      </>}
    </Shell>
  );
}
