"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Pencil, Plus, Sparkles } from "lucide-react";
import { ASSESSMENT_SCALE } from "@openhockey/shared";
import { api } from "../api";
import { useOpenForms } from "../open-forms";
import { SectionLoadError, useSectionLoad } from "../section-load";
import { Actions, Button, Field, Notice, Section, SelectField, Surface, useToast } from "../ui";
import type { Criterion } from "./types";
import s from "./assessments.module.css";

/** Unabhängig von Titel und Sprache; „Kriterien anlegen“ beim Spieler verweist hierher. */
const ANCHOR = "kriterien";

/** Kriterien des Vereins: anlegen, ändern, ordnen, archivieren. Archivieren lässt sich zurücknehmen, gelöscht wird nichts. */
export function Criteria() {
  const t = useTranslations("einschaetzungen.kriterien");
  const toast = useToast();
  const loading = useSectionLoad();
  const [rows, setRows] = useState<Criterion[] | null>(null);
  const forms = useOpenForms();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<{ criteria: Criterion[] }>("/assessment-criteria").then((r) => setRows(r.criteria)).catch(loading.fail), []);
  useEffect(() => { void load(); }, [load]);
  // Der Abschnitt entsteht erst nach dem Laden, der Browser findet den Anker aus der Adresse (/einschaetzungen#kriterien) dann nicht mehr selbst.
  const ready = rows !== null;
  useEffect(() => { if (ready && window.location.hash === `#${ANCHOR}`) document.getElementById(ANCHOR)?.scrollIntoView(); }, [ready]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!rows) return null;
  const active = rows.filter((r) => !r.archived);
  const archived = rows.filter((r) => r.archived);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true); setError("");
    try { await fn(); if (done) toast.show(done); } catch (e: any) { setError(e.message); }
    await load(); setBusy(false);
  }
  const archive = (c: Criterion, on: boolean) => act(() => api(`/assessment-criteria/${c.id}`, { method: "PATCH", body: { archived: on } }), on ? t("archiviert", { name: c.name }) : t("wiederDa", { name: c.name }));
  const move = (i: number, by: number) => {
    const ids = active.map((c) => c.id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    return act(() => api("/assessment-criteria/order", { method: "PUT", body: { ids } }));
  };
  const done = (key: string) => (saved: boolean) => { forms.close(key); if (saved) { toast.show(t("gespeichert")); void load(); } };

  return (
    <Section title={t("titel")} anchor={ANCHOR}>
      <Surface>
        <p className={s.hint}>{t("text")}</p>
        {active.length > 0 && (
          <ul className={s.criteria}>
            {active.map((c, i) => (forms.has(c.id) ? <li key={c.id}><CriterionForm item={c} onDone={done(c.id)} /></li> : (
              <li key={c.id} className={s.row}>
                <span className={s.rowMain}>{c.name}<span className={s.rowSub}>{[c.hint, t("skala", { max: c.scaleMax })].filter(Boolean).join(", ")}</span></span>
                <Button variant="plain" aria-label={t("hoch", { name: c.name })} isDisabled={busy || i === 0} onPress={() => move(i, -1)}><ArrowUp size={18} aria-hidden /></Button>
                <Button variant="plain" aria-label={t("runter", { name: c.name })} isDisabled={busy || i === active.length - 1} onPress={() => move(i, 1)}><ArrowDown size={18} aria-hidden /></Button>
                <Button variant="plain" aria-label={t("aendern", { name: c.name })} isDisabled={busy} onPress={() => forms.open(c.id)}><Pencil size={18} aria-hidden /></Button>
                <Button variant="plain" aria-label={t("archivieren", { name: c.name })} isDisabled={busy} onPress={() => archive(c, true)}><Archive size={18} aria-hidden /></Button>
              </li>
            )))}
          </ul>
        )}
        {forms.has("new") && <CriterionForm item={null} onDone={done("new")} />}
        {error && <Notice tone="error">{error}</Notice>}
        {!forms.has("new") && (
          <Actions>
            {rows.length === 0 && <Button variant="primary" isDisabled={busy} onPress={() => act(() => api("/assessment-criteria/suggested", { method: "POST" }), t("uebernommen"))}><Sparkles size={18} aria-hidden />{t("vorschlaege")}</Button>}
            <Button isDisabled={busy} onPress={() => forms.open("new")}><Plus size={18} aria-hidden />{t("neu")}</Button>
          </Actions>
        )}
        {archived.length > 0 && (
          <>
            <h3 className={s.label}>{t("archiv")}</h3>
            <ul className={s.criteria}>
              {archived.map((c) => (
                <li key={c.id} className={s.row}>
                  <span className={s.rowMain}>{c.name}</span>
                  <Button variant="plain" aria-label={t("zurueckholen", { name: c.name })} isDisabled={busy} onPress={() => archive(c, false)}><ArchiveRestore size={18} aria-hidden /></Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Surface>
    </Section>
  );
}

function CriterionForm({ item, onDone }: { item: Criterion | null; onDone: (saved: boolean) => void }) {
  const t = useTranslations("einschaetzungen.kriterien");
  const [name, setName] = useState(item?.name ?? "");
  const [hint, setHint] = useState(item?.hint ?? "");
  const [scaleMax, setScaleMax] = useState(item?.scaleMax ?? ASSESSMENT_SCALE.default);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError("");
    try {
      await api(item ? `/assessment-criteria/${item.id}` : "/assessment-criteria", { method: item ? "PATCH" : "POST", body: { name, hint, scaleMax } });
      onDone(true);
    } catch (err: any) { setError(err.message); } finally { setSaving(false); }
  }
  return (
    <form onSubmit={submit} aria-label={item ? t("aendern", { name: item.name }) : t("neu")}>
      <div className={s.pair}>
        <Field label={t("name")} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <SelectField label={t("punkte")} value={scaleMax} onChange={(e) => setScaleMax(Number(e.target.value))}>
          {Array.from({ length: ASSESSMENT_SCALE.max - ASSESSMENT_SCALE.min + 1 }, (_, i) => i + ASSESSMENT_SCALE.min).map((n) => <option key={n} value={n}>{t("skala", { max: n })}</option>)}
        </SelectField>
      </div>
      <Field label={t("hinweis")} maxLength={200} value={hint} onChange={(e) => setHint(e.target.value)} autoComplete="off" />
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving}>{t("speichern")}</Button>
        <Button type="button" onPress={() => onDone(false)}>{t("abbrechen")}</Button>
      </Actions>
    </form>
  );
}
