"use client";
import { useSubgroups } from "../../../../lib/Subgroups";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { DURATION_MAX, EXERCISE_TITLE_MAX, PLAN_ITEMS_MAX } from "@openhockey/shared";
import { api, fmt, useMe } from "../../../../lib/api";
import { ExerciseImage } from "../../../../lib/ExerciseImage";
import { Actions, Button, Field, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../../../lib/ui";
import { getParam } from "../../../../lib/views";
import t from "../../training.module.css";
import { TYPE_L } from "../../../../lib/labels";

interface Plan {
  id: string; teamId: string | null; teamName: string | null; title: string; note: string; isTemplate: boolean; visibleToPlayers: boolean; canEdit: boolean; canCopy: boolean;
  event: { id: string; type: string; startsAt: string; endsAt: string; location: string; status: string } | null;
  totalMinutes: number; forWholeTeam: boolean;
  items: { id: string; exerciseId: string | null; title: string; durationMin: number | null; note: string; description: string; hasImage: boolean }[];
  players: { id: string; name: string }[];
}
interface Draft { key: string; id?: string; exerciseId: string; title: string; duration: string; note: string }
interface Ev { id: string; type: string; startsAt: string; status: string }

let seq = 0;
const newKey = () => `n${++seq}`;

/**
 * M13 Teil B/D: Trainingsplan lesen, anlegen, ändern, kopieren und drucken. Die Lesesicht ist zugleich die Druckansicht
 * (D2: Drucken oder als PDF sichern über den Browser, keine eigene PDF-Erzeugung).
 */
export default function PlanPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "neu";
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const toast = useToast();
  const confirm = useConfirm();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState("");
  const [copyTo, setCopyTo] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isNew) return;
    try { setPlan(await api<Plan>(`/training-plans/${id}`)); setError(""); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? "Plan nicht gefunden." : e.message); }
  }, [id, isNew]);
  useEffect(() => { void load(); }, [load]);

  if (me && !me.modules.includes("training")) return <Shell title="Trainingsplan"><Notice tone="info">Das Modul Training ist im Verein ausgeschaltet.</Notice></Shell>;

  // Team aus dem Plan; bei einer Vereinsvorlage (ohne Team) das Team, aus dem man kam (für Zurück und „Für Termin übernehmen“).
  const teamId = plan?.teamId ?? getParam("team");
  const planTeams = me?.teams.filter((x) => x.canPlanTraining && !x.archived) ?? [];
  const remove = async () => {
    if (!plan || !(await confirm({ title: "Plan löschen?", message: "Der Plan und seine Punkte werden gelöscht. Die Übungen im Katalog bleiben.", danger: true, confirm: "Löschen" }))) return;
    try { await api(`/training-plans/${plan.id}`, { method: "DELETE" }); window.location.href = teamId ? `/training?team=${teamId}&ansicht=plaene` : "/training"; }
    catch (e: any) { setError(e.message); }
  };
  const copy = async (eventId: string | null) => {
    if (!plan) return;
    try {
      const r = await api<{ id: string }>(`/training-plans/${plan.id}/copy`, { method: "POST", body: eventId ? { eventId } : {} });
      toast.show(eventId ? "Plan für den Termin angelegt." : "Als Vorlage gespeichert.");
      window.location.href = `/training/plan/${r.id}`;
    } catch (e: any) { setError(e.message); }
  };

  return (
    <Shell title={isNew ? (getParam("vorlage") ? "Neue Vorlage" : "Neuer Trainingsplan") : plan?.title ?? "Trainingsplan"}>
      <div data-no-print>
        {plan?.event && !plan.canEdit
          ? <a href={`/events/${plan.event.id}`} className={t.back}><ArrowLeft size={18} aria-hidden />Zum Termin</a>
          : <a href={teamId ? `/training?team=${teamId}&ansicht=plaene` : "/training"} className={t.back}><ArrowLeft size={18} aria-hidden />Training</a>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {editing ? (
        teamId || plan ? <PlanForm initial={plan} teamId={plan ? plan.teamId : teamId!} tz={tz} onCancel={() => (isNew ? window.history.back() : setEditing(false))}
          onSaved={async (newId) => { if (isNew) { window.location.href = `/training/plan/${newId}`; return; } setEditing(false); await load(); }} />
          : <Notice tone="error">Kein Team gewählt.</Notice>
      ) : !plan ? (!error && <Loading lines={5} />) : (
        <>
          <p className={t.meta}>
            {[plan.teamName ?? "Vorlage für alle Teams im Verein",
              plan.isTemplate ? (plan.teamName ? "Vorlage" : null) : plan.event ? `${TYPE_L[plan.event.type] ?? "Termin"} ${fmt(plan.event.startsAt, tz)}, ${plan.event.location}` : "ohne Termin",
              plan.totalMinutes ? `${plan.totalMinutes} Min.` : null,
              plan.canCopy && plan.teamId ? (plan.forWholeTeam ? "ganzes Team" : `für ${plan.players.map((p) => p.name).join(", ")}`) : null,
            ].filter(Boolean).join("; ")}
            {plan.event?.status === "cancelled" && <> <StatusPill tone="error">Fällt aus</StatusPill></>}
          </p>
          {plan.note && <Surface><p className={t.body}>{plan.note}</p></Surface>}
          <Section title="Ablauf">
            {plan.items.length === 0 ? <p className={t.hint}>Noch keine Punkte.</p> : (
              <ol className={t.steps}>
                {plan.items.map((i, n) => (
                  <li key={i.id} className={t.step}>
                    <div className={t.stepHead}><span>{n + 1}. {i.title}</span>{i.durationMin ? <span className={t.stepTime}>{i.durationMin} Min.</span> : null}</div>
                    {i.description && <p className={t.stepText}>{i.description}</p>}
                    {i.note && <p className={t.stepNote}>Hinweis: {i.note}</p>}
                    {i.hasImage && i.exerciseId && <ExerciseImage exerciseId={i.exerciseId} alt={`Skizze zu ${i.title}`} />}
                  </li>
                ))}
              </ol>
            )}
          </Section>
          <div data-no-print>
            <Actions>
              <Button onPress={() => window.print()}><Printer size={18} aria-hidden />Drucken oder als PDF sichern</Button>
              {plan.canEdit && <Button onPress={() => setEditing(true)}><Pencil size={18} aria-hidden />Ändern</Button>}
              {plan.canCopy && planTeams.length > 0 && <Button onPress={() => setCopyTo(copyTo === null ? "" : null)} aria-expanded={copyTo !== null}><Copy size={18} aria-hidden />Für Termin übernehmen</Button>}
              {plan.canCopy && !plan.isTemplate && <Button onPress={() => copy(null)}><Copy size={18} aria-hidden />Als Vorlage sichern</Button>}
              {plan.canEdit && <Button variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />Löschen</Button>}
            </Actions>
            {plan.canCopy && copyTo !== null && <CopyToEvent teams={plan.teamId ? planTeams.filter((x) => x.id === plan.teamId) : planTeams} initialTeam={teamId} tz={tz} onPick={copy} />}
            <WhoSees>{!plan.teamId ? "Vereinsvorlagen sieht der Trainerstab aller Teams; ändern darf, wer sie angelegt hat, oder ein Admin. Beim Übernehmen entsteht eine Kopie im Team des Termins." : plan.visibleToPlayers ? "Für Spieler sichtbar: am Termin sehen ihn Spieler und Eltern, für die er gilt, ohne die Liste der anderen." : "Diesen Plan sieht nur der Trainerstab des Teams."}</WhoSees>
          </div>
        </>
      )}
    </Shell>
  );
}

/** Kommende und kürzlich vergangene Termine des Teams (ohne abgesagte), für Auswahl „Termin“. */
function useTeamEvents(teamId: string) {
  const [events, setEvents] = useState<Ev[] | null>(null);
  useEffect(() => {
    if (!teamId) { setEvents([]); return; }
    api<Ev[]>(`/teams/${teamId}/events`).then((all) => {
      const since = Date.now() - 14 * 24 * 3600 * 1000;
      setEvents(all.filter((e) => e.status !== "cancelled" && new Date(e.startsAt).getTime() >= since).slice(0, 40));
    }).catch(() => setEvents([]));
  }, [teamId]);
  return events;
}

function CopyToEvent({ teams, initialTeam, tz, onPick }: { teams: { id: string; name: string }[]; initialTeam: string | null; tz: string; onPick: (eventId: string) => void }) {
  const [teamId, setTeamId] = useState(teams.find((x) => x.id === initialTeam)?.id ?? teams[0]?.id ?? "");
  return (
    <Surface className={t.form}>
      {teams.length > 1 && (
        <SelectField label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
          {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </SelectField>
      )}
      {teamId && <CopyEventPick key={teamId} teamId={teamId} tz={tz} onPick={onPick} />}
    </Surface>
  );
}

function CopyEventPick({ teamId, tz, onPick }: { teamId: string; tz: string; onPick: (eventId: string) => void }) {
  const events = useTeamEvents(teamId);
  const [ev, setEv] = useState("");
  if (!events) return <Loading lines={1} />;
  if (events.length === 0) return <p className={t.hint}>Keine kommenden Termine im Team.</p>;
  return (
    <>
      <SelectField label="Termin" value={ev} onChange={(e) => setEv(e.target.value)}>
        <option value="">Bitte wählen</option>
        {events.map((e) => <option key={e.id} value={e.id}>{TYPE_L[e.type] ?? e.type} {fmt(e.startsAt, tz)}</option>)}
      </SelectField>
      <Actions><Button variant="primary" isDisabled={!ev} onPress={() => onPick(ev)}>Übernehmen</Button></Actions>
      <p className={t.hint}>Die Kopie gilt für das ganze Team; die Auswahl einzelner Spieler wird nicht übernommen.</p>
    </>
  );
}

function PlanForm({ initial, teamId: givenTeam, tz, onCancel, onSaved }: { initial: Plan | null; teamId: string | null; tz: string; onCancel: () => void; onSaved: (id: string) => void }) {
  // Vereinsvorlage: ohne Team. Beim Anlegen wählbar, danach fest (das Team eines Plans lässt sich nicht ändern).
  const fromTeam = givenTeam ?? getParam("team");
  const [club, setClub] = useState(initial ? initial.teamId === null : false);
  const teamId = initial ? initial.teamId : club ? null : fromTeam;
  const events = useTeamEvents(fromTeam ?? "");
  const [roster, setRoster] = useState<{ id: string; name: string; position: string | null }[] | null>(null);
  // M14: Teilgruppen des Teams füllen die Spielerliste mit einem Tipp.
  const { list: subgroups } = useSubgroups(club ? null : fromTeam);
  const [catalog, setCatalog] = useState<{ id: string; title: string; durationMin: number | null }[]>([]);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [isTemplate, setIsTemplate] = useState(initial ? initial.isTemplate : !!getParam("vorlage"));
  const [eventId, setEventId] = useState(initial?.event?.id ?? getParam("event") ?? "");
  const [visible, setVisible] = useState(initial?.visibleToPlayers ?? false);
  const [subset, setSubset] = useState(initial ? !initial.forWholeTeam : false);
  const [players, setPlayers] = useState<string[]>(initial?.players.map((p) => p.id) ?? []);
  const [items, setItems] = useState<Draft[]>(initial?.items.map((i) => ({ key: newKey(), id: i.id, exerciseId: i.exerciseId ?? "", title: i.title, duration: i.durationMin ? String(i.durationMin) : "", note: i.note })) ?? []);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (fromTeam) api<{ players: { id: string; name: string; position: string | null }[] }>(`/teams/${fromTeam}/training-plans`).then((r) => setRoster(r.players)).catch((e) => setError(e.message));
    api<{ items: { id: string; title: string; durationMin: number | null }[] }>("/exercises").then((r) => setCatalog(r.items)).catch(() => setCatalog([]));
  }, [fromTeam]);

  // Der gewählte Termin fehlt in der Liste (z. B. älter als 14 Tage): trotzdem als Option zeigen, damit er beim Speichern bleibt.
  const eventOptions = events && initial?.event && !events.some((e) => e.id === initial.event!.id) ? [initial.event, ...events] : events ?? [];
  const total = items.reduce((n, i) => n + (Number(i.duration) || 0), 0);
  const patch = (key: string, p: Partial<Draft>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...p } : i)));
  const move = (idx: number, by: number) => setItems((cur) => {
    const next = [...cur];
    const [x] = next.splice(idx, 1);
    next.splice(idx + by, 0, x!);
    return next;
  });
  const pickExercise = (key: string, exId: string) => {
    const ex = catalog.find((c) => c.id === exId);
    setItems((cur) => cur.map((i) => (i.key !== key ? i : { ...i, exerciseId: exId, title: ex ? ex.title : i.title, duration: i.duration || (ex?.durationMin ? String(ex.durationMin) : "") })));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!club && subset && players.length === 0) { setError("Bitte mindestens einen Spieler wählen oder „Ganzes Team“."); return; }
    const body = {
      teamId, title: title.trim(), note: note.trim(), isTemplate: isTemplate || club, eventId: isTemplate || club || !eventId ? null : eventId,
      playerIds: subset && !club ? players : [], visibleToPlayers: club ? false : visible,
      items: items.map((i) => ({ ...(i.id ? { id: i.id } : {}), exerciseId: i.exerciseId || null, title: i.title.trim(), durationMin: i.duration ? Number(i.duration) : null, note: i.note.trim() })),
    };
    setSaving(true); setError("");
    try {
      if (initial) { await api(`/training-plans/${initial.id}`, { method: "PUT", body }); onSaved(initial.id); }
      else { const r = await api<{ id: string }>("/training-plans", { method: "POST", body }); onSaved(r.id); }
    } catch (err: any) { setError(err.message); }
    setSaving(false);
  };

  return (
    <Surface as="form" className={t.form} onSubmit={submit} aria-label={initial ? "Plan ändern" : "Neuer Plan"}>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="Titel" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} hint="Zum Beispiel „Passspiel unter Druck“." />
      {!initial?.event && <Toggle label="Vorlage" hint="Ohne Termin, zum Wiederverwenden für spätere Trainings." checked={isTemplate || club} onChange={(v) => { setIsTemplate(v); if (!v) setClub(false); }} />}
      {!initial && (isTemplate || club) && <Toggle label="Für alle Teams im Verein" hint="Sehen und kopieren kann der Trainerstab aller Teams; ändern nur du oder ein Admin." checked={club} onChange={setClub} />}
      {!isTemplate && !club && (
        <SelectField label="Termin (optional)" value={eventId} onChange={(e) => setEventId(e.target.value)}>
          <option value="">Noch keinem Termin zugeordnet</option>
          {eventOptions.map((e) => <option key={e.id} value={e.id}>{TYPE_L[e.type] ?? e.type} {fmt(e.startsAt, tz)}</option>)}
        </SelectField>
      )}
      <div className={t.field}>
        <label htmlFor="plan-note" className={t.label}>Notiz (optional)</label>
        <textarea id="plan-note" className={t.text} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      </div>

      {!club && <fieldset className={t.fieldset}>
        <legend className={t.legend}>Für wen</legend>
        <Toggle label="Nur für einzelne Spieler" hint="Zum Beispiel Torhüter oder eine Kleingruppe. Aus = ganzes Team." checked={subset} onChange={setSubset} />
        {subset && roster && subgroups && subgroups.subgroups.some((g) => g.members?.length) && (
          <Actions>
            {subgroups.subgroups.filter((g) => g.members?.length).map((g) => (
              <Button key={g.id} variant="plain" onPress={() => setPlayers(g.members!.map((m) => m.playerId).filter((id) => roster.some((r) => r.id === id)))}>Teilgruppe {g.name} übernehmen</Button>
            ))}
          </Actions>
        )}
        {subset && (!roster ? <Loading lines={2} /> : roster.length === 0 ? <p className={t.hint}>Noch keine Spieler im Team.</p> : (
          <ul className={t.checkList}>
            {roster.map((p) => (
              <li key={p.id}>
                <label className={t.check}>
                  <input type="checkbox" checked={players.includes(p.id)} onChange={(e) => setPlayers((cur) => (e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id)))} />
                  {p.name}{p.position && <span className={t.checkSub}>{p.position}</span>}
                </label>
              </li>
            ))}
          </ul>
        ))}
      </fieldset>}
      {!club && <Toggle label="Für Spieler sichtbar" hint="Am Termin sehen dann Spieler und Eltern den Plan, für die er gilt, mit Ablauf und Notizen; die Liste der anderen Spieler sehen sie nicht." checked={visible} onChange={setVisible} />}

      <fieldset className={t.fieldset}>
        <legend className={t.legend}>Ablauf{total ? ` (${total} Min.)` : ""}</legend>
        {items.length > 0 && (
          <ol className={t.items}>
            {items.map((i, n) => (
              <li key={i.key} className={t.item}>
                <div className={t.itemHead}>
                  <span className={t.itemNo}>Punkt {n + 1}</span>
                  <Button variant="plain" aria-label={`Punkt ${n + 1} nach oben`} isDisabled={n === 0} onPress={() => move(n, -1)}><ArrowUp size={18} aria-hidden /></Button>
                  <Button variant="plain" aria-label={`Punkt ${n + 1} nach unten`} isDisabled={n === items.length - 1} onPress={() => move(n, 1)}><ArrowDown size={18} aria-hidden /></Button>
                  <Button variant="plain" className={t.delete} aria-label={`Punkt ${n + 1} entfernen`} onPress={() => setItems((cur) => cur.filter((x) => x.key !== i.key))}><Trash2 size={18} aria-hidden /></Button>
                </div>
                <div className={t.itemGrid}>
                  <SelectField label="Übung" value={i.exerciseId} onChange={(e) => pickExercise(i.key, e.target.value)}>
                    <option value="">Freier Punkt (ohne Katalog)</option>
                    {i.exerciseId && !catalog.some((c) => c.id === i.exerciseId) && <option value={i.exerciseId}>{i.title}</option>}
                    {catalog.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </SelectField>
                  <Field label="Titel" value={i.title} onChange={(e) => patch(i.key, { title: e.target.value })} required={!i.exerciseId} maxLength={EXERCISE_TITLE_MAX} />
                  <Field label="Minuten" type="number" inputMode="numeric" min={1} max={DURATION_MAX} value={i.duration} onChange={(e) => patch(i.key, { duration: e.target.value })} />
                </div>
                <Field label="Hinweis (optional)" value={i.note} onChange={(e) => patch(i.key, { note: e.target.value })} maxLength={500} />
              </li>
            ))}
          </ol>
        )}
        {items.length < PLAN_ITEMS_MAX && (
          <Button onPress={() => setItems((cur) => [...cur, { key: newKey(), exerciseId: "", title: "", duration: "", note: "" }])}><Plus size={18} aria-hidden />Punkt hinzufügen</Button>
        )}
      </fieldset>

      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving || !title.trim()}>Speichern</Button>
        <Button onPress={onCancel}>Abbrechen</Button>
      </Actions>
    </Surface>
  );
}
