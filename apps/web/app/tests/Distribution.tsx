"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Distribution as Stats } from "@openhockey/shared";
import { api } from "../../lib/api";
import { Loading, LoadError, Section, SelectField, SrOnly, TableScroll } from "../../lib/ui";
import { fmtNumber } from "../../lib/tests/TestHistory";
import st from "./tests.module.css";

interface Data {
  test: { key: string; name: string; unit: string | null; better: "higher" | "lower" | "none"; decimals: number }; minGroup: number;
  classes: { name: string; ageFrom: number; ageTo: number; n: number; stats: Stats | null }[];
}

/**
 * M21 Teil C (Plan 4.7): Verteilung eines Tests je Altersklasse über alle Teams, als Grundlage für die eigenen Richtwerte.
 * Nur Kennzahlen ohne Namen, erst ab fünf Spielern je Klasse (Server). Nur für `metric:manage`.
 * `settingsKey` ändert sich mit Altersklassen und Altersbezug, dann lädt die Verteilung neu.
 */
export function Distribution({ tests, settingsKey }: { tests: { key: string; name: string }[]; settingsKey: string }) {
  const t = useTranslations("leistungstests.verteilung");
  const [key, setKey] = useState(tests[0]?.key ?? "");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    let current = true; // Antworten zu einer früheren Auswahl zählen nicht mehr (#259).
    setData(null); setError("");
    api<Data>(`/tests/catalog/${key}/distribution`).then((d) => { if (current) setData(d); }).catch((e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [key, settingsKey, attempt]);
  if (!tests.length) return null;
  const num = (v: number) => fmtNumber(v, (data?.test.decimals ?? 0) + 1);
  return (
    <Section title={t("titel")}>
      <p className={st.hint}>{t("hinweis")}</p>
      <SelectField label={t("test")} value={key} onChange={(e) => setKey(e.target.value)}>
        {tests.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
      </SelectField>
      {!data ? (error ? <LoadError onRetry={() => setAttempt((n) => n + 1)}>{error}</LoadError> : <Loading lines={4} />) : (
        <TableScroll className={st.tableWrap}>
          <table className={st.table}>
            <caption><SrOnly>{t("caption", { test: data.test.name })}</SrOnly></caption>
            <thead>
              <tr>
                <th scope="col">{t("klasse")}</th>
                <th scope="col">{t("spieler")}</th>
                <th scope="col">{t("median")}</th>
                <th scope="col">{t("mitte")}</th>
                <th scope="col">{t("breite")}</th>
              </tr>
            </thead>
            <tbody>
              {data.classes.map((c) => (
                <tr key={c.name}>
                  <th scope="row">{c.name}<span className={st.tries}>{t("spanne", { von: c.ageFrom, bis: c.ageTo })}</span></th>
                  <td>{c.n}</td>
                  {c.stats ? (
                    <>
                      <td>{num(c.stats.median)}{data.test.unit && <span className={st.unit}> {data.test.unit}</span>}</td>
                      <td>{num(c.stats.p25)} – {num(c.stats.p75)}</td>
                      <td>{num(c.stats.p10)} – {num(c.stats.p90)}</td>
                    </>
                  ) : <td colSpan={3} className={st.empty}>{c.n ? t("zuWenige", { n: data.minGroup }) : "–"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Section>
  );
}
