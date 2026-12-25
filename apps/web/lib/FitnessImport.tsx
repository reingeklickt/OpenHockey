"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { api } from "./api";
import { appLocale } from "./locale";
import { fmtNumber } from "./tests/TestHistory";
import { Actions, Button, Notice, Surface } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import t2 from "./tests/tests.module.css";
import f from "./fitness.module.css";
import s from "./settings.module.css";

interface Status { adapters: { id: string; state: string; values: number; lastImport: string | null }[]; modules: string[] }
interface Preview {
  columns: { key: string; name: string }[]; hidden: string[]; errors: { line: number; message: string }[]; ignored?: string[];
  rows: { line: number; day: string; values: Record<string, number>; duplicate: boolean }[];
}

/**
 * v0.9.0 Teil I: Fitnessdaten als Datei übernehmen (Spieler, Eltern, Trainerstab mit `fitness:import`). Erst Vorschau, dann
 * Übernehmen; doppelte Tage fallen heraus. Ohne gültige Einwilligung zeigt die Karte nur den Hinweis (der Server prüft immer).
 */
export function FitnessImport({ playerId, name }: { playerId: string; name?: string }) {
  const t = useTranslations("fitness");
  const [st, setSt] = useState<Status | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [file, setFile] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const loading = useSectionLoad();
  const load = () => api<Status>(`/players/${playerId}/fitness`).then(setSt).catch((e) => { setSt(null); loading.fail(e); });
  useEffect(() => { load(); }, [playerId]);
  const csvAdapter = st?.adapters.find((a) => a.id === "csv");
  if (loading.error) return <SectionLoadError title={name ? t("titel", { name }) : t("titelEigen")} load={loading} retry={load} />;
  if (!st || !csvAdapter) return null;

  async function check(text: string) {
    setError(""); setPreview(null); setDone("");
    try { setPreview(await api<Preview>(`/players/${playerId}/fitness/csv/preview`, { method: "POST", body: { csv: text } })); }
    catch (e: any) { setError(e.message); }
  }
  async function commit() {
    if (!csv) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ inserted: number; duplicates: number }>(`/players/${playerId}/fitness/csv/import`, { method: "POST", body: { csv } });
      setDone(t("uebernommen", { inserted: r.inserted, duplicates: r.duplicates }));
      setCsv(null); setPreview(null); setFile("");
      if (input.current) input.current.value = "";
      await load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  const fresh = preview ? preview.rows.filter((r) => !r.duplicate).length : 0;
  return (
    <section className={t2.section} aria-label={name ? t("titel", { name }) : t("titelEigen")}>
      <h3 className={t2.title}>{name ? t("titel", { name }) : t("titelEigen")}</h3>
      <Surface>
        {csvAdapter.state !== "ok" ? <p className={s.text}>{t("ohneEinwilligung")}</p> : (
          <>
            <p className={s.text}>{t("text")}</p>
            <p className={`${s.text} ${f.format}`}>{t("format")}</p>
            {csvAdapter.values > 0 && <p className={s.text}>{t("stand", { n: csvAdapter.values, datum: csvAdapter.lastImport ? new Date(csvAdapter.lastImport).toLocaleDateString(appLocale()) : "" })}</p>}
            <label className={f.fileLabel}>
              <Upload size={18} aria-hidden />{file || t("dateiWaehlen")}
              <input ref={input} className={f.file} type="file" accept=".csv,text/csv" onChange={async (e) => {
                const x = e.target.files?.[0];
                if (!x) return;
                if (x.size > 1024 * 1024) { setError(t("zuGross")); return; }
                const text = await x.text();
                setCsv(text); setFile(x.name);
                await check(text);
              }} />
            </label>
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {done && <Notice tone="success">{done}</Notice>}
        {preview && (
          <>
            {preview.errors.length > 0 && (
              <Notice tone="error">
                {t("fehler", { n: preview.errors.length })}
                <ul className={f.errors}>{preview.errors.slice(0, 20).map((e) => <li key={`${e.line}-${e.message}`}>{t("zeile", { line: e.line, message: e.message })}</li>)}</ul>
              </Notice>
            )}
            {preview.hidden.length > 0 && <Notice>{t("ausgeblendet", { keys: preview.hidden.join(", ") })}</Notice>}
            {(preview.ignored?.length ?? 0) > 0 && <Notice>{t("nichtErkannt", { spalten: preview.ignored!.join(", ") })}</Notice>}
            {preview.rows.length > 0 && (
              <div className={t2.tableWrap}>
                <table className={t2.table}>
                  <caption className={s.text}>{t("vorschau", { neu: fresh, doppelt: preview.rows.length - fresh })}</caption>
                  <thead><tr><th scope="col">{t("tag")}</th>{preview.columns.map((c) => <th key={c.key} scope="col">{c.name}</th>)}</tr></thead>
                  <tbody>
                    {preview.rows.slice(0, 50).map((r) => (
                      <tr key={r.line} className={r.duplicate ? f.duplicate : undefined}>
                        <th scope="row">{new Date(`${r.day}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC" })}{r.duplicate ? ` (${t("schonDa")})` : ""}</th>
                        {preview.columns.map((c) => <td key={c.key}>{r.values[c.key] !== undefined ? fmtNumber(r.values[c.key]!, 1) : "–"}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Actions><Button variant="primary" isDisabled={busy || preview.errors.length > 0 || fresh === 0} onPress={commit}>{t("uebernehmen")}</Button></Actions>
          </>
        )}
      </Surface>
    </section>
  );
}
