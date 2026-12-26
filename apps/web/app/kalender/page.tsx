"use client";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { CalendarX2, ChevronLeft, ChevronRight } from "lucide-react";
import { api, timeRange, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, GroupedList, Loading, Notice, Row, Segmented, SelectField, Shell, StatusPill } from "../../lib/ui";
import { dayKey, getParam, monthGrid, monthLabel, monthRange, setParams, shiftMonth, todayIn, type CalEvent } from "../../lib/views";
import { useVenues } from "../../lib/Venue";
import s from "../ansichten.module.css";
import { TeamOptions } from "../../lib/TeamOptions";
import { appLocale } from "../../lib/locale";
import { TYPE_L } from "../../lib/labels";

type View = "list" | "month";
const longDay = (d: string) => new Intl.DateTimeFormat(appLocale(), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

/**
 * Vereinskalender (M9 Teil D): alle Termine der Teams, die man sehen darf, je Monat als Liste oder Raster.
 * Monat, Team, Halle und Ansicht stehen im Link (?m=2026-12&team=…&halle=…&view=month), damit man ihn teilen kann.
 * M10: Mit Hallenfilter sieht der Trainerstab die Belegung aller Teams (fremde Teams ohne Link auf den Termin).
 */
export default function Kalender() {
  const t = useTranslations("kalender");
  const ta = useTranslations("allgemein");
  const WD = t("wochentageKurz").split(",");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [month, setMonth] = useState<string | null>(null);
  const [team, setTeam] = useState("");
  const [venue, setVenue] = useState("");
  const { list: venues } = useVenues();
  const [view, setView] = useState<View>("list");
  const [day, setDay] = useState<string | null>(null);
  const [past, setPast] = useState(false);
  const [data, setData] = useState<{ events: CalEvent[]; truncated: boolean } | null>(null);
  const [error, setError] = useState("");

  // Startwerte aus dem Link, sobald die Zeitzone des Vereins bekannt ist.
  useEffect(() => {
    if (!me || month || me.clubs.length === 0) return;
    const m = getParam("m");
    setMonth(m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : todayIn(tz).slice(0, 7));
    // Nur Teams, die man sieht; ein alter oder fremder Link fällt auf „Alle Teams“ zurück (QA M9 D, ISSUE-003).
    const wanted = getParam("team");
    setTeam(wanted && me.teams.some((t) => t.id === wanted) ? wanted : "");
    setView(getParam("view") === "month" ? "month" : "list");
    const h = getParam("halle");
    if (h && /^[0-9a-f-]{36}$/i.test(h)) setVenue(h);
  }, [me, month, tz]);
  // Unbekannte oder archivierte Halle aus einem alten Link: Filter fällt weg.
  useEffect(() => { if (venues && venue && !venues.venues.some((v) => v.id === venue)) setVenue(""); }, [venues, venue]);

  useEffect(() => { if (month) setParams({ m: month, team: team || null, halle: venue || null, view: view === "month" ? "month" : null }); }, [month, team, venue, view]);

  // Ansicht wechseln lädt nicht neu; nur Monat und Team bestimmen die Abfrage.
  useEffect(() => {
    if (!month) return;
    const { from, to } = monthRange(month, tz);
    const q = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), ...(team ? { team } : {}), ...(venue ? { venue } : {}) });
    let stale = false;
    setData(null); setError("");
    api<{ events: CalEvent[]; truncated: boolean }>(`/events?${q}`)
      .then((d) => { if (!stale) setData(d); })
      .catch((e) => { if (!stale) setError(e.status === 404 ? t("teamFehlt") : e.message); });
    return () => { stale = true; };
  }, [month, team, venue, tz]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalEvent[]>();
    for (const e of data?.events ?? []) {
      const k = dayKey(e.startsAt, tz);
      map.set(k, [...(map.get(k) ?? []), e]);
    }
    return map;
  }, [data, tz]);

  const teams = me?.teams.filter((t) => !t.archived) ?? [];
  const today = todayIn(tz);
  const go = (by: number) => { setDay(null); setMonth((m) => m && shiftMonth(m, by)); };
  const allDays = view === "month" && day ? [day] : [...byDay.keys()];
  // Laufender Monat als Liste: beginnt heute. Was vorbei ist, steht hinter einem Knopf, solange noch etwas kommt.
  const older = view === "list" ? allDays.filter((d) => d < today) : [];
  const folded = !past && !!older.length && older.length < allDays.length;
  const days = folded ? allDays.filter((d) => d >= today) : allDays;

  return (
    <Shell title={t("titel")} area="kalender">
      {me && me.clubs.length === 0 ? <Notice>{ta("keinVereinTermine")}</Notice> : <>
      <div className={s.toolbar}>
        <div className={s.monthNav}>
          <Button variant="plain" aria-label={t("voriger")} onPress={() => go(-1)}><ChevronLeft size={20} aria-hidden /></Button>
          <h2 className={s.monthTitle} aria-live="polite">{month ? monthLabel(month) : ""}</h2>
          <Button variant="plain" aria-label={t("naechster")} onPress={() => go(1)}><ChevronRight size={20} aria-hidden /></Button>
          {month !== today.slice(0, 7) && <Button variant="plain" onPress={() => { setDay(null); setMonth(today.slice(0, 7)); }}>{t("heute")}</Button>}
        </div>
        <span className={s.grow} />
        {teams.length > 1 && (
          <SelectField label={ta("team")} value={team} onChange={(e) => { setDay(null); setTeam(e.target.value); }}>
            <option value="">{ta("alleTeams")}</option>
            <TeamOptions teams={teams} />
          </SelectField>
        )}
        {/* Vereinfachung 21.12. (U11): Hallenfilter nur für wer die Belegung sieht, oder wenn der Link schon eine Halle setzt. */}
        {venues && venues.venues.length > 0 && (venues.seesOccupancy || venue) && (
          <SelectField label={t("halle")} value={venue} onChange={(e) => { setDay(null); setVenue(e.target.value); }}>
            <option value="">{t("alleHallen")}</option>
            {venues.venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </SelectField>
        )}
        <Segmented label={t("ansicht")} value={view} onChange={(v) => { setDay(null); setView(v); }} options={[{ id: "list", label: t("liste") }, { id: "month", label: t("monat") }]} />
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {venue && !team && venues?.seesOccupancy && <Notice tone="info">{t("belegung")}</Notice>}
      {data?.truncated && <Notice tone="warning">{t("zuViele")}</Notice>}

      {view === "month" && month && data && (
        <div className={s.grid} role="group" aria-label={t("monatLabel", { month: monthLabel(month) })}>
          {WD.map((w) => <span key={w} className={s.wd} aria-hidden>{w}</span>)}
          {monthGrid(month).map((d) => {
            const evs = byDay.get(d) ?? [];
            // Tage der Nachbarmonate nur als Zahl: ihre Termine sind nicht geladen, „keine Termine“ wäre falsch.
            if (!d.startsWith(month)) return <span key={d} className={s.cell} data-other aria-hidden><span className={s.day}>{Number(d.slice(8))}</span></span>;
            return (
              <button key={d} type="button" className={s.cell} data-today={d === today || undefined}
                aria-pressed={day === d} aria-label={t("tagLabel", { day: longDay(d), today: String(d === today), count: evs.length, cancelled: evs.filter((e) => e.status === "cancelled").length })}
                onClick={() => setDay(day === d ? null : d)}>
                <span className={s.day} aria-hidden>{Number(d.slice(8))}</span>
                <span className={s.dots} aria-hidden>
                  {evs.slice(0, 3).map((e) => <span key={e.id} className={s.chip} data-kind={e.type} data-cancelled={e.status === "cancelled" || undefined}>{TYPE_L[e.type]} {e.teamName}</span>)}
                  {evs.length > 3 && <span className={s.more}>{t("weitere", { count: evs.length - 3 })}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!data ? (!error && <Loading />) : data.events.length === 0 ? (
        <EmptyState icon={CalendarX2}>{t("leerMonat", { team: String(!!team), venue: String(!!venue) })}</EmptyState>
      ) : days.length === 0 || (day && !byDay.has(day)) ? (
        <EmptyState icon={CalendarX2}>{t("leerTag")}</EmptyState>
      ) : (
        <>{folded && <Actions><Button onPress={() => setPast(true)}>{t("vergangeneZeigen", { count: older.length })}</Button></Actions>}
        {days.map((d) => (
          <GroupedList key={d} title={d === today ? t("tagHeute", { day: longDay(d) }) : longDay(d)}>
            {(byDay.get(d) ?? []).map((e) => {
              const cancelled = e.status === "cancelled";
              return (
                <Row key={e.id} href={e.visible === false ? undefined : `/events/${e.id}`}
                  sub={<span className={cancelled ? s.cancelled : undefined}><span className={s.when}>{timeRange(e.startsAt, e.endsAt, tz)}</span>, {e.location}</span>}
                  value={cancelled ? <StatusPill tone="error">{ta("faelltAus")}</StatusPill> : undefined}>
                  <span className={cancelled ? s.cancelled : undefined}>{TYPE_L[e.type]} {e.teamName}{e.subgroupName ? `, ${e.subgroupName}` : null}</span>
                </Row>
              );
            })}
          </GroupedList>
        ))}</>
      )}
      </>}
    </Shell>
  );
}
