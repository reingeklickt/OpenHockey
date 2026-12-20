"use client";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { EmptyState, Field, GroupedList, Loading, Notice, Row, Shell, WhoSees } from "../../lib/ui";
import m from "../mitteilungen/mitteilungen.module.css";
import { TYPE_L } from "../../lib/labels";

interface Results {
  teams: { id: string; name: string; archived: boolean }[];
  events: { id: string; type: string; startsAt: string; location: string; status: string; teamName: string }[];
  players: { id: string; name: string; teamName: string | null }[];
  people: { userId: string; name: string; detail: string; href: string }[];
  announcements: { id: string; title: string; createdAt: string }[];
  /** M13: Übungen aus dem Katalog (nur für den Trainerstab, wenn das Modul an ist). */
  exercises?: { id: string; title: string; tags: string[] }[];
}

/**
 * M12 Teil D: eine Suche über Teams, Termine, Spieler, Personen und Mitteilungen. Treffer nur im Rahmen der eigenen Rechte
 * (der Server filtert); Termine ab 30 Tagen zurück.
 */
export default function Suche() {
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
    if (term.length < 2) { setRes(null); return; }
    setBusy(true);
    const t = setTimeout(() => {
      window.history.replaceState(null, "", `/suche?q=${encodeURIComponent(term)}`);
      api<Results>(`/search?q=${encodeURIComponent(term)}`).then(setRes).catch((e) => setError(e.message)).finally(() => setBusy(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const empty = res && !res.teams.length && !res.events.length && !res.players.length && !res.people.length && !res.announcements.length && !res.exercises?.length;

  return (
    <Shell title="Suche">
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <Field label="Suchbegriff" type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus maxLength={80}
          hint="Teams, Termine, Spieler, Personen, Mitteilungen und Übungen. Mindestens 2 Zeichen." />
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      <div aria-live="polite">
        {busy && !res && <Loading lines={3} />}
        {empty && <EmptyState icon={Search}>Nichts gefunden zu „{q.trim()}“.</EmptyState>}
      </div>
      {res && (
        <>
          {res.teams.length > 0 && <GroupedList title="Teams">{res.teams.map((t) => <Row key={t.id} href={`/teams/${t.id}`} sub={t.archived ? "alte Saison" : undefined}>{t.name}</Row>)}</GroupedList>}
          {res.events.length > 0 && <GroupedList title="Termine">{res.events.map((e) => (
            <Row key={e.id} href={`/events/${e.id}`} sub={`${fmt(e.startsAt, tz)}, ${e.location}${e.status === "cancelled" ? ", fällt aus" : ""}`}>{TYPE_L[e.type] ?? e.type} {e.teamName}</Row>
          ))}</GroupedList>}
          {res.players.length > 0 && <GroupedList title="Spieler">{res.players.map((p) => <Row key={p.id} href={`/spieler/${p.id}`} sub={p.teamName ?? "kein laufendes Team"}>{p.name}</Row>)}</GroupedList>}
          {res.people.length > 0 && <GroupedList title="Personen">{res.people.map((p) => <Row key={p.userId} href={p.href} sub={p.detail}>{p.name}</Row>)}</GroupedList>}
          {!!res.exercises?.length && <GroupedList title="Übungen">{res.exercises.map((x) => <Row key={x.id} href={`/training/uebung/${x.id}`} sub={x.tags.join(", ") || undefined}>{x.title}</Row>)}</GroupedList>}
          {res.announcements.length > 0 && <GroupedList title="Mitteilungen">{res.announcements.map((a) => <Row key={a.id} href={`/mitteilungen/${a.id}`} sub={fmt(a.createdAt, tz)}>{a.title}</Row>)}</GroupedList>}
        </>
      )}
      <WhoSees>Die Suche findet nur, was du auch sonst sehen darfst. Personen findest du über „Wer ist wer“; E-Mail-Adressen sehen nur Admins.</WhoSees>
      <p className={m.hint}>Tipp: „Training“ oder „Spiel“ findet alle Termine dieser Art.</p>
    </Shell>
  );
}
