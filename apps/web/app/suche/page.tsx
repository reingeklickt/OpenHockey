"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { EmptyState, Field, GroupedList, Loading, Notice, Row, Shell, WhoSees } from "../../lib/ui";
import { useKindLabel } from "../partner/parts";
import m from "../mitteilungen/mitteilungen.module.css";
import { TYPE_L } from "../../lib/labels";
import { findPages } from "../../lib/shell/nav";
import { kaderTeams } from "../../lib/views";

interface Results {
  teams: { id: string; name: string; archived: boolean }[];
  events: { id: string; type: string; startsAt: string; location: string; status: string; teamName: string }[];
  players: { id: string; name: string; teamName: string | null }[];
  people: { userId: string; name: string; detail: string; href: string }[];
  announcements: { id: string; title: string; createdAt: string }[];
  /** M22: Partner des Vereins (mit Partner-Rechten alle, sonst wie in „Wer ist wer“). */
  partners?: { id: string; name: string; kind: string; href: string }[];
  /** M27: Einträge im Adressbuch (nur mit `member:view`). */
  members?: { id: string; name: string; city: string | null }[];
  /** M13: Übungen aus dem Katalog (nur für den Trainerstab, wenn das Modul an ist). */
  exercises?: { id: string; title: string; tags: string[] }[];
}

/**
 * M12 Teil D: eine Suche über Teams, Termine, Spieler, Personen und Mitteilungen. Treffer nur im Rahmen der eigenen Rechte
 * (der Server filtert); Termine ab 30 Tagen zurück.
 */
export default function Suche() {
  const tr = useTranslations("suche");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("q");
    if (initial) setQ(initial);
  }, []);
  useEffect(() => {
    const term = q.trim();
    setError("");
    if (term.length < 2) { setRes(null); setBusy(false); return; }
    let stale = false; // eine langsame Antwort auf einen älteren Suchbegriff darf die neuere nicht überschreiben
    setBusy(true);
    const t = setTimeout(() => {
      window.history.replaceState(null, "", `/suche?q=${encodeURIComponent(term)}`);
      api<Results>(`/search?q=${encodeURIComponent(term)}`)
        .then((r) => { if (!stale) setRes(r); }).catch((e) => { if (!stale) setError(e.message); }).finally(() => { if (!stale) setBusy(false); });
    }, 300);
    return () => { stale = true; clearTimeout(t); };
  }, [q]);

  const kind = useKindLabel("partnerArt");
  const tn = useTranslations("nav.eintrag");
  const pages = me ? findPages(me, q, (l) => tn(l)) : [];
  // Ziel eines Teams: sein Kader, sonst die Seite „Team“. Alte Saisons haben keine eigene Seite, der Treffer ist dann nur Auskunft.
  const kader = kaderTeams(me);
  const teamHref = (id: string, archived: boolean) => (archived ? undefined : kader.some((x) => x.id === id) ? `/kader?team=${id}` : "/team");
  const empty = !pages.length && res && !res.teams.length && !res.events.length && !res.players.length && !res.people.length && !res.announcements.length && !res.exercises?.length && !res.partners?.length && !res.members?.length;

  return (
    <Shell title={tr("suche")}>
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <Field label={tr("suchbegriff")} type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus maxLength={80}
          hint={tr("teamsTermineSpielerPersonen")} />
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      <div aria-live="polite">
        {busy && !res && <Loading lines={3} />}
        {empty && <EmptyState icon={Search}>{tr("nichtsGefundenZu", { v1: q.trim() })}</EmptyState>}
      </div>
      {pages.length > 0 && <GroupedList title={tr("seiten")}>{pages.map((p) => <Row key={`${p.href}|${p.label}`} href={p.href}>{tn(p.label)}</Row>)}</GroupedList>}
      {res && (
        <>
          {res.teams.length > 0 && <GroupedList title={tr("teams")}>{res.teams.map((t) => <Row key={t.id} href={teamHref(t.id, t.archived)} sub={t.archived ? tr("alteSaison") : undefined}>{t.name}</Row>)}</GroupedList>}
          {res.events.length > 0 && <GroupedList title={tr("termine")}>{res.events.map((e) => (
            <Row key={e.id} href={`/events/${e.id}`} sub={`${fmt(e.startsAt, tz)}, ${e.location}${e.status === "cancelled" ? tr("faelltAus") : ""}`}>{TYPE_L[e.type] ?? e.type} {e.teamName}</Row>
          ))}</GroupedList>}
          {res.players.length > 0 && <GroupedList title={tr("spieler")}>{res.players.map((p) => <Row key={p.id} href={`/spieler/${p.id}`} sub={p.teamName ?? tr("keinLaufendesTeam")}>{p.name}</Row>)}</GroupedList>}
          {res.people.length > 0 && <GroupedList title={tr("personen")}>{res.people.map((p) => <Row key={p.userId} href={p.href} sub={p.detail}>{p.name}</Row>)}</GroupedList>}
          {!!res.members?.length && <GroupedList title={tr("mitglieder")}>{res.members.map((x) => <Row key={x.id} href={`/mitglieder/${x.id}`} sub={x.city ?? undefined}>{x.name}</Row>)}</GroupedList>}
          {!!res.partners?.length && <GroupedList title={tr("partner")}>{res.partners.map((x) => <Row key={x.id} href={x.href} sub={kind(x.kind)}>{x.name}</Row>)}</GroupedList>}
          {!!res.exercises?.length && <GroupedList title={tr("uebungen")}>{res.exercises.map((x) => <Row key={x.id} href={`/training/uebung/${x.id}`} sub={x.tags.join(", ") || undefined}>{x.title}</Row>)}</GroupedList>}
          {res.announcements.length > 0 && <GroupedList title={tr("mitteilungen")}>{res.announcements.map((a) => <Row key={a.id} href={`/mitteilungen/${a.id}`} sub={fmt(a.createdAt, tz)}>{a.title}</Row>)}</GroupedList>}
        </>
      )}
      <WhoSees>{tr("dieSucheFindetNur")}</WhoSees>
      <p className={m.hint}>{tr("tippTrainingOderSpiel")}</p>
    </Shell>
  );
}
