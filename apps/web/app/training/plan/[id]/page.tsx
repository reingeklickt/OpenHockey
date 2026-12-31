"use client";
import { useTranslations } from "next-intl";
import { useSubgroups } from "../../../../lib/Subgroups";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { DURATION_MAX, EXERCISE_TITLE_MAX, PLAN_ITEMS_MAX } from "@openhockey/shared";
import { api, fmt, useMe } from "../../../../lib/api";
import { ExerciseImage } from "../../../../lib/ExerciseImage";
import { Actions, Button, Field, LoadError, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../../../lib/ui";
import { useExercises } from "../../../../lib/exercises";
import { newUuid } from "../../../../lib/uuid";
import { getParam } from "../../../../lib/views";
import t from "../../training.module.css";
import { TYPE_L } from "../../../../lib/labels";
import { tx } from "../../../../lib/locale";

interface Plan {
  id: string; teamId: string | null; teamName: string | null; title: string; note: string; isTemplate: boolean; visibleToPlayers: boolean; canEdit: boolean; canCopy: boolean;
  event: { id: string; type: string; startsAt: string; endsAt: string; location: string; status: string } | null;
  totalMinutes: number; forWholeTeam: boolean;
  items: { id: string; exerciseId: string | null; title: string; durationMin: number | null; note: string; description: string; hasImage: boolean; exerciseDurationMin: number | null }[];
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
  const tr = useTranslations("training.plan");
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
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? tr("planNichtGefunden") : e.message); }
  }, [id, isNew]);
  useEffect(() => { void load(); }, [load]);

  // Team, Termin und „Vorlage“ stehen nur in der Adresse, die der Server nicht kennt: neu erst im Browser aufbauen.
  const [ready, setReady] = useState(!isNew);
  useEffect(() => setReady(true), []);
  if (!ready) return <Shell title={tr("trainingsplan")} back={{ href: "/training", label: tr("training") }}><Loading lines={5} /></Shell>;

  if (me && !me.modules.includes("training")) return <Shell title={tr("trainingsplan")}><Notice tone="info">{tr("dasModulTrainingIst")}</Notice></Shell>;

  // Team aus dem Plan; bei einer Vereinsvorlage (ohne Team) das Team, aus dem man kam (für Zurück und „Für Termin übernehmen“).
  const teamId = plan?.teamId ?? getParam("team");
  const planTeams = me?.teams.filter((x) => x.canPlanTraining && !x.archived) ?? [];
  const remove = async () => {
    if (!plan || !(await confirm({ title: tr("planLoeschen"), message: tr("derPlanUndSeine"), danger: true, confirm: tr("loeschen") }))) return;
    try { await api(`/training-plans/${plan.id}`, { method: "DELETE" }); window.location.href = teamId ? `/training?team=${teamId}&ansicht=plaene` : "/training"; }
    catch (e: any) { setError(e.message); }
  };
  const copy = async (eventId: string | null) => {
    if (!plan) return;
    try {
      const r = await api<{ id: string }>(`/training-plans/${plan.id}/copy`, { method: "POST", body: eventId ? { eventId } : {} });
      toast.show(eventId ? tr("planFuerDenTermin") : tr("alsVorlageGespeichert"));
      window.location.href = `/training/plan/${r.id}`;
    } catch (e: any) { setError(e.message); }
  };

  return (
    <Shell title={isNew ? (getParam("vorlage") ? tr("neueVorlage") : tr("neuerTrainingsplan")) : plan?.title ?? tr("trainingsplan")}
      back={plan?.event && !plan.canEdit ? { href: `/events/${plan.event.id}`, label: tr("zumTermin") } : { href: teamId ? `/training?team=${teamId}&ansicht=plaene` : "/training", label: tr("training") }}>
      {error && <Notice tone="error">{error}</Notice>}
      {editing ? (
        teamId || plan ? <PlanForm initial={plan} teamId={plan ? plan.teamId : teamId!} tz={tz} onCancel={() => (isNew ? window.history.back() : setEditing(false))}
          onSaved={async (newId) => { if (isNew) { window.location.href = `/training/plan/${newId}`; return; } setEditing(false); await load(); }} />
          : <Notice tone="error">{tr("keinTeamGewaehlt")}</Notice>
      ) : !plan ? (!error && <Loading lines={5} />) : (
        <>
          <p className={t.meta}>
            {[plan.teamName ?? tr("vorlageFuerAlleTeams"),
              plan.isTemplate ? (plan.teamName ? tx()("training.plan.vorlage") : null) : plan.event ? `${TYPE_L[plan.event.type] ?? tx()("training.plan.termin")} ${fmt(plan.event.startsAt, tz)}, ${plan.event.location}` : tx()("training.plan.ohneTermin"),
              plan.totalMinutes ? tx()("allgemein.minuten", { n: plan.totalMinutes }) : null,
              plan.canCopy && plan.teamId ? (plan.forWholeTeam ? tx()("allgemein.ganzesTeam") : tx()("allgemein.fuerNamen", { names: plan.players.map((p) => p.name).join(", ") })) : null,
            ].filter(Boolean).join("; ")}
            {plan.event?.status === "cancelled" && <> <StatusPill tone="error">{tr("faelltAus")}</StatusPill></>}
          </p>
          {plan.note && <Surface><p className={t.body}>{plan.note}</p></Surface>}
          <Section title={tr("ablauf")}>
            {plan.items.length === 0 ? <p className={t.hint}>{tr("nochKeinePunkte")}</p> : (
              <ol className={t.steps}>
                {plan.items.map((i, n) => (
                  <li key={i.id} className={t.step}>
                    <div className={t.stepHead}><span>{n + 1}. {i.title}</span>{i.durationMin ? <span className={t.stepTime}>{tr("min", { durationMin: i.durationMin })}</span> : null}</div>
                    {i.description && <p className={t.stepText}>{i.description}</p>}
                    {i.note && <p className={t.stepNote}>{tr("hinweis", { note: i.note })}</p>}
                    {i.hasImage && i.exerciseId && <ExerciseImage exerciseId={i.exerciseId} alt={tr("skizzeZu", { title: i.title })} />}
                  </li>
                ))}
              </ol>
            )}
          </Section>
          <div data-no-print>
            <Actions>
              <Button onPress={() => window.print()}><Printer size={18} aria-hidden />{tr("druckenOderAlsPdf")}</Button>
              {plan.canEdit && <Button onPress={() => setEditing(true)}><Pencil size={18} aria-hidden />{tr("aendern")}</Button>}
              {plan.canCopy && planTeams.length > 0 && <Button onPress={() => setCopyTo(copyTo === null ? "" : null)} aria-expanded={copyTo !== null}><Copy size={18} aria-hidden />{tr("fuerTerminUebernehmen")}</Button>}
              {plan.canCopy && !plan.isTemplate && <Button onPress={() => copy(null)}><Copy size={18} aria-hidden />{tr("alsVorlageSichern")}</Button>}
              {plan.canEdit && <Button variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />{tr("loeschen")}</Button>}
            </Actions>
            {plan.canCopy && copyTo !== null && <CopyToEvent teams={plan.teamId ? planTeams.filter((x) => x.id === plan.teamId) : planTeams} initialTeam={teamId} tz={tz} onPick={copy} />}
            <WhoSees>{!plan.teamId ? tr("vereinsvorlagenSiehtDerTrainerstab") : plan.visibleToPlayers ? tr("fuerSpielerSichtbarAm") : tr("diesenPlanSiehtNur")}</WhoSees>
          </div>
        </>
      )}
    </Shell>
  );
}

/**
 * Termine des Teams für die Auswahl „Termin“: `events` = alle kommenden und die der letzten 14 Tage, ohne abgesagte (#371),
 * `all` = alle, um einen schon gewählten zu benennen. Ein Fehler ist nicht dasselbe wie „keine Termine“ (#372).
 */
function useTeamEvents(teamId: string) {
  const [all, setAll] = useState<Ev[] | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    setAll(null); setError("");
    if (!teamId) { setAll([]); return; }
    let stale = false;
    api<Ev[]>(`/teams/${teamId}/events`).then((d) => { if (!stale) setAll(d); }).catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [teamId, again]);
  const since = Date.now() - 14 * 24 * 3600 * 1000;
  return { all, events: all?.filter((e) => e.status !== "cancelled" && new Date(e.startsAt).getTime() >= since) ?? null, error, retry: () => setAgain((n) => n + 1) };
}

function CopyToEvent({ teams, initialTeam, tz, onPick }: { teams: { id: string; name: string }[]; initialTeam: string | null; tz: string; onPick: (eventId: string) => void }) {
  const tr = useTranslations("training.plan");
  const [teamId, setTeamId] = useState(teams.find((x) => x.id === initialTeam)?.id ?? teams[0]?.id ?? "");
  return (
    <Surface className={t.form}>
      {teams.length > 1 && (
        <SelectField label={tr("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
          {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </SelectField>
      )}
      {teamId && <CopyEventPick key={teamId} teamId={teamId} tz={tz} onPick={onPick} />}
    </Surface>
  );
}

function CopyEventPick({ teamId, tz, onPick }: { teamId: string; tz: string; onPick: (eventId: string) => void }) {
  const tr = useTranslations("training.plan");
  const { events, error, retry } = useTeamEvents(teamId);
  const [ev, setEv] = useState("");
  if (error) return <LoadError onRetry={retry}>{error}</LoadError>;
  if (!events) return <Loading lines={1} />;
  if (events.length === 0) return <p className={t.hint}>{tr("keineKommendenTermineIm")}</p>;
  return (
    <>
      <SelectField label={tr("termin")} value={ev} onChange={(e) => setEv(e.target.value)}>
        <option value="">{tr("bitteWaehlen")}</option>
        {events.map((e) => <option key={e.id} value={e.id}>{TYPE_L[e.type] ?? e.type} {fmt(e.startsAt, tz)}</option>)}
      </SelectField>
      <Actions><Button variant="primary" isDisabled={!ev} onPress={() => onPick(ev)}>{tr("uebernehmen")}</Button></Actions>
      <p className={t.hint}>{tr("dieKopieGiltFuer")}</p>
    </>
  );
}

function PlanForm({ initial, teamId: givenTeam, tz, onCancel, onSaved }: { initial: Plan | null; teamId: string | null; tz: string; onCancel: () => void; onSaved: (id: string) => void }) {
  const tr = useTranslations("training.plan");
  // Vereinsvorlage: ohne Team. Beim Anlegen wählbar, danach fest (das Team eines Plans lässt sich nicht ändern).
  const fromTeam = givenTeam ?? getParam("team");
  const [club, setClub] = useState(initial ? initial.teamId === null : false);
  const teamId = initial ? initial.teamId : club ? null : fromTeam;
  const { all: allEvents, events, error: eventsError, retry: retryEvents } = useTeamEvents(fromTeam ?? "");
  const [rosterError, setRosterError] = useState("");
  const [roster, setRoster] = useState<{ id: string; name: string; position: string | null }[] | null>(null);
  // M14: Teilgruppen des Teams füllen die Spielerliste mit einem Tipp.
  const { list: subgroups } = useSubgroups(club ? null : fromTeam);
  const [find, setFind] = useState("");
  const exercises = useExercises({ q: find });
  const catalog = exercises.data?.items ?? [];
  /** Wie viele Übungen es ohne Suche gibt: Erst wenn nicht alle in der Auswahl stehen, braucht es das Suchfeld. */
  const [large, setLarge] = useState(false);
  useEffect(() => { if (!find && exercises.data) setLarge(exercises.data.items.length < exercises.data.total); }, [find, exercises.data]);
  /** Alle bisher gesehenen Übungen: Titel und Dauer bleiben bekannt, auch wenn die Suche sie gerade nicht zeigt. */
  const known = useRef(new Map<string, { title: string; durationMin: number | null }>(initial?.items.flatMap((i) => (i.exerciseId ? [[i.exerciseId, { title: i.title, durationMin: i.exerciseDurationMin }] as const] : []))));
  for (const x of catalog) known.current.set(x.id, x);
  /** Dauer aus dem Katalog: gilt beim Speichern, wenn das Feld leer ist (#370). */
  const preset = (i: Draft) => (i.exerciseId ? known.current.get(i.exerciseId)?.durationMin ?? null : null);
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

  /** Neuer Plan: Die ID steht mit dem Entwurf fest, eine Wiederholung nach verlorener Antwort legt so keinen zweiten an (#376). */
  const [draftId] = useState(newUuid);

  const loadRoster = useCallback(() => {
    if (!fromTeam) return;
    setRosterError("");
    api<{ players: { id: string; name: string; position: string | null }[] }>(`/teams/${fromTeam}/training-plans`).then((r) => setRoster(r.players)).catch((e: Error) => setRosterError(e.message));
  }, [fromTeam]);
  useEffect(() => { loadRoster(); }, [loadRoster]);

  // Der gewählte Termin steht immer in der Auswahl, auch wenn er älter als 14 Tage oder abgesagt ist: nichts wird verdeckt mitgespeichert (#371).
  const chosen = eventId ? allEvents?.find((e) => e.id === eventId) ?? (initial?.event?.id === eventId ? initial.event : null) : null;
  const eventOptions = chosen && !events?.some((e) => e.id === chosen.id) ? [chosen, ...(events ?? [])] : events ?? [];
  // Vorwahl aus dem Link, die es im Team nicht (mehr) gibt: abwählen und sagen, statt beim Speichern zu scheitern.
  const [eventGone, setEventGone] = useState(false);
  useEffect(() => { if (allEvents && eventId && !chosen) { setEventId(""); setEventGone(true); } }, [allEvents, eventId, chosen]);
  const total = items.reduce((n, i) => n + (Number(i.duration) || preset(i) || 0), 0);
  const patch = (key: string, p: Partial<Draft>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...p } : i)));
  const move = (idx: number, by: number) => setItems((cur) => {
    const next = [...cur];
    const [x] = next.splice(idx, 1);
    next.splice(idx + by, 0, x!);
    return next;
  });
  const pickExercise = (key: string, exId: string) => {
    const ex = known.current.get(exId);
    setItems((cur) => cur.map((i) => (i.key !== key ? i : { ...i, exerciseId: exId, title: ex ? ex.title : i.title, duration: i.duration || (ex?.durationMin ? String(ex.durationMin) : "") })));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!club && subset && players.length === 0) { setError(tr("bitteMindestensEinenSpieler")); return; }
    const body = {
      teamId, title: title.trim(), note: note.trim(), isTemplate: isTemplate || club, eventId: isTemplate || club || !eventId ? null : eventId,
      playerIds: subset && !club ? players : [], visibleToPlayers: club ? false : visible,
      items: items.map((i) => ({ ...(i.id ? { id: i.id } : {}), exerciseId: i.exerciseId || null, title: i.title.trim(), durationMin: i.duration ? Number(i.duration) : null, note: i.note.trim() })),
    };
    setSaving(true); setError("");
    try {
      const saved = initial ? (await api(`/training-plans/${initial.id}`, { method: "PUT", body }), initial.id) : (await api<{ id: string }>("/training-plans", { method: "POST", body: { ...body, id: draftId } })).id;
      onSaved(saved); // Gesperrt lassen: Das Formular schließt gleich, eine Eingabe bis dahin ginge verloren (#376).
    } catch (err: any) { setError(err.message); setSaving(false); }
  };

  return (
    <Surface as="form" className={t.form} onSubmit={submit} aria-label={initial ? tr("planAendern") : tr("neuerPlan")}>
      {error && <Notice tone="error">{error}</Notice>}
      <fieldset className={t.lock} disabled={saving}>
      <Field label={tr("titel")} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} hint={tr("zumBeispielPassspielUnter")} />
      {/* Eine Vereinsvorlage bleibt eine: Ohne Team kann sie an keinem Termin hängen (#378). */}
      {initial && initial.teamId === null ? <p className={`${t.hint} ${t.hintAbove}`}>{tr("bleibtVereinsvorlage")}</p>
        : !initial?.event && <Toggle label={tr("vorlage")} hint={tr("ohneTerminZumWiederverwenden")} checked={isTemplate || club} onChange={(v) => { setIsTemplate(v); if (!v) setClub(false); }} />}
      {!initial && (isTemplate || club) && <Toggle label={tr("fuerAlleTeamsIm")} hint={tr("sehenUndKopierenKann")} checked={club} onChange={setClub} />}
      {!isTemplate && !club && (
        <>
          <SelectField label={tr("terminOptional")} value={eventId} onChange={(e) => { setEventId(e.target.value); setEventGone(false); }} hint={chosen?.status === "cancelled" ? tr("terminFaelltAus") : undefined}>
            <option value="">{tr("nochKeinemTerminZugeordnet")}</option>
            {eventId && !chosen && <option value={eventId}>{tr("vorgewaehlterTermin")}</option>}
            {eventOptions.map((e) => <option key={e.id} value={e.id}>{TYPE_L[e.type] ?? e.type} {fmt(e.startsAt, tz)}{e.status === "cancelled" ? tx()("allgemein.abgesagtSuffix") : ""}</option>)}
          </SelectField>
          {eventGone && <Notice tone="warning">{tr("terminNichtMehrDa")}</Notice>}
          {eventsError && <LoadError onRetry={retryEvents}>{tr("termineNichtGeladen", { fehler: eventsError })}</LoadError>}
        </>
      )}
      <div className={t.field}>
        <label htmlFor="plan-note" className={t.label}>{tr("notizOptional")}</label>
        <textarea id="plan-note" className={t.text} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      </div>

      {!club && <fieldset className={t.fieldset}>
        <legend className={t.legend}>{tr("fuerWen")}</legend>
        <Toggle label={tr("nurFuerEinzelneSpieler")} hint={tr("zumBeispielTorhueterOder")} checked={subset} onChange={setSubset} />
        {subset && roster && subgroups && subgroups.subgroups.some((g) => g.members?.length) && (
          <Actions>
            {subgroups.subgroups.filter((g) => g.members?.length).map((g) => (
              <Button key={g.id} variant="plain" onPress={() => setPlayers(g.members!.map((m) => m.playerId).filter((id) => roster.some((r) => r.id === id)))}>{tr("teilgruppeUebernehmen", { name: g.name })}</Button>
            ))}
          </Actions>
        )}
        {subset && (!roster ? (rosterError ? <LoadError onRetry={loadRoster}>{tr("spielerNichtGeladen", { fehler: rosterError })}</LoadError> : <Loading lines={2} />) : roster.length === 0 ? <p className={t.hint}>{tr("nochKeineSpielerIm")}</p> : (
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
      {!club && <Toggle label={tr("fuerSpielerSichtbar")} hint={tr("amTerminSehenDann")} checked={visible} onChange={setVisible} />}

      <fieldset className={t.fieldset}>
        <legend className={t.legend}>{tr("ablauf")}{total ? ` (${tx()("allgemein.minuten", { n: total })})` : ""}</legend>
        {items.length > 0 && exercises.error && <LoadError onRetry={exercises.retry}>{tr("uebungenNichtGeladen", { fehler: exercises.error })}</LoadError>}
        {items.length > 0 && (large || find) && (
          <>
            <Field label={tr("uebungSuchen")} type="search" value={find} maxLength={80} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
              hint={exercises.data ? tr("uebungenInAuswahl", { sichtbar: catalog.length, gesamt: exercises.data.total }) : exercises.error ? undefined : tr("suchtUebungen")} />
            {exercises.data && catalog.length < exercises.data.total && <Actions><Button isDisabled={exercises.loadingMore} onPress={exercises.more}>{tr("weitereUebungen")}</Button></Actions>}
            {exercises.moreError && <Notice tone="error">{exercises.moreError}</Notice>}
          </>
        )}
        {items.length > 0 && (
          <ol className={t.items}>
            {items.map((i, n) => (
              <li key={i.key} className={t.item}>
                <div className={t.itemHead}>
                  <span className={t.itemNo}>{tr("punkt")}{" "}{n + 1}</span>
                  <Button variant="plain" aria-label={tr("punktNachOben", { v1: n + 1 })} isDisabled={n === 0} onPress={() => move(n, -1)}><ArrowUp size={18} aria-hidden /></Button>
                  <Button variant="plain" aria-label={tr("punktNachUnten", { v1: n + 1 })} isDisabled={n === items.length - 1} onPress={() => move(n, 1)}><ArrowDown size={18} aria-hidden /></Button>
                  <Button variant="plain" className={t.delete} aria-label={tr("punktEntfernen", { v1: n + 1 })} onPress={() => setItems((cur) => cur.filter((x) => x.key !== i.key))}><Trash2 size={18} aria-hidden /></Button>
                </div>
                <div className={t.itemGrid}>
                  <SelectField label={tr("uebung")} value={i.exerciseId} onChange={(e) => pickExercise(i.key, e.target.value)}>
                    <option value="">{tr("freierPunktOhneKatalog")}</option>
                    {i.exerciseId && !catalog.some((c) => c.id === i.exerciseId) && <option value={i.exerciseId}>{known.current.get(i.exerciseId)?.title ?? i.title}</option>}
                    {catalog.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </SelectField>
                  <Field label={tr("titel")} value={i.title} onChange={(e) => patch(i.key, { title: e.target.value })} required={!i.exerciseId} maxLength={EXERCISE_TITLE_MAX} />
                  <Field label={tr("minuten")} type="number" inputMode="numeric" min={1} max={DURATION_MAX} hint={!i.duration && preset(i) ? tr("dauerAusKatalog", { n: preset(i)! }) : undefined} value={i.duration} onChange={(e) => patch(i.key, { duration: e.target.value })} />
                </div>
                <Field label={tr("hinweisOptional")} value={i.note} onChange={(e) => patch(i.key, { note: e.target.value })} maxLength={500} />
              </li>
            ))}
          </ol>
        )}
        {items.length < PLAN_ITEMS_MAX && (
          <Button onPress={() => setItems((cur) => [...cur, { key: newKey(), exerciseId: "", title: "", duration: "", note: "" }])}><Plus size={18} aria-hidden />{tr("punktHinzufuegen")}</Button>
        )}
      </fieldset>

      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving || !title.trim()}>{saving ? tr("wirdGespeichert") : tr("speichern")}</Button>
        <Button isDisabled={saving} onPress={onCancel}>{tr("abbrechen")}</Button>
      </Actions>
      </fieldset>
    </Surface>
  );
}
