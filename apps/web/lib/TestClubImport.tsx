"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Upload } from "lucide-react";
import { api } from "./api";
import { readText } from "./readFile";
import { Actions, Button, Field, Notice, Section, Surface } from "./ui";
import f from "./fitness.module.css";
import v from "../app/verwaltung.module.css";

export interface TestClubResult {
  name: string; shiftedWeeks: number; admins: { name: string; email: string }[];
  counts: { users: number; teams: number; players: number; events: number; games: number; measurements: number };
}

/** Datei wählen, Vorschau vom Server, Passwort, Anlegen (docs/Testverein-Datei.md). Für Einstellungen und Ersteinrichtung. */
export function TestClubForm({ path, extra, onStart, onDone }: { path: string; extra?: Record<string, unknown>; onStart?: () => void; onDone: (r: TestClubResult, password: string) => void }) {
  const t = useTranslations("einstellungen");
  const [file, setFile] = useState<unknown>(null);
  const [preview, setPreview] = useState<TestClubResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reset = () => { setFile(null); setPreview(null); setError(""); };

  async function send(content: unknown, password?: string) {
    setBusy(true); setError("");
    try {
      const r = await api<TestClubResult>(path, { method: "POST", body: { ...extra, file: content, apply: password !== undefined, password } });
      if (password === undefined) setPreview(r);
      else { reset(); onDone(r, password); }
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    reset(); onStart?.();
    let text: string;
    try { text = await readText(chosen); } catch (e) { setError((e as Error).message); return; }
    let content: unknown;
    try { content = JSON.parse(text); } catch { setError(t("testvereinKeineDatei")); return; }
    setFile(content);
    await send(content);
  }

  return (
    <>
      <label className={f.fileLabel}>
        <Upload size={18} aria-hidden />{t("testvereinDatei")}
        <input className={f.file} type="file" accept=".json,application/json" disabled={busy}
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {busy && !preview && <p role="status">{t("testvereinPruefen")}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {preview && (
        <Surface as="form" className={v.form} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void send(file, String(new FormData(e.currentTarget).get("password")));
        }}>
          <h3>{preview.name}</h3>
          <p>{t("testvereinInhalt", preview.counts)}</p>
          {preview.shiftedWeeks > 0 && <p>{t("testvereinWochen", { n: preview.shiftedWeeks })}</p>}
          <Field label={t("testvereinPasswort")} name="password" type="password" minLength={10} maxLength={128} autoComplete="new-password" required hint={t("testvereinPasswortHinweis")} />
          <Actions>
            <Button variant="primary" type="submit" isDisabled={busy}>{t("testvereinAnlegen")}</Button>
            <Button variant="plain" onPress={reset} isDisabled={busy}>{t("testvereinAbbrechen")}</Button>
          </Actions>
        </Surface>
      )}
    </>
  );
}

/** Abschnitt in den Einstellungen: Testverein neben dem eigenen anlegen. */
export function TestClubImport() {
  const t = useTranslations("einstellungen");
  const [done, setDone] = useState<TestClubResult | null>(null);
  return (
    <Section title={t("testvereinTitel")} label={t("testverein")}>
      <p className={v.lead}>{t("testvereinHinweis")}</p>
      <TestClubForm path="/club/test-club-import" onStart={() => setDone(null)} onDone={(r) => setDone(r)} />
      {done && (
        <Notice tone="success">
          {t("testvereinFertig", { name: done.name })}
          <ul>{done.admins.map((a) => <li key={a.email}>{a.email} ({a.name})</li>)}</ul>
        </Notice>
      )}
    </Section>
  );
}
