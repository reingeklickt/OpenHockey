"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "./api";
import { appLocale } from "./locale";
import { Segmented } from "./ui";
import { TestChart } from "./tests/TestChart";
import { fmtNumber } from "./tests/TestHistory";
import s from "./tests/tests.module.css";

interface Metric { key: string; name: string; unit: string | null; decimals: number; points: { day: string; value: number }[] }

/** v0.9.0 Teil F: eigener Wellness-Verlauf eines Spielers (letzte 4 oder 12 Wochen), Diagramm mit Tabelle. */
export function WellnessHistory({ playerId, name }: { playerId: string; name: string }) {
  const t = useTranslations("wellness");
  const [weeks, setWeeks] = useState<"4" | "12">("4");
  const [data, setData] = useState<Metric[] | null>(null);
  useEffect(() => {
    let stale = false;
    api<{ metrics: Metric[] }>(`/players/${playerId}/wellness?weeks=${weeks}`).then((r) => { if (!stale) setData(r.metrics); }).catch(() => setData([]));
    return () => { stale = true; };
  }, [playerId, weeks]);
  if (!data) return null;
  const withValues = data.filter((m) => m.points.length);
  return (
    <section className={s.section} aria-label={t("verlaufVon", { name })}>
      <h3 className={s.title}>{t("verlaufVon", { name })}</h3>
      <Segmented label={t("zeitraum")} value={weeks} onChange={setWeeks}
        options={[{ id: "4", label: t("wochen", { n: 4 }) }, { id: "12", label: t("wochen", { n: 12 }) }]} />
      {withValues.length === 0 ? <p className={s.muted}>{t("nochKeineWerte")}</p> : withValues.map((m) => (
        <div key={m.key} className={s.test}>
          <h4 className={s.testName}>{m.name}</h4>
          <TestChart points={m.points.map((p) => ({ heldOn: p.day, value: p.value }))} target={null} decimals={m.decimals} label={t("diagramm", { wert: m.name })} />
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th scope="col">{t("tag")}</th><th scope="col">{m.name}{m.unit ? ` (${m.unit})` : ""}</th></tr></thead>
              <tbody>{[...m.points].reverse().slice(0, 14).map((p) => <tr key={p.day}><th scope="row">{new Date(`${p.day}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC" })}</th><td>{fmtNumber(p.value, Math.max(m.decimals, 1))}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}
