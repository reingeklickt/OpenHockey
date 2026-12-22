"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useState } from "react";
import { localToUtc } from "@openhockey/shared";
import { api, ApiError, useMe } from "../../../../lib/api";
import { homePath } from "../../../../lib/shell/nav";
import { CalendarPlus } from "lucide-react";
import { Actions, Button, Field, Notice, SelectField, Shell, Surface } from "../../../../lib/ui";
import { ConflictWarning, useVenues, venueConflictOf, type VenueWarning } from "../../../../lib/Venue";
import { useSubgroups } from "../../../../lib/Subgroups";
import s from "../../../verwaltung.module.css";

export default function NewEvent() {
  const tr = useTranslations("terminNeu");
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
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { setError(tr("bitteBeginnUndEnde")); return; }
    if (end <= start) { setError(tr("dasEndeMussNach")); return; }
    // Nachtragen ist erlaubt, aber ein vertipptes Datum soll auffallen: erst warnen, beim zweiten Klick anlegen.
    if (end < new Date() && !pastOk) { setPastOk(true); setError(tr("achtungDerTerminLiegt")); return; }
    try {
      await api(`/teams/${id}/events`, { method: "POST", body: {
        type: f.get("type"), startsAt: start.toISOString(), endsAt: end.toISOString(),
        location: String(f.get("location") ?? "").trim() || undefined, venueId: venueId || undefined,
        note: String(f.get("note")) || undefined, weeklyCount: Number(f.get("weekly")) || 1,
        allowConflict: conflict !== null, subgroupId: subgroupId || undefined,
      } });
      window.location.href = homePath(me);
    } catch (err) {
      const c = venueConflictOf(err);
      if (c) { setConflict(c); setError(""); return; }
      setError(err instanceof ApiError ? err.message : tr("fehler"));
    }
  }

  if (me && !team?.canCreateEvents) return <Shell title={tr("neuerTermin")}><Notice tone="error">{tr("termineAnlegenDuerfenNur")}</Notice></Shell>;
  return (
    <Shell title={team ? tr("neuerTerminTeam", { team: team.name }) : tr("neuerTermin")}>
      <Surface as="form" className={s.form} onSubmit={submit} onChange={() => { if (pastOk) { setPastOk(false); setError(""); } setConflict(null); }}>
        <SelectField label={tr("art")} name="type"><option value="game">{tr("spiel")}</option><option value="training">{tr("training")}</option><option value="tournament">{tr("turnier")}</option></SelectField>
        <div className={s.two}>
          <Field label={tr("beginn")} name="start" type="datetime-local" required />
          <Field label={tr("ende")} name="end" type="datetime-local" required />
        </div>
        {venues && venues.venues.length > 0 && (
          <SelectField label={tr("halle")} name="venue" value={venueId} onChange={(e) => setVenueId(e.target.value)} hint={tr("mitHallePrueftOpenhockey")}>
            <option value="">{tr("keineHalleOrtEingeben")}</option>
            {venues.venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </SelectField>
        )}
        {subgroups && subgroups.subgroups.length > 0 && (
          <SelectField label={tr("fuerWen")} name="subgroup" value={subgroupId} onChange={(e) => setSubgroupId(e.target.value)} hint={tr("mitTeilgruppeSehenNur")}>
            <option value="">{tr("ganzesTeam")}</option>
            {subgroups.subgroups.map((g) => <option key={g.id} value={g.id}>{tr("teilgruppe", { name: g.name })}</option>)}
          </SelectField>
        )}
        <Field label={venueId ? tr("ortOptionalSonstHallenname") : tr("ort")} name="location" required={!venueId} />
        <Field label={tr("hinweisOptional")} name="note" hint={tr("derHinweisStehtAuch")} />
        <Field label={tr("woechentlichWiederholen")} name="weekly" type="number" min={1} max={52} defaultValue={1} hint={tr("anzahlTermineInsgesamt1")} />
        {error && <Notice tone={pastOk ? "warning" : "error"}>{error}</Notice>}
        {conflict && <ConflictWarning data={conflict} tz={me?.club?.timezone ?? "Europe/Berlin"} action={tr("trotzdemAnlegen")} />}
        <Actions><Button variant="primary" type="submit"><CalendarPlus size={18} aria-hidden />{pastOk || conflict ? tr("trotzdemAnlegen") : subgroupId ? tr("anlegenTeilgruppe", { name: subgroups?.subgroups.find((g) => g.id === subgroupId)?.name ?? "" }) : tr("anlegenUndElternVon", { v1: team?.name ?? tr("team") })}</Button><a href={homePath(me)}>{tr("abbrechen")}</a></Actions>
      </Surface>
    </Shell>
  );
}
