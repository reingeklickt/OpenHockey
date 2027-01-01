"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { AGE_GROUPS, GENDERS, NONE, type Anniversary, type FigureDimension } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { appLocale } from "../../../lib/locale";
import { EmptyState, Field, GroupedList, Loading, LoadError, Notice, Row, Section, Shell, Surface, WhoSees } from "../../../lib/ui";
import { ChartColumn } from "lucide-react";
import { dayText } from "../../partner/parts";
import { StockReport, type ReportState } from "./meldung";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

interface Count { key: string; label: string | null; count: number | null }
interface Data {
  today: string; on: string; total: number; age: Count[]; gender: Count[]; type: Count[]; area: Count[]; flow: { joined: number; left: number } | null;
  birthdays: Anniversary[]; jubilees: (Anniversary & { gap: boolean })[]; history: { year: number; rows: (Count & { dimension: FigureDimension })[] }[]; report: ReportState;
}
const GROUPS = ["age", "gender", "type", "area"] as const;
const number = (n: number) => n.toLocaleString(appLocale());

/** M27 Teil E: Zahlen zu einem Stichtag, Jahrestage, festgehaltene Zahlen und die Bestandsmeldung. */
export default function Zahlen() {
  const t = useTranslations("mitgliederZahlen");
  const tm = useTranslations("mitglieder");
  const me = useMe();
  const on = !!me?.canViewMembers && me.modules.includes("member_reports");
  const [day, setDay] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const load = useCallback((d: string) => {
    const n = ++latest.current;
    setError("");
    return api<Data>(`/member-figures${d ? `?on=${d}` : ""}`).then((x) => { if (n === latest.current) { setData(x); setDay(x.on); } }).catch((e: Error) => { if (n === latest.current) setError(e.message); });
  }, []);
  useEffect(() => { if (on) void load(""); }, [on, load]);
  const back = { href: "/mitglieder", label: tm("titel") };
  if (me && !on) return <Shell title={t("titel")} back={back}><Notice tone="info">{t(me.modules.includes("member_reports") ? "keinRecht" : "modulAus")}</Notice></Shell>;
  if (!data) return <Shell title={t("titel")} back={back}>{error ? <LoadError onRetry={() => load(day)}>{error}</LoadError> : <Loading />}</Shell>;

  const year = data.on.slice(0, 4);
  const name = (group: FigureDimension, x: Count) => {
    if (x.key === NONE) return t(group === "area" ? "ohneAbteilung" : "ohneAngabe");
    if (group === "age") return t("alter", { von: x.key.split(/[-+]/)[0]!, bis: x.key.split("-")[1] ?? "mehr" });
    if (group === "gender") return tm(`geschlecht.${x.key as (typeof GENDERS)[number]}`);
    return x.label ?? t("geloescht");
  };
  const value = (n: number | null, group = false) => (n === null ? t(group ? "verdeckt" : "unterDrei") : number(n));
  return (
    <Shell title={t("titel")} back={back}>
      <p className={m.lead}>{t("einleitung")}</p>
      <Field label={t("stichtag")} type="date" min="2000-01-01" max={`${Number(data.today.slice(0, 4)) + 1}-12-31`} value={day} hint={t("stichtagHinweis")}
        onChange={(e) => { setDay(e.target.value); if (e.target.value && e.target.validity.valid) void load(e.target.value); }} />
      {error && <Notice tone="error">{error}</Notice>}
      {data.on < data.today && <Notice tone="info">{t("rueckblick")}</Notice>}
      <Section title={t("bestand", { date: dayText(data.on) })}>
        <p className={m.total} aria-live="polite">{t("mitglieder", { n: data.total })}</p>
        {data.flow && <p className={m.count}>{t("bewegung", { year, joined: data.flow.joined, left: data.flow.left })}</p>}
        {data.total === 0 ? <EmptyState icon={ChartColumn}>{t("niemand")}</EmptyState> : (
          <div className={m.groups}>
            {GROUPS.map((g) => data[g].length > 0 && (
              <div key={g}><Surface>
                <table className={m.figures}>
                  <caption>{t(`nach.${g}`)}</caption>
                  <tbody>{data[g].map((x) => (
                    <tr key={x.key}>
                      <th scope="row">{name(g, x)}</th>
                      <td><span className={m.bar} aria-hidden><span style={{ width: `${((x.count ?? 0) / data.total) * 100}%` }} /></span></td>
                      <td>{value(x.count)}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {g === "area" && <p className={m.hint}>{t("mehrfach")}</p>}
              </Surface></div>
            ))}
          </div>
        )}
      </Section>
      <StockReport key={data.on} on={data.on} state={data.report} contact={me?.user.name ?? ""} />
      {(["birthdays", "jubilees"] as const).map((k) => (
        <Section key={k} title={t(`${k}.titel`, { year })}>
          {data[k].length === 0 ? <p className={v.lead}>{t(`${k}.keine`)}</p> : (
            <GroupedList>{data[k].map((x) => (
              <Row key={x.id} href={`/mitglieder/${x.id}`} sub={"gap" in x && x.gap ? t("unterbrochen", { date: dayText(x.on) }) : dayText(x.on)} value={t(`${k}.jahre`, { n: x.years })}>{x.name}</Row>
            ))}</GroupedList>
          )}
        </Section>
      ))}
      <Section title={t("verlauf.titel")}>
        <p className={v.lead}>{t("verlauf.text")}</p>
        {data.history.map(({ year: y, rows }) => {
          const one = (dimension: FigureDimension, key: string) => rows.find((r) => r.dimension === dimension && r.key === key);
          const joined = one("flow", "joined"), left = one("flow", "left");
          return (
            <details key={y} className={m.year}>
              <summary>{t("verlauf.jahr", { year: y, n: value(one("total", "all")?.count ?? null) })}</summary>
              {joined && left && <p className={m.count}>{t("verlauf.bewegung", { year: y - 1, joined: value(joined.count), left: value(left.count) })}</p>}
              <div className={m.groups}>{GROUPS.filter((g) => rows.some((r) => r.dimension === g)).map((g) => (
                <table key={g} className={m.figures}>
                  <caption>{t(`nach.${g}`)}</caption>
                  <tbody>{rows.filter((r) => r.dimension === g).sort((a, b) => (g === "age" ? order(a.key) - order(b.key) : 0)).map((r) => <tr key={r.key}><th scope="row">{name(g, r)}</th><td>{value(r.count, true)}</td></tr>)}</tbody>
                </table>
              ))}</div>
            </details>
          );
        })}
      </Section>
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}
/** Altersgruppen von jung nach alt, „ohne Angabe“ zuletzt. */
const order = (key: string) => { const i = (AGE_GROUPS as readonly string[]).indexOf(key); return i < 0 ? AGE_GROUPS.length : i; };
