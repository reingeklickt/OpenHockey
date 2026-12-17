"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import { localToUtc } from "@openhockey/shared";
import { api, ApiError, useMe } from "../../../../lib/api";
import { CalendarPlus } from "lucide-react";
import { Actions, Button, Field, Notice, SelectField, Shell, Surface } from "../../../../lib/ui";
import { ConflictWarning, useVenues, venueConflictOf, type VenueWarning } from "../../../../lib/Venue";
import { useSubgroups } from "../../../../lib/Subgroups";
import s from "../../../verwaltung.module.css";

export default function NewEvent() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const [error, setError] = useState("");
  const [pastOk, setPastOk] = useState(false);
  const [conflict, setConflict] = useState<VenueWarning | null>(null);
  const [venueId, setVenueId] = useState("");
  const { list: venues } = useVenues();
  const { list: subgroups } = useSubgroups(id);
  const [subgroupId, setSubgroupId] = useState("");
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
        location: String(f.get("location") ?? "").trim() || undefined, venueId: venueId || undefined,
        note: String(f.get("note")) || undefined, weeklyCount: Number(f.get("weekly")) || 1,
        allowConflict: conflict !== null, subgroupId: subgroupId || undefined,
      } });
      window.location.href = "/me";
    } catch (err) {
      const c = venueConflictOf(err);
      if (c) { setConflict(c); setError(""); return; }
      setError(err instanceof ApiError ? err.message : "Fehler");
    }
  }

  if (me && !team?.canCreateEvents) return <Shell title="Neuer Termin"><Notice tone="error">Termine anlegen dürfen nur Trainer und Teamverantwortliche dieses Teams.</Notice></Shell>;
  return (
    <Shell title={`Neuer Termin${team ? ` ${team.name}` : ""}`}>
      <Surface as="form" className={s.form} onSubmit={submit} onChange={() => { if (pastOk) { setPastOk(false); setError(""); } setConflict(null); }}>
        <SelectField label="Art" name="type"><option value="game">Spiel</option><option value="training">Training</option><option value="tournament">Turnier</option></SelectField>
        <div className={s.two}>
          <Field label="Beginn" name="start" type="datetime-local" required />
          <Field label="Ende" name="end" type="datetime-local" required />
        </div>
        {venues && venues.venues.length > 0 && (
          <SelectField label="Halle" name="venue" value={venueId} onChange={(e) => setVenueId(e.target.value)} hint="Mit Halle prüft OpenHockey, ob sie zu dieser Zeit schon belegt ist.">
            <option value="">Keine Halle (Ort eingeben)</option>
            {venues.venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </SelectField>
        )}
        {subgroups && subgroups.subgroups.length > 0 && (
          <SelectField label="Für wen" name="subgroup" value={subgroupId} onChange={(e) => setSubgroupId(e.target.value)} hint="Mit Teilgruppe sehen nur deren Spieler und Eltern den Termin. Weitere Spieler kannst du danach am Termin nominieren.">
            <option value="">Ganzes Team</option>
            {subgroups.subgroups.map((g) => <option key={g.id} value={g.id}>Teilgruppe {g.name}</option>)}
          </SelectField>
        )}
        <Field label={venueId ? "Ort (optional, sonst Hallenname)" : "Ort"} name="location" required={!venueId} />
        <Field label="Hinweis (optional)" name="note" hint="Der Hinweis steht auch im Kalender-Abo (falls der Verein es freigibt). Bitte keine Namen von Kindern." />
        <Field label="Wöchentlich wiederholen" name="weekly" type="number" min={1} max={52} defaultValue={1} hint="Anzahl Termine insgesamt, 1 = einmalig." />
        {error && <Notice tone={pastOk ? "warning" : "error"}>{error}</Notice>}
        {conflict && <ConflictWarning data={conflict} tz={me?.club?.timezone ?? "Europe/Berlin"} action="Trotzdem anlegen" />}
        <Actions><Button variant="primary" type="submit"><CalendarPlus size={18} aria-hidden />{pastOk || conflict ? "Trotzdem anlegen" : subgroupId ? `Anlegen und Eltern der Teilgruppe ${subgroups?.subgroups.find((g) => g.id === subgroupId)?.name ?? ""} benachrichtigen` : `Anlegen und Eltern von ${team?.name ?? "Team"} benachrichtigen`}</Button><a href="/me">Abbrechen</a></Actions>
      </Surface>
    </Shell>
  );
}
