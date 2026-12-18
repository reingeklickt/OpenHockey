"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CloudOff, FileText, Pencil, Trash2 } from "lucide-react";
import { scoreFromEvents, type GameEventInput, type GameEventType, type LiveButton } from "@openhockey/shared";
import { api } from "../../../../lib/api";
import { discard, enqueue, flush, list as outboxList, type OutboxEntry } from "../../../../lib/outbox";
import { Actions, Button, Loading, Notice, Section, Segmented, Shell, StatusPill, Surface, useConfirm, useToast } from "../../../../lib/ui";
import {
  EventForm, eventText, isGoalie, periodLabel, scoreText,
  type EventDraft, type EventPlayer, type EventsResponse, type GameEventView, type GameInfo, type RosterPlayer, type TallyButton,
} from "../../events";
import sp from "../../spiele.module.css";

const POLL_MS = 5_000;
const RETRY_MS = 10_000;
const SINCE_OVERLAP_MS = 15_000;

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
  const pendingIds = useRef<Set<string>>(new Set());

  const refreshQueue = useCallback(async () => {
    const q = await outboxList(scope);
    pendingIds.current = new Set(q.filter((e) => !e.failed).map((e) => e.id));
    setQueue(q);
    return q;
  }, [scope]);

  /** Antwort des Servers einarbeiten. Was noch in der Warteschlange steht, zeigt die eigene Fassung. */
  const merge = useCallback((r: EventsResponse, full: boolean) => {
    // Überlappung: ein Schreibvorgang, der vor `serverTime` begann, aber erst danach fertig wurde, kommt beim nächsten Abruf noch mit.
    since.current = new Date(Date.parse(r.serverTime) - SINCE_OVERLAP_MS).toISOString();
    setGame(r.game);
    setMeta({ canRecord: r.canRecord, others: r.others });
    if (r.live) setLive(r.live);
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
    setOnline(!res.offline);
    if (res.sent.length) {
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
      else if (!since.current) setError(e.status === 404 || e.status === 400 ? "Spiel nicht gefunden." : e.message);
    }
  }, [id, merge]);

  useEffect(() => {
    void (async () => {
      // Seite neu geöffnet, Warteschlange noch voll: die wartenden Einträge gleich zeigen (Stand und Liste), nicht erst nach dem nächsten Abruf.
      const waiting = await refreshQueue();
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
      api<{ players: RosterPlayer[] }>(`/games/${id}/roster`).then((r) => setRoster(r.players)).catch(() => setRoster([]));
      await send();
    })();
    const p = setInterval(() => { if (navigator.onLine) void poll(); }, POLL_MS);
    const s = setInterval(() => { void send(); }, RETRY_MS);
    const on = () => { setOnline(true); void send().then(() => poll()); };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { clearInterval(p); clearInterval(s); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [id, poll, send, refreshQueue]);

  // Startabschnitt: der letzte, in dem etwas erfasst wurde.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !game) return;
    started.current = true;
    const last = Math.max(1, ...[...events.values()].map((e) => e.period));
    setPeriod(last);
  }, [game, events]);

  const list = useMemo(() => [...events.values()].sort((x, y) => y.period - x.period || y.seq - x.seq), [events]);
  const lines = useMemo(() => [...new Set(roster.filter((p) => p.line !== null && !isGoalie(p)).map((p) => p.line!))].sort(), [roster]);

  if (error) return <Shell title="Live-Erfassung"><Notice tone="error">{error}</Notice></Shell>;
  if (!game) return <Shell title="Live-Erfassung"><Loading /></Shell>;

  const score = game.scoreSource === "events" ? scoreFromEvents(list, game.periods) : game.score;
  const periodOptions = Array.from({ length: game.periods + 1 }, (_, i) => ({ id: String(i + 1), label: i < game.periods ? String(i + 1) : "V" }));
  const pending = queue.filter((e) => !e.failed);
  const failed = queue.filter((e) => e.failed);
  const goalie = currentGoalie(list, roster);
  const back = <a className={sp.back} href={`/events/${game.eventId}`}><ArrowLeft size={18} aria-hidden />Zum Termin</a>;

  if (!meta.canRecord) {
    return <Shell title="Live-Erfassung">{back}<Notice tone="info">Live erfassen darf der Trainerstab und wer dafür eingetragen ist.</Notice></Shell>;
  }

  async function save(eventId: string, body: GameEventInput, revision: number | undefined) {
    const known = revision !== undefined && revision > 0;
    const payload = known ? { ...body, revision } : body;
    await enqueue(scope, eventId, { method: "PUT", path: `/games/${id}/events/${eventId}`, body: payload });
    pendingIds.current.add(eventId);
    setEvents((cur) => new Map(cur).set(eventId, viewOf(eventId, body, roster, revision ?? 0)));
    await refreshQueue();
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
    await save(crypto.randomUUID(), body, undefined);
    toast.show(side === "for" ? "Schuss von uns erfasst." : "Schuss des Gegners erfasst.");
  }

  async function remove(e: GameEventView) {
    const { title } = eventText(e, game!.opponent, live.tallies);
    if (!(await confirm({ title: `${title} löschen?`, danger: true, confirm: "Löschen", message: "Der Eintrag fehlt danach im Spielbericht und in der Statistik." }))) return;
    // Noch nie gesendet (Stand 0): das Löschen ersetzt den Eintrag in der Warteschlange, der Server sieht nichts.
    await enqueue(scope, e.id, { method: "DELETE", path: `/games/${id}/events/${e.id}${e.revision ? `?revision=${e.revision}` : ""}` });
    pendingIds.current.add(e.id);
    setEvents((cur) => { const n = new Map(cur); n.delete(e.id); return n; });
    await refreshQueue();
    void send();
  }

  async function setStatus(status: "live" | "final") {
    if (status === "final" && !(await confirm({ title: "Spiel beenden?", confirm: "Beenden", message: "Nachträge sind danach noch 24 Stunden hier möglich, später im Spielbericht." }))) return;
    try {
      await send();
      const r = await api<{ status: GameInfo["status"]; score: GameInfo["score"] }>(`/games/${id}/status`, { method: "POST", body: { status } });
      setGame((g) => (g ? { ...g, status: r.status, score: r.score } : g));
      toast.show(status === "live" ? "Spiel läuft." : "Spiel beendet.");
    } catch (e: any) { toast.show(e.message); }
  }

  async function drop(entry: OutboxEntry) {
    await discard(scope, entry.id);
    pendingIds.current.delete(entry.id);
    await refreshQueue();
    await poll(true);
  }

  return (
    <Shell title="Live-Erfassung">
      {back}
      <Surface aria-label="Spielstand">
        <div className={sp.board}>
          <p className={sp.team}>Wir</p>
          <p className={sp.bigScore} aria-live="polite" aria-label={`Spielstand ${scoreText(score)}`}>{scoreText(score)}</p>
          <p className={sp.team}>{game.opponent}</p>
        </div>
        <div className={sp.boardMeta}>
          <StatusPill tone={game.status === "live" ? "warning" : game.status === "final" ? "success" : game.status === "cancelled" ? "error" : "neutral"}>
            {game.status === "live" ? "Läuft" : game.status === "final" ? "Beendet" : game.status === "cancelled" ? "Ausgefallen" : "Geplant"}
          </StatusPill>
          {!online && <span><CloudOff size={16} aria-hidden /> Ohne Netz</span>}
        </div>
      </Surface>

      {game.status === "cancelled" ? <Notice tone="warning">Das Spiel ist ausgefallen.</Notice> : <>
        {game.status === "final" && <Notice tone="info">Das Spiel ist beendet. Nachträge gehen hier noch 24 Stunden, danach im Spielbericht.</Notice>}
        {meta.others.length > 0 && <Notice tone="info">{meta.others.join(", ")} {meta.others.length === 1 ? "erfasst" : "erfassen"} gerade auch. Absprechen, wer was erfasst, sonst zählt ein Tor doppelt.</Notice>}
        {failed.map((f) => (
          <Notice key={f.id} tone="error">
            Nicht gespeichert: {f.failed!.message}{" "}
            <Button variant="plain" onPress={() => drop(f)}>Verwerfen</Button>
          </Notice>
        ))}
        <p className={sp.queue} role="status">
          {pending.length > 0 ? <span className={sp.pending}>{pending.length === 1 ? "1 Eintrag wartet" : `${pending.length} Einträge warten`} aufs Senden</span> : "Alles gesendet."}
        </p>

        {draft ? (
          <EventForm key={`${draft.type}:${draft.side}:${draft.event?.id ?? "neu"}`} draft={draft} game={game} roster={roster} report={false}
            onCancel={() => setDraft(null)}
            onSubmit={async (body) => {
              const ev = draft.event;
              await save(ev?.id ?? crypto.randomUUID(), { ...body, seq: ev?.seq ?? nextSeq() }, ev?.revision);
              setDraft(null);
              toast.show(ev ? "Änderung gespeichert." : "Erfasst.");
            }} />
        ) : <>
          <div className={sp.field}>
            <span className={sp.label}>Abschnitt</span>
            <Segmented label="Abschnitt" fill value={String(period)} onChange={(v) => setPeriod(Number(v))} options={periodOptions} />
          </div>
          {lines.length > 0 && (
            <div className={sp.field}>
              <span className={sp.label}>Reihe auf dem Eis</span>
              <Segmented label="Reihe auf dem Eis" fill value={line} onChange={setLine}
                options={[{ id: "0", label: "–" }, ...lines.map((l) => ({ id: String(l), label: `${l}.` }))]} />
            </div>
          )}
          <div className={sp.pad}>
            {shows("goal") && <>
              <Button variant="primary" className={sp.padButton} onPress={() => open("goal", "for")}>Tor für uns</Button>
              <Button className={sp.padButton} onPress={() => open("goal", "against")}>Tor Gegner</Button>
            </>}
            {shows("shot") && <>
              <Button className={sp.padButton} onPress={() => quickShot("for")}>Schuss von uns</Button>
              <Button className={sp.padButton} onPress={() => quickShot("against")}>Schuss Gegner</Button>
            </>}
            {shows("faceoff") && <>
              <Button className={sp.padButton} onPress={() => open("faceoff", "for")}>Bully gewonnen</Button>
              <Button className={sp.padButton} onPress={() => open("faceoff", "against")}>Bully verloren</Button>
            </>}
            {shows("penalty") && <>
              <Button className={sp.padButton} onPress={() => open("penalty", "for")}>Strafe uns</Button>
              <Button className={sp.padButton} onPress={() => open("penalty", "against")}>Strafe Gegner</Button>
            </>}
            {shows("block") && <Button className={sp.padButton} onPress={() => open("block", "for")}>Schuss geblockt</Button>}
            {tallyButtons.map((x) => <Button key={x.tallyKey} className={sp.padButton} onPress={() => open("tally", "for", x)}>{x.name}</Button>)}
            {shows("goalie_change") && <Button className={`${sp.padButton} ${sp.wide}`} onPress={() => open("goalie_change", "for")}>Torhüterwechsel</Button>}
          </div>
          <Actions>
            {game.status === "scheduled" && <Button onPress={() => setStatus("live")}>Spiel starten</Button>}
            {game.status === "live" && <Button onPress={() => setStatus("final")}>Spiel beenden</Button>}
            <a className={sp.back} href={`/spiele/${id}`}><FileText size={18} aria-hidden />Spielbericht</a>
          </Actions>
        </>}

        <Section title="Erfasst">
          {list.length === 0 ? <p className={sp.empty}>Noch nichts erfasst.</p> : (
            <ul className={sp.events}>
              {list.slice(0, 30).map((e) => {
                const t = eventText(e, game.opponent, live.tallies);
                return (
                  <li key={e.id} className={sp.event}>
                    <span className={sp.eventMain}>
                      <span className={sp.eventTitle}>{t.title}<span className={sp.clock}>{periodLabel(e.period, game.periods)}</span>
                        {pendingIds.current.has(e.id) && <span className={sp.pending}>wartet</span>}</span>
                      {t.detail && <span className={sp.eventDetail}>{t.detail}</span>}
                    </span>
                    <span className={sp.eventActions}>
                      <Button variant="plain" aria-label={`${t.title} bearbeiten`} onPress={() => setDraft({ type: e.type, side: e.side, period: e.period, event: e, tally: live.tallies.find((x) => x.tallyKey === e.tallyKey) })}><Pencil size={18} aria-hidden /></Button>
                      <Button variant="plain" aria-label={`${t.title} löschen`} onPress={() => remove(e)}><Trash2 size={18} aria-hidden /></Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </>}
    </Shell>
  );
}
