"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { localToUtc, utcToLocal } from "@openhockey/shared";
import { api, fmt, STATUS_DE, TYPE_DE, useMe } from "../../../lib/api";
import { btn, btnOn, card, field, Shell } from "../../../lib/ui";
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
    // Nur die Termin-Abfrage selbst bedeutet bei 400/404 "nicht gefunden" (ungültige ID); andere Fehler zeigen ihren echten Text.
    let evRes: Ev;
    try { evRes = await api<Ev>(`/events/${id}`); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? "Termin nicht gefunden." : e.message); return; }
    try { setEv(evRes); setRs(await api<Rsvps>(`/events/${id}/rsvps`)); }
    catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); } catch (e: any) { setError(e.message); } };

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const start = localToUtc(String(f.get("start")), tz);
    const end = localToUtc(String(f.get("end")), tz);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { setError("Bitte Beginn und Ende vollständig angeben."); return; }
    if (end <= start) { setError("Das Ende muss nach dem Beginn liegen."); return; }
    await act(async () => {
      await api(`/events/${id}`, { method: "PATCH", body: {
        startsAt: start.toISOString(), endsAt: end.toISOString(),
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
      {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      <p>{ev.status === "cancelled" && <b style={{ color: "var(--c-error)" }}>ABGESAGT · </b>}{fmt(ev.startsAt, tz)} Uhr · {ev.location}{ev.note && <><br />{ev.note}</>}</p>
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
          <label>Hinweis <input style={field} name="note" aria-describedby="note-hint" defaultValue={ev.note ?? ""} /></label>
          <small id="note-hint">Der Hinweis steht auch im Kalender-Abo (falls der Verein es freigibt). Bitte keine Namen von Kindern.</small>
          <div style={{ display: "flex", gap: 8 }}><button style={btn} type="submit">Speichern</button><button style={btn} type="button" onClick={() => setEditing(false)}>Abbrechen</button></div>
        </form>
      )}
      <h2>Zusagen</h2>
      <p>Ja {rs.counts.yes} · Vielleicht {rs.counts.maybe} · Nein {rs.counts.no} · Offen {rs.counts.open}</p>
      {rs.players.length > 0 && (
        <ul style={{ paddingLeft: 18 }}>
          {rs.players.map((p) => <li key={p.playerId} style={{ marginBottom: 8 }}>{p.firstName}{named ? ` ${p.lastName}` : ""}: <b>{STATUS_DE[p.status]}</b>
            {(named || me?.children.includes(p.playerId)) && <AvailabilityControl playerId={p.playerId} until={p.unavailableUntil ?? null} onChange={load} />}
            {named && ev.canEdit && ev.status !== "cancelled" && (
              <span role="group" aria-label={`Zusage für ${p.firstName}`} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>{(["yes", "maybe", "no"] as const).map((s) => (
                <button key={s} aria-pressed={p.status === s} style={p.status === s ? btnOn : btn} onClick={() => act(() => api(`/events/${id}/rsvp?player=${p.playerId}`, { method: "PUT", body: { status: s } }))}>{{ yes: "Ja", maybe: "Vielleicht", no: "Nein" }[s]}</button>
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
