"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, Lock, PencilLine, Trash2, Unlock, Upload, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, EmptyState, Loading, Notice, Section, Shell, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { cellKey, counted, dayLabel, fmtValue, playerName, type DayResponse } from "../testday";
import st from "../tests.module.css";

interface Preview {
  hash: string; ok: boolean; closed: boolean; errors: { line: number; message: string }[];
  counts: { new: number; overwrite: number; skip: number; same: number };
}

/**
 * M16 Teil B: ein Testtag. Ergebnistabelle (gezählter Wert je Test, Versuche darunter), Erfassen am Handy, CSV-Vorlage und
 * -Upload mit Vorschau, abschließen und löschen. Sichtbar für den Trainerstab des Teams (Server prüft, Fremdes ist 404).
 */
export default function TestDay() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useMe();
  const tl = useTranslations("leistungstests");
  const [data, setData] = useState<DayResponse | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<DayResponse>(`/test-days/${id}`).then(setData)
    .catch((e) => setError(e.status === 404 || e.status === 400 ? "Testtag nicht gefunden." : e.message)), [id]);
  useEffect(() => { void load(); }, [load]);

  const values = useMemo(() => new Map((data?.results ?? []).map((r) => [cellKey(r.playerId, r.key, r.attempt), r])), [data]);

  async function setClosed(closed: boolean) {
    setError("");
    try { await api(`/test-days/${id}`, { method: "PATCH", body: { closed } }); toast.show(closed ? "Testtag abgeschlossen." : "Testtag wieder geöffnet."); await load(); }
    catch (e: any) { setError(e.message); }
  }

  async function remove() {
    if (!data) return;
    const n = data.results.length;
    const ok = await confirm({ title: "Testtag löschen?", message: n ? `Alle ${n} erfassten Versuche werden mit gelöscht.` : "Es sind noch keine Werte erfasst.", confirm: "Löschen", danger: true });
    if (!ok) return;
    try { await api(`/test-days/${id}`, { method: "DELETE" }); window.location.href = "/tests"; }
    catch (e: any) { setError(e.message); }
  }

  async function download() {
    try {
      const r = await api<{ filename: string; csv: string }>(`/test-days/${id}/template`);
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url; a.download = r.filename; a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) { setError(e.message); }
  }

  // QA M16 ISSUE-003: Link aus alter Mail bei ausgeschaltetem Modul nennt den Grund statt „nicht gefunden“.
  if (me && !me.modules.includes("tests")) return <Shell title={"Testtag"}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  if (!data) return <Shell title="Testtag">{error ? <Notice tone="error">{error}</Notice> : <Loading lines={6} />}</Shell>;
  const { day, tests, players } = data;

  return (
    <Shell title={day.name} wide>
      <a className={st.back} href={`/tests?team=${day.teamId}`}><ArrowLeft size={18} aria-hidden />Alle Testtage</a>
      <p className={st.lead}>{day.teamName}, {dayLabel(day.heldOn)}{day.closed ? ", abgeschlossen" : ""}</p>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        {data.canRecord && !day.closed && <a className={st.primaryLink} href={`/tests/${id}/erfassen`}><PencilLine size={18} aria-hidden />Erfassen</a>}
        {data.canRecord && <Button variant="secondary" onPress={download}><Download size={18} aria-hidden />CSV-Vorlage</Button>}
        {data.canManage && (day.closed
          ? <Button variant="secondary" onPress={() => setClosed(false)}><Unlock size={18} aria-hidden />Wieder öffnen</Button>
          : <Button variant="secondary" onPress={() => setClosed(true)}><Lock size={18} aria-hidden />Abschließen</Button>)}
        {data.canManage && <Button variant="plain" onPress={remove}><Trash2 size={18} aria-hidden />Löschen</Button>}
      </Actions>

      <Section title="Ergebnisse">
        {players.length === 0 ? <EmptyState icon={Users}>Am Testtag ist niemand im Kader (bzw. in der Teilgruppe).</EmptyState> : (
          <div className={st.tableWrap}>
            <table className={st.table}>
              <thead>
                <tr><th scope="col">Spieler</th>{tests.map((t) => <th key={t.key} scope="col" title={t.name}>{t.short}{t.unit ? <span className={st.unit}> {t.unit}</span> : null}</th>)}</tr>
              </thead>
              <tbody>
                {players.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.number !== null && <span className={st.number}>{p.number}</span>}{playerName(p)}</th>
                    {tests.map((t) => {
                      const c = counted(values, p.id, t);
                      const tries = Array.from({ length: t.attempts }, (_, i) => values.get(cellKey(p.id, t.key, i + 1))?.value);
                      return (
                        <td key={t.key}>
                          {c === null ? <span className={st.empty} aria-label="kein Wert">–</span> : fmtValue(c, t)}
                          {t.attempts > 1 && tries.some((v) => v !== undefined) && <span className={st.tries}>{tries.map((v) => (v === undefined ? "–" : fmtValue(v, t))).join(" · ")}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {data.canRecord && !day.closed && <CsvUpload id={id} onDone={load} />}
      <WhoSees>Den Testtag sieht der Trainerstab des Teams. Spieler und Eltern sehen ihre eigenen Werte später im Profil.</WhoSees>
    </Shell>
  );
}

function CsvUpload({ id, onDone }: { id: string; onDone: () => void }) {
  const toast = useToast();
  const [csv, setCsv] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const check = useCallback(async (text: string, ow: boolean) => {
    setError(""); setPreview(null);
    try { setPreview(await api<Preview>(`/test-days/${id}/import/preview`, { method: "POST", body: { csv: text, overwrite: ow } })); }
    catch (e: any) { setError(e.message); }
  }, [id]);

  async function commit() {
    if (!csv || !preview) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ written: number }>(`/test-days/${id}/import`, { method: "POST", body: { csv, overwrite, hash: preview.hash } });
      toast.show(`${r.written} Werte übernommen.`);
      setCsv(null); setPreview(null); setName("");
      if (input.current) input.current.value = "";
      onDone();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <Section title="CSV hochladen">
      <Surface>
        <p className={st.hint}>Vorlage herunterladen, in der Tabellenkalkulation ausfüllen (Komma oder Punkt), als CSV speichern und hier hochladen. Leere Zellen bleiben unverändert.</p>
        <label className={st.fileLabel}>
          <Upload size={18} aria-hidden />{name || "Datei wählen"}
          <input ref={input} className={st.file} type="file" accept=".csv,text/csv" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 1024 * 1024) { setError("Datei ist größer als 1 MB."); return; }
            const text = await f.text();
            setCsv(text); setName(f.name);
            await check(text, overwrite);
          }} />
        </label>
        <Toggle label="Vorhandene Werte überschreiben" hint="Sonst bleiben schon erfasste Versuche, wie sie sind." checked={overwrite}
          onChange={(v) => { setOverwrite(v); if (csv) void check(csv, v); }} />
        {error && <Notice tone="error">{error}</Notice>}
        {preview && (
          <>
            {preview.errors.length > 0 && (
              <Notice tone="error">
                {preview.errors.length === 1 ? "Ein Fehler" : `${preview.errors.length} Fehler`}, nichts übernommen:
                <ul className={st.errors}>{preview.errors.slice(0, 20).map((e) => <li key={`${e.line}-${e.message}`}>Zeile {e.line}: {e.message}</li>)}</ul>
              </Notice>
            )}
            {preview.ok && (
              <Notice tone="info">
                {preview.counts.new} neue Werte{preview.counts.overwrite ? `, ${preview.counts.overwrite} überschrieben` : ""}
                {preview.counts.skip ? `, ${preview.counts.skip} schon erfasst (bleiben)` : ""}{preview.counts.same ? `, ${preview.counts.same} unverändert` : ""}.
              </Notice>
            )}
            <Actions><Button variant="primary" isDisabled={!preview.ok || busy || preview.counts.new + preview.counts.overwrite === 0} onPress={commit}>Übernehmen</Button></Actions>
          </>
        )}
      </Surface>
    </Section>
  );
}
