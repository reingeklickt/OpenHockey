"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Upload } from "lucide-react";
import { api } from "./api";
import { appLocale } from "./locale";
import { fmtNumber } from "./tests/TestHistory";
import { Actions, Button, Loading, Notice, Section, Surface } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import t2 from "./tests/tests.module.css";
import f from "./fitness.module.css";
import s from "./settings.module.css";

interface Status { adapters: { id: string; state: string; values: number; lastImport: string | null }[]; modules: string[] }
interface Preview {
  columns: { key: string; name: string }[]; hidden: string[]; errors: { line: number; message: string }[]; ignored?: string[];
  rows: { line: number; day: string; values: Record<string, number>; duplicate: boolean }[];
}

/** So viele Zeilen bzw. Fehler zeigt die Vorschau zuerst; „Mehr anzeigen“ legt jeweils ebenso viele nach. */
export const PREVIEW_ROWS = 50;
export const PREVIEW_ERRORS = 20;

/**
 * Ausschnitt einer langen Liste. Nach „Mehr anzeigen“ springt der Fokus auf den ersten neuen Eintrag, weil der Knopf am Ende
 * der Liste verschwindet und Tastatur und Screenreader sonst ihre Stelle verlieren.
 */
function useMore(step: number) {
  const [count, setCount] = useState(step);
  const first = useRef<HTMLElement>(null);
  useEffect(() => { if (count > step) first.current?.focus(); }, [count]);
  return {
    count, more: () => setCount((n) => n + step),
    /** Für den Eintrag `i`: der erste neue Eintrag nimmt den Fokus an. */
    entry: <E extends HTMLElement>(i: number) => (count > step && i === count - step ? { ref: first as unknown as RefObject<E>, tabIndex: -1 } : {}),
  };
}

function More({ shown, total, text, onMore }: { shown: number; total: number; text: string; onMore: () => void }) {
  const t = useTranslations("fitness");
  if (total <= shown) return null;
  return <><p className={s.text}>{text}</p><Actions><Button onPress={onMore}>{t("mehrAnzeigen")}</Button></Actions></>;
}

/** Fehlerliste und Tabelle der Vorschau. Für jede Datei neu eingehängt (`key`), damit der Ausschnitt wieder vorn beginnt. */
export function FitnessPreview({ preview }: { preview: Preview }) {
  const t = useTranslations("fitness");
  const errors = useMore(PREVIEW_ERRORS), rows = useMore(PREVIEW_ROWS);
  const fresh = preview.rows.filter((r) => !r.duplicate).length;
  return (
    <>
      {preview.errors.length > 0 && (
        <Notice tone="error">
          {t("fehler", { n: preview.errors.length })}
          <ul className={f.errors}>
            {preview.errors.slice(0, errors.count).map((e, i) => <li key={i} {...errors.entry<HTMLLIElement>(i)}>{t("zeile", { line: e.line, message: e.message })}</li>)}
          </ul>
          <More shown={errors.count} total={preview.errors.length} text={t("fehlerSichtbar", { sichtbar: errors.count, gesamt: preview.errors.length })} onMore={errors.more} />
        </Notice>
      )}
      {preview.hidden.length > 0 && <Notice>{t("ausgeblendet", { keys: preview.hidden.join(", ") })}</Notice>}
      {(preview.ignored?.length ?? 0) > 0 && <Notice>{t("nichtErkannt", { spalten: preview.ignored!.join(", ") })}</Notice>}
      {preview.rows.length > 0 && (
        <>
          <div className={t2.tableWrap}>
            <table className={t2.table}>
              <caption className={s.text}>{t("vorschau", { neu: fresh, doppelt: preview.rows.length - fresh })}</caption>
              <thead><tr><th scope="col">{t("tag")}</th>{preview.columns.map((c) => <th key={c.key} scope="col">{c.name}</th>)}</tr></thead>
              <tbody>
                {preview.rows.slice(0, rows.count).map((r, i) => (
                  <tr key={r.line} className={r.duplicate ? f.duplicate : undefined}>
                    <th scope="row" {...rows.entry<HTMLTableCellElement>(i)}>{new Date(`${r.day}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC" })}{r.duplicate ? ` (${t("schonDa")})` : ""}</th>
                    {preview.columns.map((c) => <td key={c.key}>{r.values[c.key] !== undefined ? fmtNumber(r.values[c.key]!, 1) : "–"}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <More shown={rows.count} total={preview.rows.length} text={t("zeilenSichtbar", { sichtbar: rows.count, gesamt: preview.rows.length })} onMore={rows.more} />
        </>
      )}
    </>
  );
}

/**
 * v0.9.0 Teil I: Fitnessdaten als Datei übernehmen (Spieler, Eltern, Trainerstab mit `fitness:import`). Erst Vorschau, dann
 * Übernehmen; doppelte Zeilen fallen heraus. Ohne gültige Einwilligung zeigt die Karte nur den Hinweis (der Server prüft immer).
 */
export function FitnessImport({ playerId, name }: { playerId: string; name?: string }) {
  const t = useTranslations("fitness");
  const [st, setSt] = useState<Status | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [file, setFile] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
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
  if (!st && !settled) return <Section title={title}><Loading /></Section>;
  if (!st || !csvAdapter) return null;

  async function check(text: string) {
    setError(""); setPreview(null); setDone("");
    try { setPreview(await api<Preview>(`/players/${playerId}/fitness/csv/preview`, { method: "POST", body: { csv: text } })); setVersion((n) => n + 1); }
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
    <section className={t2.section} aria-label={title}>
      <h3 className={t2.title}>{title}</h3>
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
            <FitnessPreview key={version} preview={preview} />
            <Actions><Button variant="primary" isDisabled={busy || preview.errors.length > 0 || fresh === 0} onPress={commit}>{t("uebernehmen")}</Button></Actions>
          </>
        )}
      </Surface>
    </section>
  );
}
