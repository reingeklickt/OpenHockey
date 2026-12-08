"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { localToUtc, utcToLocal } from "@openhockey/shared";
import { api, fmt, STATUS_DE, TYPE_DE, useMe } from "../../../lib/api";
import { btn, card, field, Shell } from "../../../lib/ui";
import { AvailabilityControl, Carpools, Helpers } from "./extras";

interface Ev { id: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; note: string | null; status: string; canEdit: boolean }
interface Rsvps { counts: Record<string, number>; players: { playerId: string; firstName: string; lastName?: string; status: string; unavailableUntil?: string | null }[] }

export default function EventPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [ev, setEv] = useState<Ev | null>(null);
  const [rs, setRs] = useState<Rsvps | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setEv(await api<Ev>(`/events/${id}`)); setRs(await api<Rsvps>(`/events/${id}/rsvps`)); }
    catch (e: any) { setError(e.status === 404 ? "Termin nicht gefunden." : e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); } catch (e: any) { setError(e.message); } };

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await act(async () => {
      await api(`/events/${id}`, { method: "PATCH", body: {
        startsAt: localToUtc(String(f.get("start")), tz).toISOString(), endsAt: localToUtc(String(f.get("end")), tz).toISOString(),
        location: f.get("location"), note: String(f.get("note")) || null,
      } });
      setEditing(false);
    });
  }

  if (error && !ev) return <Shell title="Termin"><p role="alert">{error}</p></Shell>;
  if (!ev || !rs) return <Shell title="Termin"><p>Lade ...</p></Shell>;
  const named = rs.players.some((p) => p.lastName !== undefined);
  return (
    <Shell title={`${TYPE_DE[ev.type]} ${ev.teamName}`}>
      {error && <p role="alert" style={{ color: "#a00" }}>{error}</p>}
      <p>{ev.status === "cancelled" && <b style={{ color: "#a00" }}>ABGESAGT · </b>}{fmt(ev.startsAt, tz)} Uhr · {ev.location}{ev.note && <><br />{ev.note}</>}</p>
      {ev.canEdit && ev.status !== "cancelled" && !editing && (
        <p style={{ display: "flex", gap: 8 }}>
          <button style={btn} onClick={() => setEditing(true)}>Ändern</button>
          <button style={btn} onClick={() => confirm("Termin wirklich absagen? Alle Eltern bekommen eine Mail.") && act(() => api(`/events/${id}/cancel`, { method: "POST", body: {} }))}>Absagen</button>
        </p>
      )}
      {editing && (
        <form onSubmit={save} style={{ ...card, display: "grid", gap: 8 }}>
          <label>Beginn <input style={field} name="start" type="datetime-local" required defaultValue={utcToLocal(new Date(ev.startsAt), tz)} /></label>
          <label>Ende <input style={field} name="end" type="datetime-local" required defaultValue={utcToLocal(new Date(ev.endsAt), tz)} /></label>
          <label>Ort <input style={field} name="location" required defaultValue={ev.location} /></label>
          <label>Hinweis <input style={field} name="note" defaultValue={ev.note ?? ""} /></label>
          <div style={{ display: "flex", gap: 8 }}><button style={btn} type="submit">Speichern</button><button style={btn} type="button" onClick={() => setEditing(false)}>Abbrechen</button></div>
        </form>
      )}
      <h2>Zusagen</h2>
      <p>Ja {rs.counts.yes} · Vielleicht {rs.counts.maybe} · Nein {rs.counts.no} · Offen {rs.counts.open}</p>
      {rs.players.length > 0 && (
        <ul style={{ paddingLeft: 18 }}>
          {rs.players.map((p) => <li key={p.playerId}>{p.firstName}{named ? ` ${p.lastName}` : ""}: {STATUS_DE[p.status]}
            {(named || me?.children.includes(p.playerId)) && <AvailabilityControl playerId={p.playerId} until={p.unavailableUntil ?? null} onChange={load} />}
            {named && ev.canEdit && ev.status !== "cancelled" && (
              <span style={{ marginLeft: 8 }}>{(["yes", "maybe", "no"] as const).map((s) => (
                <button key={s} style={{ ...btn, minHeight: 32, padding: "0.2rem 0.5rem", marginRight: 4 }} onClick={() => act(() => api(`/events/${id}/rsvp?player=${p.playerId}`, { method: "PUT", body: { status: s } }))}>{{ yes: "Ja", maybe: "Vielleicht", no: "Nein" }[s]}</button>
              ))}</span>
            )}</li>)}
        </ul>
      )}
      {!named && <p style={{ fontSize: 14 }}>Namen anderer Kinder sehen nur Trainer und Verantwortliche.</p>}
      {(() => {
        const kids = rs.players.filter((p) => me?.children.includes(p.playerId)).map((p) => ({ playerId: p.playerId, firstName: p.firstName }));
        return <>
          <Helpers eventId={ev.id} kids={kids} cancelled={ev.status === "cancelled"} />
          <Carpools eventId={ev.id} kids={kids} tz={tz} canStaff={ev.canEdit} cancelled={ev.status === "cancelled"} />
        </>;
      })()}
    </Shell>
  );
}
