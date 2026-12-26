"use client";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Upload } from "lucide-react";
import type { TestPackageResult } from "@openhockey/shared";
import { api } from "../../lib/api";
import { readText } from "../../lib/readFile";
import { isTestPackage, packageErrorText } from "../../lib/tests/packageError";
import { Actions, Button, LoadError, Notice, Section, SelectField, Surface, useToast } from "../../lib/ui";
import type { Area } from "./Targets";
import st from "./tests.module.css";

/**
 * Testpaket (docs/Testpakete.md): Tests, Testsets und Richtwerte aus einer Datei, z. B. Vorgaben eines Verbands. Erst Vorschau, dann
 * übernehmen. Der Server rechnet die Vorschau mit demselben Code wie das Übernehmen.
 */
export function Packages({ areas, onImported }: { areas: Area[]; onImported: () => void }) {
  const t = useTranslations("leistungstests.paket");
  const toast = useToast();
  const [pkg, setPkg] = useState<unknown>(null);
  const [preview, setPreview] = useState<TestPackageResult | null>(null);
  const [area, setArea] = useState("");
  const [error, setError] = useState("");
  /** Bereich, zu dem die Vorschau gehört; `null`, solange keine passende da ist. Nur dann lässt sich übernehmen (#261). */
  const [checked, setChecked] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "apply">("");
  /** Antworten zu einer abgebrochenen oder überholten Prüfung zählen nicht mehr (#262). */
  const run = useRef(0);
  const reset = () => { run.current++; setPkg(null); setPreview(null); setChecked(null); setArea(""); setError(""); setBusy(""); };

  async function send(content: unknown, womenAreaId: string, apply: boolean) {
    const mine = ++run.current;
    setBusy(apply ? "apply" : "check"); setError("");
    if (!apply) setChecked(null);
    try {
      const r = await api<TestPackageResult>("/tests/packages", { method: "POST", body: { package: content, womenAreaId: womenAreaId || null, apply } });
      if (mine !== run.current) return;
      if (apply) { toast.show(t("uebernommen")); reset(); onImported(); }
      else { setPreview(r); setChecked(womenAreaId); }
    } catch (e) { if (mine === run.current) setError(packageErrorText(e, content)); }
    finally { if (mine === run.current) setBusy(""); }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    reset();
    const mine = run.current;
    let text: string;
    try { text = await readText(file); } catch (e) { if (mine === run.current) setError((e as Error).message); return; }
    if (mine !== run.current) return;
    let content: unknown;
    try { content = JSON.parse(text); } catch { setError(t("keinPaket")); return; }
    if (!isTestPackage(content)) { setError(t("keinPaket")); return; }
    setPkg(content);
    await send(content, "", false);
  }

  const lines = !preview ? [] : ([
    ["neueTests", preview.newTests], ["gekennzeichnet", preview.markedTests], ["eingeblendet", preview.shownTests],
    ["neueSets", preview.newPrograms], ["ersetzteSets", preview.replacedPrograms], ["ersetzteWerte", preview.replacedTargets],
  ] as const).filter(([, names]) => names.length);

  return (
    <Section title={t("titel")}>
      <p className={st.hint}>{t("hinweis")}</p>
      <label className={st.fileLabel}>
        <Upload size={18} aria-hidden />{t("datei")}
        <input className={st.file} type="file" accept=".json,application/json" disabled={busy === "apply"}
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {error && (pkg && checked === null ? <LoadError onRetry={() => void send(pkg, area, false)}>{error}</LoadError> : <Notice tone="error">{error}</Notice>)}
      {busy && <p role="status">{t(busy === "apply" ? "wirdUebernommen" : "wirdGeprueft")}</p>}
      {preview && (
        <Surface>
          <h3 className={st.formTitle}>{preview.name}</h3>
          {preview.source && <p className={st.hint}>{t("quelle", { quelle: preview.source })}</p>}
          {checked !== null && (
            <>
              <p>{t("werte", { n: preview.targets })}</p>
              <ul className={st.errors}>{lines.map(([k, names]) => <li key={k}>{t(k, { namen: names.join(", ") })}</li>)}</ul>
            </>
          )}
          {preview.womenTargets > 0 && (
            <SelectField label={t("frauen")} hint={areas.length ? t("frauenHinweis", { n: preview.womenTargets }) : t("frauenKeinBereich", { n: preview.womenTargets })}
              value={area} disabled={busy === "apply"} onChange={(e) => { setArea(e.target.value); void send(pkg, e.target.value, false); }}>
              <option value="">{t("frauenOhne")}</option>
              {areas.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </SelectField>
          )}
          <Actions>
            <Button variant="primary" isDisabled={!!busy || checked === null} onPress={() => send(pkg, area, true)}>{t("uebernehmen")}</Button>
            <Button variant="plain" isDisabled={busy === "apply"} onPress={reset}>{t("abbrechen")}</Button>
          </Actions>
        </Surface>
      )}
    </Section>
  );
}
