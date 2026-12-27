"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { localToUtc } from "@openhockey/shared";
import { api, ApiError, dateLabel, useMe } from "../../../../lib/api";
import { homePath } from "../../../../lib/shell/nav";
import { CalendarPlus } from "lucide-react";
import { Actions, Button, Field, LoadError, Notice, SelectField, Shell, Surface } from "../../../../lib/ui";
import { ConflictWarning, useVenues, venueConflictOf, type IceSlot, type VenueWarning } from "../../../../lib/Venue";
import { nextSlotDay, spanOf, todayIn, withEnd, withStart, type Span } from "../../../../lib/views";
import { audienceBody, NOMINATED, useSubgroups } from "../../../../lib/Subgroups";
import s from "../../../verwaltung.module.css";
import n from "./new.module.css";

/** Übliche Dauer, wenn keine Eiszeit gewählt ist (Usability-Review 21.12., U3). */
const DEFAULT_MINUTES = 75;

export default function NewEvent() {
  const tr = useTranslations("terminNeu");
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const [error, setError] = useState("");
  const [pastOk, setPastOk] = useState(false);
  const [conflict, setConflict] = useState<VenueWarning | null>(null);
  const [venueId, setVenueId] = useState("");
  /** Bleibt nach Erfolg gesetzt, bis die nächste Seite da ist: sonst legt ein später zweiter Klick den Termin noch einmal an. */
  const [busy, setBusy] = useState(false);
  const { list: venues } = useVenues();
  const { list: subgroups } = useSubgroups(id);
  /** „Für wen“: leer = ganzes Team, `NOMINATED` = nur nominierte Spieler, sonst die Teilgruppe. */
  const [audience, setAudience] = useState("");
  const team = me?.teams.find((t) => t.id === id);
  // Vereinfachung 21.12. (U3): Training vorbelegt, Ende folgt dem Beginn, Eiszeiten des Teams als Schnellauswahl.
  const [type, setType] = useState("training");
  const [span, setSpan] = useState<Span>({ start: "", end: "", minutes: DEFAULT_MINUTES });
  const [endTouched, setEndTouched] = useState(false);
  const [slots, setSlots] = useState<IceSlot[]>([]);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const loadSlots = useCallback(() => {
    setSlotsFailed(false);
    // Kein Recht oder Bereich aus: es gibt keine Vorschläge. Alles andere ist ein Ladefehler und wird gesagt (#218).
    api<{ slots: IceSlot[] }>(`/teams/${id}/ice-slots`).then((r) => setSlots(r.slots)).catch((e) => { setSlots([]); setSlotsFailed(e.status !== 403 && e.status !== 404); });
  }, [id]);
  useEffect(() => { loadSlots(); }, [loadSlots]);
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const slotsTitle = useId();
  const dayOf = (x: IceSlot) => nextSlotDay(x, todayIn(tz), new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()));
  const usable = slots.filter((x) => dayOf(x) !== null).sort((x, y) => `${dayOf(x)}${x.startsAt}`.localeCompare(`${dayOf(y)}${y.startsAt}`));
  function pickSlot(x: IceSlot) {
    const day = dayOf(x);
    if (!day) return;
    setType("training"); setSpan(spanOf(`${day}T${x.startsAt}`, `${day}T${x.endsAt}`)); setEndTouched(true); setVenueId(x.venueId);
    setConflict(null); setPastOk(false); setError("");
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const startAt = localToUtc(String(f.get("start")), tz);
    const endAt = localToUtc(String(f.get("end")), tz);
    if (isNaN(startAt.getTime()) || isNaN(endAt.getTime())) { setError(tr("bitteBeginnUndEnde")); return; }
    if (endAt <= startAt) { setError(tr("dasEndeMussNach")); return; }
    // Nachtragen ist erlaubt, aber ein vertipptes Datum soll auffallen: erst warnen, beim zweiten Klick anlegen.
    if (endAt < new Date() && !pastOk) { setPastOk(true); setError(tr("achtungDerTerminLiegt")); return; }
    setBusy(true);
    try {
      const created = await api<{ id: string }[]>(`/teams/${id}/events`, { method: "POST", body: {
        type, startsAt: startAt.toISOString(), endsAt: endAt.toISOString(),
        location: String(f.get("location") ?? "").trim() || undefined, venueId: venueId || undefined,
        note: String(f.get("note")) || undefined, weeklyCount: Number(f.get("weekly")) || 1,
        allowConflict: conflict !== null, ...(audience ? audienceBody(audience) : {}),
      } });
      // Nur Nominierte: gleich auf die Terminseite, dort werden sie ausgewählt.
      window.location.href = audience === NOMINATED && created[0] ? `/events/${created[0].id}#nominieren` : homePath(me);
    } catch (err) {
      setBusy(false);
      const c = venueConflictOf(err);
      if (c) { setConflict(c); setError(""); return; }
      setError(err instanceof ApiError ? err.message : tr("fehler"));
    }
  }

  if (me && !team?.canCreateEvents) return <Shell title={tr("neuerTermin")}><Notice tone="error">{tr("termineAnlegenDuerfenNur")}</Notice></Shell>;
  return (
    <Shell title={team ? tr("neuerTerminTeam", { team: team.name }) : tr("neuerTermin")}>
      <Surface as="form" className={s.form} onSubmit={submit} onChange={() => { if (pastOk) { setPastOk(false); setError(""); } setConflict(null); }}>
        {slotsFailed && <LoadError onRetry={loadSlots}>{tr("eiszeitenFehler")}</LoadError>}
        {usable.length > 0 && (
          <div role="group" aria-labelledby={slotsTitle}>
            <p id={slotsTitle} className={s.label}>{tr("eiszeitUebernehmen")}</p>
            <div className={n.slots}>
              {usable.map((x) => <Button key={x.id} onPress={() => pickSlot(x)}>{tr("eiszeitKnopf", { tag: dateLabel(`${dayOf(x)!}T12:00:00Z`, "UTC"), zeit: `${x.startsAt}–${x.endsAt}`, halle: x.venueName })}</Button>)}
            </div>
          </div>
        )}
        <SelectField label={tr("art")} name="type" value={type} onChange={(e) => setType(e.target.value)}><option value="training">{tr("training")}</option><option value="game">{tr("spiel")}</option><option value="tournament">{tr("turnier")}</option></SelectField>
        <div className={s.two}>
          <Field label={tr("beginn")} name="start" type="datetime-local" required value={span.start}
            onChange={(e) => { const v = e.target.value; setSpan((x) => withStart(x, v)); }} />
          <Field label={tr("ende")} name="end" type="datetime-local" required value={span.end} hint={endTouched ? undefined : tr("endeVorschlag", { min: DEFAULT_MINUTES })}
            onChange={(e) => { const v = e.target.value; setSpan((x) => withEnd(x, v)); setEndTouched(true); }} />
        </div>
        {venues && venues.venues.length > 0 && (
          <SelectField label={tr("halle")} name="venue" value={venueId} onChange={(e) => setVenueId(e.target.value)} hint={tr("mitHallePrueftOpenhockey")}>
            <option value="">{tr("keineHalleOrtEingeben")}</option>
            {venues.venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </SelectField>
        )}
        <Field label={venueId ? tr("ortOptionalSonstHallenname") : tr("ort")} name="location" required={!venueId} />
        <SelectField label={tr("fuerWen")} name="subgroup" value={audience} onChange={(e) => setAudience(e.target.value)}
          hint={audience === NOMINATED ? tr("nurNominierteHinweis") : audience ? tr("mitTeilgruppeSehenNur") : undefined}>
          <option value="">{tr("ganzesTeam")}</option>
          <option value={NOMINATED}>{tr("nurNominierte")}</option>
          {subgroups?.subgroups.map((g) => <option key={g.id} value={g.id}>{tr("teilgruppe", { name: g.name })}</option>)}
        </SelectField>
        <Field label={tr("hinweisOptional")} name="note" hint={tr("derHinweisStehtAuch")} />
        <Field label={tr("woechentlichWiederholen")} name="weekly" type="number" min={1} max={52} defaultValue={1} hint={tr("anzahlTermineInsgesamt1")} />
        {error && <Notice tone={pastOk ? "warning" : "error"}>{error}</Notice>}
        {conflict && <ConflictWarning data={conflict} tz={me?.club?.timezone ?? "Europe/Berlin"} action={tr("trotzdemAnlegen")} />}
        <Actions><Button variant="primary" type="submit" isDisabled={busy}><CalendarPlus size={18} aria-hidden />{pastOk || conflict ? tr("trotzdemAnlegen") : audience === NOMINATED ? tr("anlegenNominieren") : audience ? tr("anlegenTeilgruppe", { name: subgroups?.subgroups.find((g) => g.id === audience)?.name ?? "" }) : tr("anlegenUndElternVon", { v1: team?.name ?? tr("team") })}</Button><a href={homePath(me)}>{tr("abbrechen")}</a></Actions>
      </Surface>
    </Shell>
  );
}
