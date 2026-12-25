"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Plus, UserPlus } from "lucide-react";
import { type AttendanceStatus } from "@openhockey/shared";
import { ATTENDANCE_L, ATTENDANCE_OPTION_L } from "../../../lib/labels";
import { api } from "../../../lib/api";
import { Actions, Button, GroupedList, Notice, Row, Section, SelectField, Segmented, StatusPill, Surface, useToast, WhoSees } from "../../../lib/ui";
import t from "../../training/training.module.css";
import { SectionLoadError, useSectionLoad } from "../../../lib/section-load";
import { STATUS_L } from "../../../lib/labels";
import { tx } from "../../../lib/locale";

interface PlanBrief { id: string; title: string; totalMinutes: number; forWholeTeam: boolean; players: { id: string; name: string }[]; visibleToPlayers: boolean; items: unknown[] }

/** M13 Teil B: Trainingspläne am Termin. Trainerstab legt an; Spieler und Eltern sehen nur freigegebene Pläne, die für sie gelten. */
export function TrainingPlans({ eventId, teamId, cancelled }: { eventId: string; teamId: string; cancelled: boolean }) {
  const tr = useTranslations("termin.training");
  const [data, setData] = useState<{ canPlan: boolean; plans: PlanBrief[] } | null>(null);
  const loading = useSectionLoad();
  const load = () => api<{ canPlan: boolean; plans: PlanBrief[] }>(`/events/${eventId}/training-plans`).then(setData).catch(loading.fail);
  useEffect(() => { void load(); }, [eventId]);
  if (loading.error) return <SectionLoadError title={tr("trainingsplan")} load={loading} retry={load} />;
  if (!data || (!data.canPlan && data.plans.length === 0)) return null;
  const sub = (p: PlanBrief) => [
    p.totalMinutes ? tx()("allgemein.minuten", { n: p.totalMinutes }) : null,
    tx()("termin.training.punkte", { count: p.items.length }),
    data.canPlan ? (p.forWholeTeam ? tx()("allgemein.ganzesTeam") : tx()("allgemein.fuerNamen", { names: p.players.map((x) => x.name).join(", ") })) : null,
    data.canPlan && p.visibleToPlayers ? tx()("allgemein.fuerSpielerSichtbar") : null,
  ].filter(Boolean).join("; ");

  return (
    <Section title={tr("trainingsplan")}>
      {data.plans.length > 0 && (
        <GroupedList>
          {data.plans.map((p) => <Row key={p.id} href={`/training/plan/${p.id}`} sub={sub(p)}>{p.title}</Row>)}
        </GroupedList>
      )}
      {data.canPlan && !cancelled && (
        <Actions>
          <Button onPress={() => { window.location.href = `/training/plan/neu?team=${teamId}&event=${eventId}`; }}><Plus size={18} aria-hidden />{data.plans.length ? tr("weiterenPlanAnlegen") : tr("planAnlegen")}</Button>
          <Button variant="plain" onPress={() => { window.location.href = `/training?team=${teamId}&ansicht=plaene`; }}><ClipboardList size={18} aria-hidden />{tr("ausVorlage")}</Button>
        </Actions>
      )}
    </Section>
  );
}

interface AttendanceData {
  started: boolean; cancelled: boolean; canRecord: boolean; recorded: boolean; recordedAt: string | null;
  counts: { present: number | null; total: number | null };
  players: { playerId: string; name: string; guest: boolean; status: AttendanceStatus | null; rsvp: string | null; prefill: AttendanceStatus | null }[];
}

const OPTION_IDS: AttendanceStatus[] = ["present", "excused", "unexcused"];

/**
 * M13 Teil C: Anwesenheit bestätigen. Vorbelegt aus den Zusagen (Zusage = anwesend, Absage oder Ausfall = entschuldigt),
 * der Trainerstab prüft und speichert. Ab Beginn des Termins, nicht bei Absage. Gäste aus anderen Teams des Vereins.
 */
export function Attendance({ eventId }: { eventId: string }) {
  const tr = useTranslations("termin.training");
  const toast = useToast();
  const [data, setData] = useState<AttendanceData | null>(null);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus | "">>({});
  const [guests, setGuests] = useState<{ id: string; name: string; teamName: string | null }[] | null>(null);
  const [extra, setExtra] = useState<{ playerId: string; name: string }[]>([]);
  const [guestPick, setGuestPick] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const loading = useSectionLoad();
  const load = useCallback(async () => {
    try {
      const d = await api<AttendanceData>(`/events/${eventId}/attendance`);
      setData(d);
      setMarks(Object.fromEntries(d.players.map((p) => [p.playerId, p.status ?? p.prefill ?? ""])));
      setExtra([]);
    } catch (e) { setData(null); loading.fail(e); }
  }, [eventId]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={tr("anwesenheit")} load={loading} retry={load} />;
  if (!data || data.cancelled) return null;

  const list = [...data.players, ...extra.map((g) => ({ ...g, guest: true, status: null, rsvp: null, prefill: null }))];
  const missing = list.filter((p) => !marks[p.playerId]).length;

  const loadGuests = async () => {
    try { setGuests(await api(`/events/${eventId}/attendance/guests`)); } catch (e: any) { setError(e.message); }
  };
  const addGuest = () => {
    const g = guests?.find((x) => x.id === guestPick);
    if (!g) return;
    setExtra((cur) => [...cur, { playerId: g.id, name: g.name }]);
    setMarks((cur) => ({ ...cur, [g.id]: "present" }));
    setGuests((cur) => cur?.filter((x) => x.id !== g.id) ?? null);
    setGuestPick("");
  };
  const save = async () => {
    if (missing) { setError(missing === 1 ? tr("fuerEinenSpielerFehlt") : tr("fuerSpielerFehltNoch", { missing })); return; }
    setSaving(true); setError("");
    try {
      const r = await api<{ present: number; total: number }>(`/events/${eventId}/attendance`, { method: "PUT", body: {
        entries: list.map((p) => ({ playerId: p.playerId, status: marks[p.playerId] })),
      } });
      toast.show(tr("anwesenheitGespeichertVonDa", { present: r.present, total: r.total }));
      await load();
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };

  return (
    <Section title={tr("anwesenheit")}>
      {!data.started ? (
        <Notice tone="info">{tr("dieAnwesenheitBestaetigstDu")}</Notice>
      ) : (
        <>
          {data.counts.total !== null && <p className={t.counts}>{tr("vonAnwesend", { present: data.counts.present ?? 0, total: data.counts.total })}</p>}
          {!data.recorded && data.canRecord && <p className={t.hint}>{tr("nochNichtBestaetigtVorbelegt")}</p>}
          {error && <Notice tone="error">{error}</Notice>}
          {data.canRecord ? (
            <ul className={t.people}>
              {list.map((p) => (
                <li key={p.playerId} className={t.person}>
                  <span className={t.personName}>{p.name}
                    <span className={t.personSub}>{p.guest ? tr("gast") : tr("zusageStatus", { status: STATUS_L[p.rsvp ?? "open"] ?? tr("offen") })}</span>
                  </span>
                  <Segmented<AttendanceStatus | ""> fill label={tr("anwesenheit2", { name: p.name })} options={OPTION_IDS.map((id) => ({ id, label: ATTENDANCE_OPTION_L[id] }))} value={marks[p.playerId] ?? ""}
                    onChange={(v) => setMarks((cur) => ({ ...cur, [p.playerId]: v }))} />
                </li>
              ))}
            </ul>
          ) : data.recorded ? (
            <ul className={t.people}>
              {data.players.map((p) => (
                <li key={p.playerId} className={t.person}>
                  <span className={t.personName}>{p.name}{p.guest && <span className={t.personSub}>{tr("gast")}</span>}</span>
                  {p.status && <StatusPill tone={p.status === "present" ? "success" : p.status === "excused" ? "neutral" : "error"}>{ATTENDANCE_L[p.status]}</StatusPill>}
                </li>
              ))}
            </ul>
          ) : <p className={t.hint}>{tr("nochNichtBestaetigt")}</p>}
          {data.canRecord && (
            <>
              {guests === null ? (
                <Actions><Button variant="plain" onPress={loadGuests}><UserPlus size={18} aria-hidden />{tr("gastHinzufuegen")}</Button></Actions>
              ) : guests.length > 0 ? (
                <Surface className={t.form}>
                  <SelectField label={tr("gastAusEinemAnderen")} value={guestPick} onChange={(e) => setGuestPick(e.target.value)}>
                    <option value="">{tr("bitteWaehlen")}</option>
                    {guests.map((g) => <option key={g.id} value={g.id}>{g.name}{g.teamName ? ` (${g.teamName})` : ""}</option>)}
                  </SelectField>
                  <Actions><Button isDisabled={!guestPick} onPress={addGuest}>{tr("hinzufuegen")}</Button></Actions>
                </Surface>
              ) : <p className={t.hint}>{tr("keineWeiterenSpielerIm")}</p>}
              <Actions><Button variant="primary" isDisabled={saving} onPress={save}>{data.recorded ? tr("aenderungenSpeichern") : tr("anwesenheitSpeichern")}</Button></Actions>
            </>
          )}
        </>
      )}
      <WhoSees>{tr("anwesenheitMitNamenSehen")}</WhoSees>
    </Section>
  );
}
