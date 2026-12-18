"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Pencil, Plus, Radio, Trash2 } from "lucide-react";
import { scoreFromEvents } from "@openhockey/shared";
import { api, fmt, useMe } from "../../../lib/api";
import { Actions, Button, Loading, Notice, Section, Shell, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import {
  clockLabel, EventForm, eventText, periodLabel, scoreText,
  type EventDraft, type EventsResponse, type GameEventView, type RosterPlayer,
} from "../events";
import sp from "../spiele.module.css";

const SHOOTOUT = -1;

/**
 * M15 Teil B: Spielbericht. Alle sehen den Ablauf des Spiels, Namen nach D4 (Spieler und Eltern nur die eigene Beteiligung).
 * Wer erfassen darf (`game:record`), trägt hier nach und korrigiert; jede Änderung nennt den Stand, den sie gesehen hat.
 */
export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<EventsResponse | null>(null);
  const [roster, setRoster] = useState<RosterPlayer[]>([]);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<EventsResponse>(`/games/${id}/events`);
      setData(r); setLoadError("");
      if (r.canRecord) api<{ players: RosterPlayer[] }>(`/games/${id}/roster`).then((x) => setRoster(x.players)).catch(() => setRoster([]));
    } catch (e: any) { setLoadError(e.status === 404 || e.status === 400 ? "Spiel nicht gefunden." : e.message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const byPeriod = useMemo(() => {
    // Penaltyschießen als eigener Abschnitt am Ende (nicht unter „2. Verlängerung“).
    const so = (e: GameEventView) => e.shotKind === "shootout";
    const m = new Map<number, GameEventView[]>();
    for (const e of [...(data?.events ?? [])].sort((x, y) => Number(so(x)) - Number(so(y)) || x.period - y.period || (x.clockSec ?? 1e9) - (y.clockSec ?? 1e9) || x.seq - y.seq)) {
      const k = so(e) ? SHOOTOUT : e.period;
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return [...m.entries()];
  }, [data]);

  if (me && !me.modules.includes("games")) return <Shell title="Spielbericht"><Notice tone="info">Das Modul Spiele ist im Verein ausgeschaltet.</Notice></Shell>;
  if (loadError) return <Shell title="Spielbericht"><Notice tone="error">{loadError}</Notice></Shell>;
  if (!data) return <Shell title="Spielbericht"><Loading /></Shell>;
  const { game } = data;
  const fromEvents = scoreFromEvents(data.events, game.periods);
  const differs = data.complete && game.scoreSource !== "events" && game.score
    && (game.score.goalsFor !== fromEvents.goalsFor || game.score.goalsAgainst !== fromEvents.goalsAgainst);
  const canEdit = data.canRecord && game.status !== "cancelled";
  const maxSeq = Math.max(0, ...data.events.map((e) => e.seq));

  async function save(body: Parameters<Parameters<typeof EventForm>[0]["onSubmit"]>[0]) {
    const ev = draft?.event;
    setError("");
    try {
      await api(`/games/${id}/events/${ev?.id ?? crypto.randomUUID()}`, {
        method: "PUT", body: { ...body, seq: ev?.seq ?? maxSeq + 1, source: ev ? ev.source === "live" ? "report" : ev.source : "report", ...(ev ? { revision: ev.revision } : {}) },
      });
      setDraft(null);
      toast.show(ev ? "Änderung gespeichert." : "Nachgetragen.");
      await load();
    } catch (e: any) {
      if (e.status === 409) { setDraft(null); setError(e.message); await load(); return; }
      throw e;
    }
  }

  async function remove(e: GameEventView) {
    const { title } = eventText(e, game.opponent, data?.live?.tallies);
    if (!(await confirm({ title: `${title} löschen?`, danger: true, confirm: "Löschen", message: "Der Eintrag fehlt danach im Spielbericht und in der Statistik." }))) return;
    setError("");
    try { await api(`/games/${id}/events/${e.id}?revision=${e.revision}`, { method: "DELETE" }); toast.show("Gelöscht."); }
    catch (err: any) { setError(err.message); }
    await load();
  }

  return (
    <Shell title="Spielbericht">
      <a className={sp.back} href={`/events/${game.eventId}`}><ArrowLeft size={18} aria-hidden />Zum Termin</a>
      <Surface aria-label="Spielstand">
        <div className={sp.board}>
          <p className={sp.team}>Wir</p>
          <p className={sp.bigScore} aria-label={`Spielstand ${scoreText(game.score)}`}>{scoreText(game.score)}</p>
          <p className={sp.team}>{game.opponent}</p>
        </div>
        <div className={sp.boardMeta}>
          <StatusPill tone={game.status === "live" ? "warning" : game.status === "final" ? "success" : game.status === "cancelled" ? "error" : "neutral"}>
            {game.status === "live" ? "Läuft" : game.status === "final" ? "Beendet" : game.status === "cancelled" ? "Ausgefallen" : "Geplant"}
          </StatusPill>
          <span>{fmt(game.startsAt, tz)}</span>
        </div>
      </Surface>
      {differs && (
        <Notice tone="warning">
          Der Endstand ist von Hand eingetragen ({scoreText(game.score)}), die erfassten Tore ergeben {scoreText(fromEvents)}. Die Statistik zählt die erfassten Tore.
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {canEdit && !draft && (
        <Actions>
          <Button variant="primary" onPress={() => setDraft({ type: "goal", side: "for", period: 1 })}><Plus size={18} aria-hidden />Ereignis nachtragen</Button>
          {game.status !== "final" && <a className={sp.back} href={`/spiele/${id}/live`}><Radio size={18} aria-hidden />Live erfassen</a>}
        </Actions>
      )}
      {draft && (
        <EventForm key={draft.event?.id ?? "neu"} draft={draft} game={game} roster={roster} report onSubmit={save} onCancel={() => setDraft(null)} />
      )}

      <Section title="Ablauf">
        {byPeriod.length === 0 ? <p className={sp.empty}>Noch keine Ereignisse erfasst.</p> : byPeriod.map(([period, evs]) => (
          <div key={period}>
            <h3 className={sp.periodTitle}>{period === SHOOTOUT ? "Penaltyschießen" : periodLabel(period, game.periods)}</h3>
            <ul className={sp.events}>
              {evs.map((e) => {
                const t = eventText(e, game.opponent, data?.live?.tallies);
                return (
                  <li key={e.id} className={sp.event}>
                    <span className={sp.eventMain}>
                      <span className={sp.eventTitle}>{e.clockSec !== null && <span className={sp.clock}>{clockLabel(e.clockSec)}</span>}{t.title}</span>
                      {t.detail && <span className={sp.eventDetail}>{t.detail}</span>}
                    </span>
                    {canEdit && (
                      <span className={sp.eventActions}>
                        <Button variant="plain" aria-label={`${t.title} bearbeiten`} onPress={() => setDraft({ type: e.type, side: e.side, period: e.period, event: e, tally: data?.live?.tallies.find((x) => x.tallyKey === e.tallyKey) })}><Pencil size={18} aria-hidden /></Button>
                        <Button variant="plain" aria-label={`${t.title} löschen`} onPress={() => remove(e)}><Trash2 size={18} aria-hidden /></Button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <WhoSees>
          {data.complete ? "Alle, die den Termin sehen, sehen den Ablauf. Namen sehen Trainerstab und Erfassende; Spieler und Eltern nur die eigene Beteiligung."
            : "Namen siehst du nur bei deiner eigenen Beteiligung."}
        </WhoSees>
      </Section>
    </Shell>
  );
}
