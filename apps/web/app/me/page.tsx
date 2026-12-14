"use client";
import { useCallback, useEffect, useState } from "react";
import { api, fmt, STATUS_DE, TYPE_DE, useMe } from "../../lib/api";
import { btn, btnOn, card, Shell, textLink } from "../../lib/ui";
import { NotificationSettings } from "../../lib/PushSettings";
import { PrivacySettings } from "../../lib/PrivacySettings";
import { CalendarFeed } from "../../lib/CalendarFeed";
import { ParentAccess } from "../../lib/ParentAccess";

interface Ev {
  id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; note: string | null; status: string;
  players: { playerId: string; firstName: string; status: string }[];
}

export default function Home() {
  const me = useMe();
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<Ev[]>("/me/events").then(setEvents).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  async function answer(ev: Ev, playerId: string, status: string) {
    setError("");
    try { await api(`/events/${ev.id}/rsvp?player=${playerId}`, { method: "PUT", body: { status } }); await load(); }
    catch (e: any) { setError(e.message); }
  }

  const tz = me?.club?.timezone ?? "Europe/Berlin";
  return (
    <Shell title={me ? `Hallo ${me.user.name}` : "Termine"}>
      {me?.club && <p style={{ marginTop: 0 }}>{me.club.name}</p>}
      {me && me.teams.some((t) => t.canCreateEvents) && (
        <p>{me.teams.filter((t) => t.canCreateEvents).map((t) => <a key={t.id} href={`/teams/${t.id}/new`} style={{ ...textLink, marginRight: 12 }}>+ Termin {t.name}</a>)}</p>
      )}
      {me && me.clubs.length === 0 ? <p role="status">Dein Konto gehört zu keinem Verein (mehr), darum siehst du keine Termine. Wenn das nicht stimmt, wende dich an deinen Verein.</p>
        : error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      {me && me.clubs.length === 0 ? null : events === null ? (error ? null : <p>Lade ...</p>) : events.length === 0 ? <p>Keine kommenden Termine.</p> : events.map((ev) => (
        <section key={ev.id} style={{ ...card, opacity: ev.status === "cancelled" ? 0.6 : 1 }}>
          <strong>{TYPE_DE[ev.type]} {ev.teamName}</strong>{ev.status === "cancelled" && <b style={{ color: "var(--c-error)" }}> · ABGESAGT</b>}
          <div>{fmt(ev.startsAt, tz)} Uhr · {ev.location}</div>
          {ev.note && <div style={{ fontSize: 14 }}>{ev.note}</div>}
          {ev.status !== "cancelled" && ev.players.map((p) => (
            <div key={p.playerId} style={{ marginTop: 8 }}>
              <div>{p.firstName}: <b>{STATUS_DE[p.status]}</b></div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {(["yes", "maybe", "no"] as const).map((s) => (
                  <button key={s} style={p.status === s ? btnOn : btn} onClick={() => answer(ev, p.playerId, s)}>{{ yes: "Ja", maybe: "Vielleicht", no: "Nein" }[s]}</button>
                ))}
              </div>
            </div>
          ))}
          <p style={{ marginBottom: 0 }}><a href={`/events/${ev.id}`} style={textLink}>Details und Zusagen</a></p>
        </section>
      ))}
      {me?.club && <ParentAccess />}
      {me && <NotificationSettings me={me} />}
      {me?.club && <CalendarFeed tz={tz} />}
      {me && <PrivacySettings me={me} />}
    </Shell>
  );
}
