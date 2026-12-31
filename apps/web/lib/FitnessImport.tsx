"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { FITNESS_CSV_EXAMPLE } from "@openhockey/shared";
import { api } from "./api";
import { readText } from "./readFile";
import { CsvErrors, More, useMore } from "./CsvErrors";
import { appLocale } from "./locale";
import { Actions, Button, Loading, Notice, Section, Surface, TableScroll } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import t2 from "./tests/tests.module.css";
import f from "./fitness.module.css";
import s from "./settings.module.css";

interface Status { adapters: { id: string; state: string; values: number; lastImport: string | null }[]; modules: string[] }
interface Preview {
  columns: { key: string; name: string }[]; hidden: string[]; errors: { line: number; message: string }[]; ignored?: string[];
  rows: { line: number; day: string; values: Record<string, number>; duplicate: boolean }[];
}

/** So viele Zeilen zeigt die Vorschau zuerst; „Mehr anzeigen“ legt jeweils ebenso viele nach. */
export const PREVIEW_ROWS = 50;

/** #357: Die Vorschau zeigt den Wert so genau, wie er übernommen wird (nur die Schreibweise folgt der Sprache). */
const exact = (v: number) => v.toLocaleString(appLocale(), { maximumFractionDigits: 20 });

/** Fehlerliste und Tabelle der Vorschau. Für jede Datei neu eingehängt (`key`), damit der Ausschnitt wieder vorn beginnt. */
export function FitnessPreview({ preview }: { preview: Preview }) {
  const t = useTranslations("fitness");
  const rows = useMore(PREVIEW_ROWS);
  const fresh = preview.rows.filter((r) => !r.duplicate).length;
  return (
    <>
      {preview.errors.length > 0 && (
        <>
          <Notice tone="error">{t("fehler", { n: preview.errors.length })}</Notice>
          <CsvErrors errors={preview.errors} />
        </>
      )}
      {preview.hidden.length > 0 && <Notice>{t("ausgeblendet", { keys: preview.hidden.join(", ") })}</Notice>}
      {(preview.ignored?.length ?? 0) > 0 && <Notice>{t("nichtErkannt", { spalten: preview.ignored!.join(", ") })}</Notice>}
      {preview.rows.length > 0 && (
        <>
          <TableScroll className={t2.tableWrap}>
            <table className={t2.table}>
              <caption className={s.text}>{t("vorschau", { neu: fresh, doppelt: preview.rows.length - fresh })}</caption>
              <thead><tr><th scope="col">{t("tag")}</th>{preview.columns.map((c) => <th key={c.key} scope="col">{c.name}</th>)}</tr></thead>
              <tbody>
                {preview.rows.slice(0, rows.count).map((r, i) => (
                  <tr key={r.line} className={r.duplicate ? f.duplicate : undefined}>
                    <th scope="row" {...rows.entry<HTMLTableCellElement>(i)}>{new Date(`${r.day}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC" })}{r.duplicate ? ` (${t("schonDa")})` : ""}</th>
                    {preview.columns.map((c) => <td key={c.key}>{r.values[c.key] !== undefined ? exact(r.values[c.key]!) : "–"}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          <More shown={rows.count} total={preview.rows.length} text={t("zeilenSichtbar", { sichtbar: rows.count, gesamt: preview.rows.length })} onMore={rows.more} />
        </>
      )}
    </>
  );
}

/**
 * v0.9.0 Teil I: Fitnessdaten als Datei übernehmen (Spieler, Eltern, Trainerstab mit `fitness:import`). Erst Vorschau, dann
 * Übernehmen; doppelte Zeilen fallen heraus. Ohne gültige Einwilligung zeigt die Karte nur den Hinweis (der Server prüft immer).
 * `accessUnknown`: Die Seite weiß nicht, ob die Person hier übernehmen darf (Spielerprofil). Dann erst zeigen, wenn der Server
 * antwortet, sonst blitzt die Überschrift bei allen anderen kurz auf.
 */
export function FitnessImport({ playerId, name, accessUnknown }: { playerId: string; name?: string; accessUnknown?: boolean }) {
  const t = useTranslations("fitness");
  const [st, setSt] = useState<Status | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [file, setFile] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  /** Zählt die gewählten Dateien: Eine späte Antwort zur vorigen Datei gilt nicht mehr. */
  const run = useRef(0);
  const loading = useSectionLoad();
  const [settled, setSettled] = useState(false);
  const load = () => {
    setSettled(false);
    return api<Status>(`/players/${playerId}/fitness`).then(setSt).catch((e) => { setSt(null); loading.fail(e); }).finally(() => setSettled(true));
  };
  useEffect(() => { load(); }, [playerId]);
  const csvAdapter = st?.adapters.find((a) => a.id === "csv");
  const title = name ? t("titel", { name }) : t("titelEigen");
  if (loading.error) return <SectionLoadError title={title} load={loading} retry={load} />;
  if (!st && !settled && !accessUnknown) return <Section title={title}><Loading /></Section>;
  if (!st || !csvAdapter) return null;

  async function pick(chosen: File) {
    const mine = ++run.current;
    setError(""); setPreview(null); setDone(""); setCsv(null); setFile(chosen.name);
    if (chosen.size > 1024 * 1024) { setError(t("zuGross")); return; }
    try {
      const text = await readText(chosen);
      const r = await api<Preview>(`/players/${playerId}/fitness/csv/preview`, { method: "POST", body: { csv: text } });
      if (mine !== run.current) return;
      setCsv(text); setPreview(r); setVersion((n) => n + 1);
    } catch (e: any) { if (mine === run.current) setError(e.message); }
  }
  async function commit() {
    if (!csv) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ inserted: number; duplicates: number }>(`/players/${playerId}/fitness/csv/import`, { method: "POST", body: { csv } });
      setDone(t("uebernommen", { inserted: r.inserted, duplicates: r.duplicates }));
      setCsv(null); setPreview(null); setFile("");
      await load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  const fresh = preview ? preview.rows.filter((r) => !r.duplicate).length : 0;
  return (
    <section className={t2.section} aria-label={title}>
      <h3 className={t2.title}>{title}</h3>
      <Surface>
        {csvAdapter.state !== "ok" ? <p className={s.text}>{t("ohneEinwilligung")}</p> : (
          <>
            <p className={s.text}>{t("text")}</p>
            <p className={`${s.text} ${f.format}`}>{t("format")}</p>
            <p className={s.text}>{t("kennung")}</p>
            <pre className={f.example} aria-label={t("beispiel")}>{FITNESS_CSV_EXAMPLE}</pre>
            {csvAdapter.values > 0 && <p className={s.text}>{t("stand", { n: csvAdapter.values, datum: csvAdapter.lastImport ? new Date(csvAdapter.lastImport).toLocaleDateString(appLocale()) : "" })}</p>}
            <label className={f.fileLabel}>
              <Upload size={18} aria-hidden />{file || t("dateiWaehlen")}
              {/* Vor der Auswahl leeren: Sonst meldet der Browser dieselbe, inzwischen korrigierte Datei nicht noch einmal. */}
              <input className={f.file} type="file" accept=".csv,text/csv" disabled={busy} onClick={(e) => { e.currentTarget.value = ""; }}
                onChange={(e) => { const x = e.target.files?.[0]; if (x) void pick(x); }} />
            </label>
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {done && <Notice tone="success">{done}</Notice>}
        {preview && (
          <>
            <FitnessPreview key={version} preview={preview} />
            <Actions><Button variant="primary" isDisabled={busy || preview.errors.length > 0 || fresh === 0} onPress={commit}>{t("uebernehmen")}</Button></Actions>
          </>
        )}
      </Surface>
    </section>
  );
}
