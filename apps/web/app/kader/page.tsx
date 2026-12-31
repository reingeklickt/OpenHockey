"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ArrowLeftRight, Users } from "lucide-react";

import { api, dateLabel, timeRange, useMe } from "../../lib/api";
import { slotLabel } from "../../lib/Venue";
import { DateBlock, EmptyState, GroupedList, Loading, Notice, Row, SelectField, Shell, SrOnly, StatusPill, WhoSees } from "../../lib/ui";
import { audienceSuffix, numericDay, getParam, shortDay, kaderTeams, participationText, setParams, stillUnavailable, todayIn, type Overview } from "../../lib/views";
import s from "../ansichten.module.css";
import k from "./kader.module.css";
import { ChevronRight } from "lucide-react";
import { TeamOptions } from "../../lib/TeamOptions";
import { Teilgruppen } from "./Teilgruppen";
import { KaderExport } from "./KaderExport";
import { EVENTS_SCOPE_L, MEMBERSHIP_KIND_L, POSITION_L, TYPE_L } from "../../lib/labels";

/**
 * Kader eines Teams (M9 Teil D, D2): Name, Beteiligung, Ausfall und die nächsten 14 Tage.
 * Für Trainerstab, Admins und Kaderverantwortliche; Geburtsdatum, Eltern und Konto stehen nur im Profil für Admin/Kader.
 */
export default function Kader() {
  const tr = useTranslations("kader");
  const th = useTranslations("heute");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = kaderTeams(me);
  const [team, setTeam] = useState<string | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((t) => t.id === wanted)?.id ?? teams[0]?.id ?? "");
  }, [me, team, teams]);

  useEffect(() => {
    if (!team) return;
    setParams({ team });
    let stale = false;
    setOv(null); setError("");
    api<Overview>(`/teams/${team}/overview`).then((o) => { if (!stale) setOv(o); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [team]);

  const today = todayIn(tz);
  const out = ov?.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).length ?? 0;

  return (
    <Shell title={ov ? tr("kader", { name: ov.team.name }) : tr("kader2")} area="team">
      {me && teams.length === 0 ? (
        <EmptyState icon={Users} action={me.canManagePlayers ? <a href="/stammdaten">{th("zuStammdaten")}</a> : undefined}>{me.canManagePlayers ? th("leerVerein") : tr("duBistInKeinem")}</EmptyState>
      ) : (
        <>
          {teams.length > 1 && (
            <div className={s.toolbar}>
              <SelectField label={tr("team")} value={team ?? ""} onChange={(e) => setTeam(e.target.value)}>
                <TeamOptions teams={teams} />
              </SelectField>
            </div>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          {!ov ? (!error && <Loading lines={5} />) : (<>
            <Spielerbogen players={ov.players} today={today} out={out} />
            <div className={s.columns}>
              <GroupedList title={tr("naechste14Tage")}>
                {ov.upcoming.length === 0 ? <Row>{tr("keineTermineInDen")}</Row> : ov.upcoming.map((e) => {
                  const cancelled = e.status === "cancelled";
                  return (
                    <Row key={e.id} href={`/events/${e.id}`} leading={<DateBlock iso={e.startsAt} tz={tz} />}
                      sub={cancelled ? <span className={s.cancelled}>{timeRange(e.startsAt, e.endsAt, tz)}</span> : (
                        <><span className={s.when}>{timeRange(e.startsAt, e.endsAt, tz)}</span>{tr("zugesagt", { yes: e.counts.yes })}{e.counts.no ? tr("abgesagt", { no: e.counts.no }) : ""}{e.freeHelperSlots ? tr("frei", { v1: tr("dienste", { count: e.freeHelperSlots }) }) : ""}</>
                      )}
                      value={cancelled ? <StatusPill tone="error">{tr("faelltAus")}</StatusPill> : e.nobodyNominated ? <StatusPill tone="warning">{tr("niemandNominiert")}</StatusPill> : e.counts.open > 0 ? <StatusPill tone="warning">{tr("offen", { open: e.counts.open })}</StatusPill> : <StatusPill tone="success">{tr("alleGeantwortet")}</StatusPill>}>
                      <span className={cancelled ? s.cancelled : undefined}><SrOnly>{dateLabel(e.startsAt, tz)}, </SrOnly>{TYPE_L[e.type]}{audienceSuffix(e)}</span>
                    </Row>
                  );
                })}
              </GroupedList>
              <Teilgruppen teamId={ov.team.id} players={ov.players} />
              {ov.iceSlots.length > 0 && (
                <GroupedList title={tr("eiszeiten")} footer={<WhoSees>{tr("festeBloeckeDieDer")}</WhoSees>}>
                  {ov.iceSlots.map((x) => (
                    <Row key={x.id} sub={`${x.venueName}${x.validFrom > today ? tr("ab", { v1: numericDay(x.validFrom) }) : ""}${x.validTo ? tr("bis", { v1: numericDay(x.validTo) }) : ""}${x.note ? `. ${x.note}` : ""}`}>{slotLabel(x)}</Row>
                  ))}
                </GroupedList>
              )}
            </div>
            <KaderExport teamId={ov.team.id} areaId={teams.find((t) => t.id === ov.team.id)?.areaId ?? null} areaName={teams.find((t) => t.id === ov.team.id)?.areaName ?? null} />
          </>)}
        </>
      )}
    </Shell>
  );
}

type P = Overview["players"][number];

/**
 * Spielerbogen (Designkonzept 18.12.): eine Zeile je Spieler mit Rückennummer in der Nummernstufe, Name, Position,
 * Beteiligung als Balken mit Zahl und Ausfall. Am Rechner als Tabelle in einer Zeile, am Handy untereinander.
 * Die ganze Zeile führt zum Profil; die Spaltenköpfe sind nur zum Sehen, der Link liest sich als ganzer Satz.
 */
function Spielerbogen({ players, today, out }: { players: P[]; today: string; out: number }) {
  const tr = useTranslations("kader");
  const anyPart = players.some((p) => p.participation.total);
  return (
    // Vereinfachung 21.12. (U10): Spalte „Beteiligung“ erst, wenn ein Spieler Werte hat.
    <section className={k.sheet} aria-labelledby="spielerbogen" data-nopart={!anyPart || undefined}>
      <h2 id="spielerbogen" className={k.title}>{tr("spieler", { length: players.length })}{out ? tr("nichtVerfuegbar", { out }) : ""})</h2>
      {players.length === 0 ? <p className={k.empty}>{tr("nochKeineSpielerIm")}</p> : (
        <>
          <div className={k.head} aria-hidden>
            <span>{tr("nr")}</span><span>{tr("name")}</span><span>{tr("position")}</span>{anyPart && <span>{tr("beteiligung")}</span>}<span />
          </div>
          <ul className={k.rows}>
            {players.map((p) => {
              const unavailable = stillUnavailable(p.unavailableUntil, today);
              const kind = p.kind && p.kind !== "primary" ? `${MEMBERSHIP_KIND_L[p.kind]}${p.eventsScope === "nominated" ? `, ${EVENTS_SCOPE_L.nominated}` : ""}` : null;
              const pct = p.participation.total ? Math.round((p.participation.yes / p.participation.total) * 100) : null;
              return (
                <li key={p.id}>
                  <a href={`/spieler/${p.id}`} className={k.row} data-out={unavailable || undefined}>
                    <span className={k.num} aria-hidden>{p.number ?? ""}</span>
                    <span className={k.name}>{p.number !== null && <SrOnly>{tr("nummer", { number: p.number })}{" "}</SrOnly>}{p.firstName} {p.lastName}</span>
                    <span className={k.pos}>
                      {p.position ? <><SrOnly>, </SrOnly>{POSITION_L[p.position]}</> : <span className={k.none} aria-hidden>–</span>}
                      {kind && <span className={k.kind}><SrOnly>, </SrOnly>{kind}</span>}
                    </span>
                    {anyPart && <span className={k.part}>
                      {pct !== null ? (
                        <>
                          <span className={k.bar} aria-hidden><span style={{ width: `${pct}%` }} /></span>
                          <span className={k.partText}><SrOnly>{tr("beteiligung2")}{" "}</SrOnly>{participationText(p.participation)}</span>
                        </>
                      ) : <span className={k.none} aria-hidden>–</span>}
                    </span>}
                    <span className={k.status}>
                      {unavailable ? <StatusPill tone="warning">{tr("nichtVerfuegbarBis", { v1: shortDay(p.unavailableUntil!, today) })}</StatusPill>
                        : p.loan ? <StatusPill tone="neutral" icon={ArrowLeftRight}>{p.loan.direction === "in" ? tr("leihe") : tr("verliehen")}{" "}{tr("bis2", { v1: shortDay(p.loan.endsOn, today) })}</StatusPill> : null}
                      {p.pass && <StatusPill tone="warning">{tr(p.pass === "expired" ? "passAbgelaufen" : "passFehlt")}</StatusPill>}
                    </span>
                    <ChevronRight className={k.chev} size={18} aria-hidden />
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <WhoSees>{tr("beteiligungZusagenBeiVergangenen")}{anyPart ? "" : tr("nochKeineVergangenen")}. {tr("sehenTrainerstabUndVerein")}</WhoSees>
    </section>
  );
}
