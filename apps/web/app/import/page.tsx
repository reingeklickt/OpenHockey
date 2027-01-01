"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { api, download, useMe } from "../../lib/api";
import { readText } from "../../lib/readFile";
import { serverText } from "../../lib/locale";
import { Actions, Button, Loading, Notice, Section, SelectField, Shell, Surface } from "../../lib/ui";
import f from "../../lib/fitness.module.css";
import v from "../verwaltung.module.css";
import st from "./import.module.css";

interface Kind { id: string; columns: { key: string; required: boolean }[] }
interface Line { line: number; message: string }
interface Result { applied: boolean; counts: { new: number; updated: number; exists: number; invites: number }; errors: Line[]; errorCount: number; warnings: Line[]; warningCount: number }
const MAX_BYTES = 1024 * 1024;

/** „Daten importieren“ (docs/Datenimport.md): Bereich wählen, Vorlage laden, Datei prüfen, übernehmen. Der Server prüft und schreibt. */
export default function DataImport() {
  const t = useTranslations("datenimport");
  const tn = useTranslations("nav");
  const me = useMe();
  const [kinds, setKinds] = useState<Kind[] | null>(null);
  const [id, setId] = useState("");
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Antworten zu einer inzwischen abgewählten Datei oder einem anderen Bereich zählen nicht mehr. */
  const run = useRef(0);
  const load = () => { setError(""); return api<Kind[]>("/imports").then((x) => { setKinds(x);
    // `?bereich=` wählt einen Bereich vor, z. B. von der Seite „Mitglieder“ aus.
    const wanted = new URLSearchParams(window.location.search).get("bereich");
    setId((old) => old || x.find((k) => k.id === wanted)?.id || x[0]!.id);
  }).catch((e) => setError(e.message)); };
  useEffect(() => { if (me?.isAdmin) void load(); }, [me?.isAdmin]);
  const kind = kinds?.find((k) => k.id === id);
  const reset = () => { run.current++; setFile(null); setResult(null); setError(""); setBusy(false); };

  async function send(chosen: { name: string; csv: string }, apply: boolean) {
    const mine = ++run.current;
    setBusy(true); setError("");
    try {
      const r = await api<Result>(`/imports/${id}`, { method: "POST", body: { csv: chosen.csv, apply } });
      if (mine !== run.current) return;
      setResult(r);
      if (apply) setFile(null);
    } catch (e: any) { if (mine === run.current) setError(e.message); }
    finally { if (mine === run.current) setBusy(false); }
  }
  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    reset();
    if (chosen.size > MAX_BYTES) { setError(t("zuGross")); return; }
    const mine = run.current;
    let csv: string;
    try { csv = await readText(chosen); } catch (e) { if (mine === run.current) setError((e as Error).message); return; }
    if (mine !== run.current) return;
    const next = { name: chosen.name, csv };
    setFile(next);
    await send(next, false);
  }

  const back = { href: "/verwaltung", label: tn("eintrag.verwaltung") };
  if (me && !me.isAdmin) return <Shell title={t("titel")} back={back}><Notice tone="error">{t("nurAdmins")}</Notice></Shell>;
  const lines = (list: Line[], total: number, rest = total - list.length) => (
    <>
      <ul className={f.errors}>{list.map((x, i) => <li key={i}>{x.line ? t("zeile", { line: x.line, message: serverText(x.message) }) : serverText(x.message)}</li>)}</ul>
      {rest > 0 && <p>{t("weitere", { n: rest })}</p>}
    </>
  );
  const changes = result ? result.counts.new + result.counts.updated : 0;
  return (
    <Shell title={t("titel")} back={back}>
      <p className={v.lead}>{t("einleitung")}</p>
      {!kinds ? (error ? <><Notice tone="error">{error}</Notice><Actions><Button onPress={load}>{t("erneut")}</Button></Actions></> : <Loading lines={4} />) : (
        <Section title={t("bereich")} label={t("bereich")}>
          <Surface className={v.form}>
            <SelectField label={t("waehlen")} value={id} onChange={(e) => { reset(); setId(e.target.value); }} disabled={busy}>
              {kinds.map((k, i) => <option key={k.id} value={k.id}>{t("nummer", { n: i + 1, name: t(`arten.${k.id as "teams"}.name`) })}</option>)}
            </SelectField>
            {kind && <p>{t(`arten.${kind.id as "teams"}.text`)}</p>}
            {kind && (
              <details className={st.columns}>
                <summary>{t("spalten")}</summary>
                <p>{t("pflicht")}</p>
                <ul>{kind.columns.map((c) => <li key={c.key}><code>{c.key}</code>{c.required ? " *" : ""}</li>)}</ul>
              </details>
            )}
            <Actions>
              <Button onPress={() => { setError(""); void download(`/imports/${id}/template`, `${t("vorlageDatei")}-${id}.csv`).catch((e) => setError(e.message)); }}><Download size={18} aria-hidden />{t("vorlage")}</Button>
              <label className={`${f.fileLabel} ${st.pick}`}>
                <Upload size={18} aria-hidden />{t("datei")}
                <input className={f.file} type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </Actions>
          </Surface>
          {busy && <p role="status" className={st.result}>{t("laeuft")}</p>}
          {error && <div className={st.result}><Notice tone="error">{error}</Notice></div>}
          {result && (
            <div className={st.result} aria-live="polite">
              {result.errorCount > 0 ? <Notice tone="error">{t("fehler", { n: result.errorCount })}</Notice>
                : <Notice tone={result.applied ? "success" : undefined}>{t(result.applied ? "fertig" : "vorschau", { datei: file?.name ?? "" })} {t("zahlen", { neu: result.counts.new, ergaenzt: result.counts.updated, da: result.counts.exists })}{result.counts.invites > 0 ? ` ${t(result.applied ? "eingeladen" : "einladungen", { n: result.counts.invites })}` : ""}</Notice>}
              {result.errorCount > 0 && lines(result.errors, result.errorCount)}
              {result.warningCount > 0 && <><Notice tone="warning">{t("hinweise", { n: result.warningCount })}</Notice>{lines(result.warnings, result.warningCount)}</>}
              {!result.applied && file && (
                <Actions>
                  <Button variant="primary" isDisabled={busy || result.errorCount > 0 || changes + result.counts.invites === 0} onPress={() => send(file, true)}>{t("uebernehmen")}</Button>
                  <Button variant="plain" isDisabled={busy} onPress={reset}>{t("abbrechen")}</Button>
                </Actions>
              )}
            </div>
          )}
        </Section>
      )}
    </Shell>
  );
}
