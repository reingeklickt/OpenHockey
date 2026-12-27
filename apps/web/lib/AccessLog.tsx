"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { groupAccessLog } from "./health/log";
import h from "./health/health.module.css";
import { appLocale } from "./locale";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Notice, Section, Surface, WhoSees } from "./ui";

interface Entry { area: "wellness" | "load" | "fitness" | "health" | "vital"; action: string; at: string; count: number; by: string | null }
interface Info { players: { playerId: string; firstName: string; entries: Entry[] }[] }

const day = (iso: string) => new Date(iso).toLocaleDateString(appLocale(), { dateStyle: "medium" });
const dateTime = (iso: string) => new Date(iso).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });

/** #325: Wer im Verein sensible Daten von mir oder meinen Kindern gelesen hat, aus allen Protokollen, neueste zuerst. */
export function AccessLog() {
  const t = useTranslations("zugriffe");
  const [info, setInfo] = useState<Info | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Info>("/me/access-log").then(setInfo).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!info) return null;
  if (!info.players.length) return <Notice>{t("keineSpieler")}</Notice>;
  return (
    <>
      {info.players.map((p) => (
        <Section key={p.playerId} title={p.firstName} label={t("titelVon", { name: p.firstName })}>
          <Surface>
            {p.entries.length === 0 ? <p className={h.meta}>{t("keiner")}</p> : (
              <ul className={h.log}>
                {groupAccessLog(p.entries.map((e) => ({ at: e.at, action: `${e.area}.${e.action}`, by: e.by, count: e.count })), day).map((l, i) => (
                  <li key={i}>
                    {l.count > 1 ? day(l.last) : dateTime(l.last)}: {t(`aktion.${l.action as "wellness.team"}`)}, {l.by ?? t("ohnePerson")}
                    {l.count > 1 && ` ${t("mal", { count: l.count })}`}
                  </li>
                ))}
              </ul>
            )}
          </Surface>
        </Section>
      ))}
      <WhoSees>{t("hinweis")}</WhoSees>
    </>
  );
}
