"use client";
import { useTranslations } from "next-intl";
import { use, useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ListTodo, Pencil, Trash2, UsersRound } from "lucide-react";
import { localToUtc, MEASURE_KINDS, MEASURE_PARTICIPANT_STATUSES, MEASURE_TASK_STATUSES, type MeasureKind, type MeasureParticipantStatus, type MeasureTaskStatus } from "@openhockey/shared";
import { api, fmt, useMe } from "../../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, Notice, Row, Section, Segmented, SelectField, Shell, StatusPill, Surface, useConfirm, useToast } from "../../../lib/ui";
import { dateRange, dayLabel } from "../format";
import m from "../massnahmen.module.css";

interface Detail {
  id: string; title: string; kind: MeasureKind; startsOn: string; endsOn: string; location: string | null; note: string | null;
  teams: { id: string; name: string }[];
  events: { id: string; title: string; startsAt: string; endsAt: string; location: string | null; note: string | null }[];
  counts: Record<MeasureParticipantStatus, number>;
  level: "manage" | "full" | "own"; canManage: boolean;
  mine: { id: string; playerId: string | null; self: boolean; name: string | null; status: MeasureParticipantStatus; canAnswer: boolean }[];
  players: { id: string; playerId: string; firstName: string; lastName: string; status: MeasureParticipantStatus }[] | null;
  staff: { id: string; userId: string; name: string; function: string | null; status: MeasureParticipantStatus }[] | null;
  tasks: { id: string; title: string; assigneeUserId: string | null; assigneeName: string | null; dueOn: string | null; status: MeasureTaskStatus; note: string | null; overdue: boolean; canSetStatus: boolean }[] | null;
  progress?: { total: number; done: number; overdue: number };
}

const STATUS_TONE: Record<MeasureParticipantStatus, "success" | "error" | "warning"> = { confirmed: "success", declined: "error", invited: "warning" };
const TASK_TONE: Record<MeasureTaskStatus, "success" | "info" | "neutral"> = { done: "success", in_progress: "info", open: "neutral" };

/** #93: eine Maßnahme mit Teilnehmern, Terminen und Aufgaben. Was sichtbar und änderbar ist, sagt der Server (`level`). */
export default function Massnahme({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("massnahmen");
  const tn = useTranslations("nav");
  const me = useMe();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);

  const load = useCallback(() => api<Detail>(`/measures/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError("");
    try { await fn(); if (done) toast.show(done); await load(); } catch (e: any) { setError(e.message); }
  };

  async function remove() {
    if (!d) return;
    if (await confirm({ title: t("loeschenFrage"), message: t("loeschenText", { title: d.title }), confirm: t("loeschen"), danger: true })) {
      await act(() => api(`/measures/${id}`, { method: "DELETE" }));
      router.push("/massnahmen");
    }
  }

  if (!d) return <Shell title={t("titel")}>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Shell>;
  const answerable = d.mine.filter((x) => x.canAnswer);
  return (
    <Shell title={d.title} back={{ href: "/massnahmen", label: tn("eintrag.massnahmen") }}>
      {error && <Notice tone="error">{error}</Notice>}
      <p className={m.meta}>{t(`art.${d.kind}`)} · {dateRange(d.startsOn, d.endsOn)}{d.location ? ` · ${d.location}` : ""}<br />{t("ausTeams", { teams: d.teams.map((x) => x.name).join(", ") })}</p>
      {d.note && <p className={m.note}>{d.note}</p>}
      {d.canManage && !editing && (
        <Actions>
          <Button onPress={() => setEditing(true)}><Pencil size={18} aria-hidden />{t("bearbeiten")}</Button>
          <Button variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />{t("loeschen")}</Button>
        </Actions>
      )}
      {editing && <EditMeasure d={d} onDone={() => { setEditing(false); load(); }} />}

      {answerable.length > 0 && (
        <Section title={t("deineAntwort")}>
          {answerable.map((x) => (
            <div key={x.id} className={m.answer}>
              <span className={m.answerName}>{x.self ? t("fuerDich") : t("fuer", { name: x.name ?? "" })}</span>
              <Segmented<MeasureParticipantStatus> label={x.self ? t("fuerDich") : t("fuer", { name: x.name ?? "" })} value={x.status}
                onChange={(status) => act(() => api(`/measure-participants/${x.id}`, { method: "PATCH", body: { status } }), t("gespeichert"))}
                options={(["confirmed", "declined"] as const).map((st) => ({ id: st, label: t(`antwort.${st}`) }))} />
              {x.status === "invited" && <span className={m.meta}>{t("nochKeineAntwort")}</span>}
            </div>
          ))}
        </Section>
      )}

      <Section title={t("teilnehmer")}>
        <div className={m.counts}>
          {MEASURE_PARTICIPANT_STATUSES.map((st) => <StatusPill key={st} tone={STATUS_TONE[st]}>{t(`anzahl.${st}`, { n: d.counts[st] })}</StatusPill>)}
        </div>
        {d.canManage && !picking && <Actions><Button onPress={() => setPicking(true)}><UsersRound size={18} aria-hidden />{t("teilnehmerWaehlen")}</Button></Actions>}
        {picking && <ParticipantPicker d={d} onDone={() => { setPicking(false); load(); }} />}
        {d.players && d.staff && !picking && (
          d.players.length + d.staff.length === 0 ? <EmptyState icon={UsersRound}>{t("nochNiemand")}</EmptyState> : (
            <>
              {d.staff.length > 0 && (
                <GroupedList title={t("personen")}>
                  {d.staff.map((x) => (
                    <Row key={x.id} sub={x.function ?? undefined} value={<ParticipantStatus d={d} id={x.id} status={x.status} name={x.name} act={act} />}>{x.name}</Row>
                  ))}
                </GroupedList>
              )}
              {d.players.length > 0 && (
                <GroupedList title={t("spieler")}>
                  {d.players.map((x) => (
                    <Row key={x.id} value={<ParticipantStatus d={d} id={x.id} status={x.status} name={`${x.firstName} ${x.lastName}`} act={act} />}>{x.lastName}, {x.firstName}</Row>
                  ))}
                </GroupedList>
              )}
            </>
          )
        )}
      </Section>

      <Events d={d} act={act} tz={me?.club?.timezone ?? "Europe/Berlin"} />
      {d.tasks && <Tasks d={d} act={act} />}
    </Shell>
  );
}

type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

/** Antwort eines Teilnehmers: Verantwortliche ändern sie hier (z. B. nach einem Anruf), alle anderen sehen sie. */
function ParticipantStatus({ d, id, status, name, act }: { d: Detail; id: string; status: MeasureParticipantStatus; name: string; act: Act }) {
  const t = useTranslations("massnahmen");
  if (!d.canManage) return <StatusPill tone={STATUS_TONE[status]}>{t(`antwort.${status}`)}</StatusPill>;
  return (
    <select className={m.inlineSelect} aria-label={t("antwortVon", { name })} value={status}
      onChange={(e) => act(() => api(`/measure-participants/${id}`, { method: "PATCH", body: { status: e.target.value } }), t("gespeichert"))}>
      {MEASURE_PARTICIPANT_STATUSES.map((st) => <option key={st} value={st}>{t(`antwort.${st}`)}</option>)}
    </select>
  );
}

function EditMeasure({ d, onDone }: { d: Detail; onDone: () => void }) {
  const t = useTranslations("massnahmen");
  const me = useMe();
  const teams = (me?.teams ?? []).filter((x) => !x.archived || d.teams.some((y) => y.id === x.id));
  const [teamIds, setTeamIds] = useState(d.teams.map((x) => x.id));
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api(`/measures/${d.id}`, { method: "PATCH", body: { title: f.get("title"), kind: f.get("kind"), startsOn: f.get("startsOn"), endsOn: f.get("endsOn"), location: f.get("location"), note: f.get("note"), teamIds } });
      onDone();
    } catch (err: any) { setError(err.message); }
  }
  return (
    <Surface as="form" className={m.form} onSubmit={submit} aria-label={t("bearbeiten")}>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label={t("feld.titel")} name="title" required maxLength={120} defaultValue={d.title} />
      <SelectField label={t("feld.art")} name="kind" defaultValue={d.kind}>{MEASURE_KINDS.map((k) => <option key={k} value={k}>{t(`art.${k}`)}</option>)}</SelectField>
      <div className={m.row2}>
        <Field label={t("feld.von")} name="startsOn" type="date" required defaultValue={d.startsOn} />
        <Field label={t("feld.bis")} name="endsOn" type="date" required defaultValue={d.endsOn} />
      </div>
      <Field label={t("feld.ort")} name="location" maxLength={200} defaultValue={d.location ?? ""} />
      <label className={m.field}><span className={m.label}>{t("feld.notiz")}</span><textarea name="note" className={m.textarea} maxLength={4000} defaultValue={d.note ?? ""} /></label>
      <fieldset className={m.fieldset}>
        <legend className={m.legend}>{t("feld.teams")}</legend>
        <div className={m.checks}>
          {teams.map((x) => (
            <label key={x.id} className={m.check}>
              <input type="checkbox" checked={teamIds.includes(x.id)} onChange={(e) => setTeamIds((ids) => (e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id)))} />
              {x.name}
            </label>
          ))}
        </div>
        <p className={m.meta}>{t("teamsHinweis")}</p>
      </fieldset>
      <Actions>
        <Button variant="primary" type="submit" isDisabled={teamIds.length === 0}>{t("speichern")}</Button>
        <Button onPress={onDone}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}

interface Candidates { teams: { id: string; name: string; players: { playerId: string; firstName: string; lastName: string }[]; staff: { userId: string; name: string; role: string }[] }[] }

/** Teilnehmer aus Kader und Trainerstab der Teams wählen; Antworten bleiben für alle, die ausgewählt bleiben. */
function ParticipantPicker({ d, onDone }: { d: Detail; onDone: () => void }) {
  const t = useTranslations("massnahmen");
  const [c, setC] = useState<Candidates | null>(null);
  const [players, setPlayers] = useState<Set<string>>(new Set(d.players?.map((x) => x.playerId)));
  const [staff, setStaff] = useState<Map<string, string>>(new Map(d.staff?.map((x) => [x.userId, x.function ?? ""])));
  const [error, setError] = useState("");
  useEffect(() => { api<Candidates>(`/measures/${d.id}/candidates`).then(setC).catch((e) => setError(e.message)); }, [d.id]);
  const toggle = (id: string, on: boolean) => setPlayers((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  async function save() {
    try {
      await api(`/measures/${d.id}/participants`, { method: "PUT", body: { playerIds: [...players], staff: [...staff].map(([userId, fn]) => ({ userId, function: fn })) } });
      onDone();
    } catch (e: any) { setError(e.message); }
  }
  if (!c) return error ? <Notice tone="error">{error}</Notice> : <Loading />;
  return (
    <Surface className={m.form}>
      {error && <Notice tone="error">{error}</Notice>}
      {c.teams.map((tm) => {
        const all = tm.players.length > 0 && tm.players.every((p) => players.has(p.playerId));
        return (
          <fieldset key={tm.id} className={`${m.fieldset} ${m.pickTeam}`}>
            <legend className={m.pickHead}>{tm.name}</legend>
            <label className={m.check}>
              <input type="checkbox" checked={all} onChange={(e) => tm.players.forEach((p) => toggle(p.playerId, e.target.checked))} />
              {t("ganzerKader", { n: tm.players.length })}
            </label>
            <div className={m.checks}>
              {tm.players.map((p) => (
                <label key={p.playerId} className={m.check}>
                  <input type="checkbox" checked={players.has(p.playerId)} onChange={(e) => toggle(p.playerId, e.target.checked)} />
                  {p.firstName} {p.lastName}
                </label>
              ))}
            </div>
            {tm.staff.map((x) => (
              <div key={x.userId} className={m.staffRow}>
                <label className={m.check}>
                  <input type="checkbox" checked={staff.has(x.userId)} onChange={(e) => setStaff((s) => { const n = new Map(s); if (e.target.checked) n.set(x.userId, n.get(x.userId) ?? ""); else n.delete(x.userId); return n; })} />
                  {x.name}
                </label>
                {staff.has(x.userId) && (
                  <Field label={t("aufgabeBei", { name: x.name })} value={staff.get(x.userId) ?? ""} maxLength={60}
                    onChange={(e) => { const v = e.target.value; setStaff((s) => new Map(s).set(x.userId, v)); }} />
                )}
              </div>
            ))}
          </fieldset>
        );
      })}
      <Actions>
        <Button variant="primary" onPress={save}>{t("teilnehmerSpeichern", { n: players.size + staff.size })}</Button>
        <Button onPress={onDone}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}

function Events({ d, act, tz }: { d: Detail; act: Act; tz: string }) {
  const t = useTranslations("massnahmen");
  const [adding, setAdding] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    await act(async () => {
      await api(`/measures/${d.id}/events`, { method: "POST", body: {
        title: f.get("title"), startsAt: localToUtc(String(f.get("start")), tz).toISOString(), endsAt: localToUtc(String(f.get("end")), tz).toISOString(), location: f.get("location"),
      } });
      form.reset(); setAdding(false);
    }, t("terminAngelegt"));
  }
  return (
    <Section title={t("termine")}>
      {d.events.length === 0 ? <EmptyState icon={CalendarDays}>{t("keineTermine")}</EmptyState> : (
        <GroupedList>
          {d.events.map((e) => (
            <Row key={e.id} sub={<>{fmt(e.startsAt, tz)} – {fmt(e.endsAt, tz)}{e.location ? ` · ${e.location}` : ""}</>}
              value={d.canManage ? <Button variant="plain" aria-label={t("terminLoeschen", { title: e.title })} onPress={() => act(() => api(`/measure-events/${e.id}`, { method: "DELETE" }))}><Trash2 size={18} aria-hidden /></Button> : undefined}>
              {e.title}
            </Row>
          ))}
        </GroupedList>
      )}
      {d.canManage && (adding ? (
        <Surface as="form" className={m.form} onSubmit={submit} aria-label={t("terminNeu")}>
          <Field label={t("feld.titel")} name="title" required maxLength={120} placeholder={t("terminBeispiel")} />
          <div className={m.row2}>
            <Field label={t("feld.beginn")} name="start" type="datetime-local" required defaultValue={`${d.startsOn}T09:00`} />
            <Field label={t("feld.ende")} name="end" type="datetime-local" required defaultValue={`${d.startsOn}T10:30`} />
          </div>
          <Field label={t("feld.ort")} name="location" maxLength={200} />
          <Actions><Button variant="primary" type="submit">{t("terminAnlegen")}</Button><Button onPress={() => setAdding(false)}>{t("abbrechen")}</Button></Actions>
        </Surface>
      ) : <Actions><Button onPress={() => setAdding(true)}><CalendarDays size={18} aria-hidden />{t("terminNeu")}</Button></Actions>)}
    </Section>
  );
}

function Tasks({ d, act }: { d: Detail; act: Act }) {
  const t = useTranslations("massnahmen");
  const [adding, setAdding] = useState(false);
  const people = d.staff ?? [];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    await act(async () => {
      await api(`/measures/${d.id}/tasks`, { method: "POST", body: { title: f.get("title"), assigneeUserId: f.get("assignee") || null, dueOn: f.get("dueOn") || null } });
      form.reset(); setAdding(false);
    }, t("aufgabeAngelegt"));
  }
  return (
    <Section title={t("aufgaben")}>
      {d.progress && d.progress.total > 0 && (
        <div className={m.counts}>
          <StatusPill tone="success">{t("aufgabenStand", { done: d.progress.done, total: d.progress.total })}</StatusPill>
          {d.progress.overdue > 0 && <StatusPill tone="error">{t("ueberfaelligAnzahl", { n: d.progress.overdue })}</StatusPill>}
        </div>
      )}
      {d.tasks!.length === 0 ? <EmptyState icon={ListTodo}>{t("keineAufgaben")}</EmptyState> : (
        <GroupedList>
          {d.tasks!.map((x) => (
            <Row key={x.id}
              sub={<span className={m.taskMeta}>
                {x.assigneeName ? t("verantwortlich", { name: x.assigneeName }) : t("niemandVerantwortlich")}
                {x.dueOn && <> · {t("faellig", { day: dayLabel(x.dueOn) })}</>}
                {x.overdue && <StatusPill tone="error">{t("ueberfaellig")}</StatusPill>}
              </span>}
              value={<span className={m.taskMeta}>
                {x.canSetStatus ? (
                  <select className={m.inlineSelect} aria-label={t("statusVon", { title: x.title })} value={x.status}
                    onChange={(e) => act(() => api(`/measure-tasks/${x.id}`, { method: "PATCH", body: { status: e.target.value } }), t("gespeichert"))}>
                    {MEASURE_TASK_STATUSES.map((st) => <option key={st} value={st}>{t(`aufgabeStatus.${st}`)}</option>)}
                  </select>
                ) : <StatusPill tone={TASK_TONE[x.status]}>{t(`aufgabeStatus.${x.status}`)}</StatusPill>}
                {d.canManage && <Button variant="plain" aria-label={t("aufgabeLoeschen", { title: x.title })} onPress={() => act(() => api(`/measure-tasks/${x.id}`, { method: "DELETE" }))}><Trash2 size={18} aria-hidden /></Button>}
              </span>}>
              {x.title}
            </Row>
          ))}
        </GroupedList>
      )}
      {d.canManage && (adding ? (
        <Surface as="form" className={m.form} onSubmit={submit} aria-label={t("aufgabeNeu")}>
          <Field label={t("feld.aufgabe")} name="title" required maxLength={120} placeholder={t("aufgabeBeispiel")} />
          <div className={m.row2}>
            <SelectField label={t("feld.verantwortlich")} name="assignee" defaultValue="">
              <option value="">{t("niemandVerantwortlich")}</option>
              {people.map((x) => <option key={x.userId} value={x.userId}>{x.name}</option>)}
            </SelectField>
            <Field label={t("feld.faellig")} name="dueOn" type="date" />
          </div>
          {people.length === 0 && <p className={m.meta}>{t("verantwortlichHinweis")}</p>}
          <Actions><Button variant="primary" type="submit">{t("aufgabeAnlegen")}</Button><Button onPress={() => setAdding(false)}>{t("abbrechen")}</Button></Actions>
        </Surface>
      ) : <Actions><Button onPress={() => setAdding(true)}><ListTodo size={18} aria-hidden />{t("aufgabeNeu")}</Button></Actions>)}
    </Section>
  );
}
