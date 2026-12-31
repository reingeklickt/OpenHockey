"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CloudOff } from "lucide-react";
import { testValueProblem } from "@openhockey/shared";
import { useTranslations } from "next-intl";
import { api, useMe } from "../../../../lib/api";
import { discard, enqueue, flush, list as outboxList, waitLabel, type OutboxEntry } from "../../../../lib/outbox";
import { Actions, Button, Field, Loading, LoadError, Notice, SelectField, Shell, Surface } from "../../../../lib/ui";
import { cellKey, fmtValue, parseInput, playerName, type DayResponse, type DayTest } from "../../testday";
import st from "../../tests.module.css";
import { tx } from "../../../../lib/locale";

const RETRY_MS = 10_000;
type Cell = { value: number; revision: number };
const without = <T,>(rec: Record<string, T>, k: string) => { const n = { ...rec }; delete n[k]; return n; };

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
  /** Eingaben, die das Gerät nicht speichern konnte (#328): Der Text steht noch im Feld, gesendet wird nichts. */
  const [unsaved, setUnsaved] = useState<Record<string, { playerId: string; test: DayTest; attempt: number }>>({});
  /** Warteschlange nicht lesbar: dann ist unbekannt, ob noch etwas wartet. */
  const [unreadable, setUnreadable] = useState(false);
  /** Beim Server angekommen, aber der Eintrag ließ sich auf dem Gerät nicht entfernen. */
  const [cleanup, setCleanup] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [hint, setHint] = useState("");
  /** Zuletzt hier geänderte Felder: Ein Abruf, der vorher begann, darf sie nicht zurücksetzen (#365). */
  const touched = useRef({ n: 0, at: new Map<string, number>() });
  /** Felder, die auf das Loslassen von „Weiter“ oder „Zurück“ warten; `null`: kein Knopf gedrückt. */
  const pressed = useRef<(() => void)[] | null>(null);

  /** `null`: Der Speicher des Geräts ließ sich nicht lesen. */
  const refreshQueue = useCallback(async () => {
    try { const q = await outboxList(scope); setQueue(q); setUnreadable(false); return q; } catch { setUnreadable(true); return null; }
  }, [scope]);

  /** Stand vom Server, darüber die eigenen noch nicht gesendeten Einträge. */
  const load = useCallback(async () => {
    // Beim ersten Laden können zwei Abrufe laufen (Netz kommt zurück). Der erste Erfolg gilt, der andere darf Eingaben nicht mehr löschen.
    const initial = !loaded.current;
    const begin = touched.current.n;
    try {
      const r = await api<DayResponse>(`/test-days/${id}`);
      const next = new Map<string, Cell>(r.results.map((x) => [cellKey(x.playerId, x.key, x.attempt), { value: x.value, revision: x.revision }]));
      for (const q of (await refreshQueue()) ?? []) {
        if (q.failed) continue;
        if (q.request.method === "DELETE") next.delete(q.id);
        else next.set(q.id, { value: (q.request.body as { value: number }).value, revision: next.get(q.id)?.revision ?? 0 });
      }
      if (initial && loaded.current) return;
      loaded.current = true;
      setData(r); setOnline(true); setError("");
      setCells((cur) => {
        for (const [k, n] of touched.current.at) if (n > begin) { const c = cur.get(k); if (c) next.set(k, c); else next.delete(k); }
        return next;
      });
    } catch (e: any) {
      if (initial && loaded.current) return;
      setCanRetry(e.status !== 404 && e.status !== 400);
      if (e.status === 0) setOnline(false);
      if (e.status !== 0 || !loaded.current) setError(e.status === 404 || e.status === 400 ? tr("testtagNichtGefunden") : e.message);
    }
  }, [id, refreshQueue]);

  const send = useCallback(async () => {
    const res = await flush(scope);
    if (res.attempted) setOnline(!res.offline); // Ohne Anfrage sagt der Lauf nichts über das Netz (#392).
    setWaitUntil(res.waitUntil ?? null);
    setCleanup(!!res.storageError);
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

  /**
   * Während „Weiter“ oder „Zurück“ gedrückt ist, wartet das Übernehmen des verlassenen Feldes auf das Loslassen: Eine neue Meldung
   * verschöbe sonst den Knopf unter dem Finger, und der Druck ginge ins Leere.
   */
  function pressStart() {
    if (pressed.current) return;
    pressed.current = [];
    const end = () => {
      window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
      const waiting = pressed.current ?? [];
      pressed.current = null;
      setTimeout(() => waiting.forEach((run) => run()));
    };
    window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  }
  function leave(playerId: string, t: DayTest, attempt: number) {
    if (pressed.current) pressed.current.push(() => void commit(playerId, t, attempt));
    else void commit(playerId, t, attempt);
  }

  async function commit(playerId: string, t: DayTest, attempt: number) {
    const k = cellKey(playerId, t.key, attempt);
    const raw = drafts[k];
    if (raw === undefined) return;
    const v = parseInput(raw);
    const old = cellsRef.current.get(k);
    const problem = v === null ? null : Number.isNaN(v) ? tr("bitteEineZahlEingeben") : testValueProblem(v, t);
    setProblems((p) => (problem ? { ...p, [k]: problem } : without(p, k)));
    if (problem) { setUnsaved((u) => without(u, k)); return; }
    // Nur den Text entfernen, der gerade gespeichert wurde, nicht eine inzwischen begonnene neue Eingabe.
    const done = () => { setDrafts((d) => (d[k] === raw ? without(d, k) : d)); setUnsaved((u) => without(u, k)); };
    if (v === null ? !old : old && Math.abs(old.value - v) < 1e-9) { done(); return; }
    const path = `/test-days/${id}/results/${playerId}/${t.key}/${attempt}`;
    try {
      await enqueue(scope, k, v === null
        ? { method: "DELETE", path: old!.revision ? `${path}?revision=${old!.revision}` : path }
        : { method: "PUT", path, body: { value: v, ...(old?.revision ? { baseRevision: old.revision } : {}) } });
    } catch {
      setUnsaved((u) => ({ ...u, [k]: { playerId, test: t, attempt } }));
      return;
    }
    touched.current.at.set(k, ++touched.current.n);
    setCells((c) => { const n = new Map(c); if (v === null) n.delete(k); else n.set(k, { value: v, revision: old?.revision ?? 0 }); return n; });
    done();
    await refreshQueue();
    void send();
  }

  async function retryStore() {
    for (const u of Object.values(unsaved)) await commit(u.playerId, u.test, u.attempt);
    await refreshQueue();
    void send();
  }

  function forget(k: string) {
    setDrafts((d) => without(d, k)); setProblems((p) => without(p, k)); setUnsaved((u) => without(u, k));
  }

  /** Verwirft nur die angezeigte abgelehnte Fassung und ihren Entwurf; andere Felder behalten Text und Meldung (#365, #383). */
  async function drop(e: OutboxEntry) {
    setHint("");
    try {
      if (!(await discard(scope, e.id, e))) { setHint(tr("inzwischenGeaendert", { v1: nameOf(e.id) })); await refreshQueue(); void send(); return; }
    } catch { setHint(tr("verwerfenGingNicht")); return; }
    touched.current.at.delete(e.id);
    forget(e.id);
    await load();
  }

  const nameOf = (entryId: string) => {
    const [pid, key, n] = entryId.split("|");
    const pl = data?.players.find((x) => x.id === pid); const t = data?.tests.find((x) => x.key === key);
    return `${pl ? playerName(pl) : "?"}, ${t?.short ?? key} ${n}`;
  };

  // QA M16 ISSUE-003: Link aus alter Mail bei ausgeschaltetem Modul nennt den Grund statt „nicht gefunden“.
  if (me && !me.modules.includes("tests")) return <Shell title={tr("erfassen")}><Notice tone="info">{tl("modulAus")}</Notice></Shell>;
  if (!data) return <Shell title={tr("erfassen")}>{!error ? <Loading lines={6} /> : canRetry ? <LoadError onRetry={() => { setError(""); void load().then(send); }}>{error}</LoadError> : <Notice tone="error">{error}</Notice>}</Shell>;
  const { day, tests, players } = data;
  const p = players[Math.min(index, players.length - 1)];
  const pending = queue.filter((e) => !e.failed);
  const failed = queue.filter((e) => e.failed);
  const invalid = Object.keys(problems);
  const lost = Object.keys(unsaved);

  return (
    <Shell title={tr("erfassen2", { name: day.name })} back={{ href: `/tests/${id}`, label: tr("zumTesttag") }}>
      <div className={st.status} role="status">
        {!online && <span className={st.offline}><CloudOff size={16} aria-hidden />{tr("ohneNetz")}</span>}
        {pending.length > 0 && <span>{tr("aufDasSenden", { length: pending.length, v2: pending.length === 1 ? tr("wertWartet") : tr("werteWarten") })}</span>}
        {failed.length > 0 && <span>{tr("abgelehnt", { count: failed.length })}</span>}
        {pending.length > 0 && waitUntil !== null && <span>{tr("naechsterVersuch", { time: waitLabel(waitUntil) })}</span>}
        {invalid.length > 0 && <span>{tr("bitteKorrigieren", { count: invalid.length, names: invalid.map(nameOf).join("; ") })}</span>}
        {queue.length === 0 && !unreadable && invalid.length === 0 && lost.length === 0 && <span>{tr("allesGesendet")}</span>}
      </div>
      {(lost.length > 0 || unreadable) && (
        <Notice tone="error">{lost.length > 0 ? tr("nichtAufDemGeraet", { count: lost.length, names: lost.map(nameOf).join("; ") }) : tr("warteschlangeNichtLesbar")}{" "}
          <Button variant="plain" onPress={retryStore}>{tr("erneutVersuchen")}</Button>
          {lost.length > 0 && <Button variant="plain" onPress={() => lost.forEach(forget)}>{tr("eingabenVerwerfen")}</Button>}
        </Notice>
      )}
      {cleanup && !unreadable && <Notice tone="warning">{tr("aufraeumenGingNicht")}</Notice>}
      {hint && <Notice tone="warning">{hint}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {day.closed && <Notice tone="warning">{tr("derTesttagIstAbgeschlossen")}</Notice>}
      {failed.map((f) => (
        <Notice key={f.id} tone="error">{tr("nichtGespeichert", { v1: nameOf(f.id), message: f.failed!.message })}{" "}
          <Button variant="plain" onPress={() => drop(f)}>{tr("verwerfenUndNeuLaden")}</Button>
        </Notice>
      ))}
      {!p ? <Notice tone="info">{tr("amTesttagIstNiemand")}</Notice> : (
        <Surface>
          <SelectField label={tr("spieler")} value={p.id} onChange={(e) => { setIndex(players.findIndex((x) => x.id === e.target.value)); }}>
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
                      enterKeyHint="next" autoComplete="off" value={drafts[k] ?? (c ? fmtValue(c.value, t) : "")} error={problems[k] || (unsaved[k] ? tr("nichtAufDemGeraetFeld") : undefined)}
                      onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))} onBlur={() => leave(p.id, t, n)} />
                  );
                })}
              </div>
            </div>
          ))}
          <Actions>
            <div className={st.nav} onPointerDownCapture={pressStart}>
              <Button variant="secondary" isDisabled={index === 0} onPress={() => { setIndex(index - 1); }}><ArrowLeft size={18} aria-hidden />{tr("zurueck")}</Button>
              <Button variant="primary" isDisabled={index >= players.length - 1} onPress={() => { setIndex(index + 1); window.scrollTo({ top: 0 }); }}>{tr("weiter")}<ArrowRight size={18} aria-hidden /></Button>
            </div>
          </Actions>
        </Surface>
      )}
    </Shell>
  );
}
