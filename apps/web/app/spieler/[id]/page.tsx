"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { api, dateLabel, STATUS_DE, timeRange, toneOf, TYPE_DE, useMe } from "../../../lib/api";
import { DateBlock, GroupedList, Loading, Notice, Row, Segmented, Shell, SrOnly, StatusPill, WhoSees } from "../../../lib/ui";
import { deDay, participationText, type Profile, type ProfileEvent } from "../../../lib/views";
import { AvailabilityControl } from "../../events/[id]/extras";
import { SportProfile } from "../../../lib/SportProfile";
import { BodyHistory } from "../../../lib/BodyHistory";
import { Loans } from "../../../lib/Loans";
import { PlayerStats } from "./stats";
import { TestHistory } from "../../../lib/tests/TestHistory";
import s from "../../ansichten.module.css";
import pp from "./profil.module.css";
import { POSITION_DE, SHOOTS_DE } from "@openhockey/shared";

type Tab = "overview" | "events" | "family";
const ACCOUNT_DE = { active: "Eigenes Konto aktiv", invited: "Eingeladen, noch nicht angemeldet" } as const;

/**
 * Spielerprofil (M9 Teil D, D2): Teams, Beteiligung, Ausfall und Termine für alle, die den Spieler sehen dürfen.
 * Geburtsdatum, Eltern und Konto liefert der Server nur an Admins und Kaderverantwortliche (`manage`).
 */
export default function Spieler() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [p, setP] = useState<Profile | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState("");
  const load = useCallback(() => api<Profile>(`/players/${id}/profile`).then(setP)
    .catch((e) => setError(e.status === 404 || e.status === 400 ? "Diesen Spieler gibt es nicht oder du darfst ihn nicht sehen." : e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  const name = p ? `${p.firstName} ${p.lastName}` : "Spieler";
  const tabs: { id: Tab; label: string }[] = [{ id: "overview", label: "Überblick" }, { id: "events", label: "Termine" }, ...(p?.manage ? [{ id: "family" as const, label: "Familie und Historie" }] : [])];
  // Trainerstab: zurück zum Kader. Eltern und Spieler mit eigenem Konto kommen über „Mein Konto“ hierher und gehen dorthin zurück.
  const back = p?.teams[0] && me?.teams.some((t) => t.id === p.teams[0]!.id && t.canViewNames) ? { href: `/kader?team=${p.teams[0].id}`, label: "Zum Kader" }
    : me?.kids.some((k) => k.id === id) ? { href: "/konto", label: "Zu Mein Konto" } : null;

  const events = (list: ProfileEvent[], title: string, empty: string) => (
    <GroupedList title={title}>
      {list.length === 0 ? <Row>{empty}</Row> : list.map((e) => {
        const cancelled = e.status === "cancelled";
        return (
          <Row key={e.id} href={`/events/${e.id}`} leading={<DateBlock iso={e.startsAt} tz={tz} />}
            sub={<span className={cancelled ? s.cancelled : undefined}><SrOnly>{dateLabel(e.startsAt, tz)}, </SrOnly><span className={s.when}>{timeRange(e.startsAt, e.endsAt, tz)}</span>, {e.location}</span>}
            value={cancelled ? <StatusPill tone="error">Fällt aus</StatusPill> : <StatusPill tone={toneOf(e.answer)}>{STATUS_DE[e.answer]}</StatusPill>}>
            <span className={cancelled ? s.cancelled : undefined}>{TYPE_DE[e.type]} {e.teamName}</span>
          </Row>
        );
      })}
    </GroupedList>
  );

  return (
    <Shell title={name}>
      {back && <a href={back.href} className={s.back}><ChevronLeft size={18} aria-hidden />{back.label}</a>}
      {error && <Notice tone="error">{error}</Notice>}
      {!p ? (!error && <Loading lines={4} />) : (
        <>
          <ProfileHead p={p} />
          {tabs.length > 1 && <div className={s.toolbar}><Segmented label="Bereich" options={tabs} value={tab} onChange={setTab} /></div>}

          {tab === "overview" && (
            <>
              <GroupedList title="Überblick" footer={<WhoSees>Beteiligung = Zusagen bei vergangenen Terminen. Sehen der Trainerstab der Teams, die Familie, der Spieler selbst und der Verein.</WhoSees>}>
                <Row value={p.teams.length ? p.teams.map((t) => t.name).join(", ") : p.formerSince ? `ehemalig seit ${deDay(p.formerSince)}` : "derzeit in keinem Team"}>Teams</Row>
                {p.participation && <Row value={participationText(p.participation)}>Beteiligung</Row>}
                {/* QA M10 ISSUE-003: Ehemalige ohne Team brauchen keine Ausfallmeldung. */}
                {p.canEditAvailability && !p.formerSince
                  ? <Row><AvailabilityControl playerId={p.id} name={p.firstName} until={p.unavailableUntil} onChange={load} /></Row>
                  : p.unavailableUntil && <Row value={`bis ca. ${deDay(p.unavailableUntil)}`}>Nicht verfügbar</Row>}
              </GroupedList>
              <SportProfile p={p} onChange={load} />
              {p.edit.bodyMetrics && <BodyHistory playerId={p.id} onChange={load} />}
              {me?.modules.includes("games") && <PlayerStats playerId={p.id} />}
              {me?.modules.includes("tests") && <TestHistory playerId={p.id} />}
              <Loans p={p} onChange={load} />
              {events(p.next.slice(0, 3), "Als Nächstes", "Keine kommenden Termine.")}
            </>
          )}

          {tab === "events" && (
            <div className={s.columns}>
              {events(p.next, "Nächste Termine", "Keine kommenden Termine.")}
              {events(p.last, "Letzte Termine", "Noch keine vergangenen Termine.")}
            </div>
          )}

          {tab === "family" && p.manage && (
            <GroupedList title="Familie und Konto" footer={<WhoSees>Nur Admins und Kaderverantwortliche sehen Geburtsdatum, Eltern und Konto. Ändern unter <a href="/stammdaten">Stammdaten</a>.</WhoSees>}>
              <Row value={p.manage.birthDate ? deDay(p.manage.birthDate) : "nicht erfasst"}>Geburtsdatum</Row>
              {p.manage.parents.length === 0 ? <Row value="keine verknüpft">Eltern</Row>
                : p.manage.parents.map((x) => <Row key={x.email} sub={`Elternteil, ${x.email}`}>{x.name}</Row>)}
              <Row value={p.manage.account ? ACCOUNT_DE[p.manage.account] : "kein eigenes Konto"}>Spielerkonto</Row>
            </GroupedList>
          )}
          {tab === "family" && p.manage && (
            <GroupedList title="Historie" footer={<WhoSees>Alle Teams seit der Aufnahme. {p.manage.reviewDueOn ? `Ohne Team seit ${deDay(p.formerSince!)}; nach der Vereinsfrist ab ${deDay(p.manage.reviewDueOn)} zur Löschung fällig (Admins anonymisieren unter Stammdaten).` : ""}</WhoSees>}>
              {p.manage.history.length === 0 ? <Row>Noch in keinem Team gewesen.</Row> : p.manage.history.map((h, i) => (
                <Row key={i} sub={h.season} value={`${deDay(h.from.slice(0, 10))} bis ${h.to ? deDay(h.to.slice(0, 10)) : "heute"}`}>{h.team}</Row>
              ))}
            </GroupedList>
          )}
        </>
      )}
    </Shell>
  );
}

/**
 * Kopf des Spielerprofils (Designkonzept 18.12.): Rückennummer als Trikotzahl in der Nummernstufe, daneben in einer Zeile
 * Position, Schusshand und Teams. Ohne Nummer steht ein ruhiges Feld mit den Initialen.
 */
function ProfileHead({ p }: { p: Profile }) {
  const nr = p.sport.numbers.find((n) => n.number !== null);
  const facts = [
    p.sport.position ? POSITION_DE[p.sport.position] : null,
    p.sport.shoots ? `schießt ${SHOOTS_DE[p.sport.shoots]}` : null,
    p.teams.length ? p.teams.map((t) => t.name).join(", ") : p.formerSince ? "ehemalig" : null,
  ].filter(Boolean).join(", ");
  return (
    <div className={pp.head}>
      <span className={pp.jersey} data-empty={!nr || undefined} aria-hidden>{nr ? nr.number : `${p.firstName[0] ?? ""}${p.lastName[0] ?? ""}`}</span>
      <p className={pp.facts}>{nr && <SrOnly>Nummer {nr.number}{facts ? ", " : ""}</SrOnly>}{facts}</p>
    </div>
  );
}
