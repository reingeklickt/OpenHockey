"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatStat } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { WhoSees } from "../../../lib/ui";
import { appLocale } from "../../../lib/locale";
import { SectionLoadError, useSectionLoad } from "../../../lib/section-load";
import pp from "./profil.module.css";

interface Metric { key: string; name: string; short: string; valueType: string }
interface TeamStats { teamId: string; teamName: string; season: string; goalie: boolean; values: Record<string, number | null> }

const SKATER = ["gp", "goals", "assists", "points", "plus_minus", "pim"];
const GOALIE = ["g_gp", "g_sv_pct", "g_gaa", "g_so"];

/** M15 Teil C: Spielwerte im Spielerprofil, je Team und Saison (gerechnet aus den beendeten Spielen, Rechte prüft der Server). */
export function PlayerStats({ playerId }: { playerId: string }) {
  const tr = useTranslations("spieler.statistik");
  const [data, setData] = useState<{ metrics?: Metric[]; teams: TeamStats[] } | null>(null);
  const [again, setAgain] = useState(0);
  const loading = useSectionLoad();
  useEffect(() => {
    let stale = false;
    api<{ metrics?: Metric[]; teams: TeamStats[] }>(`/players/${playerId}/stats`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) { setData(null); loading.fail(e); } });
    return () => { stale = true; };
  }, [playerId, again]);
  if (loading.error) return <SectionLoadError title={tr("spielwerte")} load={loading} retry={() => setAgain((n) => n + 1)} />;
  if (!data || data.teams.length === 0 || !data.metrics) return null;
  const byKey = new Map(data.metrics.map((m) => [m.key, m]));
  const value = (key: string, v: number | null | undefined) => {
    const m = byKey.get(key);
    if (!m) return "–";
    if (key === "plus_minus" && v) return v > 0 ? `+${v}` : `−${-v}`;
    return formatStat(v, m.valueType, appLocale());
  };
  // Kürzel lesen Screenreader als ganzes Wort (Name), sichtbar steht das Kürzel unter der Zahl.
  return (
    <section className={pp.stats} aria-labelledby="spielwerte">
      <h2 id="spielwerte" className={pp.statsTitle}>{tr("spielwerte")}</h2>
      {data.teams.map((t) => (
        <div key={t.teamId} className={pp.team}>
          <h3 className={pp.teamName}>{t.teamName} <span>{t.season}</span></h3>
          <dl className={pp.values}>
            {(t.goalie ? GOALIE : SKATER).filter((k) => byKey.has(k)).map((k) => (
              <div key={k}><dt><abbr title={byKey.get(k)!.name}>{byKey.get(k)!.short}</abbr></dt><dd>{value(k, t.values[k])}</dd></div>
            ))}
          </dl>
        </div>
      ))}
      <WhoSees>{tr("ausDenBeendetenSpielen")}{" "}<a href="/statistik">{tr("statistik")}</a>.</WhoSees>
    </section>
  );
}
