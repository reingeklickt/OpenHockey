"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { CareerConfirmation, CareerCounts, CareerImportResult, CareerImportSection } from "@openhockey/shared";
import { api } from "./api";
import { readText } from "./readFile";
import { Actions, Button, Notice, Surface, Toggle, useToast } from "./ui";
import { numericDay } from "./views";
import c from "./career.module.css";
import f from "./fitness.module.css";

const isChange = (x: CareerImportSection) => x.status === "new" || x.status === "newer";

/**
 * Karrieredatei einlesen (docs/Karrieredatei.md), im Profil und unter „Mein Konto“, „Meine Daten“. Erst Vorschau, dann übernehmen. Der Server
 * rechnet beides mit demselben Code und sagt, was bestätigt werden muss.
 */
export function CareerImport({ playerId, firstName, label, onImported }: { playerId: string; firstName: string; label: string; onImported?: () => void }) {
  const t = useTranslations("karriere.einlesen");
  const toast = useToast();
  const [file, setFile] = useState<unknown>(null);
  const [preview, setPreview] = useState<CareerImportResult | null>(null);
  const [confirmed, setConfirmed] = useState<CareerConfirmation[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "check" | "apply">("");
  /** Antworten zu einer abgebrochenen oder überholten Prüfung zählen nicht mehr. */
  const run = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (preview) heading.current?.focus(); }, [preview]);
  const reset = () => { run.current++; setFile(null); setPreview(null); setConfirmed([]); setError(""); setBusy(""); };
  const close = () => { reset(); input.current?.focus(); };

  async function send(content: unknown, apply: boolean) {
    const mine = ++run.current;
    setBusy(apply ? "apply" : "check"); setError("");
    try {
      const r = await api<CareerImportResult>(`/players/${playerId}/career/import`, { method: "POST", body: { file: content, apply, confirmed: apply ? confirmed : [] } });
      if (mine !== run.current) return;
      if (!apply) { setPreview(r); return; }
      onImported?.();
      // Inzwischen kann ein anderes Fenster dieselbe oder eine neuere Datei eingelesen haben: Dann zählt, was wirklich geschah (#412).
      if (!r.sections.some(isChange)) { setPreview(r); return; }
      const kept = r.sections.filter((x, i) => preview?.sections[i] && isChange(preview.sections[i]) && !isChange(x)).map((x) => x.club);
      toast.show(kept.length ? t("teilsUebernommen", { firstName, vereine: kept.join(", ") }) : t("uebernommen", { firstName }));
      close();
    } catch (e) { if (mine === run.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (mine === run.current) setBusy(""); }
  }

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    reset();
    const mine = run.current;
    let content: unknown;
    try {
      const text = await readText(chosen);
      try { content = JSON.parse(text); } catch { throw new Error(t("keineDatei")); }
    } catch (e) { if (mine === run.current) setError((e as Error).message); return; }
    if (mine !== run.current) return;
    setFile(content);
    await send(content, false);
  }

  const counts = (n: CareerCounts) => t("anzahl", { stationen: n.stations, saisons: n.seasons, tests: n.tests, erfolge: n.honours });
  const name = preview ? `${preview.player.firstName} ${preview.player.lastName}`.trim() : "";
  const changes = preview?.sections.some(isChange);
  return (
    <div>
      <label className={f.fileLabel}>
        <Upload size={18} aria-hidden />{label}
        <input ref={input} className={f.file} type="file" accept=".json,application/json" disabled={busy === "apply"}
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {busy && <p role="status">{t(busy === "apply" ? "wirdUebernommen" : "wirdGeprueft")}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {preview && (
        <Surface>
          <h3 ref={heading} tabIndex={-1} className={c.previewTitle}>{t("vorschau", { name })}</h3>
          <p className={c.note}>{t("geboren", { datum: numericDay(preview.player.birthDate) })}</p>
          {preview.lastNameDiffers && <Notice tone="warning">{t("andererNachname", { firstName })}</Notice>}
          <ul className={c.preview}>
            {preview.sections.map((x, i) => (
              <li key={i}>
                <strong>{x.club}</strong>
                <span className={c.note}>{t(`status.${x.status}`, { datum: numericDay(x.updatedAt.slice(0, 10)) })}</span>
                {isChange(x) && <span>{x.before ? t("nachher", { anzahl: counts(x.counts) }) : counts(x.counts)}</span>}
                {x.before && <span className={c.note}>{t("vorher", { anzahl: counts(x.before) })}</span>}
                {x.lost > 0 && <Notice tone="warning">{t("fehlt", { n: x.lost })}</Notice>}
              </li>
            ))}
          </ul>
          {!changes ? <p>{t("nichtsNeues")}</p> : (
            <>
              <p className={c.note}>{t("nichtGeprueft")}</p>
              {preview.needs.map((n) => (
                <Toggle key={n} label={t(`bestaetigen.${n}`, { firstName, name, datum: numericDay(preview.player.birthDate) })} disabled={busy === "apply"}
                  checked={confirmed.includes(n)} onChange={(on) => setConfirmed((all) => (on ? [...all, n] : all.filter((y) => y !== n)))} />
              ))}
            </>
          )}
          <Actions>
            {changes && <Button variant="primary" isDisabled={!!busy || preview.needs.some((n) => !confirmed.includes(n))} onPress={() => send(file, true)}>{t("uebernehmen")}</Button>}
            <Button isDisabled={busy === "apply"} onPress={close}>{t(changes ? "abbrechen" : "schliessen")}</Button>
          </Actions>
        </Surface>
      )}
    </div>
  );
}
