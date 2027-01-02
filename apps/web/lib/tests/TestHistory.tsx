"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { resultDecimals, testChange, testSpeed } from "@openhockey/shared";
import { api } from "../api";
import { appLocale } from "../locale";
import { SrOnly, WhoSees, TableScroll } from "../ui";
import { TestChart } from "./TestChart";
import { SectionLoadError, useSectionLoad } from "../section-load";
import { hasTargets, isUnknown, judgementOf, RatingSwitch, useBasisText, useRatingNote, type Rated, type RatingMode } from "./rating";
import s from "./tests.module.css";

type Better = "higher" | "lower" | "none";
/** M21: drei Stufen (Ziel erreicht, Mindestwert erreicht, darunter). */
export type TargetVerdict = "reached" | "on_track" | "missed";
const VERDICT_CLASS: Record<TargetVerdict, string> = { reached: s.reached!, on_track: s.onTrack!, missed: s.missed! };
interface Point extends Rated { dayId: string; dayName: string; heldOn: string; teamName: string; closed: boolean; attempts: number[]; value: number | null }
interface TestRow { key: string; name: string; short: string; unit: string | null; valueType: string; better: Better; decimals: number; distance?: number | null; points: Point[] }

export const fmtNumber = (v: number, decimals: number) => v.toLocaleString(appLocale(), { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
/** Gerechnetes Ergebnis: mehr Stellen als die Eingabe, wenn sie sonst fehlen würden (#359). */
export const fmtResult = (v: number, decimals: number) => fmtNumber(v, resultDecimals(v, decimals));
/** Veränderung mit Vorzeichen; „±0“ nur bei echter Gleichheit. `extra`: so viele Stellen mehr als `decimals` höchstens. */
export const fmtChange = (v: number, decimals: number, extra?: number) => (Math.abs(v) < 1e-9 ? `±${fmtNumber(0, decimals)}` : `${v > 0 ? "+" : "−"}${fmtNumber(Math.abs(v), resultDecimals(v, decimals, extra))}`);
export const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(appLocale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Pfeil und Zahl der Veränderung, Farbe nach „besser ist“. */
export function Change({ latest, previous, better, decimals, unit }: { latest: number | null; previous: number | null; better: Better; decimals: number; unit: string | null }) {
  const t = useTranslations("leistungstests.verlauf");
  const c = testChange(latest, previous, better);
  if (!c) return null;
  const Icon = c.diff > 0 ? ArrowUpRight : c.diff < 0 ? ArrowDownRight : ArrowRight;
  const word = c.trend === "better" ? t("besser") : c.trend === "worse" ? t("schlechter") : c.trend === "same" ? t("gleich") : "";
  return (
    <span className={`${s.change} ${c.trend === "better" ? s.better : c.trend === "worse" ? s.worse : ""}`}>
      <Icon size={16} aria-hidden />{fmtChange(c.diff, decimals)}{unit ? ` ${unit}` : ""}{word ? ` (${word})` : ""}
    </span>
  );
}

/**
 * Richtwert-Urteil als Pille. `compact` für Tabellenzellen (Teamvergleich): kurzes Wort, das ganze Urteil für Bildschirmleser
 * und als Tooltip, damit am Handy nicht eine Pille die Spalte auf doppelte Breite zieht (QA M16 ISSUE-002).
 */
export function Verdict({ verdict, compact = false }: { verdict: TargetVerdict | null; compact?: boolean }) {
  const t = useTranslations("leistungstests.verlauf");
  if (!verdict) return null;
  const full = verdict === "reached" ? t("erreicht") : verdict === "on_track" ? t("mindestErreicht") : t("verfehlt");
  const short = verdict === "reached" ? t("erreichtKurz") : verdict === "on_track" ? t("mindestKurz") : t("verfehltKurz");
  const cls = `${s.pill} ${VERDICT_CLASS[verdict]}`;
  if (!compact) return <span className={cls}>{full}</span>;
  return <span className={`${cls} ${s.compact}`} title={full}><span aria-hidden>{short}</span><SrOnly>{full}</SrOnly></span>;
}

/** Ziel- und Mindestwert als Text, z. B. „Richtwert U13: Ziel 10, mindestens 5 Anzahl“. */
export function TargetText({ target, decimals, unit }: { target: { value: number; minValue: number | null; label: string | null }; decimals: number; unit: string | null }) {
  const t = useTranslations("leistungstests.verlauf");
  const u = unit ? ` ${unit}` : "";
  const ziel = `${fmtNumber(target.value, decimals)}${u}`;
  const text = target.minValue !== null
    ? target.label
      ? t("richtwertMitMindest", { label: target.label, ziel, mindest: `${fmtNumber(target.minValue, decimals)}${u}` })
      : t("richtwertMitMindestOhneLabel", { ziel, mindest: `${fmtNumber(target.minValue, decimals)}${u}` })
    : target.label ? t("richtwert", { label: target.label, wert: ziel }) : t("richtwertOhneLabel", { wert: ziel });
  return <span className={s.target}>{text}</span>;
}

/** Erklärt die Richtwertlinien (#320): wie sie aussehen und dass sie je Testtag gelten. */
export function TargetLegend({ drawn, min, mode = "then" }: { drawn: boolean; min: boolean; mode?: RatingMode }) {
  const t = useTranslations("leistungstests.verlauf");
  const line = (dash: string, hollow: boolean) => <svg className={s.key} width="32" height="8" aria-hidden><path d="M0 4H32" stroke="currentColor" strokeDasharray={dash} /><circle cx="16" cy="4" r="2.5" stroke="currentColor" fill={hollow ? "var(--c-group)" : "currentColor"} /></svg>;
  return (
    <p className={s.legend}>
      {drawn && <span>{line("6 4", false)}{t("legendeZiel")}</span>}
      {drawn && min && <span>{line("2 4", true)}{t("legendeMindest")}</span>}
      <span>{mode === "today" ? t("legendeHeute") : t("legendeErklaerung")}{drawn && ` ${t(mode === "today" ? "legendeLueckeHeute" : "legendeLuecke")}`}</span>
    </p>
  );
}

/**
 * M16 Teil C: Abschnitt „Leistungstests“ im Spielerprofil (Plan docs/M16-Plan.md): je Test der gezählte Wert des letzten Testtags,
 * Veränderung zum vorherigen, Richtwert (D2) und der Verlauf als Diagramm (uPlot) mit Tabelle. Was sichtbar ist, entscheidet der Server (D1).
 */
export function TestHistory({ playerId }: { playerId: string }) {
  const t = useTranslations("leistungstests.verlauf");
  const tb = useTranslations("leistungstests.bewertung");
  const verdictText = (v: TargetVerdict) => (v === "reached" ? t("erreicht") : v === "on_track" ? t("mindestErreicht") : t("verfehlt"));
  const [tests, setTests] = useState<TestRow[] | null>(null);
  const [again, setAgain] = useState(0);
  const [mode, setMode] = useState<RatingMode>("then");
  const note = useRatingNote();
  const basisText = useBasisText();
  const loading = useSectionLoad();
  useEffect(() => {
    let stale = false;
    api<{ tests: TestRow[] }>(`/players/${playerId}/tests`).then((d) => { if (!stale) setTests(d.tests); }).catch((e) => { if (!stale) { setTests(null); loading.fail(e); } });
    return () => { stale = true; };
  }, [playerId, again]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={() => setAgain((n) => n + 1)} />;
  if (!tests?.length) return null;
  return (
    <section className={s.section} aria-labelledby="leistungstests">
      <h2 id="leistungstests" className={s.title}>{t("titel")}</h2>
      {tests.some((x) => hasTargets(x.points)) && <RatingSwitch value={mode} onChange={setMode} />}
      {tests.map((test) => {
        const counted = test.points.filter((p): p is Point & { value: number } => p.value !== null);
        const last = counted[counted.length - 1];
        const prev = counted[counted.length - 2];
        // #321: Diagramm, Tabelle und letzter Wert lesen dieselbe Art der Bewertung.
        const withTarget = hasTargets(test.points);
        const judged = (p: Point) => judgementOf(p, mode);
        const latest = last && judged(last);
        const lastNote = last && withTarget ? note(last, mode) : null;
        const unit = test.unit ? <span className={s.unit}> {test.unit}</span> : null;
        return (
          <div key={test.key} className={s.test}>
            <h3 className={s.testName}>{test.name}</h3>
            {last && (
              <div className={s.latest}>
                <span><span className={s.value}>{fmtResult(last.value, test.decimals)}</span>{unit}</span>
                {(() => { const v = test.valueType === "time" ? testSpeed(test.distance, last.value) : null; return v === null ? null : <span className={s.muted}>{t("geschwindigkeit", { wert: fmtNumber(v, 2) })}</span>; })()}
                <span className={s.muted}>{fmtDay(last.heldOn)}</span>
                {prev && <Change latest={last.value} previous={prev.value} better={test.better} decimals={test.decimals} unit={test.unit} />}
                <Verdict verdict={latest!.verdict} />
                {latest!.target && <TargetText target={latest!.target} decimals={test.decimals} unit={test.unit} />}
                {lastNote && <span className={s.target}>{lastNote}</span>}
                {latest!.target && latest!.basis && <span className={s.target}>{basisText(latest!.basis)}</span>}
              </div>
            )}
            <TestChart points={counted.map((p) => { const { target } = judged(p); return { heldOn: p.heldOn, value: p.value, target: target?.value, minTarget: target?.minValue }; })} decimals={test.decimals} label={t("diagramm", { test: test.name })} />
            {counted.some((p) => judged(p).target) && <TargetLegend drawn={counted.length > 1} min={counted.some((p) => (judged(p).target?.minValue ?? null) !== null)} mode={mode} />}
            <TableScroll className={s.tableWrap}>
              <table className={s.table}>
                <caption><SrOnly>{t("tabelle", { test: test.name })}</SrOnly></caption>
                <thead><tr><th scope="col">{t("datum")}</th><th scope="col">{t("testtag")}</th><th scope="col">{t("wert")}</th>{withTarget && <th scope="col">{t("ziel")}</th>}<th scope="col">{t("versuche")}</th></tr></thead>
                <tbody>
                  {[...test.points].reverse().map((p) => {
                    const { target, verdict } = judged(p);
                    const first = mode === "then" ? p.rating?.corrected?.first : undefined;
                    return (
                      <tr key={p.dayId}>
                        <td>{fmtDay(p.heldOn)}</td>
                        <td><span className={s.wrap}>{p.dayName}</span><span className={s.small}>{p.teamName}{p.closed ? "" : `, ${t("offen")}`}</span></td>
                        <td>{p.value === null ? "–" : fmtResult(p.value, test.decimals)}</td>
                        {withTarget && <td>{target ? <>{fmtResult(target.value, test.decimals)}
                          {target.minValue !== null && <span className={s.small}>{t("mindestens", { wert: fmtResult(target.minValue, test.decimals) })}</span>}
                          {target.label && <span className={s.small}>{target.label}</span>}
                          {/* Beim Ziel statt beim Wert: Der lange Text schob den Wert am Handy aus dem Bild. */}
                          {verdict && <span className={`${s.small} ${s.note}`}>{verdictText(verdict)}</span>}</> : !isUnknown(p, mode) && <span className={s.muted}>{t("keinRichtwert")}</span>}
                          {note(p, mode) && <span className={`${s.small} ${s.note}`}>{note(p, mode)}</span>}
                          {first && <span className={`${s.small} ${s.note}`}>{first.target
                            ? tb("zuerst", { ziel: fmtResult(first.target.value, test.decimals), urteil: first.verdict ? verdictText(first.verdict) : "–" })
                            : tb("zuerstKeiner")}</span>}</td>}
                        <td className={s.muted}>{p.attempts.map((a) => fmtNumber(a, test.decimals)).join(", ")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          </div>
        );
      })}
      <WhoSees>{t("wer")}</WhoSees>
    </section>
  );
}
