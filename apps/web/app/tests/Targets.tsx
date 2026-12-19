"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { TARGET_AGE } from "@openhockey/shared";
import { api } from "../../lib/api";
import { Actions, Button, Field, Notice, useToast } from "../../lib/ui";
import { fmtNumber } from "../../lib/tests/TestHistory";
import st from "./tests.module.css";

export interface Target { ageFrom: number; ageTo: number; value: number; label: string | null }
interface Draft { ageFrom: string; ageTo: string; value: string; label: string }

const toDraft = (t: Target): Draft => ({ ageFrom: String(t.ageFrom), ageTo: String(t.ageTo), value: String(t.value), label: t.label ?? "" });

/** Kurzfassung für die Katalogzeile, z. B. „9–10 Jahre: 5,0“. */
export function targetSummary(targets: Target[], decimals: number, spanne: (von: number, bis: number) => string) {
  return targets.map((x) => `${x.label ?? spanne(x.ageFrom, x.ageTo)}: ${fmtNumber(x.value, decimals)}`).join(" · ");
}

/**
 * M16 Teil C (D2): Richtwerte eines Tests je Altersspanne bearbeiten. Speichern ersetzt alle Richtwerte des Tests;
 * Überschneidungen und unpassende Werte meldet der Server. Pflegt, wer den Testkatalog pflegt.
 */
export function TargetsEditor({ test, onDone, onCancel }: {
  test: { key: string; name: string; unit: string | null; decimals: number; targets: Target[] }; onDone: () => void; onCancel: () => void;
}) {
  const t = useTranslations("leistungstests.richtwerte");
  const toast = useToast();
  const [rows, setRows] = useState<Draft[]>(test.targets.map(toDraft));
  const [error, setError] = useState("");
  const set = (i: number, patch: Partial<Draft>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save() {
    setError("");
    try {
      const targets = rows.map((r) => ({
        ageFrom: Number(r.ageFrom), ageTo: Number(r.ageTo), value: Number(r.value.replace(",", ".")), label: r.label.trim() || null,
      }));
      await api(`/tests/catalog/${test.key}/targets`, { method: "PUT", body: { targets } });
      toast.show(t("gespeichert"));
      onDone();
    } catch (e: any) { setError(e.message); }
  }

  return (
    <div>
      <p className={st.formTitle}>{t("titel", { test: test.name })}</p>
      <p className={st.hint}>{t("hinweis")}</p>
      {rows.length === 0 && <p className={st.hint}>{t("keine")}</p>}
      {rows.map((r, i) => (
        <div key={i} className={st.inlineForm}>
          <Field label={t("ab")} type="number" inputMode="numeric" min={TARGET_AGE.min} max={TARGET_AGE.max} required value={r.ageFrom} onChange={(e) => set(i, { ageFrom: e.target.value })} />
          <Field label={t("bis")} type="number" inputMode="numeric" min={TARGET_AGE.min} max={TARGET_AGE.max} required value={r.ageTo} onChange={(e) => set(i, { ageTo: e.target.value })} />
          <Field label={test.unit ? t("wert", { einheit: test.unit }) : t("wertOhneEinheit")} inputMode="decimal" required value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
          <Field label={t("label")} hint={t("labelHinweis")} maxLength={40} value={r.label} onChange={(e) => set(i, { label: e.target.value })} />
          <Button variant="plain" aria-label={t("entfernen", { von: r.ageFrom, bis: r.ageTo })} onPress={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>
        </div>
      ))}
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button onPress={() => setRows([...rows, { ageFrom: "", ageTo: "", value: "", label: "" }])}><Plus size={18} aria-hidden />{t("hinzu")}</Button>
        <Button variant="primary" onPress={save}>{t("speichern")}</Button>
        <Button variant="plain" onPress={onCancel}>{t("abbrechen")}</Button>
      </Actions>
    </div>
  );
}
