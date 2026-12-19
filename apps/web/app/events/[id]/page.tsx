"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Ban, BellRing, Pencil, SquarePen } from "lucide-react";
import { localToUtc, utcToLocal } from "@openhockey/shared";
import { api, dateLabel, STATUS_DE, timeRange, toneOf, TYPE_DE, useMe } from "../../../lib/api";
import {
  Actions, Button, Field, Loading, SelectField, Notice, RsvpButtons, Section, Shell, SrOnly, StatusPill, Surface, useConfirm, useToast, WhoSees, type RsvpStatus,
} from "../../../lib/ui";
import { AvailabilityControl, Carpools, Helpers } from "./extras";
import { Attendance, TrainingPlans } from "./training";
import { ConflictWarning, useVenues, venueConflictOf, type VenueWarning } from "../../../lib/Venue";
import { useSubgroups } from "../../../lib/Subgroups";
import { Nominations } from "./nominations";
import { Games } from "./games";
import s from "./event.module.css";
import { appLocale } from "../../../lib/locale";

interface Ev { id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; venueId: string | null; venueName: string | null; note: string | null; status: string; canEdit: boolean; access?: "team" | "group_task"; subgroupId: string | null; subgroupName: string | null; remindedAt?: string | null; remindCooldownHours?: number }
type Player = { playerId: string; firstName: string; lastName?: string; status: string; unavailableUntil?: string | null };
interface Rsvps { counts: Record<string, number>; players: Player[] }

const ORDER_TALLY = ["yes", "maybe", "no", "open"] as const;
const ORDER_GROUPS = ["open", "yes", "maybe", "no"] as const;
const TALLY_DE = { yes: "Ja", maybe: "Vielleicht", no: "Nein", open: "Offen" } as const;
const GROUP_DE = { open: "offen", yes: "zugesagt", maybe: "vielleicht", no: "abgesagt" } as const;

const SAVED: Record<RsvpStatus, string> = { yes: "Zusage gespeichert", maybe: "„Vielleicht“ gespeichert", no: "Absage gespeichert" };

export default function EventPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [ev, setEv] = useState<Ev | null>(null);
  const [rs, setRs] = useState<Rsvps | null>(null);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  // M10: Halle im Änderungsformular; bei Überschneidung erst Warnung, dann „Trotzdem speichern“.
  const [venueId, setVenueId] = useState("");
  const [place, setPlace] = useState("");
  const [conflict, setConflict] = useState<VenueWarning | null>(null);
  const { list: venues } = useVenues();
  // M14: Teilgruppe im Änderungsformular (nur Trainerstab).
  const [subgroupId, setSubgroupId] = useState("");
  const { list: subgroups } = useSubgroups(ev?.canEdit ? ev.teamId : null);
  const [nomKey, setNomKey] = useState(0);
  const load = useCallback(async () => {
    // Nur die Termin-Abfrage selbst bedeutet bei 400/404 "nicht gefunden" (ungültige ID); andere Fehler zeigen ihren echten Text.
    let evRes: Ev;
    try { evRes = await api<Ev>(`/events/${id}`); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? "Termin nicht gefunden." : e.message); return; }
    // M12: über einen Gruppendienst sichtbar: keine Zusagen und Fahrten, nur die Dienste der eigenen Gruppe.
    if (evRes.access === "group_task") { setEv(evRes); setRs({ counts: {}, players: [] }); return; }
    try { setEv(evRes); setRs(await api<Rsvps>(`/events/${id}/rsvps`)); }
    catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); return true; } catch (e: any) { setError(e.message); return false; } };

  /** Antwort für ein Kind (eigenes oder als Trainer): sofort speichern, Rückgängig in der Meldung. */
  async function answer(p: Player, status: RsvpStatus) {
    const prev = p.status;
    const path = `/events/${id}/rsvp?player=${p.playerId}`;
    if (await act(() => api(path, { method: "PUT", body: { status } }))) {
      toast.show(`${p.firstName}: ${SAVED[status]}`, async () => {
        await (prev === "open" ? api(path, { method: "DELETE" }) : api(path, { method: "PUT", body: { status: prev } }));
        await load();
      }, `rsvp:${id}:${p.playerId}`);
    }
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const start = localToUtc(String(f.get("start")), tz);
    const end = localToUtc(String(f.get("end")), tz);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { setError("Bitte Beginn und Ende vollständig angeben."); return; }
    if (end <= start) { setError("Das Ende muss nach dem Beginn liegen."); return; }
    setError("");
    try {
      await api(`/events/${id}`, { method: "PATCH", body: {
        startsAt: start.toISOString(), endsAt: end.toISOString(),
        location: place.trim() || ev?.venueName || ev?.location, note: String(f.get("note")) || null,
        venueId: venueId || null, allowConflict: conflict !== null, subgroupId: subgroupId || null,
      } });
      setEditing(false); setConflict(null);
      await load(); setNomKey((k) => k + 1);
    } catch (err) {
      const c = venueConflictOf(err);
      if (c) setConflict(c); else setError(err instanceof Error ? err.message : "Fehler");
    }
  }

  function startEdit() {
    setVenueId(ev?.venueId ?? ""); setPlace(ev?.location ?? ""); setSubgroupId(ev?.subgroupId ?? ""); setConflict(null); setEditing(true);
  }

  async function cancel() {
    const ok = await confirm({
      title: "Termin absagen?", danger: true, confirm: "Absagen",
      message: "Alle Eltern bekommen sofort eine E-Mail. Das lässt sich nicht rückgängig machen.",
    });
    if (ok) await act(() => api(`/events/${id}/cancel`, { method: "POST", body: {} }));
  }

  /** „Familien erinnern“: die Erinnerung „Zusage fehlt“ von Hand, an alle Familien ohne Antwort (Server sperrt 12 Stunden). */
  async function remind(count: number) {
    const ok = await confirm({
      title: "Familien erinnern?", confirm: "Erinnern",
      message: `Die Familien von ${count === 1 ? "einem Kind" : `${count} Kindern`} ohne Antwort bekommen jetzt eine E-Mail (und eine Push-Nachricht, wenn eingeschaltet). Das geht einmal in 12 Stunden.`,
    });
    if (!ok) return;
    setError("");
    try {
      const r = await api<{ families: number; remindedAt: string }>(`/events/${id}/remind`, { method: "POST", body: {} });
      toast.show(r.families === 1 ? "1 Familie erinnert" : `${r.families} Familien erinnert`);
      setEv((cur) => (cur ? { ...cur, remindedAt: r.remindedAt } : cur));
    } catch (e: any) { setError(e.message); }
  }

  if (error && !ev) return <Shell title="Termin"><Notice tone="error">{error}</Notice><p><a href="/me">Zu den Terminen</a></p></Shell>;
  if (!ev || !rs) return <Shell title="Termin"><Loading lines={5} /></Shell>;
  const cancelled = ev.status === "cancelled";
  const named = rs.players.some((p) => p.lastName !== undefined);
  const kids = rs.players.filter((p) => me?.children.includes(p.playerId));
  const total = rs.players.length || 1;
  return (
    <Shell title={`${TYPE_DE[ev.type]} ${ev.teamName}`}>
      {error && <Notice tone="error">{error}</Notice>}
      {cancelled && <Notice tone="error">Dieser Termin fällt aus.</Notice>}
      <dl className={s.facts}>
        <div><dt>Wann</dt><dd className={cancelled ? s.struck : undefined}>{dateLabel(ev.startsAt, tz)}, {timeRange(ev.startsAt, ev.endsAt, tz)}</dd></div>
        <div><dt>Wo</dt><dd className={cancelled ? s.struck : undefined}>{ev.location}</dd></div>
        {ev.subgroupName && <div><dt>Für</dt><dd>Teilgruppe {ev.subgroupName}</dd></div>}
        {ev.note && <div><dt>Hinweis</dt><dd>{ev.note}</dd></div>}
      </dl>
      {ev.canEdit && !cancelled && !editing && (
        <Actions>
          <Button onPress={startEdit}><Pencil size={18} aria-hidden />Termin ändern</Button>
          <Button variant="danger" onPress={cancel}><Ban size={18} aria-hidden />Termin absagen</Button>
        </Actions>
      )}
      {editing && (
        <Surface as="form" onSubmit={save} aria-label="Termin ändern" className={s.form} onChange={() => setConflict(null)}>
          <Field label="Beginn" name="start" type="datetime-local" required defaultValue={utcToLocal(new Date(ev.startsAt), tz)} />
          <Field label="Ende" name="end" type="datetime-local" required defaultValue={utcToLocal(new Date(ev.endsAt), tz)} />
          {venues && (venues.venues.length > 0 || ev.venueId) && (
            <SelectField label="Halle" name="venue" value={venueId} onChange={(e) => {
              const v = venues.venues.find((x) => x.id === e.target.value);
              setVenueId(e.target.value);
              if (v) setPlace(v.name);
            }}>
              <option value="">Keine Halle</option>
              {ev.venueId && !venues.venues.some((v) => v.id === ev.venueId) && <option value={ev.venueId}>{ev.venueName} (archiviert)</option>}
              {venues.venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </SelectField>
          )}
          <Field label="Ort" name="location" required value={place} onChange={(e) => setPlace(e.target.value)} />
          {subgroups && (subgroups.subgroups.length > 0 || ev.subgroupId) && (
            <SelectField label="Für wen" name="subgroup" value={subgroupId} onChange={(e) => setSubgroupId(e.target.value)}
              hint="Mit Teilgruppe sehen nur deren Spieler und Eltern (und Nominierte) den Termin. Wer dann nicht mehr eingeladen ist, verliert Zusage und Mitfahrt.">
              <option value="">Ganzes Team</option>
              {subgroups.subgroups.map((g) => <option key={g.id} value={g.id}>Teilgruppe {g.name}</option>)}
            </SelectField>
          )}
          <Field label="Hinweis" name="note" defaultValue={ev.note ?? ""} hint="Der Hinweis steht auch im Kalender-Abo (falls der Verein es freigibt). Bitte keine Namen von Kindern." />
          {conflict && <ConflictWarning data={conflict} tz={tz} action="Trotzdem speichern" />}
          <Actions><Button variant="primary" type="submit">{conflict ? "Trotzdem speichern" : "Speichern"}</Button><Button type="button" onPress={() => { setEditing(false); setConflict(null); }}>Abbrechen</Button></Actions>
        </Surface>
      )}

      {ev.access === "group_task" && (
        <>
          <Notice tone="info">Du siehst diesen Termin, weil deine Gruppe hier einen Dienst hat.</Notice>
          <Helpers eventId={ev.id} kids={[]} cancelled={cancelled} />
        </>
      )}
      {ev.access !== "group_task" && <>
      {!cancelled && kids.length > 0 && (
        <Section title={kids.length > 1 ? "Eure Antworten" : "Deine Antwort"}>
          <Surface>
            {kids.map((p) => (
              <div key={p.playerId} className={s.answer}>
                <p className={s.answerName}>Für {p.firstName}</p>
                <RsvpButtons label={`Zusage für ${p.firstName}`} status={p.status} onAnswer={(st) => answer(p, st)} />
                {!named && <div className={s.answerMore}><AvailabilityControl playerId={p.playerId} name={p.firstName} until={p.unavailableUntil ?? null} onChange={load} /></div>}
              </div>
            ))}
          </Surface>
        </Section>
      )}

      <Section title="Zusagen">
        {/* Designkonzept 18.12.: vier Zahlen in der Nummernstufe, darunter (nur Trainerstab) die Namen nach Antwort gruppiert, „Offen“ zuerst. */}
        <dl className={s.tally} aria-label="Zusagen in Zahlen">
          {ORDER_TALLY.map((k) => (
            <div key={k} data-status={k}><dt>{TALLY_DE[k]}</dt><dd>{rs.counts[k] ?? 0}</dd></div>
          ))}
        </dl>
        {named && (
          <div className={s.bar} aria-hidden>
            {(["yes", "maybe", "no"] as const).map((k) => <span key={k} className={s[`bar-${k}`]} style={{ width: `${((rs.counts[k] ?? 0) / total) * 100}%` }} />)}
          </div>
        )}
        {/* Eltern sehen nur ihr eigenes Kind, und das steht schon unter „Deine Antwort“: hier nur die Zahlen. */}
        {named && ORDER_GROUPS.map((k) => {
          const group = rs.players.filter((p) => p.status === k);
          if (group.length === 0) return null;
          return (
            <div key={k} className={s.statusGroup}>
              <h3 className={s.groupTitle}><span className={s.groupCount}>{group.length}</span> {GROUP_DE[k]}</h3>
              <ul className={s.players}>
                {group.map((p) => {
                  const editable = ev.canEdit && !cancelled;
                  const expanded = open === p.playerId;
                  return (
                    <li key={p.playerId} className={s.player}>
                      <div className={s.playerMain}>
                        <span className={s.playerName}>{p.firstName} {p.lastName}<SrOnly>: {STATUS_DE[p.status]}</SrOnly></span>
                        {editable && (
                          <button type="button" className={s.edit} aria-expanded={expanded} aria-label={`Antwort für ${p.firstName} bearbeiten`}
                            onClick={() => setOpen(expanded ? null : p.playerId)}><SquarePen size={20} aria-hidden /></button>
                        )}
                      </div>
                      {(!editable || expanded || p.unavailableUntil) && (
                        <div className={s.playerMore}>
                          <AvailabilityControl playerId={p.playerId} name={p.firstName} until={p.unavailableUntil ?? null} onChange={load} compact={editable && !expanded} />
                        </div>
                      )}
                      {editable && expanded && (
                        <div className={s.playerMore}>
                          <RsvpButtons label={`Zusage für ${p.firstName}`} status={p.status} onAnswer={(st) => answer(p, st)} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {k === "open" && ev.canEdit && !cancelled && new Date(ev.startsAt) > new Date() && group.some((p) => !p.unavailableUntil) && (
                <div className={s.remind}>
                  {ev.remindedAt
                    ? <p className={s.reminded}><BellRing size={16} aria-hidden /> {remindedText(ev.remindedAt, ev.remindCooldownHours ?? 12, tz)}</p>
                    : <Button onPress={() => remind(group.filter((p) => !p.unavailableUntil).length)}><BellRing size={18} aria-hidden /> Familien erinnern</Button>}
                </div>
              )}
            </div>
          );
        })}
        <WhoSees>{named ? "Die Liste mit Namen sehen nur Trainer und Verantwortliche des Teams. Eltern sehen nur ihr eigenes Kind." : "Namen anderer Kinder sehen nur Trainer und Verantwortliche."}</WhoSees>
      </Section>

      {ev.canEdit && <Nominations key={nomKey} eventId={ev.id} cancelled={cancelled} onChange={load} />}
      {/* M15: Spiele und Aufstellung (Modul „Spiele und Statistik“). */}
      <Games eventId={ev.id} teamId={ev.teamId} eventType={ev.type} cancelled={cancelled} tz={tz} startsAt={ev.startsAt} endsAt={ev.endsAt} />
      <TrainingPlans eventId={ev.id} teamId={ev.teamId} cancelled={cancelled} />
      {/* Nur mit Sicht auf die Anwesenheit oder dem Recht, sie zu bestätigen: sonst fragt die Seite gar nicht erst (403 im Browser). */}
      {me?.teams.some((t) => t.id === ev.teamId && (t.canViewAttendance || t.canRecordAttendance)) && <Attendance eventId={ev.id} />}
      <Helpers eventId={ev.id} kids={kids} cancelled={cancelled} />
      <Carpools eventId={ev.id} kids={kids} tz={tz} canStaff={ev.canEdit} cancelled={cancelled} />
      </>}
    </Shell>
  );
}

/** „Erinnert heute um 16:20 Uhr, wieder ab 04:20 Uhr“: statt eines Knopfs, der während der Sperre nur eine Fehlermeldung brächte. */
function remindedText(at: string, hours: number, tz: string) {
  const t = (d: Date) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
  const day = (d: Date) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const when = (d: Date) => {
    const today = day(new Date()), tomorrow = day(new Date(Date.now() + 86_400_000));
    return day(d) === today ? `heute um ${t(d)} Uhr` : day(d) === tomorrow ? `morgen um ${t(d)} Uhr` : `am ${dateLabel(d.toISOString(), tz)} um ${t(d)} Uhr`;
  };
  const sent = new Date(at);
  return `Familien ${when(sent)} erinnert. Wieder möglich ${when(new Date(sent.getTime() + hours * 3_600_000))}.`;
}
