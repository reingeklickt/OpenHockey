"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import { localToUtc } from "@openhockey/shared";
import { api, ApiError, useMe } from "../../../../lib/api";
import { btn, field, Shell } from "../../../../lib/ui";

export default function NewEvent() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const [error, setError] = useState("");
  const team = me?.teams.find((t) => t.id === id);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tz = me?.club?.timezone ?? "Europe/Berlin";
    const start = localToUtc(String(f.get("start")), tz);
    const end = localToUtc(String(f.get("end")), tz);
    if (end <= start) { setError("Das Ende muss nach dem Beginn liegen."); return; }
    if (end < new Date()) { setError("Der Termin liegt in der Vergangenheit. Bitte ein künftiges Datum wählen."); return; }
    try {
      await api(`/teams/${id}/events`, { method: "POST", body: {
        type: f.get("type"), startsAt: localToUtc(String(f.get("start")), tz).toISOString(), endsAt: localToUtc(String(f.get("end")), tz).toISOString(),
        location: f.get("location"), note: String(f.get("note")) || undefined, weeklyCount: Number(f.get("weekly")) || 1,
      } });
      window.location.href = "/me";
    } catch (err) { setError(err instanceof ApiError ? err.message : "Fehler"); }
  }

  if (me && !team?.canCreateEvents) return <Shell title="Neuer Termin"><p role="alert">Termine anlegen dürfen nur Trainer und Teamverantwortliche dieses Teams.</p></Shell>;
  return (
    <Shell title={`Neuer Termin${team ? ` ${team.name}` : ""}`}>
      <form onSubmit={submit} style={{ display: "grid", gap: 10 }}>
        <label>Art <select style={field} name="type"><option value="game">Spiel</option><option value="training">Training</option><option value="tournament">Turnier</option></select></label>
        <label>Beginn <input style={field} name="start" type="datetime-local" required /></label>
        <label>Ende <input style={field} name="end" type="datetime-local" required /></label>
        <label>Ort <input style={field} name="location" required /></label>
        <label>Hinweis (optional) <input style={field} name="note" /></label>
        <label>Wöchentlich wiederholen: Anzahl Termine insgesamt <input style={field} name="weekly" type="number" min={1} max={52} defaultValue={1} /></label>
        <button style={btn} type="submit">Anlegen und Eltern benachrichtigen</button>
        {error && <p role="alert" style={{ color: "#a00" }}>{error}</p>}
      </form>
    </Shell>
  );
}
