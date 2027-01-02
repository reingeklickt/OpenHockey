"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ClipboardList } from "lucide-react";
import { testResult, verdictCounts } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { EmptyState, LoadError, Loading, Notice, Segmented, SelectField, Shell, SrOnly, Surface, Toggle, useToast, WhoSees, TableScroll } from "../../../lib/ui";
import { getParam, setParams } from "../../../lib/views";
import { homeOfTests } from "../../../lib/shell/nav";
import { Change, fmtChange, fmtDay, fmtNumber, fmtResult, Verdict } from "../../../lib/tests/TestHistory";
import { hasTargets, judgementOf, RatingMark, RatingSwitch, type Rated, type RatingMode } from "../../../lib/tests/rating";
import st from "../tests.module.css";
import s from "../../../lib/tests/tests.module.css";

type Better = "higher" | "lower" | "none";
interface Test { key: string; name: string; short: string; unit: string | null; better: Better; decimals: number }
interface Result extends Rated { playerId: string; dayId: string; key: string; value: number | null; attempts: number[] }
interface Data {
  complete: boolean; canManage: boolean; settings: { playerVisibility: "own" | "team" };
  tests: Test[]; days: { id: string; name: string; heldOn: string; closed: boolean }[];
  players: { id: string; firstName: string; lastName: string; number: number | null; mine: boolean }[]; results: Result[];
}
type Mode = "latest" | "compare";

/**
 * M16 Teil C: Teamvergleich (Plan docs/M16-Plan.md): letzter Wert je Spieler und Test oder Veränderung zwischen zwei Testtagen,
 * mit Teammittel und Spannweite. Für alle im Team; welche Zeilen kommen, entscheidet der Server (D1-Schalter, den hier der Trainerstab stellt).
 */
export default function TeamComparison() {
  const t = useTranslations("leistungstests.vergleich");
  const tl = useTranslations("leistungstests");
  const tn = useTranslations("nav");
  const me = useMe();
  const toast = useToast();
  const teams = useMemo(() => me?.teams ?? [], [me]);
  const [team, setTeam] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  /** Fehler des Schalters; „Erneut versuchen“ gilt nur für das Laden (#362). */
  const [switchError, setSwitchError] = useState("");
  const [chosen, setMode] = useState<Mode>("latest");
  const [rating, setRating] = useState<RatingMode>("then");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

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
    api<Data>(`/teams/${team}/tests`).then((d) => {
      if (n !== latestLoad.current) return;
      setData(d);
      setFrom(d.days.length > 1 ? d.days[d.days.length - 2]!.id : "");
      setTo(d.days[d.days.length - 1]?.id ?? "");
    }).catch((e) => { if (n === latestLoad.current) setError(e.message); });
  }, [team]);
  useEffect(() => { setData(null); setSwitchError(""); load(); }, [load]);

  async function setVisibility(on: boolean) {
    if (!team) return;
    const n = latestLoad.current; // inzwischen anderes Team gewählt: nichts nachladen, sonst stünden dessen Werte wieder falsch da
    setSwitchError("");
    try {
      await api(`/teams/${team}/test-settings`, { method: "PUT", body: { playerVisibility: on ? "team" : "own" } });
      toast.show(t("gespeichert"));
      if (n === latestLoad.current) load();
    } catch (e: any) { if (n === latestLoad.current) setSwitchError(e.message); else toast.show(e.message); }
  }

  /** Mit nur einem Testtag gibt es nichts zu vergleichen und keinen Umschalter; die Wahl gilt wieder, sobald ein Team zwei hat (#256). */
  const mode: Mode = (data?.days.length ?? 0) > 1 ? chosen : "latest";
  const order = useMemo(() => new Map((data?.days ?? []).map((d, i) => [d.id, i])), [data]);
  const cell = useMemo(() => {
    const m = new Map<string, Result>();
    for (const r of data?.results ?? []) m.set(`${r.playerId}|${r.key}|${r.dayId}`, r);
    return m;
  }, [data]);
  /** Letzter gezählter Wert eines Spielers in einem Test (nach Datum des Testtags). */
  const latest = useCallback((playerId: string, key: string) => {
    const rs = (data?.results ?? []).filter((r) => r.playerId === playerId && r.key === key && r.value !== null)
      .sort((a, b) => (order.get(a.dayId) ?? 0) - (order.get(b.dayId) ?? 0));
    return rs[rs.length - 1] ?? null;
  }, [data, order]);

  if (me && !me.modules.includes("tests")) return <Shell title={t("titel")}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  if (!me || team === null) return <Shell title={t("titel")}><Loading lines={4} /></Shell>;
  const home = { href: homeOfTests(me), label: tn(homeOfTests(me) === "/team" ? "eintrag.team" : "eintrag.tests") };
  if (!teams.length) return <Shell title={t("titel")} wide back={home}><EmptyState icon={ClipboardList}>{t("keinTeam")}</EmptyState></Shell>;
  const staffTeam = teams.find((x) => x.id === team)?.canViewTests ?? false;

  const valueOf = (playerId: string, test: Test): number | null => {
    if (mode === "latest") return latest(playerId, test.key)?.value ?? null;
    const a = cell.get(`${playerId}|${test.key}|${from}`)?.value ?? null;
    const b = cell.get(`${playerId}|${test.key}|${to}`)?.value ?? null;
    return a === null || b === null ? null : b - a;
  };
  const summary = (test: Test) => {
    const vs = (data?.players ?? []).map((p) => valueOf(p.id, test)).filter((v): v is number => v !== null);
    if (vs.length < 2) return null;
    return { mean: testResult(vs, "avg", "none")!, min: Math.min(...vs), max: Math.max(...vs) };
  };
  const tests = data?.tests ?? [];
  /** Tests, zu denen es Richtwerte gibt oder gab; nur dort sagt „unbekannt“ etwas. */
  const rated = new Set(tests.filter((x) => hasTargets((data?.results ?? []).filter((r) => r.key === x.key))).map((x) => x.key));
  /** Zahl für die Zeilen Teammittel und Spannweite; im Vergleich mit Vorzeichen wie bei den Spielern (−0,36, +2). */
  const num = (v: number, decimals: number) => (mode === "compare" ? fmtChange(v, decimals) : fmtResult(v, decimals));
  const mean = (v: number, decimals: number) => (mode === "compare" ? fmtChange(v, decimals + 1, 0) : fmtNumber(v, decimals + 1));
  /** Derselbe Testtag auf beiden Seiten ist kein Vergleich, sondern ein Wert minus sich selbst (#361). */
  const sameDay = mode === "compare" && from === to;

  return (
    <Shell title={t("titel")} wide back={staffTeam ? { href: `/tests?team=${encodeURIComponent(team)}`, label: t("zumKatalog") } : home}>
      <p className={st.lead}>{t("lead")}</p>
      {teams.length > 1 && (
        <SelectField label={t("team")} value={team} onChange={(e) => setTeam(e.target.value)}>
          {teams.map((x) => <option key={x.id} value={x.id}>{x.archived ? t("archiviert", { name: x.name }) : x.name}</option>)}
        </SelectField>
      )}
      {error && <LoadError onRetry={load}>{error}</LoadError>}
      {switchError && <Notice tone="error">{switchError}</Notice>}
      {data?.canManage && (
        <Surface>
          <Toggle label={t("schalter")} hint={t("schalterHinweis")} checked={data.settings.playerVisibility === "team"} onChange={setVisibility} />
        </Surface>
      )}
      {!data ? (error ? null : <Loading lines={5} />) : data.results.length === 0 ? (
        <EmptyState icon={ClipboardList}>{t("keineTage")}</EmptyState>
      ) : (
        <>
          {!data.complete && <Notice tone="info">{t("nurEigene")}</Notice>}
          {data.days.length > 1 && (
            <div className={st.switch}><Segmented label={t("ansicht")} value={mode} onChange={setMode} options={[{ id: "latest", label: t("letzte") }, { id: "compare", label: t("zweiTage") }]} /></div>
          )}
          {mode === "compare" && (
            <div className={st.grid}>
              <SelectField label={t("von")} value={from} onChange={(e) => setFrom(e.target.value)}>
                {data.days.map((d) => <option key={d.id} value={d.id}>{fmtDay(d.heldOn)}, {d.name}</option>)}
              </SelectField>
              <SelectField label={t("bis")} value={to} onChange={(e) => setTo(e.target.value)}>
                {data.days.map((d) => <option key={d.id} value={d.id}>{fmtDay(d.heldOn)}, {d.name}</option>)}
              </SelectField>
            </div>
          )}
          {mode === "latest" && hasTargets(data.results) && <RatingSwitch value={rating} onChange={setRating} />}
          {sameDay ? <Notice>{t("zweiVerschiedene")}</Notice> : <TableScroll className={st.tableWrap}>
            <table className={st.table}>
              <caption><SrOnly>{mode === "latest" ? t("letzte") : t("zweiTage")}</SrOnly></caption>
              <thead>
                <tr>
                  <th scope="col">{t("spieler")}</th>
                  {tests.map((x) => <th key={x.key} scope="col"><abbr title={x.name}>{x.short}</abbr>{x.unit && <span className={st.unit}> {x.unit}</span>}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.players.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.number !== null && <span className={st.number}>{p.number}</span>}{p.firstName} {p.lastName}</th>
                    {tests.map((x) => {
                      if (mode === "compare") {
                        const a = cell.get(`${p.id}|${x.key}|${from}`)?.value ?? null;
                        const b = cell.get(`${p.id}|${x.key}|${to}`)?.value ?? null;
                        return <td key={x.key}>{a === null || b === null ? <span className={st.empty}>–</span> : <>
                          {fmtResult(b, x.decimals)}<span className={s.small}><Change latest={b} previous={a} better={x.better} decimals={x.decimals} unit={null} /></span>
                        </>}</td>;
                      }
                      const r = latest(p.id, x.key);
                      return <td key={x.key}>{r?.value == null ? <span className={st.empty}>–</span> : <>
                        {fmtResult(r.value, x.decimals)}
                        {judgementOf(r, rating).verdict && <span className={s.small}><Verdict verdict={judgementOf(r, rating).verdict} compact /></span>}
                        {rated.has(x.key) && <span className={s.small}><RatingMark r={r} mode={rating} /></span>}
                      </>}</td>;
                    })}
                  </tr>
                ))}
                {data.complete && data.players.length > 1 && (
                  <>
                    {/* Im Vergleich zweier Testtage sind es Veränderungen (mit Vorzeichen), sonst Werte (QA M16 ISSUE-001). */}
                    <tr>
                      <th scope="row" className={st.wrapLabel}>{mode === "compare" ? t("mittelVeraenderung") : t("mittel")}</th>
                      {tests.map((x) => { const m = summary(x); return <td key={x.key}>{m ? mean(m.mean, x.decimals) : "–"}</td>; })}
                    </tr>
                    {/* M21 Teil C: „Ziel erreicht x von y“ unter den letzten Werten, nur wo Richtwert-Urteile kommen (Trainerstab). */}
                    {mode === "latest" && staffTeam && (
                      <tr>
                        <th scope="row" className={st.wrapLabel}>{t("zielErreicht")}</th>
                        {tests.map((x) => {
                          const rows = data.players.map((p) => latest(p.id, x.key)).filter((r): r is Result => r !== null);
                          const c = verdictCounts(rows.map((r) => ({ verdict: judgementOf(r, rating).verdict, gapPct: null })));
                          return <td key={x.key}>{c.n - c.noTarget > 0 ? t("vonN", { x: c.reached, n: c.n - c.noTarget }) : "–"}</td>;
                        })}
                      </tr>
                    )}
                    <tr>
                      <th scope="row" className={st.wrapLabel}>{mode === "compare" ? t("spanneVeraenderung") : t("spanne")}</th>
                      {tests.map((x) => { const m = summary(x); return <td key={x.key}>{m ? `${num(m.min, x.decimals)} – ${num(m.max, x.decimals)}` : "–"}</td>; })}
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </TableScroll>}
        </>
      )}
      <WhoSees>{t("wer")}</WhoSees>
    </Shell>
  );
}
