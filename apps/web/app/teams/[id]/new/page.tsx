"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import { localToUtc } from "@openhockey/shared";
import { api, ApiError, useMe } from "../../../../lib/api";
import { CalendarPlus } from "lucide-react";
import { Actions, Button, Field, Notice, SelectField, Shell, Surface } from "../../../../lib/ui";
import s from "../../../verwaltung.module.css";

export default function NewEvent() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const [error, setError] = useState("");
  const [pastOk, setPastOk] = useState(false);
  const team = me?.teams.find((t) => t.id === id);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tz = me?.club?.timezone ?? "Europe/Berlin";
    const start = localToUtc(String(f.get("start")), tz);
    const end = localToUtc(String(f.get("end")), tz);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { setError("Bitte Beginn und Ende vollständig angeben."); return; }
    if (end <= start) { setError("Das Ende muss nach dem Beginn liegen."); return; }
    // Nachtragen ist erlaubt, aber ein vertipptes Datum soll auffallen: erst warnen, beim zweiten Klick anlegen.
    if (end < new Date() && !pastOk) { setPastOk(true); setError("Achtung: Der Termin liegt in der Vergangenheit. Für vergangene Termine werden die Eltern nicht benachrichtigt (bei einer Serie nur für die noch bevorstehenden). Zum Nachtragen noch einmal auf „Trotzdem anlegen“ tippen."); return; }
    try {
      await api(`/teams/${id}/events`, { method: "POST", body: {
        type: f.get("type"), startsAt: start.toISOString(), endsAt: end.toISOString(),
        location: f.get("location"), note: String(f.get("note")) || undefined, weeklyCount: Number(f.get("weekly")) || 1,
      } });
      window.location.href = "/me";
    } catch (err) { setError(err instanceof ApiError ? err.message : "Fehler"); }
  }

  if (me && !team?.canCreateEvents) return <Shell title="Neuer Termin"><Notice tone="error">Termine anlegen dürfen nur Trainer und Teamverantwortliche dieses Teams.</Notice></Shell>;
  return (
    <Shell title={`Neuer Termin${team ? ` ${team.name}` : ""}`}>
      <Surface as="form" className={s.form} onSubmit={submit} onChange={() => { if (pastOk) { setPastOk(false); setError(""); } }}>
        <SelectField label="Art" name="type"><option value="game">Spiel</option><option value="training">Training</option><option value="tournament">Turnier</option></SelectField>
        <div className={s.two}>
          <Field label="Beginn" name="start" type="datetime-local" required />
          <Field label="Ende" name="end" type="datetime-local" required />
        </div>
        <Field label="Ort" name="location" required />
        <Field label="Hinweis (optional)" name="note" hint="Der Hinweis steht auch im Kalender-Abo (falls der Verein es freigibt). Bitte keine Namen von Kindern." />
        <Field label="Wöchentlich wiederholen" name="weekly" type="number" min={1} max={52} defaultValue={1} hint="Anzahl Termine insgesamt, 1 = einmalig." />
        {error && <Notice tone={pastOk ? "warning" : "error"}>{error}</Notice>}
        <Actions><Button variant="primary" type="submit"><CalendarPlus size={18} aria-hidden />{pastOk ? "Trotzdem anlegen" : `Anlegen und Eltern von ${team?.name ?? "Team"} benachrichtigen`}</Button><a href="/me">Abbrechen</a></Actions>
      </Surface>
    </Shell>
  );
}
