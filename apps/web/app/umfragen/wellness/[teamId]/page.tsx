"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { api, useMe } from "../../../../lib/api";
import { appLocale } from "../../../../lib/locale";
import { fmtNumber } from "../../../../lib/tests/TestHistory";
import { Field, Loading, Notice, Shell, WhoSees } from "../../../../lib/ui";
import a from "../../../ansichten.module.css";
import t2 from "../../../../lib/tests/tests.module.css";
import u from "../../umfragen.module.css";

type Dev = "worse" | "better" | "unusual" | null;
interface Day {
  date: string;
  metrics: { key: string; name: string; short: string; unit: string | null; decimals: number }[];
  players: { playerId: string; name: string; answered: boolean; values: Record<string, { value: number; deviation: Dev } | null> }[];
}

/**
 * v0.9.0 Teil F: Tagesübersicht Wellness des Teams (nur `wellness:view`). Farbe nur bei deutlicher Abweichung vom eigenen
 * Mittel der letzten 28 Tage, nie nach festen Grenzen; keine Rangliste (Sortierung nach Namen).
 */
export default function WellnessDay() {
  const t = useTranslations("wellness");
  const tn = useTranslations("nav");
  const { teamId } = useParams<{ teamId: string }>();
  const me = useMe();
  const [date, setDate] = useState("");
  const [data, setData] = useState<Day | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setError("");
    api<Day>(`/teams/${teamId}/wellness/day${date ? `?date=${encodeURIComponent(date)}` : ""}`)
      .then((d) => { setData(d); if (!date) setDate(d.date); }).catch((e) => setError(e.message));
  }, [teamId, date]);
  const team = me?.teams.find((x) => x.id === teamId);
  const cls = (d: Dev) => (d === "worse" ? t2.worse : d === "better" ? t2.better : d === "unusual" ? u.unusual : undefined);
  return (
    <Shell title={t("tagesuebersicht")} back={{ href: `/leistung?team=${teamId}`, label: tn("eintrag.leistung") }}>
      <a href="/umfragen" className={a.back}><ChevronLeft size={18} aria-hidden />{t("zurueck")}</a>
      {team && <p className={u.meta}>{team.name}</p>}
      <Field label={t("tag")} type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (!error && <Loading lines={4} />) : data.players.length === 0 ? <Notice>{t("niemandEingewilligt")}</Notice> : (
        <>
          <p className={u.hint}>{new Date(`${data.date}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })}: {t("antwortenHeute", { n: data.players.filter((p) => p.answered).length, gesamt: data.players.length })}</p>
          <div className={t2.tableWrap}>
            <table className={t2.table}>
              <caption className={`${u.hint} ${u.caption}`}>{t("legende")}</caption>
              <thead><tr><th scope="col">{t("spieler")}</th>{data.metrics.map((m) => <th key={m.key} scope="col" title={m.name}>{m.short}</th>)}</tr></thead>
              <tbody>
                {data.players.map((p) => (
                  <tr key={p.playerId}>
                    <th scope="row">{p.name}</th>
                    {data.metrics.map((m) => {
                      const v = p.values[m.key];
                      return <td key={m.key} className={v ? cls(v.deviation) : t2.muted}>
                        {v ? fmtNumber(v.value, Math.max(m.decimals, 1)) : "–"}
                        {v?.deviation && <span className={t2.small}>{t(`abweichung.${v.deviation}`)}</span>}
                      </td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <WhoSees>{t("werSiehtTeam")}</WhoSees>
    </Shell>
  );
}
