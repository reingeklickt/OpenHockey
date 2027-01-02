"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Lock, PencilLine, Trash2, Unlock, Upload, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { api, useMe } from "../../../lib/api";
import { readText } from "../../../lib/readFile";
import { Actions, Button, EmptyState, Loading, Notice, Section, Shell, Surface, Toggle, useConfirm, useToast, WhoSees, TableScroll } from "../../../lib/ui";
import { CsvErrors } from "../../../lib/CsvErrors";
import { fmtResult } from "../../../lib/tests/TestHistory";
import { cellKey, counted, dayLabel, fmtValue, playerName, type DayResponse } from "../testday";
import { DayRatings } from "../DayRatings";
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
  const tq = useTranslations("leistungstests.testtag");
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useMe();
  const tl = useTranslations("leistungstests");
  const [data, setData] = useState<DayResponse | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<DayResponse>(`/test-days/${id}`).then(setData)
    .catch((e) => setError(e.status === 404 || e.status === 400 ? tq("testtagNichtGefunden") : e.message)), [id]);
  useEffect(() => { void load(); }, [load]);

  const values = useMemo(() => new Map((data?.results ?? []).map((r) => [cellKey(r.playerId, r.key, r.attempt), r])), [data]);

  async function setClosed(closed: boolean) {
    setError("");
    try { await api(`/test-days/${id}`, { method: "PATCH", body: { closed } }); toast.show(closed ? tq("testtagAbgeschlossen") : tq("testtagWiederGeoeffnet")); await load(); }
    catch (e: any) { setError(e.message); }
  }

  async function remove() {
    if (!data) return;
    const n = data.results.length;
    const ok = await confirm({ title: tq("testtagLoeschen"), message: n ? tq("alleErfasstenVersucheWerden", { n }) : tq("esSindNochKeine"), confirm: tq("loeschen"), danger: true });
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
  if (me && !me.modules.includes("tests")) return <Shell title={tq("testtag")}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  if (!data) return <Shell title={tq("testtag")}>{error ? <Notice tone="error">{error}</Notice> : <Loading lines={6} />}</Shell>;
  const { day, tests, players } = data;

  return (
    <Shell title={day.name} wide back={{ href: `/tests?team=${day.teamId}`, label: tq("alleTesttage") }}>
      <p className={st.lead}>{day.teamName}, {dayLabel(day.heldOn)}{day.closed ? tq("abgeschlossen") : ""}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {day.eventDay && day.eventDay !== day.heldOn && <Notice tone="info">{tl("terminAbweichung", { termin: dayLabel(day.eventDay), datum: dayLabel(day.heldOn) })}</Notice>}
      <Actions>
        {data.canRecord && !day.closed && <a className={st.primaryLink} href={`/tests/${id}/erfassen`}><PencilLine size={18} aria-hidden />{tq("erfassen")}</a>}
        {data.canRecord && <Button variant="secondary" onPress={download}><Download size={18} aria-hidden />{tq("csvVorlage")}</Button>}
        {data.canManage && (day.closed
          ? <Button variant="secondary" onPress={() => setClosed(false)}><Unlock size={18} aria-hidden />{tq("wiederOeffnen")}</Button>
          : <Button variant="secondary" onPress={() => setClosed(true)}><Lock size={18} aria-hidden />{tq("abschliessen")}</Button>)}
        {data.canManage && <Button variant="plain" onPress={remove}><Trash2 size={18} aria-hidden />{tq("loeschen")}</Button>}
      </Actions>

      <Section title={tq("ergebnisse")}>
        {players.length === 0 ? <EmptyState icon={Users}>{tq("amTesttagIstNiemand")}</EmptyState> : (
          <TableScroll className={st.tableWrap}>
            <table className={st.table}>
              <thead>
                <tr><th scope="col">{tq("spieler")}</th>{tests.map((t) => <th key={t.key} scope="col" title={t.name}>{t.short}{t.unit ? <span className={st.unit}> {t.unit}</span> : null}</th>)}</tr>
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
                          {c === null ? <span className={st.empty} aria-label={tq("keinWert")}>–</span> : fmtResult(c, t.decimals)}
                          {t.attempts > 1 && tries.some((v) => v !== undefined) && <span className={st.tries}>{tries.map((v) => (v === undefined ? "–" : fmtValue(v, t))).join(", ")}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Section>

      {data.canRecord && !day.closed && <CsvUpload id={id} heldOn={day.heldOn} onDone={load} />}
      <DayRatings id={id} closed={day.closed} />
      <WhoSees>{tq("denTesttagSiehtDer")}</WhoSees>
    </Shell>
  );
}

function CsvUpload({ id, heldOn, onDone }: { id: string; heldOn: string; onDone: () => void }) {
  const tq = useTranslations("leistungstests.testtag");
  const toast = useToast();
  const [csv, setCsv] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Zählt die Prüfungen: Eine späte Antwort (vorige Datei, anderer Schalter) gilt nicht mehr. */
  const run = useRef(0);

  const check = useCallback(async (text: string, ow: boolean) => {
    const mine = ++run.current;
    setError(""); setPreview(null);
    try {
      const r = await api<Preview>(`/test-days/${id}/import/preview`, { method: "POST", body: { csv: text, overwrite: ow } });
      if (mine === run.current) setPreview(r);
    } catch (e: any) { if (mine === run.current) setError(e.message); }
  }, [id]);

  async function commit() {
    if (!csv || !preview) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ written: number }>(`/test-days/${id}/import`, { method: "POST", body: { csv, overwrite, hash: preview.hash, heldOn } });
      toast.show(tq("werteUebernommen", { written: r.written }));
      setCsv(null); setPreview(null); setName("");
      onDone();
    } catch (e: any) { setError(e.message); if (e.body?.code === "day_moved") onDone(); } finally { setBusy(false); }
  }

  return (
    <Section title={tq("csvHochladen")}>
      <Surface>
        <p className={st.hint}>{tq("vorlageHerunterladenInDer")}</p>
        <label className={st.fileLabel}>
          <Upload size={18} aria-hidden />{name || tq("dateiWaehlen")}
          <input className={st.file} type="file" accept=".csv,text/csv" onClick={(e) => { e.currentTarget.value = ""; }} onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setName(f.name);
            if (f.size > 1024 * 1024) { run.current++; setCsv(null); setPreview(null); setError(tq("dateiIstGroesserAls")); return; }
            const mine = ++run.current;
            setCsv(null); setPreview(null); setError("");
            let text: string;
            try { text = await readText(f); } catch (err) { if (mine === run.current) setError((err as Error).message); return; }
            if (mine !== run.current) return;
            setCsv(text);
            await check(text, overwrite);
          }} />
        </label>
        <Toggle label={tq("vorhandeneWerteUeberschreiben")} hint={tq("sonstBleibenSchonErfasste")} checked={overwrite}
          onChange={(v) => { setOverwrite(v); if (csv) void check(csv, v); }} />
        {error && <Notice tone="error">{error}</Notice>}
        {preview && (
          <>
            {preview.errors.length > 0 && (<>
              <Notice tone="error">
                {preview.errors.length === 1 ? tq("einFehler") : tq("fehler", { length: preview.errors.length })}{tq("nichtsUebernommen")}
              </Notice>
              <CsvErrors errors={preview.errors} />
            </>)}
            {preview.ok && (
              <Notice tone="info">
                {tq("neueWerte", { new: preview.counts.new })}{preview.counts.overwrite ? tq("ueberschrieben", { overwrite: preview.counts.overwrite }) : ""}
                {preview.counts.skip ? tq("schonErfasstBleiben", { skip: preview.counts.skip }) : ""}{preview.counts.same ? tq("unveraendert", { same: preview.counts.same }) : ""}.
              </Notice>
            )}
            <Actions><Button variant="primary" isDisabled={!preview.ok || busy || preview.counts.new + preview.counts.overwrite === 0} onPress={commit}>{tq("uebernehmen")}</Button></Actions>
          </>
        )}
      </Surface>
    </Section>
  );
}
