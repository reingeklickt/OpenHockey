"use client";
import { useEffect, useState } from "react";
import { CalendarPlus, Users } from "lucide-react";
import { api, dateLabel, timeRange, TYPE_DE, useMe } from "../../lib/api";
import { DateBlock, EmptyState, GroupedList, Loading, Notice, Row, Shell, SrOnly, Stat, Stats, StatusPill } from "../../lib/ui";
import { dayKey, kaderTeams, stillUnavailable, todayIn, type Overview } from "../../lib/views";
import me_s from "../me/me.module.css";
import s from "../ansichten.module.css";

type Up = Overview["upcoming"][number] & { teamId: string; teamName: string };

/**
 * Startseite für Trainerstab und Verein (M9 Teil D): was heute ansteht, vier Kennzahlen für die nächsten 14 Tage,
 * dann die nächsten Termine und die Teams. Eltern und Spieler bleiben auf „Termine“ (/me).
 */
export default function Start() {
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
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const active = upcoming.filter((u) => u.status !== "cancelled");
  const open = active.reduce((n, u) => n + u.counts.open, 0);
  const free = active.reduce((n, u) => n + u.freeHelperSlots, 0);
  const outIds = new Set((ovs ?? []).flatMap((o) => o.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).map((p) => p.id)));
  const todays = active.filter((u) => dayKey(u.startsAt, tz) === today);
  const creatable = me?.teams.filter((t) => t.canCreateEvents && !t.archived) ?? [];
  const firstOpen = active.find((u) => u.counts.open > 0);
  const firstFree = active.find((u) => u.freeHelperSlots > 0);

  const attention = todays.length
    ? `Heute: ${todays.map((u) => `${TYPE_DE[u.type]} ${u.teamName} um ${timeRange(u.startsAt, u.endsAt, tz).slice(0, 5)} Uhr`).join(", ")}${todays.some((u) => u.counts.open) ? `, noch ${todays.reduce((n, u) => n + u.counts.open, 0)} Antworten offen` : ""}.`
    : active.length ? `Heute steht nichts an. Als Nächstes: ${TYPE_DE[active[0]!.type]} ${active[0]!.teamName} am ${dateLabel(active[0]!.startsAt, tz)}`
      : "In den nächsten 14 Tagen stehen keine Termine an.";

  return (
    <Shell title={me ? `Hallo ${me.user.name}` : "Start"}>
      {me && teams.length === 0 ? (
        <EmptyState icon={Users} action={<a href="/me">Zu deinen Terminen</a>}>Hier erscheint die Übersicht deiner Teams, sobald du in einem Team Trainer oder Betreuer bist.</EmptyState>
      ) : error ? <Notice tone="error">{error}</Notice> : !ovs ? <Loading lines={4} /> : (
        <>
          <p className={s.lead}>{attention}</p>
          {creatable.length > 0 && (
            <p className={me_s.create}>
              {creatable.map((t) => <a key={t.id} href={`/teams/${t.id}/new`} className={me_s.createLink}><CalendarPlus size={18} aria-hidden />Neuer Termin {t.name}</a>)}
            </p>
          )}
          <Stats label="Nächste 14 Tage">
            <Stat value={open} label="Antworten offen" sub="nächste 14 Tage" href={firstOpen ? `/kader?team=${firstOpen.teamId}` : undefined} />
            <Stat value={free} label="Dienste frei" href={firstFree ? `/events/${firstFree.id}` : undefined} />
            <Stat value={outIds.size} label="nicht verfügbar" sub="Spieler mit Ausfall" />
            <Stat value={active.length} label="Termine" sub="nächste 14 Tage" href="/kalender" />
          </Stats>
          <div className={s.columns}>
            <GroupedList title="Als Nächstes">
              {upcoming.length === 0 ? <Row>Keine Termine in den nächsten 14 Tagen.</Row> : upcoming.slice(0, 6).map((u) => {
                const cancelled = u.status === "cancelled";
                return (
                  <Row key={u.id} href={`/events/${u.id}`} leading={<DateBlock iso={u.startsAt} tz={tz} />}
                    sub={<span className={cancelled ? s.cancelled : undefined}><SrOnly>{dateLabel(u.startsAt, tz)}, </SrOnly><span className={s.when}>{timeRange(u.startsAt, u.endsAt, tz)}</span></span>}
                    value={cancelled ? <StatusPill tone="error">Fällt aus</StatusPill> : u.counts.open > 0 ? <StatusPill tone="warning">{u.counts.open} offen</StatusPill> : <StatusPill tone="success">{u.counts.yes} zugesagt</StatusPill>}>
                    <span className={cancelled ? s.cancelled : undefined}>{TYPE_DE[u.type]} {u.teamName}</span>
                  </Row>
                );
              })}
            </GroupedList>
            <GroupedList title="Teams">
              {(ovs ?? []).map((o) => {
                const out = o.players.filter((p) => stillUnavailable(p.unavailableUntil, today)).length;
                const n = o.upcoming.filter((u) => u.status !== "cancelled").length;
                return (
                  <Row key={o.team.id} href={`/kader?team=${o.team.id}`}
                    sub={`${o.players.length} Spieler${out ? ` · ${out} nicht verfügbar` : ""} · ${n === 1 ? "1 Termin" : `${n} Termine`} in 14 Tagen`}>
                    {o.team.name}
                  </Row>
                );
              })}
            </GroupedList>
          </div>
        </>
      )}
    </Shell>
  );
}
