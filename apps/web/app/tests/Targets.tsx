"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Rows3, Trash2 } from "lucide-react";
import { TARGET_AGE, TARGET_POSITIONS, type AgeClass, type TargetPosition } from "@openhockey/shared";
import { api } from "../../lib/api";
import { parseDecimal } from "../../lib/decimal";
import { Actions, Button, Field, Notice, SelectField, useToast } from "../../lib/ui";
import { tx } from "../../lib/locale";
import { fmtNumber } from "../../lib/tests/TestHistory";
import st from "./tests.module.css";

export interface Target { ageFrom: number; ageTo: number; value: number; minValue: number | null; position: TargetPosition; areaId: string | null; label: string | null }
export interface Area { id: string; name: string; archived: boolean }
/** Antwort von GET /tests/catalog (M21: mit Altersklassen und Bereichen für die Richtwerte). */
export interface CatalogOf<T> { tests: T[]; canManage: boolean; settings: { ageBasis: "class" | "day"; ageClasses: AgeClass[]; custom: boolean }; areas: Area[] }
export interface Draft { ageFrom: string; ageTo: string; value: string; minValue: string; position: TargetPosition; areaId: string; label: string }

const toDraft = (t: Target): Draft => ({
  ageFrom: String(t.ageFrom), ageTo: String(t.ageTo), value: String(t.value), minValue: t.minValue === null ? "" : String(t.minValue),
  position: t.position, areaId: t.areaId ?? "", label: t.label ?? "",
});

/** Kurzfassung für die Katalogzeile, z. B. „U11: 5,0“ oder „U11: 5 (mind. 3)“. Nur allgemeine Richtwerte, die anderen als Anzahl. */
export function targetSummary(targets: Target[], decimals: number, spanne: (von: number, bis: number) => string, mindest: (wert: string) => string) {
  const general = targets.filter((x) => x.position === "all" && !x.areaId);
  // Werte je Jahrgang (z. B. aus einem Testpaket) füllten sonst die ganze Katalogzeile; die Übersicht zeigt sie als Tabelle.
  if (general.length > 7) return tx()("leistungstests.richtwerte.anzahl", { n: general.length });
  return general.map((x) => `${x.label ?? spanne(x.ageFrom, x.ageTo)}: ${fmtNumber(x.value, decimals)}${x.minValue !== null ? ` (${mindest(fmtNumber(x.minValue, decimals))})` : ""}`).join("; ");
}

/**
 * Offene Entwürfe je Test, damit ein Wechsel zu einem anderen Test und zurück nichts verwirft (#360). Gilt, solange die Seite offen ist;
 * gespeichert wird nur mit „Speichern“. Unveränderte Zeilen zählen nicht als Entwurf.
 */
export function useTargetDrafts() {
  const [drafts, setDrafts] = useState<Record<string, Draft[]>>({});
  const keep = (key: string, rows: Draft[] | null) => setDrafts((all) => { const next = { ...all }; if (rows) next[key] = rows; else delete next[key]; return next; });
  return { has: (key: string) => !!drafts[key], of: (key: string) => ({ draft: drafts[key], onDraft: (rows: Draft[] | null) => keep(key, rows) }) };
}

/**
 * M16 Teil C (D2), erweitert in M21 Teil A: Richtwerte eines Tests bearbeiten. Je Zeile Altersspanne, Zielwert, optional Mindestwert,
 * Position und Bereich. „Altersklassen einfügen“ legt für jede Altersklasse des Vereins eine leere Zeile an (keine mitgelieferten Zahlen, M21 D4).
 * Speichern ersetzt alle Richtwerte des Tests; Überschneidungen und unpassende Werte meldet der Server.
 */
export function TargetsEditor({ test, ageClasses, areas, draft, onDraft, onDone, onCancel }: {
  test: { key: string; name: string; unit: string | null; decimals: number; better: "higher" | "lower"; targets: Target[] };
  ageClasses: AgeClass[]; areas: Area[]; draft?: Draft[]; onDraft: (rows: Draft[] | null) => void; onDone: () => void; onCancel: () => void;
}) {
  const t = useTranslations("leistungstests.richtwerte");
  const toast = useToast();
  const stored = test.targets.map(toDraft);
  const rows = draft ?? stored;
  const setRows = (next: Draft[]) => onDraft(JSON.stringify(next) === JSON.stringify(stored) ? null : next);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (i: number, patch: Partial<Draft>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const empty = (c?: AgeClass): Draft => ({ ageFrom: c ? String(c.ageFrom) : "", ageTo: c ? String(c.ageTo) : "", value: "", minValue: "", position: "all", areaId: "", label: c?.name ?? "" });
  const unit = test.unit ? ` (${test.unit})` : "";

  function insertClasses() {
    const has = (c: AgeClass) => rows.some((r) => r.position === "all" && !r.areaId && Number(r.ageFrom) <= c.ageTo && c.ageFrom <= Number(r.ageTo));
    setRows([...rows, ...ageClasses.filter((c) => !has(c)).map(empty)]);
  }

  async function save() {
    if (saving) return;
    setError("");
    // Unlesbare Zahlen hier melden: als JSON würden sie zu null, und ein Mindestwert fiele still weg.
    const bad = rows.flatMap((r) => (r.value.trim() === "" ? [] : [r.value, r.minValue])).find((v) => Number.isNaN(parseDecimal(v)));
    if (bad !== undefined) { setError(t("keineZahl", { wert: bad.trim() })); return; }
    setSaving(true);
    try {
      const targets = rows.filter((r) => r.value.trim() !== "").map((r) => ({
        ageFrom: Number(r.ageFrom), ageTo: Number(r.ageTo), value: parseDecimal(r.value)!, minValue: parseDecimal(r.minValue),
        position: r.position, areaId: r.areaId || null, label: r.label.trim() || null,
      }));
      await api(`/tests/catalog/${test.key}/targets`, { method: "PUT", body: { targets } });
      toast.show(t("gespeichert"));
      onDraft(null);
      onDone();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div>
      <p className={st.formTitle}>{t("titel", { test: test.name })}</p>
      <p className={st.hint}>{test.better === "higher" ? t("hinweisMehr") : t("hinweisWeniger")}</p>
      {rows.length === 0 && <p className={st.hint}>{t("keine")}</p>}
      {rows.map((r, i) => (
        <fieldset key={i} className={st.targetRow} disabled={saving}>
          <legend className={st.targetLegend}>{r.label || (r.ageFrom && r.ageTo ? t("spanne", { von: r.ageFrom, bis: r.ageTo }) : t("neueZeile"))}</legend>
          <div className={st.targetGrid}>
            <Field label={t("ab")} type="number" inputMode="numeric" min={TARGET_AGE.min} max={TARGET_AGE.max} required value={r.ageFrom} onChange={(e) => set(i, { ageFrom: e.target.value })} />
            <Field label={t("bis")} type="number" inputMode="numeric" min={TARGET_AGE.min} max={TARGET_AGE.max} required value={r.ageTo} onChange={(e) => set(i, { ageTo: e.target.value })} />
            <Field label={`${t("ziel")}${unit}`} inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
            <Field label={`${t("mindest")}${unit}`} hint={t("mindestHinweis")} inputMode="decimal" value={r.minValue} onChange={(e) => set(i, { minValue: e.target.value })} />
            <SelectField label={t("position")} value={r.position} onChange={(e) => set(i, { position: e.target.value as TargetPosition })}>
              {TARGET_POSITIONS.map((p) => <option key={p} value={p}>{t(`positionen.${p}`)}</option>)}
            </SelectField>
            {areas.length > 0 && (
              <SelectField label={t("bereich")} value={r.areaId} onChange={(e) => set(i, { areaId: e.target.value })}>
                <option value="">{t("alleBereiche")}</option>
                {areas.filter((x) => !x.archived || x.id === r.areaId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </SelectField>
            )}
            <Field label={t("label")} hint={t("labelHinweis")} maxLength={40} value={r.label} onChange={(e) => set(i, { label: e.target.value })} />
            <Button variant="plain" isDisabled={saving} aria-label={t("entfernen", { von: r.ageFrom, bis: r.ageTo })} onPress={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>
          </div>
        </fieldset>
      ))}
      {rows.some((r) => r.value.trim() === "") && <p className={st.hint}>{t("leerHinweis")}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button isDisabled={saving} onPress={insertClasses}><Rows3 size={18} aria-hidden />{t("klassenEinfuegen")}</Button>
        <Button isDisabled={saving} onPress={() => setRows([...rows, empty()])}><Plus size={18} aria-hidden />{t("hinzu")}</Button>
        <Button variant="primary" isDisabled={saving} onPress={save}>{t("speichern")}</Button>
        <Button variant="plain" isDisabled={saving} onPress={() => { onDraft(null); onCancel(); }}>{t("abbrechen")}</Button>
      </Actions>
    </div>
  );
}
