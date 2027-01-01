"use client";
import { LOAD_UNIT, type LoadSettings } from "@openhockey/shared";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Segmented, SelectField } from "./ui";
import { LoadBasis } from "./LoadBasis";
import { DayTable } from "./DayTable";
import { TestChart } from "./tests/TestChart";
import { fmtNumber } from "./tests/TestHistory";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { RestDays, type RestDay } from "./RestDays";
import s from "./tests/tests.module.css";

interface Metric { key: string; name: string; unit: string | null; decimals: number; points: { day: string; value: number }[] }

/** v0.9.0 Teil F: eigener Wellness-Verlauf eines Spielers (letzte 4 oder 12 Wochen), Diagramm mit Tabelle. */
/** `name` leer = eigenes Konto: „Dein Verlauf“ statt „Verlauf von mich“ (QA 21.12.). */
export function WellnessHistory({ playerId, name }: { playerId: string; name?: string }) {
  const t = useTranslations("wellness");
  const [weeks, setWeeks] = useState<"4" | "12">("4");
  const [data, setData] = useState<Metric[] | null>(null);
  /** Zeitraum der gezeigten Werte: Wechselt er, beginnen die Tabellen wieder vorn. */
  const [shown, setShown] = useState("");
  const [again, setAgain] = useState(0);
  const loading = useSectionLoad();
  useEffect(() => {
    let stale = false;
    api<{ metrics: Metric[] }>(`/players/${playerId}/wellness?weeks=${weeks}`).then((r) => { if (!stale) { setData(r.metrics); setShown(`${playerId} ${weeks}`); } }).catch((e) => { if (!stale) { setData([]); loading.fail(e); } });
    return () => { stale = true; };
  }, [playerId, weeks, again]);
  if (loading.error) return <SectionLoadError title={name ? t("verlaufVon", { name }) : t("verlaufEigen")} load={loading} retry={() => setAgain((n) => n + 1)} />;
  if (!data) return null;
  const withValues = data.filter((m) => m.points.length);
  return (
    <section className={s.section} aria-label={name ? t("verlaufVon", { name }) : t("verlaufEigen")}>
      <h3 className={s.title}>{name ? t("verlaufVon", { name }) : t("verlaufEigen")}</h3>
      <Segmented label={t("zeitraum")} value={weeks} onChange={setWeeks}
        options={[{ id: "4", label: t("wochen", { n: 4 }) }, { id: "12", label: t("wochen", { n: 12 }) }]} />
      {withValues.length === 0 ? <p className={s.muted}>{t("nochKeineWerte")}</p> : withValues.map((m) => (
        <div key={m.key} className={s.test}>
          <h4 className={s.testName}>{m.name}</h4>
          <TestChart points={m.points.map((p) => ({ heldOn: p.day, value: p.value }))} decimals={m.decimals} label={t("diagramm", { wert: m.name })} />
          <DayTable key={shown} points={m.points} column={`${m.name}${m.unit ? ` (${m.unit})` : ""}`} decimals={Math.max(m.decimals, 1)} />
        </div>
      ))}
    </section>
  );
}

interface Load { context: { team: { id: string; name: string } | null; settings: LoadSettings }; teams: { id: string; name: string }[]; daily: (number | null)[]; from: string; to: string; enough: boolean; known: number; rest: number; knownAcute: number; minDays: number; minAcute: number; restDays: RestDay[] | null; week: number; acute: number | null; chronic: number | null; ratio: number | null; zone: string | null }

/** v0.9.0 Teil G: eigene Belastung (Tagesbelastung der letzten 8 Wochen, Verhältnis akut zu chronisch, neutral formuliert). */
export function LoadHistory({ playerId, name }: { playerId: string; name?: string }) {
  const t = useTranslations("belastung");
  const [d, setD] = useState<Load | null>(null);
  const loading = useSectionLoad();
  /** Gewähltes Team für die Berechnung; leer = Standardteam des Servers (#319). */
  const [team, setTeam] = useState("");
  const path = `/players/${playerId}/load${team ? `?team=${team}` : ""}`;
  /** Zuletzt gewünschter Abruf: Eine späte Antwort zum vorigen Team gilt nicht mehr. */
  const wanted = useRef(path);
  const load = () => api<Load>(path).then((r) => { if (wanted.current === path) setD(r); }).catch((e) => { if (wanted.current === path) { setD(null); loading.fail(e); } });
  useEffect(() => { wanted.current = path; void load(); }, [path]);
  if (loading.error) return <SectionLoadError title={name ? t("verlaufVon", { name }) : t("verlaufEigen")} load={loading} retry={load} />;
  if (!d) return null;
  const start = Date.parse(`${d.from}T12:00:00Z`);
  // Tage ohne Angabe fehlen im Diagramm, statt als 0 zu erscheinen (#280).
  const points = d.daily.flatMap((value, i) => (value === null ? [] : [{ day: new Date(start + i * 86_400_000).toISOString().slice(0, 10), value }]));
  return (
    <section className={s.section} aria-label={name ? t("verlaufVon", { name }) : t("verlaufEigen")}>
      <h3 className={s.title}>{name ? t("verlaufVon", { name }) : t("verlaufEigen")}</h3>
      {points.length === 0 ? <p className={s.muted}>{t("eigeneNochKeine")}</p> : (
      <div className={s.test}>
        {d.teams.length > 1 && (
          <SelectField label={t("teamwahl")} hint={t("teamwahlHinweis")} value={team || d.context.team?.id} onChange={(e) => setTeam(e.target.value)}>
            {d.teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </SelectField>
        )}
        <div className={s.latest}>
          <span><span className={s.value}>{fmtNumber(d.week, 0)}</span><span className={s.unit}> {t("auWoche")}</span></span>
          {d.enough && d.ratio !== null ? <span className={s.muted}>{t("verhaeltnis", { wert: fmtNumber(d.ratio, 2) })}{d.zone ? `, ${t(`zone.${d.zone as "normal"}`)}` : ""}</span>
            : <span className={s.muted}>{d.enough ? t("nurNull") : t("zuWenigDaten", { noetig: d.minDays, akut: d.minAcute })}</span>}
        </div>
        <LoadBasis className={s.muted} team={d.context.team?.name ?? null} settings={d.context.settings} minimum={d.enough} />
        <p className={s.muted}>{t("erfasst", { tage: d.known, akut: d.knownAcute, ruhe: d.rest })}</p>
        <p className={s.muted}>{t("nulltage")}</p>
        <TestChart points={points.map((p) => ({ heldOn: p.day, value: p.value }))} decimals={0} label={t("diagramm")} />
        <DayTable points={points} column={t("spalteTag", { einheit: LOAD_UNIT })} decimals={0} hint={t("tabelleHinweis")} />
      </div>
      )}
      {!!d.restDays?.length && <RestDays playerId={playerId} name={name} days={d.restDays} onSaved={load} />}
    </section>
  );
}
