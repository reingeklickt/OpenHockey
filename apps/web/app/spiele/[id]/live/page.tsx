"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudOff, FileText, Pencil, Trash2 } from "lucide-react";
import { scoreFromEvents, type GameEventInput, type GameEventType, type LiveButton } from "@openhockey/shared";
import { api } from "../../../../lib/api";
import { discard, enqueue, flush, list as outboxList, waitLabel, type OutboxEntry } from "../../../../lib/outbox";
import { Actions, Button, Loading, Notice, Section, Segmented, Shell, useConfirm, useToast } from "../../../../lib/ui";
import {
  EventForm, eventText, GameBoard, isGoalie, periodLabel, runningScore, shotCounts,
  type EventDraft, type EventPlayer, type EventsResponse, type GameEventView, type GameInfo, type RosterPlayer, type TallyButton,
} from "../../events";
import sp from "../../spiele.module.css";

const POLL_MS = 5_000;
const RETRY_MS = 10_000;
const SINCE_OVERLAP_MS = 15_000;
/** So lange wartet „Spiel beenden“ höchstens auf den Sendeversuch, bevor die Rückfrage kommt. */
const FINISH_WAIT_MS = 5_000;

/** Eingabe, die das Gerät nicht speichern konnte (#328): zählt nicht, bis „Erneut versuchen“ klappt. `body` fehlt beim Löschen. */
interface Unsaved { id: string; body?: GameEventInput; revision: number }

/** Aktueller Torhüter: Starter aus der Aufstellung, danach der letzte Wechsel (raus ohne rein = leeres Tor). */
function currentGoalie(events: GameEventView[], roster: RosterPlayer[]): string | null {
  const changes = events.filter((e) => e.type === "goalie_change" && e.side === "for").sort((x, y) => x.period - y.period || x.seq - y.seq);
  const last = changes.at(-1);
  if (last) return last.players.find((p) => p.role === "goalie_in")?.playerId ?? null;
  const starters = roster.filter((p) => isGoalie(p) && p.dressed !== false).sort((x, y) => (x.goalieOrder ?? 99) - (y.goalieOrder ?? 99));
  return starters[0]?.id ?? null;
}

/** Ereignis aus dem Formular als Anzeige (für noch nicht gesendete Einträge), Namen aus der Auswahl. */
function viewOf(id: string, b: GameEventInput, roster: RosterPlayer[], revision: number): GameEventView {
  const names = new Map(roster.map((p) => [p.id, p.name]));
  return {
    id, type: b.type, side: b.side, period: b.period, clockSec: b.clockSec, seq: b.seq, strength: b.strength, emptyNet: b.emptyNet, shotKind: b.shotKind,
    shotResult: b.type === "goal" ? "goal" : b.shotResult, penaltyKind: b.penaltyKind, penaltyMinutes: null, coincidental: b.coincidental,
    opponentNumber: b.opponentNumber, tallyKey: b.tallyKey, source: b.source, revision, recordedAt: new Date().toISOString(), deleted: false,
    players: b.players.map((p) => ({ ...p, name: names.get(p.playerId) })),
  };
}

/**
 * M15 Teil B: Live-Erfassung an der Bande. Jedes Ereignis bekommt seine ID auf dem Gerät und geht über die Warteschlange
 * (IndexedDB) an den Server; ohne Netz bleibt es dort, bis die Verbindung zurück ist (Plan D2: Seite einmal mit Netz öffnen).
 */
export default function LivePage() {
  const tr = useTranslations("spiele.live");
  const { id } = useParams<{ id: string }>();
  const scope = `game:${id}`;
  const toast = useToast();
  const confirm = useConfirm();
  const [game, setGame] = useState<GameInfo | null>(null);
  const [meta, setMeta] = useState<{ canRecord: boolean; others: string[] }>({ canRecord: false, others: [] });
  const [events, setEvents] = useState<Map<string, GameEventView>>(new Map());
  const [roster, setRoster] = useState<RosterPlayer[]>([]);
  const [queue, setQueue] = useState<OutboxEntry[]>([]);
  const [online, setOnline] = useState(true);
  const [period, setPeriod] = useState(1);
  const [line, setLine] = useState<string>("0");
  const [draft, setDraft] = useState<EventDraft | null>(null);
  // M15 Teil C: welche Knöpfe das Team erfasst (leer = alle Standardknöpfe) und eigene Werte.
  const [live, setLive] = useState<{ captured: string[]; tallies: TallyButton[] }>({ captured: [], tallies: [] });
  const [error, setError] = useState("");
  const since = useRef<string | null>(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const pendingIds = useRef<Set<string>>(new Set());
  /** Stand des Servers je Ereignis. Lehnt er eine Eingabe endgültig ab, gilt wieder dieser (#391). */
  const confirmed = useRef<Map<string, GameEventView>>(new Map());
  const rosterRef = useRef(roster);
  rosterRef.current = roster;
  const [unsaved, setUnsaved] = useState<Unsaved[]>([]);
  const unsavedRef = useRef(unsaved);
  unsavedRef.current = unsaved;
  /** Warteschlange nicht lesbar: dann ist unbekannt, ob noch etwas wartet. */
  const [unreadable, setUnreadable] = useState(false);
  /** Beim Server angekommen, aber der Eintrag ließ sich auf dem Gerät nicht entfernen. */
  const [cleanup, setCleanup] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);

  /** `null`: Der Speicher des Geräts ließ sich nicht lesen. */
  const refreshQueue = useCallback(async () => {
    let q: OutboxEntry[];
    try { q = await outboxList(scope); } catch { setUnreadable(true); return null; }
    setUnreadable(false);
    pendingIds.current = new Set(q.filter((e) => !e.failed).map((e) => e.id));
    setQueue(q);
    const rejected = q.filter((e) => e.failed);
    if (rejected.length) setEvents((cur) => {
      const next = new Map(cur);
      for (const e of rejected) { const c = confirmed.current.get(e.id); if (c) next.set(e.id, c); else next.delete(e.id); }
      return next;
    });
    return q;
  }, [scope]);

  /** Antwort des Servers einarbeiten. Was noch in der Warteschlange steht, zeigt die eigene Fassung. */
  const merge = useCallback((r: EventsResponse, full: boolean) => {
    // Überlappung: ein Schreibvorgang, der vor `serverTime` begann, aber erst danach fertig wurde, kommt beim nächsten Abruf noch mit.
    since.current = new Date(Date.parse(r.serverTime) - SINCE_OVERLAP_MS).toISOString();
    setGame(r.game);
    setMeta({ canRecord: r.canRecord, others: r.others });
    if (r.live) setLive(r.live);
    if (full) confirmed.current = new Map();
    for (const e of r.events) if (e.deleted) confirmed.current.delete(e.id); else confirmed.current.set(e.id, e);
    setEvents((cur) => {
      const next = full ? new Map([...cur].filter(([k]) => pendingIds.current.has(k))) : new Map(cur);
      for (const e of r.events) {
        if (pendingIds.current.has(e.id)) continue;
        if (e.deleted) next.delete(e.id); else next.set(e.id, e);
      }
      return next;
    });
  }, []);

  const send = useCallback(async () => {
    const res = await flush(scope);
    if (res.attempted) setOnline(!res.offline); // Ohne Anfrage sagt der Lauf nichts über das Netz (#392).
    setWaitUntil(res.waitUntil ?? null);
    setCleanup(!!res.storageError);
    if (res.sent.length) {
      for (const s of res.sent) {
        if (s.request.method === "DELETE") confirmed.current.delete(s.id);
        else confirmed.current.set(s.id, viewOf(s.id, s.request.body as GameEventInput, rosterRef.current, (s.response as { revision?: number } | undefined)?.revision ?? 0));
      }
      // Neuer Stand vom Server, damit eine weitere Korrektur nicht als „veraltet“ abgelehnt wird.
      setEvents((cur) => {
        const next = new Map(cur);
        for (const s of res.sent) {
          const rev = (s.response as { revision?: number } | undefined)?.revision;
          const e = next.get(s.id);
          if (e && rev) next.set(s.id, { ...e, revision: rev });
        }
        return next;
      });
    }
    await refreshQueue();
  }, [scope, refreshQueue]);

  const poll = useCallback(async (full = false) => {
    try {
      const r = await api<EventsResponse>(`/games/${id}/events${!full && since.current ? `?since=${encodeURIComponent(since.current)}` : ""}`);
      merge(r, full || !since.current);
      setOnline(true);
      setError("");
    } catch (e: any) {
      if (e.status === 0) setOnline(false);
      else if (!since.current) setError(e.status === 404 || e.status === 400 ? tr("spielNichtGefunden") : e.message);
    }
  }, [id, merge]);

  const loadRoster = useCallback(() => api<{ players: RosterPlayer[] }>(`/games/${id}/roster`).then((r) => setRoster(r.players)).catch(() => setRoster([])), [id]);

  useEffect(() => {
    void (async () => {
      // Seite neu geöffnet, Warteschlange noch voll: die wartenden Einträge gleich zeigen (Stand und Liste), nicht erst nach dem nächsten Abruf.
      const waiting = (await refreshQueue()) ?? [];
      setEvents((cur) => {
        const next = new Map(cur);
        for (const q of waiting) {
          if (q.failed || q.request.method !== "PUT" || next.has(q.id)) continue;
          const body = q.request.body as GameEventInput & { revision?: number };
          next.set(q.id, viewOf(q.id, body, [], body.revision ?? 0));
        }
        return next;
      });
      await poll(true);
      void loadRoster();
      await send();
    })();
    const p = setInterval(() => { if (navigator.onLine) void poll(); }, POLL_MS);
    const s = setInterval(() => { void send(); }, RETRY_MS);
    const on = () => { setOnline(true); void send().then(() => poll()); };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { clearInterval(p); clearInterval(s); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [id, poll, send, refreshQueue, loadRoster]);

  // Startabschnitt: der letzte, in dem etwas erfasst wurde.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !game) return;
    started.current = true;
    const last = Math.max(1, ...[...events.values()].map((e) => e.period));
    setPeriod(last);
  }, [game, events]);

  const list = useMemo(() => [...events.values()].sort((x, y) => y.period - x.period || y.seq - x.seq), [events]);
  const scores = useMemo(() => runningScore([...list].reverse()), [list]);
  const lines = useMemo(() => [...new Set(roster.filter((p) => p.line !== null && !isGoalie(p)).map((p) => p.line!))].sort(), [roster]);

  if (error) return <Shell title={tr("liveErfassung")}><Notice tone="error">{error}</Notice></Shell>;
  if (!game) return <Shell title={tr("liveErfassung")}><Loading /></Shell>;

  const score = game.scoreSource === "events" ? scoreFromEvents(list, game.periods) : game.score;
  const periodOptions = Array.from({ length: game.periods + 1 }, (_, i) => ({ id: String(i + 1), label: i < game.periods ? String(i + 1) : tr("verlaengerungKurz") }));
  const pending = queue.filter((e) => !e.failed);
  const failed = queue.filter((e) => e.failed);
  const goalie = currentGoalie(list, roster);
  const back = { href: `/events/${game.eventId}`, label: tr("zumTermin") };

  if (!meta.canRecord) {
    return <Shell title={tr("liveErfassung")} back={back}><Notice tone="info">{tr("liveErfassenDarfDer")}</Notice></Shell>;
  }

  /** Eingabe auf dem Gerät ablegen und anzeigen. `false`: nicht gespeichert, sie steht dann oben zum Wiederholen. */
  async function put(u: Unsaved): Promise<boolean> {
    const path = `/games/${id}/events/${u.id}`;
    try {
      await enqueue(scope, u.id, u.body
        ? { method: "PUT", path, body: u.revision > 0 ? { ...u.body, revision: u.revision } : u.body }
        : { method: "DELETE", path: `${path}${u.revision ? `?revision=${u.revision}` : ""}` });
    } catch {
      setUnsaved((cur) => [...cur.filter((x) => x.id !== u.id), u]);
      return false;
    }
    setUnsaved((cur) => cur.filter((x) => x.id !== u.id));
    pendingIds.current.add(u.id);
    setEvents((cur) => { const n = new Map(cur); if (u.body) n.set(u.id, viewOf(u.id, u.body, roster, u.revision)); else n.delete(u.id); return n; });
    await refreshQueue();
    void send();
    return true;
  }
  const save = (eventId: string, body: GameEventInput, revision: number | undefined) => put({ id: eventId, body, revision: revision ?? 0 });

  async function retryStore() {
    for (const u of unsaved) await put(u);
    await refreshQueue();
    if (!roster.length) await loadRoster();
    void send();
  }

  const nextSeq = () => Math.max(0, ...[...events.values()].map((e) => e.seq)) + 1;

  const shows = (b: LiveButton) => (live.captured.length ? live.captured.includes(b) : b !== "block");
  const tallyButtons = live.tallies.filter((x) => live.captured.includes(`tally:${x.tallyKey}`));

  function open(type: GameEventType, side: "for" | "against", tally?: TallyButton) {
    const preset: EventPlayer[] = [];
    if (goalie && side === "against" && (type === "goal" || type === "shot")) preset.push({ playerId: goalie, role: "goalie_on_ice" });
    if (type === "goal" && line !== "0") {
      for (const p of roster.filter((x) => x.line === Number(line) && !isGoalie(x) && x.dressed !== false)) preset.push({ playerId: p.id, role: "on_ice" });
    }
    if (type === "goalie_change" && goalie) preset.push({ playerId: goalie, role: "goalie_out" });
    setDraft({ type, side, period, preset, tally });
  }

  /** Schüsse ohne Formular: ein Tipp, ein Eintrag (Torhüter im Tor wird übernommen). */
  async function quickShot(side: "for" | "against") {
    const body: GameEventInput = {
      type: "shot", side, period, clockSec: null, seq: nextSeq(), strength: null, emptyNet: false, shotKind: "regular", shotResult: "saved",
      penaltyKind: null, coincidental: false, opponentNumber: null, tallyKey: null, source: "live",
      players: side === "against" && goalie ? [{ playerId: goalie, role: "goalie_on_ice" }] : [],
    };
    const shotId = crypto.randomUUID();
    if (!(await save(shotId, body, undefined))) return;
    toast.show(side === "for" ? tr("schussVonUnsErfasst") : tr("schussDesGegnersErfasst"), () => drop(shotId), `shot:${side}`);
  }

  /** Eintrag zurücknehmen (ohne Rückfrage, für „Rückgängig“ nach einem Schuss). */
  async function drop(eventId: string) {
    const e = eventsRef.current.get(eventId);
    if (!e) return;
    await put({ id: e.id, revision: e.revision });
  }

  async function remove(e: GameEventView) {
    const { title } = eventText(e, game!.opponent, live.tallies);
    if (!(await confirm({ title: tr("loeschen", { title }), danger: true, confirm: tr("loeschen2"), message: tr("derEintragFehltDanach") }))) return;
    // Noch nie gesendet (Stand 0): das Löschen ersetzt den Eintrag in der Warteschlange, der Server sieht nichts.
    await put({ id: e.id, revision: e.revision });
  }

  /** #393: Erst senden, dann fragen. Was dann noch wartet, abgelehnt ist oder nicht gespeichert wurde, steht in der Rückfrage. */
  async function confirmFinish(): Promise<boolean> {
    setFinishing(true);
    await Promise.race([send(), new Promise((res) => setTimeout(res, FINISH_WAIT_MS))]);
    const q = await refreshQueue();
    setFinishing(false);
    const open = (q?.length ?? 0) + unsavedRef.current.length;
    const base = { title: tr("spielBeenden"), message: tr("nachtraegeSindDanachNoch"), confirm: tr("beenden") };
    if (q && open === 0) return await confirm(base);
    return await confirm({
      ...base, danger: true, confirm: tr("trotzdemBeenden"), cancel: tr("zurueckZurErfassung"),
      message: <><p>{q ? tr("nochOffeneEintraege", { count: open }) : tr("warteschlangeNichtLesbar")}</p><p>{base.message}</p></>,
    });
  }

  async function setStatus(status: "live" | "final") {
    if (status === "final" && !(await confirmFinish())) return;
    try {
      if (status === "live") await send();
      const r = await api<{ status: GameInfo["status"]; score: GameInfo["score"] }>(`/games/${id}/status`, { method: "POST", body: { status } });
      setGame((g) => (g ? { ...g, status: r.status, score: r.score } : g));
      toast.show(status === "live" ? tr("spielLaeuft") : tr("spielBeendet"));
    } catch (e: any) { toast.show(e.message); }
  }

  /** Verwirft nur die angezeigte abgelehnte Fassung (#383). */
  async function discardEntry(entry: OutboxEntry) {
    try {
      if (!(await discard(scope, entry.id, entry))) { toast.show(tr("inzwischenGeaendert")); await refreshQueue(); void send(); return; }
    } catch { toast.show(tr("verwerfenGingNicht")); return; }
    pendingIds.current.delete(entry.id);
    await refreshQueue();
    await poll(true);
  }

  /** Abgelehnte oder nicht gespeicherte Eingabe als Ereignis; beim Löschen das betroffene. */
  const inputView = (eventId: string, body: GameEventInput | undefined) =>
    body ? viewOf(eventId, body, roster, confirmed.current.get(eventId)?.revision ?? 0) : confirmed.current.get(eventId);
  const titleOf = (eventId: string, body: GameEventInput | undefined) => {
    const v = inputView(eventId, body);
    const title = v ? [eventText(v, game!.opponent, live.tallies).title, periodLabel(v.period, game!.periods)].join(", ") : tr("eintrag");
    return body ? title : tr("loeschen3", { title });
  };
  const correct = (f: OutboxEntry) => {
    const event = inputView(f.id, f.request.body as GameEventInput)!;
    setDraft({ type: event.type, side: event.side, period: event.period, event, tally: live.tallies.find((x) => x.tallyKey === event.tallyKey) });
  };

  return (
    <Shell title={tr("liveErfassung")} back={back}>
      <div className={sp.console}>
      <GameBoard game={game} score={score} shots={shotCounts(list)} live>
        {!online && <span className={sp.offline}><CloudOff size={16} aria-hidden />{tr("ohneNetz")}</span>}
        <span role="status" className={sp.queueStatus}>
          {pending.length > 0 && <span className={sp.pending}>{tr("eintraegeWarten", { count: pending.length })}{" "}{tr("aufsSenden")}</span>}
          {pending.length > 0 && waitUntil !== null && <span>{tr("naechsterVersuch", { time: waitLabel(waitUntil) })}</span>}
          {failed.length > 0 && <span>{tr("abgelehnt", { count: failed.length })}</span>}
          {queue.length === 0 && !unreadable && unsaved.length === 0 && <span>{tr("allesGesendet")}</span>}
        </span>
      </GameBoard>

      {(unsaved.length > 0 || unreadable) && (
        <Notice tone="error">{unsaved.length > 0 ? tr("nichtAufDemGeraet", { count: unsaved.length, names: unsaved.map((u) => titleOf(u.id, u.body)).join("; ") }) : tr("warteschlangeNichtLesbar")}{" "}
          <Button variant="plain" onPress={retryStore}>{tr("erneutVersuchen")}</Button>
          {unsaved.length > 0 && <Button variant="plain" onPress={() => setUnsaved([])}>{tr("verwerfen")}</Button>}
        </Notice>
      )}
      {cleanup && !unreadable && <Notice tone="warning">{tr("aufraeumenGingNicht")}</Notice>}
      {/* Auch beim ausgefallenen Spiel: Der Server lehnt dort alles ab, verwerfen muss trotzdem gehen. */}
      {failed.map((f) => (
        <Notice key={f.id} tone="error">{tr("nichtGespeichert", { title: titleOf(f.id, f.request.body as GameEventInput | undefined), message: f.failed!.message })}{" "}
          {f.request.method === "PUT" && game.status !== "cancelled" && <Button variant="plain" onPress={() => correct(f)}>{tr("korrigieren")}</Button>}
          <Button variant="plain" onPress={() => discardEntry(f)}>{tr("verwerfen")}</Button>
        </Notice>
      ))}
      {game.status === "cancelled" ? <Notice tone="warning">{tr("dasSpielIstAusgefallen")}</Notice> : <>
        {game.status === "final" && <Notice tone="info">{tr("dasSpielIstBeendet")}</Notice>}
        {meta.others.length > 0 && <Notice tone="info">{tr("geradeAuchAbsprechenWer", { names: meta.others.join(", "), count: meta.others.length })}</Notice>}

        {draft ? (
          <EventForm key={`${draft.type}:${draft.side}:${draft.event?.id ?? "neu"}`} draft={draft} game={game} roster={roster} report={false}
            onCancel={() => setDraft(null)}
            onSubmit={async (body) => {
              const ev = draft.event;
              const ok = await save(ev?.id ?? crypto.randomUUID(), { ...body, seq: ev?.seq ?? nextSeq() }, ev?.revision);
              setDraft(null);
              if (!ok) return;
              toast.show(ev ? tr("aenderungGespeichert") : tr("erfasst"));
            }} />
        ) : <>
          <div className={sp.field}>
            <span className={sp.label}>{tr("abschnitt")}</span>
            <Segmented label={tr("abschnitt")} fill value={String(period)} onChange={(v) => setPeriod(Number(v))} options={periodOptions} />
          </div>
          {lines.length > 0 && (
            <div className={sp.field}>
              <span className={sp.label}>{tr("reiheAufDemEis")}</span>
              <Segmented label={tr("reiheAufDemEis")} fill value={line} onChange={setLine}
                options={[{ id: "0", label: "–" }, ...lines.map((l) => ({ id: String(l), label: `${l}.` }))]} />
            </div>
          )}
          <div className={sp.pad}>
            <div className={sp.padSide} role="group" aria-label={tr("fuerUns")}>
              {shows("goal") && <Button variant="primary" className={`${sp.padButton} ${sp.padGoal}`} aria-label={tr("torFuerUns")} onPress={() => open("goal", "for")}>{tr("tor")}</Button>}
              {shows("shot") && <Button className={sp.padButton} aria-label={tr("schussVonUns")} onPress={() => quickShot("for")}>{tr("schuss")}</Button>}
              {shows("faceoff") && <Button className={sp.padButton} aria-label={tr("bullyGewonnen")} onPress={() => open("faceoff", "for")}>{tr("bullyGewonnen")}</Button>}
              {shows("penalty") && <Button className={sp.padButton} aria-label={tr("strafeUns")} onPress={() => open("penalty", "for")}>{tr("strafe")}</Button>}
              {shows("block") && <Button className={sp.padButton} aria-label={tr("schussGeblockt")} onPress={() => open("block", "for")}>{tr("geblockt")}</Button>}
              {tallyButtons.map((x) => <Button key={x.tallyKey} className={sp.padButton} onPress={() => open("tally", "for", x)}>{x.name}</Button>)}
            </div>
            <div className={sp.padSide} role="group" aria-label={tr("fuer", { opponent: game.opponent })}>
              {shows("goal") && <Button className={`${sp.padButton} ${sp.padGoal}`} aria-label={tr("torGegner")} onPress={() => open("goal", "against")}>{tr("tor")}</Button>}
              {shows("shot") && <Button className={sp.padButton} aria-label={tr("schussGegner")} onPress={() => quickShot("against")}>{tr("schuss")}</Button>}
              {shows("faceoff") && <Button className={sp.padButton} onPress={() => open("faceoff", "against")}>{tr("bullyVerloren")}</Button>}
              {shows("penalty") && <Button className={sp.padButton} aria-label={tr("strafeGegner")} onPress={() => open("penalty", "against")}>{tr("strafe")}</Button>}
            </div>
            {shows("goalie_change") && <Button variant="plain" className={sp.padGoalie} onPress={() => open("goalie_change", "for")}>{tr("torhueterwechsel")}</Button>}
          </div>
          <Actions>
            {game.status === "scheduled" && <Button onPress={() => setStatus("live")}>{tr("spielStarten")}</Button>}
            {game.status === "live" && <Button isDisabled={finishing} onPress={() => setStatus("final")}>{tr("spielBeenden2")}</Button>}
            <a className={sp.back} href={`/spiele/${id}`}><FileText size={18} aria-hidden />{tr("spielbericht")}</a>
          </Actions>
        </>}

        <Section title={tr("erfasst2")}>
          {list.length === 0 ? <p className={sp.empty}>{tr("nochNichtsErfasst")}</p> : (
            <ul className={sp.events}>
              {list.slice(0, 30).map((e) => {
                const t = eventText(e, game.opponent, live.tallies);
                const goal = scores.get(e.id);
                return (
                  <li key={e.id} className={`${sp.event} ${e.type === "shot" ? sp.eventMinor : ""} ${goal ? sp.eventGoal : ""}`}>
                    <span className={`${sp.mark} ${goal ? sp.markScore : ""}`}>{goal}</span>
                    <span className={sp.eventMain}>
                      <span className={sp.eventTitle}>{t.title}<span className={sp.clock}>{periodLabel(e.period, game.periods)}</span>
                        {pendingIds.current.has(e.id) && <span className={sp.pending}>{tr("wartet")}</span>}</span>
                      {t.detail && <span className={sp.eventDetail}>{t.detail}</span>}
                    </span>
                    <span className={sp.eventActions}>
                      <Button variant="plain" aria-label={tr("bearbeiten", { title: t.title })} onPress={() => setDraft({ type: e.type, side: e.side, period: e.period, event: e, tally: live.tallies.find((x) => x.tallyKey === e.tallyKey) })}><Pencil size={18} aria-hidden /></Button>
                      <Button variant="plain" aria-label={tr("loeschen3", { title: t.title })} onPress={() => remove(e)}><Trash2 size={18} aria-hidden /></Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </>}
      </div>
    </Shell>
  );
}
