"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "./api";
import { parseDecimal } from "./decimal";
import { DecimalField } from "./DecimalField";
import { appLocale, tx } from "./locale";
import { Actions, Button, Field, GroupedList, Notice, Row, Surface, useConfirm, useToast, WhoSees } from "./ui";
import { numericDay } from "./views";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "../app/verwaltung.module.css";

interface Def { key: string; name: string; unit: string; min: number; max: number; decimals: number }
interface Entry { id: string; key: string; value: number; measuredOn: string }
interface Vitals { consent: string; oldEnough: boolean; canEdit: boolean; definitions: Def[]; entries: Entry[] }

/** Heute als JJJJ-MM-TT in der Zeitzone des Geräts (Vorbelegung des Datumsfelds). */
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/**
 * M21 Teil B: Körper- und Vitalwerte (Gesundheitsdaten) im Spielerprofil. Die API antwortet 404, wenn das Modul aus ist oder
 * die Person die Werte nicht sehen darf; dann zeigt der Abschnitt nichts. Eintragen nur mit Einwilligung und ab 14.
 */
export function VitalHistory({ playerId }: { playerId: string }) {
  const t = useTranslations("vitalwerte");
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Vitals | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const loading = useSectionLoad();
  const load = useCallback(() => api<Vitals>(`/players/${playerId}/vitals`).then(setData).catch((e) => { setData(null); loading.fail(e); }), [playerId]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!data) return null;
  const def = new Map(data.definitions.map((d) => [d.key, d]));
  const fmt = (e: Entry) => {
    const d = def.get(e.key);
    return `${e.value.toLocaleString(appLocale(), { maximumFractionDigits: d?.decimals ?? 1 })} ${d?.unit ?? ""}`.trim();
  };
  const days = [...new Set(data.entries.map((e) => e.measuredOn))];

  async function remove(e: Entry) {
    const name = def.get(e.key)?.name ?? e.key;
    if (!(await confirm({ title: t("loeschenTitel", { name }), danger: true, confirm: t("loeschen"), message: e.key.startsWith("vital_bp_") ? t("loeschenBlutdruck", { day: numericDay(e.measuredOn) }) : t("loeschenText", { value: fmt(e), day: numericDay(e.measuredOn) }) }))) return;
    try { await api(`/players/${playerId}/vitals/${e.id}`, { method: "DELETE" }); toast.show(t("geloescht")); await load(); }
    catch (err: any) { setError(err.message); }
  }

  const hint = !data.oldEnough ? t("zuJung") : data.consent !== "ok" ? t("ohneEinwilligung") : null;
  return (
    <>
      <GroupedList title={t("titel")} footer={<WhoSees>{t("werSieht")}</WhoSees>}>
        {hint && <Row>{hint}</Row>}
        {!hint && days.length === 0 && <Row>{t("nochKeine")}</Row>}
        {days.map((day) => data.entries.filter((e) => e.measuredOn === day).map((e) => (
          <Row key={e.id} sub={numericDay(day)} value={data.canEdit ? (
            <Button variant="plain" aria-label={t("loeschenAria", { name: def.get(e.key)?.name ?? e.key, day: numericDay(day) })} onPress={() => remove(e)}><Trash2 size={18} aria-hidden /></Button>
          ) : undefined}>
            {def.get(e.key)?.name ?? e.key}: {fmt(e)}
          </Row>
        )))}
      </GroupedList>
      {error && !adding && <Notice tone="error">{error}</Notice>}
      {data.canEdit && !adding && <Actions><Button onPress={() => { setError(""); setAdding(true); }}><Plus size={18} aria-hidden />{t("eintragen")}</Button></Actions>}
      {data.canEdit && adding && (
        <Surface as="form" className={s.form} aria-label={t("eintragen")} onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          const values: Record<string, number> = {};
          for (const d of data.definitions) {
            const v = parseDecimal(String(f.get(d.key) ?? ""));
            if (v !== null) values[d.key] = v;
          }
          setError("");
          try {
            await api(`/players/${playerId}/vitals`, { method: "POST", body: { measuredOn: String(f.get("measuredOn")), values } });
            toast.show(t("gespeichert"));
            setAdding(false);
            await load();
          } catch (err: any) { setError(err.message); }
        }}>
          <h2 className={s.label}>{t("eintragen")}</h2>
          <p className={s.hint}>{t("formHinweis")}</p>
          <div className={s.two}>
            <Field label={t("gemessenAm")} name="measuredOn" type="date" required defaultValue={today()} max={today()} />
            {data.definitions.map((d) => (
              <DecimalField key={d.key} label={t("feld", { name: d.name, unit: d.unit })} name={d.key} min={d.min} max={d.max} hint={tx()("allgemein.vonBis", { from: d.min, to: d.max })} />
            ))}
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
