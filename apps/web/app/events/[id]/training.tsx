"use client";
import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Plus, UserPlus } from "lucide-react";
import { ATTENDANCE_DE, type AttendanceStatus } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { Actions, Button, GroupedList, Notice, Row, Section, SelectField, Segmented, StatusPill, Surface, useToast, WhoSees } from "../../../lib/ui";
import t from "../../training/training.module.css";
import { STATUS_L } from "../../../lib/labels";

interface PlanBrief { id: string; title: string; totalMinutes: number; forWholeTeam: boolean; players: { id: string; name: string }[]; visibleToPlayers: boolean; items: unknown[] }

/** M13 Teil B: Trainingspläne am Termin. Trainerstab legt an; Spieler und Eltern sehen nur freigegebene Pläne, die für sie gelten. */
export function TrainingPlans({ eventId, teamId, cancelled }: { eventId: string; teamId: string; cancelled: boolean }) {
  const [data, setData] = useState<{ canPlan: boolean; plans: PlanBrief[] } | null>(null);
  useEffect(() => {
    // 404 = Modul aus, 403 = keine Sicht: Abschnitt einfach weglassen.
    api<{ canPlan: boolean; plans: PlanBrief[] }>(`/events/${eventId}/training-plans`).then(setData).catch(() => setData(null));
  }, [eventId]);
  if (!data || (!data.canPlan && data.plans.length === 0)) return null;
  const sub = (p: PlanBrief) => [
    p.totalMinutes ? `${p.totalMinutes} Min.` : null,
    `${p.items.length === 1 ? "1 Punkt" : `${p.items.length} Punkte`}`,
    data.canPlan ? (p.forWholeTeam ? "ganzes Team" : `für ${p.players.map((x) => x.name).join(", ")}`) : null,
    data.canPlan && p.visibleToPlayers ? "für Spieler sichtbar" : null,
  ].filter(Boolean).join("; ");

  return (
    <Section title="Trainingsplan">
      {data.plans.length > 0 && (
        <GroupedList>
          {data.plans.map((p) => <Row key={p.id} href={`/training/plan/${p.id}`} sub={sub(p)}>{p.title}</Row>)}
        </GroupedList>
      )}
      {data.canPlan && !cancelled && (
        <Actions>
          <Button onPress={() => { window.location.href = `/training/plan/neu?team=${teamId}&event=${eventId}`; }}><Plus size={18} aria-hidden />{data.plans.length ? "Weiteren Plan anlegen" : "Plan anlegen"}</Button>
          <Button variant="plain" onPress={() => { window.location.href = `/training?team=${teamId}&ansicht=plaene`; }}><ClipboardList size={18} aria-hidden />Aus Vorlage</Button>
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

const OPTIONS: { id: AttendanceStatus; label: string }[] = [
  { id: "present", label: "Anwesend" }, { id: "excused", label: "Entschuldigt" }, { id: "unexcused", label: "Unentschuldigt" },
];

/**
 * M13 Teil C: Anwesenheit bestätigen. Vorbelegt aus den Zusagen (Zusage = anwesend, Absage oder Ausfall = entschuldigt),
 * der Trainerstab prüft und speichert. Ab Beginn des Termins, nicht bei Absage. Gäste aus anderen Teams des Vereins.
 */
export function Attendance({ eventId }: { eventId: string }) {
  const toast = useToast();
  const [data, setData] = useState<AttendanceData | null>(null);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus | "">>({});
  const [guests, setGuests] = useState<{ id: string; name: string; teamName: string | null }[] | null>(null);
  const [extra, setExtra] = useState<{ playerId: string; name: string }[]>([]);
  const [guestPick, setGuestPick] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<AttendanceData>(`/events/${eventId}/attendance`);
      setData(d);
      setMarks(Object.fromEntries(d.players.map((p) => [p.playerId, p.status ?? p.prefill ?? ""])));
      setExtra([]);
    } catch { setData(null); }
  }, [eventId]);
  useEffect(() => { void load(); }, [load]);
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
    if (missing) { setError(missing === 1 ? "Für einen Spieler fehlt noch die Angabe." : `Für ${missing} Spieler fehlt noch die Angabe.`); return; }
    setSaving(true); setError("");
    try {
      const r = await api<{ present: number; total: number }>(`/events/${eventId}/attendance`, { method: "PUT", body: {
        entries: list.map((p) => ({ playerId: p.playerId, status: marks[p.playerId] })),
      } });
      toast.show(`Anwesenheit gespeichert: ${r.present} von ${r.total} da.`);
      await load();
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };

  return (
    <Section title="Anwesenheit">
      {!data.started ? (
        <Notice tone="info">Die Anwesenheit bestätigst du ab Beginn des Termins. Vorbelegt wird sie aus den Zusagen.</Notice>
      ) : (
        <>
          {data.counts.total !== null && <p className={t.counts}>{data.counts.present} von {data.counts.total} anwesend</p>}
          {!data.recorded && data.canRecord && <p className={t.hint}>Noch nicht bestätigt. Vorbelegt aus den Zusagen: bitte prüfen und speichern.</p>}
          {error && <Notice tone="error">{error}</Notice>}
          {data.canRecord ? (
            <ul className={t.people}>
              {list.map((p) => (
                <li key={p.playerId} className={t.person}>
                  <span className={t.personName}>{p.name}
                    <span className={t.personSub}>{p.guest ? "Gast" : `Zusage: ${STATUS_L[p.rsvp ?? "open"] ?? "Offen"}`}</span>
                  </span>
                  <Segmented<AttendanceStatus | ""> fill label={`Anwesenheit ${p.name}`} options={OPTIONS} value={marks[p.playerId] ?? ""}
                    onChange={(v) => setMarks((cur) => ({ ...cur, [p.playerId]: v }))} />
                </li>
              ))}
            </ul>
          ) : data.recorded ? (
            <ul className={t.people}>
              {data.players.map((p) => (
                <li key={p.playerId} className={t.person}>
                  <span className={t.personName}>{p.name}{p.guest && <span className={t.personSub}>Gast</span>}</span>
                  {p.status && <StatusPill tone={p.status === "present" ? "success" : p.status === "excused" ? "neutral" : "error"}>{ATTENDANCE_DE[p.status]}</StatusPill>}
                </li>
              ))}
            </ul>
          ) : <p className={t.hint}>Noch nicht bestätigt.</p>}
          {data.canRecord && (
            <>
              {guests === null ? (
                <Actions><Button variant="plain" onPress={loadGuests}><UserPlus size={18} aria-hidden />Gast hinzufügen</Button></Actions>
              ) : guests.length > 0 ? (
                <Surface className={t.form}>
                  <SelectField label="Gast aus einem anderen Team" value={guestPick} onChange={(e) => setGuestPick(e.target.value)}>
                    <option value="">Bitte wählen</option>
                    {guests.map((g) => <option key={g.id} value={g.id}>{g.name}{g.teamName ? ` (${g.teamName})` : ""}</option>)}
                  </SelectField>
                  <Actions><Button isDisabled={!guestPick} onPress={addGuest}>Hinzufügen</Button></Actions>
                </Surface>
              ) : <p className={t.hint}>Keine weiteren Spieler im Verein.</p>}
              <Actions><Button variant="primary" isDisabled={saving} onPress={save}>{data.recorded ? "Änderungen speichern" : "Anwesenheit speichern"}</Button></Actions>
            </>
          )}
        </>
      )}
      <WhoSees>Anwesenheit mit Namen sehen der Trainerstab des Teams und der Verein, nicht Eltern oder Spieler. Nach 24 Monaten werden die Namen gelöscht, die Zahlen am Termin bleiben.</WhoSees>
    </Section>
  );
}
