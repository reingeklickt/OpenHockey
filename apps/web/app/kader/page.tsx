"use client";
import { useEffect, useState } from "react";
import { ArrowLeftRight, Users } from "lucide-react";
import { EVENTS_SCOPE_DE, MEMBERSHIP_KIND_DE, POSITION_DE } from "@openhockey/shared";
import { api, dateLabel, timeRange, TYPE_DE, useMe } from "../../lib/api";
import { slotLabel } from "../../lib/Venue";
import { DateBlock, EmptyState, GroupedList, Loading, Notice, Row, SelectField, Shell, SrOnly, StatusPill, WhoSees } from "../../lib/ui";
import { deDay, getParam, shortDay, kaderTeams, participationText, setParams, stillUnavailable, todayIn, type Overview } from "../../lib/views";
import s from "../ansichten.module.css";
import { TeamOptions } from "../../lib/TeamOptions";
import { Teilgruppen } from "./Teilgruppen";

/**
 * Kader eines Teams (M9 Teil D, D2): Name, Beteiligung, Ausfall und die nächsten 14 Tage.
 * Für Trainerstab, Admins und Kaderverantwortliche; Geburtsdatum, Eltern und Konto stehen nur im Profil für Admin/Kader.
 */
export default function Kader() {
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
    <Shell title={ov ? `Kader ${ov.team.name}` : "Kader"} area="team">
      {me && teams.length === 0 ? (
        <EmptyState icon={Users}>Du bist in keinem Team Trainer oder Betreuer, darum gibt es hier keinen Kader.</EmptyState>
      ) : (
        <>
          {teams.length > 1 && (
            <div className={s.toolbar}>
              <SelectField label="Team" value={team ?? ""} onChange={(e) => setTeam(e.target.value)}>
                <TeamOptions teams={teams} />
              </SelectField>
            </div>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          {!ov ? (!error && <Loading lines={5} />) : (
            <div className={s.columns}>
              <GroupedList title={`Spieler (${ov.players.length}${out ? `, ${out} nicht verfügbar` : ""})`}
                footer={<WhoSees>Beteiligung = Zusagen bei vergangenen Terminen des Teams, zu denen der Spieler eingeladen war{ov.players.some((p) => p.participation.total) ? "" : " (noch keine vergangenen Termine)"}. Sehen der Trainerstab des Teams und der Verein.</WhoSees>}>
                {ov.players.length === 0 ? <Row>Noch keine Spieler im Team.</Row> : ov.players.map((p) => (
                  <Row key={p.id} href={`/spieler/${p.id}`}
                    leading={<span className={s.number} aria-hidden>{p.number ?? ""}</span>}
                    sub={[p.position ? POSITION_DE[p.position] : null,
                      // M14: Zweitteam und Gast kennzeichnen, „nur nominierte“ dazu.
                      p.kind && p.kind !== "primary" ? `${MEMBERSHIP_KIND_DE[p.kind]}${p.eventsScope === "nominated" ? `, ${EVENTS_SCOPE_DE.nominated}` : ""}` : null,
                      p.participation.total ? `Beteiligung ${participationText(p.participation)}` : null].filter(Boolean).join(" · ") || undefined}
                    value={stillUnavailable(p.unavailableUntil, today) ? <StatusPill tone="warning">nicht verfügbar bis {shortDay(p.unavailableUntil!, today)}</StatusPill>
                      : p.loan ? <StatusPill tone="neutral" icon={ArrowLeftRight}>{p.loan.direction === "in" ? "Leihe" : "verliehen"} bis {shortDay(p.loan.endsOn, today)}</StatusPill> : undefined}>
                    {p.number !== null && <SrOnly>Nummer {p.number}, </SrOnly>}{p.firstName} {p.lastName}
                  </Row>
                ))}
              </GroupedList>
              <GroupedList title="Nächste 14 Tage">
                {ov.upcoming.length === 0 ? <Row>Keine Termine in den nächsten 14 Tagen.</Row> : ov.upcoming.map((e) => {
                  const cancelled = e.status === "cancelled";
                  return (
                    <Row key={e.id} href={`/events/${e.id}`} leading={<DateBlock iso={e.startsAt} tz={tz} />}
                      sub={cancelled ? <span className={s.cancelled}>{timeRange(e.startsAt, e.endsAt, tz)}</span> : (
                        <><span className={s.when}>{timeRange(e.startsAt, e.endsAt, tz)}</span> · {e.counts.yes} zugesagt{e.counts.no ? ` · ${e.counts.no} abgesagt` : ""}{e.freeHelperSlots ? ` · ${e.freeHelperSlots === 1 ? "1 Dienst" : `${e.freeHelperSlots} Dienste`} frei` : ""}</>
                      )}
                      value={cancelled ? <StatusPill tone="error">Fällt aus</StatusPill> : e.counts.open > 0 ? <StatusPill tone="warning">{e.counts.open} offen</StatusPill> : <StatusPill tone="success">alle geantwortet</StatusPill>}>
                      <span className={cancelled ? s.cancelled : undefined}><SrOnly>{dateLabel(e.startsAt, tz)}, </SrOnly>{TYPE_DE[e.type]}</span>
                    </Row>
                  );
                })}
              </GroupedList>
              <Teilgruppen teamId={ov.team.id} players={ov.players} />
              {ov.iceSlots.length > 0 && (
                <GroupedList title="Eiszeiten" footer={<WhoSees>Feste Blöcke, die der Verein eurem Team zuteilt. Termine außerhalb davon bekommen beim Anlegen eine Warnung.</WhoSees>}>
                  {ov.iceSlots.map((x) => (
                    <Row key={x.id} sub={`${x.venueName}${x.validFrom > today ? `, ab ${deDay(x.validFrom)}` : ""}${x.validTo ? `, bis ${deDay(x.validTo)}` : ""}${x.note ? ` · ${x.note}` : ""}`}>{slotLabel(x)}</Row>
                  ))}
                </GroupedList>
              )}
            </div>
          )}
        </>
      )}
    </Shell>
  );
}
