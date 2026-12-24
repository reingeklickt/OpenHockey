"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CloudOff } from "lucide-react";
import { testValueProblem } from "@openhockey/shared";
import { useTranslations } from "next-intl";
import { api, useMe } from "../../../../lib/api";
import { discard, enqueue, flush, list as outboxList, type OutboxEntry } from "../../../../lib/outbox";
import { Actions, Button, Field, Loading, LoadError, Notice, SelectField, Shell, Surface } from "../../../../lib/ui";
import { cellKey, fmtValue, parseInput, playerName, type DayResponse, type DayTest } from "../../testday";
import st from "../../tests.module.css";
import { tx } from "../../../../lib/locale";

const RETRY_MS = 10_000;
type Cell = { value: number; revision: number };

/**
 * M16 Teil B: Erfassen am Testtag, ein Spieler nach dem anderen. Jeder Versuch geht über die Warteschlange (IndexedDB) an den Server,
 * ohne Netz bleibt er dort (Seite einmal mit Netz öffnen, Plan M16). Der Server lehnt einen Wert ab, den inzwischen jemand anders
 * geändert hat (`baseRevision`); der Eintrag bleibt dann sichtbar, bis jemand ihn verwirft.
 */
export default function Erfassen() {
  const tr = useTranslations("leistungstests.erfassen");
  const { id } = useParams<{ id: string }>();
  const scope = `testday:${id}`;
  const me = useMe();
  const tl = useTranslations("leistungstests");
  const [data, setData] = useState<DayResponse | null>(null);
  const [cells, setCells] = useState<Map<string, Cell>>(new Map());
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<OutboxEntry[]>([]);
  const [online, setOnline] = useState(true);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  /** Erstes Laden gescheitert, ein neuer Versuch kann helfen (nicht bei „nicht gefunden“). */
  const [canRetry, setCanRetry] = useState(false);
  const loaded = useRef(false);
  const cellsRef = useRef(cells);
  cellsRef.current = cells;

  const refreshQueue = useCallback(async () => { const q = await outboxList(scope); setQueue(q); return q; }, [scope]);

  /** Stand vom Server, darüber die eigenen noch nicht gesendeten Einträge. */
  const load = useCallback(async () => {
    // Beim ersten Laden können zwei Abrufe laufen (Netz kommt zurück). Der erste Erfolg gilt, der andere darf Eingaben nicht mehr löschen.
    const initial = !loaded.current;
    try {
      const r = await api<DayResponse>(`/test-days/${id}`);
      const next = new Map<string, Cell>(r.results.map((x) => [cellKey(x.playerId, x.key, x.attempt), { value: x.value, revision: x.revision }]));
      for (const q of await refreshQueue()) {
        if (q.failed) continue;
        if (q.request.method === "DELETE") next.delete(q.id);
        else next.set(q.id, { value: (q.request.body as { value: number }).value, revision: next.get(q.id)?.revision ?? 0 });
      }
      if (initial && loaded.current) return;
      loaded.current = true;
      setData(r); setCells(next); setDrafts({}); setOnline(true); setError("");
    } catch (e: any) {
      if (initial && loaded.current) return;
      setCanRetry(e.status !== 404 && e.status !== 400);
      if (e.status === 0) setOnline(false);
      if (e.status !== 0 || !loaded.current) setError(e.status === 404 || e.status === 400 ? tr("testtagNichtGefunden") : e.message);
    }
  }, [id, refreshQueue]);

  const send = useCallback(async () => {
    const res = await flush(scope);
    setOnline(!res.offline);
    if (res.sent.length) {
      // Neuer Stand vom Server, damit die nächste Korrektur nicht als „veraltet“ abgelehnt wird.
      setCells((cur) => {
        const next = new Map(cur);
        for (const s of res.sent) {
          const r = s.response as { revision?: number } | undefined;
          const c = next.get(s.id);
          if (c && r?.revision) next.set(s.id, { ...c, revision: r.revision });
        }
        return next;
      });
    }
    await refreshQueue();
  }, [scope, refreshQueue]);

  useEffect(() => {
    void load().then(send);
    const t = setInterval(() => { void send(); }, RETRY_MS);
    // Ohne Daten vom ersten Abruf erst laden, sonst bliebe die Seite nach dem Funkloch leer.
    const on = () => { setOnline(true); void (loaded.current ? send() : load().then(send)); };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { clearInterval(t); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [load, send]);

  async function commit(playerId: string, t: DayTest, attempt: number) {
    const k = cellKey(playerId, t.key, attempt);
    const raw = drafts[k];
    if (raw === undefined) return;
    const v = parseInput(raw);
    const old = cellsRef.current.get(k);
    const problem = v === null ? null : Number.isNaN(v) ? tr("bitteEineZahlEingeben") : testValueProblem(v, t);
    setProblems((p) => ({ ...p, [k]: problem ?? "" }));
    if (problem) return;
    const path = `/test-days/${id}/results/${playerId}/${t.key}/${attempt}`;
    if (v === null) {
      if (!old) { setDrafts((d) => { const n = { ...d }; delete n[k]; return n; }); return; }
      await enqueue(scope, k, { method: "DELETE", path: old.revision ? `${path}?revision=${old.revision}` : path });
      setCells((c) => { const n = new Map(c); n.delete(k); return n; });
    } else {
      if (old && Math.abs(old.value - v) < 1e-9) { setDrafts((d) => { const n = { ...d }; delete n[k]; return n; }); return; }
      await enqueue(scope, k, { method: "PUT", path, body: { value: v, ...(old?.revision ? { baseRevision: old.revision } : {}) } });
      setCells((c) => new Map(c).set(k, { value: v, revision: old?.revision ?? 0 }));
    }
    setDrafts((d) => { const n = { ...d }; delete n[k]; return n; });
    await refreshQueue();
    void send();
  }

  async function drop(e: OutboxEntry) {
    await discard(scope, e.id);
    await load();
  }

  // QA M16 ISSUE-003: Link aus alter Mail bei ausgeschaltetem Modul nennt den Grund statt „nicht gefunden“.
  if (me && !me.modules.includes("tests")) return <Shell title={tr("erfassen")}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  if (!data) return <Shell title={tr("erfassen")}>{!error ? <Loading lines={6} /> : canRetry ? <LoadError onRetry={() => { setError(""); void load().then(send); }}>{error}</LoadError> : <Notice tone="error">{error}</Notice>}</Shell>;
  const { day, tests, players } = data;
  const p = players[Math.min(index, players.length - 1)];
  const pending = queue.filter((e) => !e.failed);
  const failed = queue.filter((e) => e.failed);
  const nameOf = (entryId: string) => { const [pid, key, n] = entryId.split("|"); const pl = players.find((x) => x.id === pid); const t = tests.find((x) => x.key === key); return `${pl ? playerName(pl) : "?"}, ${t?.short ?? key} ${n}`; };

  return (
    <Shell title={tr("erfassen2", { name: day.name })}>
      <a className={st.back} href={`/tests/${id}`}><ArrowLeft size={18} aria-hidden />{tr("zumTesttag")}</a>
      <div className={st.status} role="status">
        {!online && <span className={st.offline}><CloudOff size={16} aria-hidden />{tr("ohneNetz")}</span>}
        {pending.length > 0 && <span>{tr("aufDasSenden", { length: pending.length, v2: pending.length === 1 ? tr("wertWartet") : tr("werteWarten") })}</span>}
        {failed.length > 0 && <span>{tr("abgelehnt", { count: failed.length })}</span>}
        {queue.length === 0 && <span>{tr("allesGesendet")}</span>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {day.closed && <Notice tone="warning">{tr("derTesttagIstAbgeschlossen")}</Notice>}
      {failed.map((f) => (
        <Notice key={f.id} tone="error">{tr("nichtGespeichert", { v1: nameOf(f.id), message: f.failed!.message })}{" "}
          <Button variant="plain" onPress={() => drop(f)}>{tr("verwerfenUndNeuLaden")}</Button>
        </Notice>
      ))}
      {!p ? <Notice tone="info">{tr("amTesttagIstNiemand")}</Notice> : (
        <Surface>
          <SelectField label={tr("spieler")} value={p.id} onChange={(e) => { setIndex(players.findIndex((x) => x.id === e.target.value)); setProblems({}); }}>
            {players.map((x) => <option key={x.id} value={x.id}>{x.number !== null ? `${x.number} ` : ""}{playerName(x)}</option>)}
          </SelectField>
          <h2 className={st.capturePlayer}>{p.number !== null && <span className={st.captureNumber}>{p.number}</span>}{playerName(p)}</h2>
          {tests.map((t) => (
            <div key={t.key} className={st.testBlock}>
              <p className={st.testTitle}>{t.name} <span className={st.testSub}>{t.unit ?? ""}{t.min !== null || t.max !== null ? `, ${tx()("allgemein.vonBis", { from: t.min ?? "…", to: t.max ?? "…" })}` : ""}</span></p>
              <div className={st.attempts}>
                {Array.from({ length: t.attempts }, (_, i) => i + 1).map((n) => {
                  const k = cellKey(p.id, t.key, n);
                  const c = cells.get(k);
                  return (
                    <Field key={k} label={t.attempts > 1 ? tr("versuch", { n }) : tr("wert")} inputMode={t.valueType === "count" || t.decimals === 0 ? "numeric" : "decimal"}
                      enterKeyHint="next" autoComplete="off" value={drafts[k] ?? (c ? fmtValue(c.value, t) : "")} error={problems[k] || undefined}
                      onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))} onBlur={() => commit(p.id, t, n)} />
                  );
                })}
              </div>
            </div>
          ))}
          <Actions>
            <div className={st.nav}>
              <Button variant="secondary" isDisabled={index === 0} onPress={() => { setIndex(index - 1); setProblems({}); }}><ArrowLeft size={18} aria-hidden />{tr("zurueck")}</Button>
              <Button variant="primary" isDisabled={index >= players.length - 1} onPress={() => { setIndex(index + 1); setProblems({}); window.scrollTo({ top: 0 }); }}>{tr("weiter")}<ArrowRight size={18} aria-hidden /></Button>
            </div>
          </Actions>
        </Surface>
      )}
    </Shell>
  );
}
