"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ClipboardList, Download } from "lucide-react";
import { distribution, verdictCounts } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, EmptyState, LoadError, Loading, Notice, Section, SelectField, Shell, SrOnly, useToast, WhoSees, TableScroll } from "../../../lib/ui";
import { getParam, setParams } from "../../../lib/views";
import { fmtDay, fmtNumber, fmtResult } from "../../../lib/tests/TestHistory";
import { hasTargets, isUnknown, judgementOf, RatingSwitch, type Rated, type RatingMode } from "../../../lib/tests/rating";
import st from "../tests.module.css";

interface Test { key: string; name: string; short: string; unit: string | null; decimals: number }
interface Result extends Rated { playerId: string; dayId: string; key: string; value: number | null }
interface Data { tests: Test[]; days: { id: string; name: string; heldOn: string }[]; players: { id: string }[]; results: Result[] }

/** Wie viele Testtage die Entwicklung zeigt. */
const DAYS = 4;

/**
 * M21 Teil C (docs/M21-Plan.md, 4.7): Soll-Ist je Team. Je Test der letzte Wert jedes Spielers gegen seinen Richtwert (Altersklasse,
 * Position, Bereich): wie viele haben das Ziel, den Mindestwert oder keins von beiden, Median und mittlerer Abstand zum Ziel;
 * darunter die Entwicklung über die letzten Testtage und der Export als CSV. Nur für den Trainerstab (Richtwert-Urteile).
 */
export default function TargetActual() {
  const t = useTranslations("leistungstests.sollIst");
  const tl = useTranslations("leistungstests");
  const tb = useTranslations("leistungstests.bewertung");
  const tn = useTranslations("nav");
  const me = useMe();
  const toast = useToast();
  const teams = useMemo(() => (me?.teams ?? []).filter((x) => x.canViewTests), [me]);
  const [team, setTeam] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [mode, setMode] = useState<RatingMode>("then");
  const [error, setError] = useState("");
  /** Fehler beim Export; „Erneut versuchen“ gilt nur für das Laden (#362). */
  const [exportError, setExportError] = useState("");

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((x) => x.id === wanted)?.id ?? teams.find((x) => !x.archived)?.id ?? teams[0]?.id ?? "");
  }, [me, team, teams]);
  /** Nur die Antwort auf die letzte Anfrage zählt: Beim schnellen Wechsel stünden sonst Werte des vorigen Teams da (QA 25.12.). */
  const latestLoad = useRef(0);
  const load = useCallback(() => {
    if (!team) return;
    const n = ++latestLoad.current;
    setParams({ team });
    setError("");
    api<Data>(`/teams/${team}/tests`).then((d) => { if (n === latestLoad.current) setData(d); }).catch((e) => { if (n === latestLoad.current) setError(e.message); });
  }, [team]);
  useEffect(() => { setData(null); setExportError(""); load(); }, [load]);

  const order = useMemo(() => new Map((data?.days ?? []).map((d, i) => [d.id, i])), [data]);
  /** Letzter Wert je Spieler und Test. */
  const latest = useMemo(() => {
    const m = new Map<string, Result[]>();
    const best = new Map<string, Result>();
    for (const r of data?.results ?? []) {
      if (r.value === null) continue;
      const k = `${r.playerId}|${r.key}`;
      const x = best.get(k);
      if (!x || (order.get(x.dayId) ?? 0) < (order.get(r.dayId) ?? 0)) best.set(k, r);
    }
    for (const r of best.values()) m.set(r.key, [...(m.get(r.key) ?? []), r]);
    return m;
  }, [data, order]);

  async function exportCsv() {
    if (!team) return;
    setExportError("");
    try {
      const r = await api<{ filename: string; csv: string; rows: number }>(`/teams/${team}/tests/target-export`);
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.show(t("exportFertig", { count: r.rows }));
    } catch (e: any) { setExportError(e.message); }
  }

  if (me && !me.modules.includes("tests")) return <Shell title={t("titel")}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  if (!me || team === null) return <Shell title={t("titel")}><Loading lines={4} /></Shell>;
  if (!teams.length) return <Shell title={t("titel")}><Notice tone="info">{t("nurTrainerstab")}</Notice></Shell>;
  const tests = (data?.tests ?? []).filter((x) => latest.has(x.key));
  /** Ohne einen einzigen Richtwert gibt es nichts zu zählen: „–“ statt „0 von 26“, sonst sähe es nach lauter verfehlten Zielen aus. */
  const rated = (c: ReturnType<typeof verdictCounts>, x: number) => (c.n > c.noTarget ? t("vonN", { x, n: c.n - c.noTarget }) : <span className={st.empty}>–</span>);
  /** Nur Tests, zu denen es Richtwerte gibt oder gab; sonst gäbe es auch ohne den Hinweis nichts zu bewerten. */
  const withTargets = new Set(tests.filter((x) => hasTargets((data?.results ?? []).filter((r) => r.key === x.key))).map((x) => x.key));
  const shown = [...latest].flatMap(([key, rows]) => (withTargets.has(key) ? rows : []));
  const unknown = shown.filter((r) => isUnknown(r, mode)).length;
  const provisional = mode === "then" ? shown.filter((r) => r.rating?.state === "provisional").length : 0;
  const recent = (data?.days ?? []).slice(-DAYS);

  return (
    <Shell title={t("titel")} wide back={{ href: `/tests?team=${encodeURIComponent(team ?? "")}`, label: tn("eintrag.tests") }}>
      <p className={st.lead}>{t("lead")}</p>
      <p className={st.links}>
        <Link className={st.back} href="/tests/richtwerte">{tl("uebersichtRichtwerte.titel")}</Link>
      </p>
      {teams.length > 1 && (
        <SelectField label={t("team")} value={team} onChange={(e) => setTeam(e.target.value)}>
          {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </SelectField>
      )}
      {error && <LoadError onRetry={load}>{error}</LoadError>}
      {!data ? (error ? null : <Loading lines={5} />) : tests.length === 0 ? (
        <EmptyState icon={ClipboardList}>{t("keineWerte")}</EmptyState>
      ) : (
        <>
          {hasTargets(data.results) && <RatingSwitch value={mode} onChange={setMode} />}
          {unknown > 0 && <Notice tone="info">{t("unbekannt", { n: unknown })}</Notice>}
          {provisional > 0 && <Notice tone="info">{t("vorlaeufig", { n: provisional })}</Notice>}
          <Section title={t("stand")}>
            <TableScroll className={st.tableWrap}>
              <table className={`${st.table} ${st.overview}`}>
                <caption><SrOnly>{t("stand")}</SrOnly></caption>
                <thead>
                  <tr>
                    <th scope="col">{t("test")}</th>
                    <th scope="col" className={st.wrapLabel}>{t("ziel")}</th>
                    <th scope="col" className={st.wrapLabel}>{t("mindest")}</th>
                    <th scope="col" className={st.wrapLabel}>{t("darunter")}</th>
                    <th scope="col" className={st.wrapLabel}>{t("ohne")}</th>
                    <th scope="col">{t("median")}</th>
                    <th scope="col" className={st.wrapLabel}>{t("abstand")}</th>
                  </tr>
                </thead>
                <tbody>
                  {tests.map((x) => {
                    const rows = latest.get(x.key)!;
                    const c = verdictCounts(rows.map((r) => judgementOf(r, mode)));
                    const med = distribution(rows.map((r) => r.value!), 1)?.median ?? null;
                    return (
                      <tr key={x.key}>
                        <th scope="row">{x.name}</th>
                        <td>{rated(c, c.reached)}</td>
                        <td>{rated(c, c.onTrack)}</td>
                        <td>{rated(c, c.missed)}</td>
                        <td>{c.noTarget - rows.filter((r) => isUnknown(r, mode)).length}</td>
                        <td>{med === null ? "–" : <>{fmtResult(med, x.decimals)}{x.unit && <span className={st.unit}> {x.unit}</span>}</>}</td>
                        <td>{c.meanGapPct === null ? "–" : `${c.meanGapPct > 0 ? "+" : c.meanGapPct < 0 ? "−" : "±"}${fmtNumber(Math.abs(c.meanGapPct), 1)} %`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
            <p className={st.hint}>{t("abstandHinweis")} {t("exportHinweis")}</p>
          </Section>
          {recent.length > 1 && (
            <Section title={t("entwicklung")}>
              <TableScroll className={st.tableWrap}>
                <table className={`${st.table} ${st.overview}`}>
                  <caption><SrOnly>{t("entwicklung")}</SrOnly></caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("test")}</th>
                      {recent.map((d) => <th key={d.id} scope="col" className={st.wrapLabel}>{fmtDay(d.heldOn)}<span className={st.tries}>{d.name}</span></th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {tests.map((x) => (
                      <tr key={x.key}>
                        <th scope="row">{x.name}</th>
                        {recent.map((d) => {
                          const rows = (data.results ?? []).filter((r) => r.key === x.key && r.dayId === d.id && r.value !== null);
                          const c = verdictCounts(rows.map((r) => judgementOf(r, mode)));
                          return <td key={d.id}>{c.n > c.noTarget ? t("zielVonN", { x: c.reached, n: c.n - c.noTarget })
                            : withTargets.has(x.key) && rows.some((r) => isUnknown(r, mode)) ? <abbr title={tb("unbekannt")}>{tb("unbekanntKurz")}</abbr> : <span className={st.empty}>–</span>}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </Section>
          )}
          {exportError && <Notice tone="error">{exportError}</Notice>}
          <Actions><Button onPress={exportCsv}><Download size={18} aria-hidden />{t("export")}</Button></Actions>
        </>
      )}
      <WhoSees>{t("wer")}</WhoSees>
    </Shell>
  );
}
