"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { api, dateLabel, timeRange, toneOf, useMe } from "../../../lib/api";
import { DateBlock, GroupedList, Loading, Notice, Row, Segmented, Shell, SrOnly, StatusPill, WhoSees } from "../../../lib/ui";
import { numericDay, participationText, type Profile, type ProfileEvent } from "../../../lib/views";
import { AvailabilityControl } from "../../events/[id]/extras";
import { SportProfile } from "../../../lib/SportProfile";
import { BodyHistory } from "../../../lib/BodyHistory";
import { VitalHistory } from "../../../lib/VitalHistory";
import { Career } from "../../../lib/Career";
import { ClubTransfers } from "../../../lib/ClubTransfers";
import { PlayerPasses } from "../../../lib/PlayerPasses";
import { Loans } from "../../../lib/Loans";
import { LatestAssessment } from "../../../lib/assessments/LatestAssessment";
import { PlayerStats } from "./stats";
import { TestHistory } from "../../../lib/tests/TestHistory";
import { FitnessImport } from "../../../lib/FitnessImport";
import s from "../../ansichten.module.css";
import pp from "./profil.module.css";
import { POSITION_L, SHOOTS_L, STATUS_L, TYPE_L } from "../../../lib/labels";
import { tx } from "../../../lib/locale";


type Tab = "overview" | "events" | "family";

/**
 * Spielerprofil (M9 Teil D, D2): Teams, Beteiligung, Ausfall und Termine für alle, die den Spieler sehen dürfen.
 * Geburtsdatum, Eltern und Konto liefert der Server nur an Admins und Kaderverantwortliche (`manage`).
 */
export default function Spieler() {
  const tr = useTranslations("spieler");
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [p, setP] = useState<Profile | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState("");
  const load = useCallback(() => api<Profile>(`/players/${id}/profile`).then(setP)
    .catch((e) => setError(e.status === 404 || e.status === 400 ? tr("diesenSpielerGibtEs") : e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  const name = p ? `${p.firstName} ${p.lastName}` : tr("spieler");
  const tabs: { id: Tab; label: string }[] = [{ id: "overview", label: tr("ueberblick") }, { id: "events", label: tr("termine") }, ...(p?.manage ? [{ id: "family" as const, label: tr("familieUndHistorie") }] : [])];
  // Trainerstab: zurück zum Kader. Eltern und Spieler mit eigenem Konto kommen über „Mein Konto“ hierher und gehen dorthin zurück.
  const kader = p?.teams.find((x) => me?.teams.some((t) => t.id === x.id && t.canViewNames));
  const back = kader ? { href: `/kader?team=${kader.id}`, label: tr("zumKader") }
    : me?.kids.some((k) => k.id === id) ? { href: "/konto", label: tr("zuMeinKonto") } : null;

  const events = (list: ProfileEvent[], title: string, empty: string) => (
    <GroupedList title={title}>
      {list.length === 0 ? <Row>{empty}</Row> : list.map((e) => {
        const cancelled = e.status === "cancelled";
        return (
          <Row key={e.id} href={`/events/${e.id}`} leading={<DateBlock iso={e.startsAt} tz={tz} />}
            sub={<span className={cancelled ? s.cancelled : undefined}><SrOnly>{dateLabel(e.startsAt, tz)}, </SrOnly><span className={s.when}>{timeRange(e.startsAt, e.endsAt, tz)}</span>, {e.location}</span>}
            value={cancelled ? <StatusPill tone="error">{tr("faelltAus")}</StatusPill> : <StatusPill tone={toneOf(e.answer)}>{STATUS_L[e.answer]}</StatusPill>}>
            <span className={cancelled ? s.cancelled : undefined}>{TYPE_L[e.type]} {e.teamName}</span>
          </Row>
        );
      })}
    </GroupedList>
  );

  return (
    <Shell title={name} back={back ?? undefined}>
      {error && <Notice tone="error">{error}</Notice>}
      {!p ? (!error && <Loading lines={4} />) : (
        <>
          <ProfileHead p={p} />
          {tabs.length > 1 && <div className={s.toolbar}><Segmented label={tr("bereich")} options={tabs} value={tab} onChange={setTab} /></div>}

          {tab === "overview" && (
            <>
              <GroupedList title={tr("ueberblick")} footer={<WhoSees>{tr("beteiligungZusagenBeiVergangenen")}</WhoSees>}>
                <Row value={p.teams.length ? p.teams.map((t) => t.name).join(", ") : p.formerSince ? tr("ehemaligSeit", { v1: numericDay(p.formerSince) }) : tr("derzeitInKeinemTeam")}>{tr("teams")}</Row>
                {p.participation && <Row value={participationText(p.participation)}>{tr("beteiligung")}</Row>}
                {/* QA M10 ISSUE-003: Ehemalige ohne Team brauchen keine Ausfallmeldung. */}
                {p.canEditAvailability && !p.formerSince
                  ? <Row><AvailabilityControl playerId={p.id} name={p.firstName} until={p.unavailableUntil} onChange={load} /></Row>
                  : p.unavailableUntil && <Row value={tr("bisCa", { v1: numericDay(p.unavailableUntil) })}>{tr("nichtVerfuegbar")}</Row>}
              </GroupedList>
              <SportProfile p={p} onChange={load} />
              {p.edit.bodyMetrics && <BodyHistory playerId={p.id} onChange={load} />}
              {me?.modules.includes("games") && <PlayerStats playerId={p.id} />}
              {me?.modules.includes("assessments") && <LatestAssessment playerId={p.id} />}
              {me?.modules.includes("tests") && <TestHistory playerId={p.id} />}
              {me?.modules.includes("vital") && <VitalHistory playerId={p.id} />}
              {me?.modules.includes("fitness") && <FitnessImport playerId={p.id} name={p.firstName} accessUnknown />}
              <Career playerId={p.id} firstName={p.firstName} />
              <PlayerPasses p={p} onChange={load} />
              <Loans p={p} onChange={load} />
              <ClubTransfers p={p} onChange={load} />
              {events(p.next.slice(0, 3), tr("alsNaechstes"), tr("keineKommendenTermine"))}
            </>
          )}

          {tab === "events" && (
            <div className={s.columns}>
              {events(p.next, tr("naechsteTermine"), tr("keineKommendenTermine"))}
              {events(p.last, tr("letzteTermine"), tr("nochKeineVergangenenTermine"))}
            </div>
          )}

          {tab === "family" && p.manage && (
            <GroupedList title={tr("familieUndKonto")} footer={<WhoSees>{tr("nurAdminsUndKaderverantwortliche")}{" "}<a href="/stammdaten">{tr("stammdaten")}</a>.</WhoSees>}>
              <Row value={p.manage.birthDate ? numericDay(p.manage.birthDate) : tr("nichtErfasst")}>{tr("geburtsdatum")}</Row>
              {p.manage.parents.length === 0 ? <Row value={tx()("spieler.keineVerknuepft")}>{tr("eltern")}</Row>
                : p.manage.parents.map((x) => <Row key={x.email} sub={tr("elternteil", { email: x.email })}>{x.name}</Row>)}
              <Row value={p.manage.account ? tr(p.manage.account === "active" ? "kontoAktiv" : "kontoEingeladen") : tr("keinEigenesKonto")}>{tr("spielerkonto")}</Row>
            </GroupedList>
          )}
          {tab === "family" && p.manage && (
            <GroupedList title={tr("historie")} footer={<WhoSees>{tr("alleTeamsSeitDer")}{" "}{p.manage.reviewDueOn ? tr("ohneTeamSeitNach", { v1: numericDay(p.formerSince!), v2: numericDay(p.manage.reviewDueOn) }) : ""}</WhoSees>}>
              {p.manage.history.length === 0 ? <Row>{tr("nochInKeinemTeam")}</Row> : p.manage.history.map((h, i) => (
                <Row key={i} sub={h.season} value={tx()("allgemein.vonBis", { from: numericDay(h.from.slice(0, 10)), to: h.to ? numericDay(h.to.slice(0, 10)) : tx()("spieler.heute") })}>{h.team}</Row>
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
  const tr = useTranslations("spieler");
  const nr = p.sport.numbers.find((n) => n.number !== null);
  const facts = [
    p.sport.position ? POSITION_L[p.sport.position] : null,
    p.sport.shoots ? tx()("spieler.schiesst", { side: SHOOTS_L[p.sport.shoots] }) : null,
    p.teams.length ? p.teams.map((t) => t.name).join(", ") : p.formerSince ? "ehemalig" : null,
  ].filter(Boolean).join(", ");
  return (
    <div className={pp.head}>
      <span className={pp.jersey} data-empty={!nr || undefined} aria-hidden>{nr ? nr.number : `${p.firstName[0] ?? ""}${p.lastName[0] ?? ""}`}</span>
      <p className={pp.facts}>{nr && <SrOnly>{tr("nummer", { number: nr.number ?? "" })}{facts ? ", " : ""}</SrOnly>}{facts}</p>
    </div>
  );
}
