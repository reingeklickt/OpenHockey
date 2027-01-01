"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Ban, BellRing, CalendarPlus, Clock, MapPin, Pencil, SquarePen } from "lucide-react";
import { localToUtc, utcToLocal } from "@openhockey/shared";
import { api, dateLabel, download, timeRange, useMe } from "../../../lib/api";
import {
  Actions, Button, Field, Loading, LoadError, SelectField, Notice, RsvpButtons, Section, Shell, SrOnly, Surface, useConfirm, useToast, WhoSees, type RsvpStatus,
} from "../../../lib/ui";
import { AvailabilityControl, Carpools, Helpers } from "./extras";
import { Attendance, TrainingPlans } from "./training";
import { ConflictWarning, useVenues, venueConflictOf, type VenueWarning } from "../../../lib/Venue";
import { audienceBody, audienceOf, NOMINATED, useSubgroups } from "../../../lib/Subgroups";
import { Nominations } from "./nominations";
import { Games } from "./games";
import s from "./event.module.css";
import { appLocale, tx } from "../../../lib/locale";
import { POSITION_L, STATUS_L, TYPE_L } from "../../../lib/labels";
import { rsvpKey, useRsvpQueue } from "../../../lib/rsvp-queue";
import { homePath } from "../../../lib/shell/nav";
import { dayKey, spanOf, withEnd, withStart, type Span } from "../../../lib/views";

interface Ev { id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; venueId: string | null; venueName: string | null; note: string | null; status: string; canEdit: boolean; canViewHelpers?: boolean; access?: "team" | "group_task"; subgroupId: string | null; subgroupName: string | null; nominatedOnly: boolean; remindedAt?: string | null; remindCooldownHours?: number }
type Player = { playerId: string; firstName: string; lastName?: string; status: string; unavailableUntil?: string | null; position?: string | null };
interface Rsvps { counts: Record<string, number>; players: Player[] }

const ORDER_TALLY = ["yes", "maybe", "no", "open"] as const;
const ORDER_GROUPS = ["open", "yes", "maybe", "no"] as const;

export default function EventPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("termin");
  const tt = useTranslations("termine");
  const ta = useTranslations("allgemein");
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
  const [span, setSpan] = useState<Span>({ start: "", end: "", minutes: null });
  const [conflict, setConflict] = useState<VenueWarning | null>(null);
  // Stand beim Öffnen des Formulars: gespeichert wird nur, was sich dagegen geändert hat (ISSUE-003).
  const [base, setBase] = useState<Ev | null>(null);
  // Fehler dort zeigen, wo getippt wurde: oben auf der Seite wäre er am Handy außerhalb des Bildschirms (ISSUE-004).
  const [formError, setFormError] = useState("");
  const [failed, setFailed] = useState<{ at: string; text: string } | null>(null);
  const { list: venues } = useVenues();
  // M14: „Für wen“ im Änderungsformular (nur Trainerstab): ganzes Team, nur Nominierte oder eine Teilgruppe.
  const [audience, setAudience] = useState("");
  const { list: subgroups } = useSubgroups(ev?.canEdit ? ev.teamId : null);
  const [nomKey, setNomKey] = useState(0);
  const load = useCallback(async () => {
    // Nur die Termin-Abfrage selbst bedeutet bei 400/404 "nicht gefunden" (ungültige ID); andere Fehler zeigen ihren echten Text.
    let evRes: Ev;
    try { evRes = await api<Ev>(`/events/${id}`); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? t("nichtGefunden") : e.message); return; }
    // M12: über einen Gruppendienst sichtbar: keine Zusagen und Fahrten, nur die Dienste der eigenen Gruppe.
    if (evRes.access === "group_task") { setEv(evRes); setRs({ counts: {}, players: [] }); return; }
    try { setEv(evRes); setRs(await api<Rsvps>(`/events/${id}/rsvps`)); }
    catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  // Ohne Netz gegebene Antworten (hier oder auf „Termine“) warten und werden gesendet, sobald Netz da ist; danach den Stand neu holen.
  const { queued, drop, keep } = useRsvpQueue(me, (sent, rejected) => {
    if (rejected) setError(tt("nichtUebernommen", { grund: rejected }));
    for (const res of sent) {
      if (res.superseded) toast.show(tt("neuereAntwort"), undefined, `rsvp:${rsvpKey(res.eventId, res.playerId)}`);
      // Sofort zeigen: Sonst stünde bis zum Laden (oder wenn es scheitert) wieder die alte Antwort da.
      setRs((cur) => cur && { ...cur, players: cur.players.map((p) => (p.playerId === res.playerId ? { ...p, status: res.status } : p)) });
    }
    load();
  }, id);

  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); await load(); return true; } catch (e: any) { setError(e.message); return false; } };

  /** Antwort für ein Kind (eigenes oder als Trainer): sofort speichern, Rückgängig in der Meldung. */
  async function answer(p: Player, status: RsvpStatus) {
    const prev = p.status;
    const path = `/events/${id}/rsvp?player=${p.playerId}`;
    const key = `rsvp:${rsvpKey(id, p.playerId)}`;
    const since = Date.now();
    setError(""); setFailed(null);
    await drop(id, p.playerId);
    try {
      await api(path, { method: "PUT", body: { status } });
    } catch (e: any) {
      // Ohne Netz: in die Warteschlange, die Zeile zeigt „wird gesendet“. Sonst gilt die Antwort als nicht gegeben und die Meldung sagt es.
      if (await keep(e, id, p.playerId, status, since)) toast.show(tt("ohneNetz"), undefined, key);
      else setFailed({ at: p.playerId, text: e.message });
      return;
    }
    await load();
    toast.show(tt("gespeichert", { name: p.firstName, status }), async () => {
      await (prev === "open" ? api(path, { method: "DELETE" }) : api(path, { method: "PUT", body: { status: prev } }));
      await load();
    }, key);
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const start = localToUtc(String(f.get("start")), tz);
    const end = localToUtc(String(f.get("end")), tz);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { setFormError(t("zeitFehlt")); return; }
    if (end <= start) { setFormError(t("endeVorBeginn")); return; }
    setError(""); setFormError("");
    if (!base) return;
    // Nur Geändertes senden: sonst setzt ein alter Stand zurück, was jemand anderes inzwischen gespeichert hat.
    // Beginn und Ende gehören zusammen, ebenso Halle und Ort (sonst stünde der Text der einen Halle an der anderen).
    const location = place.trim() || base.venueName || base.location;
    const note = String(f.get("note")) || null;
    const body: Record<string, unknown> = {};
    if (start.getTime() !== new Date(base.startsAt).getTime() || end.getTime() !== new Date(base.endsAt).getTime()) Object.assign(body, { startsAt: start.toISOString(), endsAt: end.toISOString() });
    if ((venueId || null) !== base.venueId || location !== base.location) Object.assign(body, { venueId: venueId || null, location });
    if (note !== (base.note || null)) body.note = note;
    if (audience !== audienceOf(base)) Object.assign(body, audienceBody(audience));
    try {
      if (Object.keys(body).length) await api(`/events/${id}`, { method: "PATCH", body: { ...body, allowConflict: conflict !== null } });
      setEditing(false); setConflict(null);
      await load(); setNomKey((k) => k + 1);
    } catch (err) {
      const c = venueConflictOf(err);
      if (c) setConflict(c); else setFormError(err instanceof Error ? err.message : ta("fehler"));
    }
  }

  async function saveIcs() {
    setError("");
    try { await download(`/events/${id}/ics`, `termin-${dayKey(ev!.startsAt, tz)}.ics`); } catch (e: any) { setError(e.message); }
  }

  function startEdit() {
    if (ev) setSpan(spanOf(utcToLocal(new Date(ev.startsAt), tz), utcToLocal(new Date(ev.endsAt), tz)));
    setVenueId(ev?.venueId ?? ""); setPlace(ev?.location ?? ""); setAudience(ev ? audienceOf(ev) : ""); setConflict(null); setFormError(""); setBase(ev); setEditing(true);
  }

  async function cancel() {
    const ok = await confirm({
      title: t("absagenFrage"), danger: true, confirm: t("absagen"),
      message: t("absagenText"),
    });
    if (ok) await act(() => api(`/events/${id}/cancel`, { method: "POST", body: {} }));
  }

  /** „Familien erinnern“: die Erinnerung „Zusage fehlt“ von Hand, an alle Familien ohne Antwort (Server sperrt 12 Stunden). */
  async function remind(count: number) {
    const ok = await confirm({
      title: t("erinnernFrage"), confirm: t("erinnern"),
      message: t("erinnernText", { count }),
    });
    if (!ok) return;
    setError(""); setFailed(null);
    try {
      const r = await api<{ families: number; remindedAt: string }>(`/events/${id}/remind`, { method: "POST", body: {} });
      toast.show(t("erinnert", { count: r.families }));
      setEv((cur) => (cur ? { ...cur, remindedAt: r.remindedAt } : cur));
    } catch (e: any) { setFailed({ at: "remind", text: e.message }); }
  }

  if (error && !ev) return <Shell title={t("titel")}><Notice tone="error">{error}</Notice><p><a href="/me">{t("zuTerminen")}</a></p></Shell>;
  // Ohne Zusagen bliebe die Seite sonst für immer bei der Ladeanzeige.
  if (error && !rs) return <Shell title={t("titel")}><LoadError onRetry={() => { setError(""); void load(); }}>{error}</LoadError></Shell>;
  if (!ev || !rs) return <Shell title={t("titel")}><Loading lines={5} /></Shell>;
  const cancelled = ev.status === "cancelled";
  const named = rs.players.some((p) => p.lastName !== undefined);
  const kids = rs.players.filter((p) => me?.children.includes(p.playerId));
  const total = rs.players.length || 1;
  const waiting = (p: Player) => queued.get(rsvpKey(id, p.playerId));
  const failure = (at: string) => failed?.at === at && <div className={s.failed}><Notice tone="error">{failed.text}</Notice></div>;
  const pending = (p: Player) => <>
    {waiting(p) && <p className={s.pending} role="status"><Clock size={14} aria-hidden />{tt("wirdGesendet")}</p>}
    {failure(p.playerId)}
  </>;
  return (
    <Shell title={`${TYPE_L[ev.type]} ${ev.teamName}`} back={{ href: homePath(me), label: homePath(me) === "/start" ? t("zurueckHeute") : t("zurueckTermine") }}>
      {error && <Notice tone="error">{error}</Notice>}
      {cancelled && <Notice tone="error">{t("faelltAus")}</Notice>}
      <dl className={s.facts}>
        <div><dt>{t("wann")}</dt><dd className={cancelled ? s.struck : undefined}>{dateLabel(ev.startsAt, tz)}, {timeRange(ev.startsAt, ev.endsAt, tz)}</dd></div>
        {/* Usability-Review U8: Ort öffnet die Kartensuche (freie Karte, kein Konto nötig); kein Anbietername in der Oberfläche. */}
        <div><dt>{t("wo")}</dt><dd className={cancelled ? s.struck : undefined}>{cancelled ? ev.location
          : <a href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(ev.location)}`} target="_blank" rel="noopener noreferrer" className={s.place}><MapPin size={16} aria-hidden />{ev.location}<SrOnly>{t("karteOeffnen")}</SrOnly></a>}</dd></div>
        {ev.subgroupName && <div><dt>{t("fuer")}</dt><dd>{t("teilgruppe", { name: ev.subgroupName })}</dd></div>}
        {ev.nominatedOnly && <div><dt>{t("fuer")}</dt><dd>{t("nurNominierte")}</dd></div>}
        {ev.note && <div><dt>{t("hinweis")}</dt><dd>{ev.note}</dd></div>}
      </dl>
      {/* Über download() statt Link: Nur so geht der gewählte Verein mit (Konten mit mehreren Vereinen bekämen sonst 400). */}
      {!cancelled && <p className={s.ics}><button type="button" onClick={saveIcs}><CalendarPlus size={18} aria-hidden />{t("inKalender")}</button></p>}
      {ev.canEdit && !cancelled && !editing && (
        <Actions>
          <Button onPress={startEdit}><Pencil size={18} aria-hidden />{t("aendern")}</Button>
          <Button variant="danger" onPress={cancel}><Ban size={18} aria-hidden />{t("absagenKnopf")}</Button>
        </Actions>
      )}
      {editing && (
        <Surface as="form" onSubmit={save} aria-label={t("aendern")} className={s.form} onChange={() => setConflict(null)}>
          <Field label={t("beginn")} name="start" type="datetime-local" required value={span.start} onChange={(e) => { const v = e.target.value; setSpan((x) => withStart(x, v)); }} />
          <Field label={t("ende")} name="end" type="datetime-local" required value={span.end} onChange={(e) => { const v = e.target.value; setSpan((x) => withEnd(x, v)); }} />
          {venues && (venues.venues.length > 0 || ev.venueId) && (
            <SelectField label={t("halle")} name="venue" value={venueId} onChange={(e) => {
              const v = venues.venues.find((x) => x.id === e.target.value);
              setVenueId(e.target.value);
              if (v) setPlace(v.name);
            }}>
              <option value="">{t("keineHalle")}</option>
              {ev.venueId && !venues.venues.some((v) => v.id === ev.venueId) && <option value={ev.venueId}>{t("archiviert", { name: ev.venueName ?? "" })}</option>}
              {venues.venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </SelectField>
          )}
          <Field label={t("ort")} name="location" required value={place} onChange={(e) => setPlace(e.target.value)} />
          <SelectField label={t("fuerWen")} name="subgroup" value={audience} onChange={(e) => setAudience(e.target.value)}
            hint={audience === NOMINATED ? t("nurNominierteHinweis") : audience ? t("fuerWenHinweis") : undefined}>
            <option value="">{t("ganzesTeam")}</option>
            <option value={NOMINATED}>{t("nurNominierte")}</option>
            {subgroups?.subgroups.map((g) => <option key={g.id} value={g.id}>{t("teilgruppe", { name: g.name })}</option>)}
          </SelectField>
          <Field label={t("hinweis")} name="note" defaultValue={ev.note ?? ""} hint={t("hinweisHinweis")} />
          {conflict && <ConflictWarning data={conflict} tz={tz} action={t("trotzdem")} />}
          {formError && <Notice tone="error">{formError}</Notice>}
          <Actions><Button variant="primary" type="submit">{conflict ? t("trotzdem") : ta("speichern")}</Button><Button type="button" onPress={() => { setEditing(false); setConflict(null); }}>{ta("abbrechen")}</Button></Actions>
        </Surface>
      )}

      {ev.access === "group_task" && (
        <>
          <Notice tone="info">{t("gruppenDienst")}</Notice>
          <Helpers eventId={ev.id} kids={[]} cancelled={cancelled} />
        </>
      )}
      {ev.access !== "group_task" && <>
      {!cancelled && kids.length > 0 && (
        <Section title={kids.length > 1 ? t("eureAntworten") : t("deineAntwort")}>
          <Surface>
            {kids.map((p) => (
              <div key={p.playerId} className={s.answer}>
                <p className={s.answerName}>{t("fuerName", { name: p.firstName })}</p>
                <RsvpButtons label={tt("zusageFuer", { name: p.firstName })} status={waiting(p) ?? p.status} onAnswer={(st) => answer(p, st)} />
                {pending(p)}
                {!named && <div className={s.answerMore}><AvailabilityControl playerId={p.playerId} name={p.firstName} until={p.unavailableUntil ?? null} onChange={load} /></div>}
              </div>
            ))}
          </Surface>
        </Section>
      )}

      <Section title={t("zusagen")}>
        {/* Designkonzept 18.12.: vier Zahlen in der Nummernstufe, darunter (nur Trainerstab) die Namen nach Antwort gruppiert, „Offen“ zuerst. */}
        <dl className={s.tally} aria-label={t("zusagenZahlen")}>
          {ORDER_TALLY.map((k) => (
            <div key={k} data-status={k}><dt>{t(`tally.${k}`)}</dt><dd>{rs.counts[k] ?? 0}</dd></div>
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
              <h3 className={s.groupTitle}><span className={s.groupCount}>{group.length}</span> {t(`gruppe.${k}`)}</h3>
              {/* Usability-Review U6: Erinnern direkt bei der Zahl „Offen“, nicht erst unter einer langen Liste. */}
              {k === "open" && ev.canEdit && !cancelled && new Date(ev.startsAt) > new Date() && group.some((p) => !p.unavailableUntil) && (
                <div className={s.remind}>
                  {ev.remindedAt
                    ? <p className={s.reminded}><BellRing size={16} aria-hidden /> {remindedText(ev.remindedAt, ev.remindCooldownHours ?? 12, tz)}</p>
                    : <Button onPress={() => remind(group.filter((p) => !p.unavailableUntil).length)}><BellRing size={18} aria-hidden /> {t("familienErinnern")}</Button>}
                  {failure("remind")}
                </div>
              )}
              <ul className={s.players}>
                {group.map((p) => {
                  const editable = ev.canEdit && !cancelled;
                  const expanded = open === p.playerId;
                  return (
                    <li key={p.playerId} className={s.player}>
                      <div className={s.playerMain}>
                        <span className={s.playerName}>{p.firstName} {p.lastName}{p.position && <span className={s.position}>{`, ${POSITION_L[p.position as keyof typeof POSITION_L]}`}</span>}<SrOnly>: {STATUS_L[p.status]}</SrOnly></span>
                        {editable && (
                          <button type="button" className={s.edit} aria-expanded={expanded} aria-label={t("bearbeiten", { name: p.firstName })}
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
                          <RsvpButtons label={tt("zusageFuer", { name: p.firstName })} status={waiting(p) ?? p.status} onAnswer={(st) => answer(p, st)} />
                        </div>
                      )}
                      {/* Auch zugeklappt: Die Gruppe zeigt noch den Stand des Servers. */}
                      {pending(p)}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        <WhoSees>{named ? t("werSiehtNamen") : t("werSiehtOhne")}</WhoSees>
      </Section>

      {ev.canEdit && <Nominations key={nomKey} eventId={ev.id} nominatedOnly={ev.nominatedOnly} match={ev.type !== "training" && new Date(ev.startsAt) > new Date()} cancelled={cancelled} onChange={load} />}
      {/* M15: Spiele und Aufstellung (Modul „Spiele und Statistik“). */}
      <Games eventId={ev.id} teamId={ev.teamId} eventType={ev.type} cancelled={cancelled} tz={tz} startsAt={ev.startsAt} endsAt={ev.endsAt} />
      <TrainingPlans eventId={ev.id} teamId={ev.teamId} cancelled={cancelled} />
      {/* Nur mit Sicht auf die Anwesenheit oder dem Recht, sie zu bestätigen: sonst fragt die Seite gar nicht erst (403 im Browser). */}
      {me?.teams.some((t) => t.id === ev.teamId && (t.canViewAttendance || t.canRecordAttendance)) && <Attendance eventId={ev.id} />}
      {ev.canViewHelpers !== false && <Helpers eventId={ev.id} kids={kids} cancelled={cancelled} />}
      {me?.modules.includes("carpools") && <Carpools eventId={ev.id} kids={kids} tz={tz} canStaff={ev.canEdit} cancelled={cancelled} />}
      </>}
    </Shell>
  );
}

/** „Erinnert heute um 16:20 Uhr, wieder ab 04:20 Uhr“: statt eines Knopfs, der während der Sperre nur eine Fehlermeldung brächte. */
function remindedText(at: string, hours: number, tz: string) {
  const tr = tx();
  const t = (d: Date) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
  const day = (d: Date) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const when = (d: Date) => {
    const today = day(new Date()), tomorrow = day(new Date(Date.now() + 86_400_000));
    return tr("termin.wannErinnert", { day: day(d) === today ? "today" : day(d) === tomorrow ? "tomorrow" : "other", date: dateLabel(d.toISOString(), tz), time: t(d) });
  };
  const sent = new Date(at);
  return tr("termin.erinnertAm", { sent: when(sent), next: when(new Date(sent.getTime() + hours * 3_600_000)) });
}
