"use client";
import { useEffect, useState } from "react";
import { CalendarPlus, Users } from "lucide-react";
import { api, dateLabel, timeRange, TYPE_DE, useMe } from "../../lib/api";
import { DateBlock, EmptyState, GroupedList, Loading, Notice, Row, Shell, SrOnly, StatusPill } from "../../lib/ui";
import { dayKey, kaderTeams, stillUnavailable, todayIn, type Overview } from "../../lib/views";
import me_s from "../me/me.module.css";
import a from "../ansichten.module.css";
import s from "./heute.module.css";

type Up = Overview["upcoming"][number] & { teamId: string; teamName: string };

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const when = (u: Up, tz: string) => `${TYPE_DE[u.type]} ${u.teamName}, ${dateLabel(u.startsAt, tz)}`;

/**
 * „Heute“ für Trainerstab und Verein (Designkonzept 18.12., ersetzt die Kennzahlen aus M9 Teil D):
 * zuerst, was jetzt ansteht, dann „Braucht dich“ als Aufgaben mit großer Zahl, dann die nächsten Termine mit „x von y dabei“
 * und die Teams. Eltern und Spieler bleiben auf „Termine“ (/me).
 */
export default function Heute() {
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = kaderTeams(me);
  const [ovs, setOvs] = useState<Overview[] | null>(null);
  const [error, setError] = useState("");
  const ids = teams.map((t) => t.id).join(",");

  useEffect(() => {
    if (!me) return;
    if (!ids) { setOvs([]); return; }
    let stale = false;
    Promise.all(ids.split(",").map((id) => api<Overview>(`/teams/${id}/overview`)))
      .then((l) => { if (!stale) setOvs(l); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [me, ids]);

  const today = todayIn(tz);
  const upcoming: Up[] = (ovs ?? []).flatMap((o) => o.upcoming.map((u) => ({ ...u, teamId: o.team.id, teamName: o.team.name })))
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  const active = upcoming.filter((u) => u.status !== "cancelled");
  const todays = active.filter((u) => dayKey(u.startsAt, tz) === today);
  const creatable = me?.teams.filter((t) => t.canCreateEvents && !t.archived) ?? [];

  // Aufgaben: je Termin offene Antworten und freie Dienste, dazu wer gerade ausfällt. Am wichtigsten ist, was am frühesten ist.
  const openAnswers = active.filter((u) => u.counts.open > 0);
  // Eine Sammelzeile „weitere“ lohnt sich erst ab zwei weiteren Terminen; bei genau einem steht er selbst da (Design-Review 18.12.).
  const shownOpen = openAnswers.length === 4 ? 4 : 3;
  const freeSlots = active.filter((u) => u.freeHelperSlots > 0);
  const out = (ovs ?? []).flatMap((o) => o.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).map((p) => ({ ...p, teamName: o.team.name })));
  const outNames = [...new Map(out.map((p) => [p.id, `${p.firstName} ${p.lastName}`])).values()];

  return (
    <Shell title="Heute">
      {me && teams.length === 0 ? (
        <EmptyState icon={Users} action={<a href="/me">Zu deinen Terminen</a>}>Hier erscheint die Übersicht deiner Teams, sobald du in einem Team Trainer oder Betreuer bist.</EmptyState>
      ) : error ? <Notice tone="error">{error}</Notice> : !ovs ? <Loading lines={4} /> : (
        <>
          <p className={a.lead}>
            {me && <>Hallo {me.user.name}. </>}
            {todays.length ? `Heute ${plural(todays.length, "steht ein Termin", `stehen ${todays.length} Termine`)} an.`
              : active.length ? "Heute steht nichts an." : "In den nächsten 14 Tagen stehen keine Termine an."}
          </p>

          {todays.length > 0 && (
            <ul className={s.today} aria-label="Heute">
              {todays.map((u) => {
                const total = u.counts.yes + u.counts.maybe + u.counts.no + u.counts.open;
                return (
                  <li key={u.id}>
                    <a href={`/events/${u.id}`} className={s.todayCard}>
                      <span className={s.todayTime}>{timeRange(u.startsAt, u.endsAt, tz).slice(0, 5)}</span>
                      <span className={s.todayMain}>
                        <span className={s.todayTitle}>{TYPE_DE[u.type]} {u.teamName}{u.subgroupName ? ` · ${u.subgroupName}` : null}</span>
                        <span className={s.todaySub}>{u.location}</span>
                      </span>
                      <span className={s.todayCount}><span className={s.num}>{u.counts.yes}</span> von {total} dabei</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}

          <h2 className={s.sectionTitle}>Braucht dich</h2>
          <ul className={s.tasks} aria-label="Braucht dich">
            {openAnswers.slice(0, shownOpen).map((u) => (
              <Task key={`o${u.id}`} n={u.counts.open} label={plural(u.counts.open, "Antwort offen", "Antworten offen")} sub={when(u, tz)} href={`/events/${u.id}`} tone="warning" />
            ))}
            {openAnswers.length > shownOpen && (
              <Task n={openAnswers.slice(shownOpen).reduce((n, u) => n + u.counts.open, 0)} label="weitere Antworten offen" sub={`bei ${openAnswers.length - shownOpen} weiteren Terminen`} href="/kalender" tone="warning" />
            )}
            {freeSlots.slice(0, 2).map((u) => (
              <Task key={`d${u.id}`} n={u.freeHelperSlots} label={plural(u.freeHelperSlots, "Dienst frei", "Dienste frei")} sub={when(u, tz)} href={`/events/${u.id}`} tone="warning" />
            ))}
            {outNames.length > 0 && (
              <Task n={outNames.length} label="nicht verfügbar" sub={outNames.slice(0, 4).join(", ") + (outNames.length > 4 ? ` und ${outNames.length - 4} weitere` : "")} href={`/kader?team=${(ovs ?? []).find((o) => o.players.some((p) => p.id === out[0]?.id))?.team.id ?? ""}`} tone="neutral" />
            )}
            {openAnswers.length === 0 && freeSlots.length === 0 && outNames.length === 0 && (
              <li className={s.done}>Alles erledigt. Alle haben geantwortet, alle Dienste sind besetzt.</li>
            )}
          </ul>

          {creatable.length > 0 && (
            <p className={me_s.create}>
              {creatable.map((t) => <a key={t.id} href={`/teams/${t.id}/new`} className={me_s.createLink}><CalendarPlus size={18} aria-hidden />Neuer Termin {t.name}</a>)}
            </p>
          )}

          <div className={a.columns}>
            <GroupedList title="Als Nächstes">
              {upcoming.length === 0 ? <Row>Keine Termine in den nächsten 14 Tagen.</Row> : upcoming.slice(0, 6).map((u) => {
                const cancelled = u.status === "cancelled";
                const total = u.counts.yes + u.counts.maybe + u.counts.no + u.counts.open;
                return (
                  <Row key={u.id} href={`/events/${u.id}`} leading={<DateBlock iso={u.startsAt} tz={tz} />}
                    sub={<>
                      <span className={cancelled ? a.cancelled : undefined}><SrOnly>{dateLabel(u.startsAt, tz)}, </SrOnly><span className={a.when}>{timeRange(u.startsAt, u.endsAt, tz)}</span></span>
                      {/* Unter der Uhrzeit statt als Wert rechts: in der halben Spalte rutschte der Wert sonst in eine eigene Zeile (Design-Review 18.12.). */}
                      {!cancelled && <span className={s.ratioLine}><span className={s.num}>{u.counts.yes}</span> von {total} dabei</span>}
                    </>}
                    value={cancelled ? <StatusPill tone="error">Fällt aus</StatusPill> : undefined}>
                    <span className={cancelled ? a.cancelled : undefined}>{TYPE_DE[u.type]} {u.teamName}{u.subgroupName ? ` · ${u.subgroupName}` : null}</span>
                  </Row>
                );
              })}
            </GroupedList>
            <GroupedList title="Teams">
              {(ovs ?? []).map((o) => {
                const n = o.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).length;
                const ev = o.upcoming.filter((u) => u.status !== "cancelled").length;
                return (
                  <Row key={o.team.id} href={`/kader?team=${o.team.id}`}
                    sub={[`${o.players.length} Spieler`, n ? `${n} nicht verfügbar` : null, `${ev} ${plural(ev, "Termin", "Termine")} in 14 Tagen`].filter(Boolean).join(", ")}>
                    {o.team.name}
                  </Row>
                );
              })}
            </GroupedList>
          </div>
          <p className={s.more}><a href="/me">Meine Termine und Zusagen</a></p>
        </>
      )}
    </Shell>
  );
}

/** Eine Aufgabe: große Zahl (Nummernstufe) links, was zu tun ist rechts, die ganze Zeile führt hin. */
function Task({ n, label, sub, href, tone }: { n: number; label: string; sub: string; href: string; tone: "warning" | "neutral" }) {
  return (
    <li>
      <a href={href} className={s.task} data-tone={tone}>
        <span className={s.taskNum} aria-hidden>{n}</span>
        <span className={s.taskMain}>
          <span className={s.taskLabel}><SrOnly>{n} </SrOnly>{label}</span>
          <span className={s.taskSub}>{sub}</span>
        </span>
      </a>
    </li>
  );
}
