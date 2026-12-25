"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { BODY_DE, BODY_KINDS, BODY_RANGE, type BodyKind } from "@openhockey/shared";
import { BODY_KIND_L } from "./labels";
import { api } from "./api";
import { parseDecimal } from "./decimal";
import { DecimalField } from "./DecimalField";
import { appLocale, tx } from "./locale";
import { Actions, Button, Field, GroupedList, Notice, Row, SelectField, Surface, useConfirm, useToast, WhoSees } from "./ui";
import { numericDay } from "./views";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "../app/verwaltung.module.css";

interface Entry { id: string; value: number; measuredOn: string }
interface Body { enabled: boolean; canEdit: boolean; height: Entry[]; weight: Entry[]; sittingHeight: Entry[]; bmi: number | null }

const fmt = (kind: BodyKind, v: number) => `${v.toLocaleString(appLocale(), { maximumFractionDigits: BODY_RANGE[kind].decimals })} ${BODY_DE[kind].unit}`;
/** Heute als JJJJ-MM-TT in der Zeitzone des Geräts (Vorbelegung des Datumsfelds). */
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/**
 * M16 Teil A: Größe und Gewicht als Verlauf mit Datum (Plan docs/M16-Plan.md), seit M21 auch Sitzhöhe und BMI (nur Anzeige, ab 18). Nur mit Vereinsschalter; eintragen und löschen
 * dürfen Trainerstab, Admin und Kader oder Spieler/Eltern, wenn der Verein Größe und Gewicht zur Selbstpflege freigegeben hat.
 */
export function BodyHistory({ playerId, onChange }: { playerId: string; onChange: () => void }) {
  const t = useTranslations("koerpermasse");
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Body | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<BodyKind>("height");
  const [error, setError] = useState("");
  const loading = useSectionLoad();
  const load = useCallback(() => api<Body>(`/players/${playerId}/body`).then(setData).catch((e) => { setData(null); loading.fail(e); }), [playerId]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("groesseUndGewichtIm")} load={loading} retry={load} />;
  if (!data?.enabled) return null;
  const entries = BODY_KINDS.flatMap((k) => data[k].map((e) => ({ ...e, kind: k })))
    .sort((a, b) => b.measuredOn.localeCompare(a.measuredOn) || a.kind.localeCompare(b.kind));
  const r = BODY_RANGE[kind];

  async function remove(e: Entry & { kind: BodyKind }) {
    if (!(await confirm({ title: t("loeschen", { label: BODY_KIND_L[e.kind] }), danger: true, confirm: t("loeschen2"), message: t("vomWirdGeloescht", { v1: fmt(e.kind, e.value), v2: numericDay(e.measuredOn) }) }))) return;
    try { await api(`/players/${playerId}/body/${e.id}`, { method: "DELETE" }); toast.show(t("wertGeloescht")); await load(); onChange(); }
    catch (err: any) { setError(err.message); }
  }

  return (
    <>
      <GroupedList title={t("groesseUndGewichtIm")} footer={
        <WhoSees>{t("sehenAlleDieDieses")}</WhoSees>
      }>
        {entries.length === 0 && <Row>{t("nochKeineWerteEingetragen")}</Row>}
        {data.bmi != null && <Row>{t("bmi", { value: data.bmi.toLocaleString(appLocale(), { maximumFractionDigits: 1 }) })}</Row>}
        {entries.map((e) => (
          <Row key={e.id} sub={numericDay(e.measuredOn)} value={data.canEdit ? (
            <Button variant="plain" aria-label={t("vomLoeschen", { label: BODY_KIND_L[e.kind], v2: numericDay(e.measuredOn) })} onPress={() => remove(e)}><Trash2 size={18} aria-hidden /></Button>
          ) : undefined}>
            {BODY_KIND_L[e.kind]}: {fmt(e.kind, e.value)}
          </Row>
        ))}
      </GroupedList>
      {error && !adding && <Notice tone="error">{error}</Notice>}
      {data.canEdit && !adding && <Actions><Button onPress={() => { setError(""); setAdding(true); }}><Plus size={18} aria-hidden />{t("groesseOderGewichtEintragen")}</Button></Actions>}
      {data.canEdit && adding && (
        <Surface as="form" className={s.form} aria-label={t("groesseOderGewichtEintragen")} onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          setError("");
          try {
            await api(`/players/${playerId}/body`, { method: "POST", body: { kind, value: parseDecimal(String(f.get("value"))), measuredOn: String(f.get("measuredOn")) } });
            toast.show(t("wertEingetragen"));
            setAdding(false);
            await load();
            onChange();
          } catch (err: any) { setError(err.message); }
        }}>
          <h2 className={s.label}>{t("groesseOderGewichtEintragen")}</h2>
          <div className={s.two}>
            <SelectField label={t("was")} value={kind} onChange={(e) => setKind(e.target.value as BodyKind)}>
              {BODY_KINDS.map((k) => <option key={k} value={k}>{t("in", { label: BODY_KIND_L[k], unit: BODY_DE[k].unit })}</option>)}
            </SelectField>
            <DecimalField label={t("in", { label: BODY_KIND_L[kind], unit: BODY_DE[kind].unit })} name="value" required min={r.min} max={r.max}
              hint={`${tx()("allgemein.vonBis", { from: r.min, to: r.max })}${r.decimals ? t("eineNachkommastelle") : ""}`} />
            <Field label={t("gemessenAm")} name="measuredOn" type="date" required defaultValue={today()} max={today()} />
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <Actions>
            <Button variant="primary" type="submit">{t("speichern")}</Button>
            <Button onPress={() => setAdding(false)}>{t("abbrechen")}</Button>
          </Actions>
        </Surface>
      )}
    </>
  );
}
