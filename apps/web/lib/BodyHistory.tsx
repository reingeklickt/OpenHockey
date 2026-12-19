"use client";
import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { BODY_DE, BODY_KINDS, BODY_RANGE, type BodyKind } from "@openhockey/shared";
import { api } from "./api";
import { appLocale } from "./locale";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, useConfirm, useToast, WhoSees } from "./ui";
import { deDay } from "./views";
import s from "../app/verwaltung.module.css";

interface Entry { id: string; value: number; measuredOn: string }
interface Body { enabled: boolean; canEdit: boolean; height: Entry[]; weight: Entry[] }

const fmt = (kind: BodyKind, v: number) => `${v.toLocaleString(appLocale(), { maximumFractionDigits: BODY_RANGE[kind].decimals })} ${BODY_DE[kind].unit}`;
/** Heute als JJJJ-MM-TT in der Zeitzone des Geräts (Vorbelegung des Datumsfelds). */
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/**
 * M16 Teil A: Größe und Gewicht als Verlauf mit Datum (Plan docs/M16-Plan.md). Nur mit Vereinsschalter; eintragen und löschen
 * dürfen Trainerstab, Admin und Kader oder Spieler/Eltern, wenn der Verein Größe und Gewicht zur Selbstpflege freigegeben hat.
 */
export function BodyHistory({ playerId, onChange }: { playerId: string; onChange: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Body | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<BodyKind>("height");
  const [error, setError] = useState("");
  const load = useCallback(() => api<Body>(`/players/${playerId}/body`).then(setData).catch(() => setData(null)), [playerId]);
  useEffect(() => { void load(); }, [load]);
  if (!data?.enabled) return null;
  const entries = BODY_KINDS.flatMap((k) => data[k].map((e) => ({ ...e, kind: k })))
    .sort((a, b) => b.measuredOn.localeCompare(a.measuredOn) || a.kind.localeCompare(b.kind));
  const r = BODY_RANGE[kind];

  async function remove(e: Entry & { kind: BodyKind }) {
    if (!(await confirm({ title: `${BODY_DE[e.kind].label} löschen?`, danger: true, confirm: "Löschen", message: `${fmt(e.kind, e.value)} vom ${deDay(e.measuredOn)} wird gelöscht.` }))) return;
    try { await api(`/players/${playerId}/body/${e.id}`, { method: "DELETE" }); toast.show("Wert gelöscht."); await load(); onChange(); }
    catch (err: any) { setError(err.message); }
  }

  return (
    <>
      <GroupedList title="Größe und Gewicht im Verlauf" footer={
        <WhoSees>Sehen alle, die dieses Profil sehen dürfen, nie andere Spieler oder Eltern im Team. Ein Wert je Tag; ein neuer Wert am selben Tag ersetzt den alten.</WhoSees>
      }>
        {entries.length === 0 && <Row>Noch keine Werte eingetragen.</Row>}
        {entries.map((e) => (
          <Row key={e.id} sub={deDay(e.measuredOn)} value={data.canEdit ? (
            <Button variant="plain" aria-label={`${BODY_DE[e.kind].label} vom ${deDay(e.measuredOn)} löschen`} onPress={() => remove(e)}><Trash2 size={18} aria-hidden /></Button>
          ) : undefined}>
            {BODY_DE[e.kind].label}: {fmt(e.kind, e.value)}
          </Row>
        ))}
      </GroupedList>
      {error && !adding && <Notice tone="error">{error}</Notice>}
      {data.canEdit && !adding && <Actions><Button onPress={() => { setError(""); setAdding(true); }}><Plus size={18} aria-hidden />Größe oder Gewicht eintragen</Button></Actions>}
      {data.canEdit && adding && (
        <Surface as="form" className={s.form} aria-label="Größe oder Gewicht eintragen" onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          setError("");
          try {
            await api(`/players/${playerId}/body`, { method: "POST", body: { kind, value: Number(String(f.get("value")).replace(",", ".")), measuredOn: String(f.get("measuredOn")) } });
            toast.show("Wert eingetragen.");
            setAdding(false);
            await load();
            onChange();
          } catch (err: any) { setError(err.message); }
        }}>
          <h2 className={s.label}>Größe oder Gewicht eintragen</h2>
          <div className={s.two}>
            <SelectField label="Was" value={kind} onChange={(e) => setKind(e.target.value as BodyKind)}>
              {BODY_KINDS.map((k) => <option key={k} value={k}>{BODY_DE[k].label} in {BODY_DE[k].unit}</option>)}
            </SelectField>
            <Field label={`${BODY_DE[kind].label} in ${BODY_DE[kind].unit}`} name="value" type="number" inputMode="decimal" required
              min={r.min} max={r.max} step={r.decimals ? 1 / 10 ** r.decimals : 1} hint={`${r.min} bis ${r.max}${r.decimals ? ", eine Nachkommastelle" : ""}`} />
            <Field label="Gemessen am" name="measuredOn" type="date" required defaultValue={today()} max={today()} />
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <Actions>
            <Button variant="primary" type="submit">Speichern</Button>
            <Button onPress={() => setAdding(false)}>Abbrechen</Button>
          </Actions>
        </Surface>
      )}
    </>
  );
}
