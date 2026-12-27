"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Radio, Users } from "lucide-react";
import { NewEventButton } from "../../lib/shell/NewEvent";
import { api, dateLabel, timeRange, useMe } from "../../lib/api";
import { DateBlock, EmptyState, GroupedList, Loading, Notice, Row, Shell, SrOnly, StatusPill } from "../../lib/ui";
import { audienceSuffix, dayKey, gameToRecord, kaderTeams, nobodyNominated, stillUnavailable, todayIn, type Overview } from "../../lib/views";
import a from "../ansichten.module.css";
import s from "./heute.module.css";
import { TYPE_L } from "../../lib/labels";
import { appLocale } from "../../lib/locale";

type Up = Overview["upcoming"][number] & { teamId: string; teamName: string };

const when = (u: Up, tz: string) => `${TYPE_L[u.type]} ${u.teamName}, ${dateLabel(u.startsAt, tz)}`;

/**
 * „Heute“ für Trainerstab und Verein (Designkonzept 18.12., ersetzt die Kennzahlen aus M9 Teil D):
 * zuerst, was jetzt ansteht, dann „Braucht dich“ als Aufgaben mit großer Zahl, dann die nächsten Termine mit „x von y dabei“
 * und die Teams. Eltern und Spieler bleiben auf „Termine“ (/me).
 */
export default function Heute() {
  const t = useTranslations("heute");
  const ta = useTranslations("allgemein");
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
  // Plan-Design-Review D3: Ist heute ein Spiel, steht „Live erfassen“ direkt beim Termin (an der Bande zählt jeder Tipp).
  const [live, setLive] = useState<Record<string, string>>({});
  const todayGames = (ovs ?? []).flatMap((o) => o.upcoming).filter((u) => (u.type === "game" || u.type === "tournament") && u.status !== "cancelled" && dayKey(u.startsAt, tz) === today).map((u) => u.id).join(",");
  useEffect(() => {
    if (!todayGames || !me?.modules.includes("games")) return;
    let stale = false;
    Promise.all(todayGames.split(",").map((id) => api<{ canRecord: boolean; games: { id: string; status: string }[] }>(`/events/${id}/games`)
      .then((d) => [id, d.canRecord ? gameToRecord(d.games)?.id : undefined] as const).catch(() => [id, undefined] as const)))
      .then((l) => { if (!stale) setLive(Object.fromEntries(l.filter((x): x is readonly [string, string] => !!x[1]))); });
    return () => { stale = true; };
  }, [todayGames, me?.modules]);
  const upcoming: Up[] = (ovs ?? []).flatMap((o) => o.upcoming.map((u) => ({ ...u, teamId: o.team.id, teamName: o.team.name })))
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  const active = upcoming.filter((u) => u.status !== "cancelled");
  const todays = active.filter((u) => dayKey(u.startsAt, tz) === today);
  const creatable = me?.teams.filter((t) => t.canCreateEvents && !t.archived) ?? [];

  // Aufgaben: je Termin offene Antworten und freie Dienste, dazu wer gerade ausfällt. Am wichtigsten ist, was am frühesten ist.
  const noSquad = active.filter(nobodyNominated);
  const openAnswers = active.filter((u) => u.counts.open > 0);
  // Eine Sammelzeile „weitere“ lohnt sich erst ab zwei weiteren Terminen; bei genau einem steht er selbst da (Design-Review 18.12.).
  const shownOpen = openAnswers.length === 4 ? 4 : 3;
  const freeSlots = active.filter((u) => u.freeHelperSlots > 0);
  // Usability-Review U5: Warnfarbe nur, wenn der Termin in weniger als 48 Stunden beginnt; sonst ruhig (zu tun, nicht dringend).
  const soon = (u: Up) => new Date(u.startsAt).getTime() - Date.now() < 48 * 3_600_000 ? "warning" as const : "neutral" as const;
  const out = (ovs ?? []).flatMap((o) => o.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).map((p) => ({ ...p, teamName: o.team.name })));
  const outNames = [...new Map(out.map((p) => [p.id, `${p.firstName} ${p.lastName}`])).values()];

  return (
    <Shell title={t("titel")}>
      {me && teams.length === 0 ? (
        <EmptyState icon={Users} action={me.canManagePlayers ? <a href="/stammdaten">{t("zuStammdaten")}</a> : <a href="/me">{t("zuTerminen")}</a>}>{me.canManagePlayers ? t("leerVerein") : t("leer")}</EmptyState>
      ) : error ? <Notice tone="error">{error}</Notice> : !ovs ? <Loading lines={4} /> : (
        <>
          <p className={a.lead}>
            {me && <>{t("hallo", { name: me.user.name })} </>}
            {todays.length ? t("heuteTermine", { count: todays.length })
              : active.length ? t("heuteNichts") : t("keine14")}
          </p>

          {todays.length > 0 && (
            <ul className={s.today} aria-label={t("titel")}>
              {todays.map((u) => {
                const total = u.counts.yes + u.counts.maybe + u.counts.no + u.counts.open;
                return (
                  <li key={u.id}>
                    <a href={`/events/${u.id}`} className={s.todayCard}>
                      <span className={s.todayTime}>{timeRange(u.startsAt, u.endsAt, tz).slice(0, 5)}</span>
                      <span className={s.todayMain}>
                        <span className={s.todayTitle}>{TYPE_L[u.type]} {u.teamName}{audienceSuffix(u)}</span>
                        <span className={s.todaySub}>{u.location}</span>
                      </span>
                      <span className={s.todayCount}>{nobodyNominated(u) ? t("niemandNominiert") : t.rich("dabei", { yes: u.counts.yes, total, n: (c) => <span className={s.num}>{c}</span> })}</span>
                    </a>
                    {live[u.id] && <a href={`/spiele/${live[u.id]}/live`} className={s.liveLink}><Radio size={18} aria-hidden />{t("liveErfassen")}</a>}
                  </li>
                );
              })}
            </ul>
          )}

          <h2 className={s.sectionTitle}>{t("brauchtDich")}</h2>
          <ul className={s.tasks} aria-label={t("brauchtDich")}>
            {/* Jeder Termin einzeln: Nominiert wird je Termin, auch in einer Serie. */}
            {noSquad.map((u) => (
              <Task key={`n${u.id}`} n={0} label={t("nochNiemandNominiert")} sub={when(u, tz)} href={`/events/${u.id}#nominieren`} tone={soon(u)} />
            ))}
            {openAnswers.slice(0, shownOpen).map((u) => (
              <Task key={`o${u.id}`} n={u.counts.open} label={t("antwortenOffen", { count: u.counts.open })} sub={when(u, tz)} href={`/events/${u.id}`} tone={soon(u)} />
            ))}
            {openAnswers.length > shownOpen && (
              <Task n={openAnswers.slice(shownOpen).reduce((n, u) => n + u.counts.open, 0)} label={t("weitereOffen")} sub={t("beiWeiteren", { count: openAnswers.length - shownOpen })} href="/kalender" tone="neutral" />
            )}
            {freeSlots.slice(0, 2).map((u) => (
              <Task key={`d${u.id}`} n={u.freeHelperSlots} label={t("diensteFrei", { count: u.freeHelperSlots })} sub={when(u, tz)} href={`/events/${u.id}`} tone={soon(u)} />
            ))}
            {outNames.length > 0 && (
              <Task n={outNames.length} label={t("nichtVerfuegbar")} sub={outNames.slice(0, 4).join(", ") + (outNames.length > 4 ? t("undWeitere", { count: outNames.length - 4 }) : "")} href={`/kader?team=${(ovs ?? []).find((o) => o.players.some((p) => p.id === out[0]?.id))?.team.id ?? ""}`} tone="neutral" />
            )}
            {noSquad.length === 0 && openAnswers.length === 0 && freeSlots.length === 0 && outNames.length === 0 && (
              <li className={s.done}>{t("erledigt")}</li>
            )}
          </ul>

          {/* Plan-Design-Review 21.12. (D2): Wer im Trainerstab auch Kinder im Verein hat, findet die eigenen Zusagen hier, ohne Menü „Termine“. */}
          {me && me.kids.length > 0 && (
            <GroupedList title={t("deineFamilie")}>
              <Row href="/me" sub={t("familieSub")}>{t("zusagenFuer", { names: new Intl.ListFormat(appLocale(), { type: "conjunction" }).format(me.kids.map((k) => k.firstName)) })}</Row>
            </GroupedList>
          )}

          <NewEventButton teams={creatable} />

          <div className={a.columns}>
            <GroupedList title={t("alsNaechstes")}>
              {upcoming.length === 0 ? <Row>{t("keine14Kurz")}</Row> : upcoming.slice(0, 6).map((u) => {
                const cancelled = u.status === "cancelled";
                const total = u.counts.yes + u.counts.maybe + u.counts.no + u.counts.open;
                return (
                  <Row key={u.id} href={`/events/${u.id}`} leading={<DateBlock iso={u.startsAt} tz={tz} />}
                    sub={<>
                      <span className={cancelled ? a.cancelled : undefined}><SrOnly>{dateLabel(u.startsAt, tz)}, </SrOnly><span className={a.when}>{timeRange(u.startsAt, u.endsAt, tz)}</span></span>
                      {/* Unter der Uhrzeit statt als Wert rechts: in der halben Spalte rutschte der Wert sonst in eine eigene Zeile (Design-Review 18.12.). */}
                      {!cancelled && <span className={s.ratioLine}>{nobodyNominated(u) ? t("niemandNominiert") : t.rich("dabei", { yes: u.counts.yes, total, n: (c) => <span className={s.num}>{c}</span> })}</span>}
                    </>}
                    value={cancelled ? <StatusPill tone="error">{ta("faelltAus")}</StatusPill> : undefined}>
                    <span className={cancelled ? a.cancelled : undefined}>{TYPE_L[u.type]} {u.teamName}{audienceSuffix(u)}</span>
                  </Row>
                );
              })}
            </GroupedList>
            <GroupedList title={t("teams")}>
              {(ovs ?? []).map((o) => {
                const n = o.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).length;
                const ev = o.upcoming.filter((u) => u.status !== "cancelled").length;
                return (
                  <Row key={o.team.id} href={`/kader?team=${o.team.id}`}
                    sub={[t("spieler", { count: o.players.length }), n ? t("nNichtVerfuegbar", { count: n }) : null, t("termine14", { count: ev })].filter(Boolean).join(", ")}>
                    {o.team.name}
                  </Row>
                );
              })}
            </GroupedList>
          </div>
          <p className={s.more}><a href="/me">{t("meineTermine")}</a></p>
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
