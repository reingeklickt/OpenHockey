"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ClipboardPen, FileText, Pencil, Plus, Radio, Trash2, Users, Wand2 } from "lucide-react";
import { COMPETITION_KINDS, DEFENSE_SLOTS, FORWARD_SLOTS, GAME_STATUSES, LINEUP_LINES, lineupProblem, localToUtc, utcToLocal, type CompetitionKind, type GameStatus, type LineupEntry, type LineupSlot } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { Actions, Button, Field, LoadError, Notice, Section, SelectField, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../../lib/section-load";
import g from "./games.module.css";
import { COMPETITION_KIND_L, GAME_STATUS_L, LINEUP_SLOT_L, OVERTIME_L, POSITION_L, RSVP_SHORT_L } from "../../../lib/labels";

interface Competition { id: string; name: string; kind: CompetitionKind; archived: boolean }
interface Game {
  id: string; opponent: string; home: boolean | null; startsAt: string | null;
  competition: { id: string; name: string; kind: CompetitionKind } | null;
  periods: number; periodMinutes: number; overtimeMinutes: number | null; status: GameStatus;
  score: { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null; source: string } | null;
  /** Freigegebene Hinweise aus der Spielvorbereitung. */
  teamNote: string | null;
}
interface GamesData { canManage: boolean; canRecord: boolean; canAdd: boolean; games: Game[] }

const placeLabel = (t: ReturnType<typeof useTranslations<"termin.spiel">>, home: boolean | null) =>
  (home === null ? t("neutral") : home ? t("heimspiel") : t("auswaertsspiel"));
const STATUS_TONE: Record<GameStatus, "neutral" | "success" | "warning" | "error"> = { scheduled: "neutral", live: "warning", final: "success", cancelled: "error" };

function scoreLabel(sc: Game["score"]) {
  if (!sc) return null;
  return `${sc.goalsFor}:${sc.goalsAgainst}${sc.overtime ? ` ${OVERTIME_L[sc.overtime]}` : ""}`;
}

/**
 * M15 Teil A: Spiele am Termin (Gegner, Heim/Auswärts, Wettbewerb, Endstand) und die Aufstellung mit Reihen.
 * Beim Spiel-Termin höchstens ein Spiel, beim Turnier mehrere, beim Training keines. Modul aus (404) oder keine Sicht: nichts zeigen.
 */
export function Games({ eventId, teamId, eventType, cancelled, tz, startsAt, endsAt }: { eventId: string; teamId: string; eventType: string; cancelled: boolean; tz: string; startsAt: string; endsAt: string }) {
  const t = useTranslations("termin.spiel");
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<GamesData | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [error, setError] = useState("");
  const loading = useSectionLoad();
  const load = useCallback(() => {
    api<GamesData>(`/events/${eventId}/games`).then(setData).catch((e) => { setData(null); loading.fail(e); });
  }, [eventId]);
  useEffect(() => { if (eventType !== "training") load(); }, [load, eventType]);
  if (loading.error) return <SectionLoadError title={eventType === "tournament" ? t("spiele") : t("spiel")} load={loading} retry={load} />;
  if (eventType === "training" || !data || (data.games.length === 0 && (!data.canAdd || cancelled))) return null;
  const tournament = eventType === "tournament";

  async function remove(game: Game) {
    const ok = await confirm({
      title: t("spielGegenLoeschen", { opponent: game.opponent }), danger: true, confirm: t("loeschen"),
      message: t("aufstellungUndEndstandDieses"),
    });
    if (!ok) return;
    setError("");
    try { await api(`/games/${game.id}`, { method: "DELETE" }); toast.show(t("spielGeloescht")); load(); }
    catch (e: any) { setError(e.message); }
  }

  return (
    <Section title={tournament ? t("spiele") : t("spiel")}>
      {error && <Notice tone="error">{error}</Notice>}
      {data.games.map((game) => (
        <div key={game.id} className={g.game}>
          {editing === game.id ? (
            <GameForm teamId={teamId} eventId={eventId} tournament={tournament} tz={tz} window={[startsAt, endsAt]} game={game}
              onDone={(msg) => { setEditing(null); if (msg) toast.show(msg); load(); }} />
          ) : (
            <Surface>
              <div className={g.head}>
                <div className={g.title}>
                  <h3 className={g.opponent}>{game.home === false ? t("auswaertsBei", { opponent: game.opponent }) : t("gegen", { opponent: game.opponent })}</h3>
                  <p className={g.meta}>
                    {[placeLabel(t, game.home), game.competition?.name, game.startsAt ? t("anwurfUm", { time: utcToLocal(new Date(game.startsAt), tz).slice(11) }) : null,
                      t("dauer", { periods: game.periods, minutes: game.periodMinutes })].filter(Boolean).join(", ")}
                  </p>
                </div>
                <div className={g.result}>
                  {game.score && <span className={g.score} aria-label={t("endstand", { v1: scoreLabel(game.score) ?? "" })}>{scoreLabel(game.score)}</span>}
                  <StatusPill tone={STATUS_TONE[game.status]}>{GAME_STATUS_L[game.status]}</StatusPill>
                </div>
              </div>
              {game.teamNote && game.status !== "cancelled" && !cancelled && (
                <div className={g.teamNote}><h4 className={g.lineTitle}>{t("hinweiseFuersTeam")}</h4><p>{game.teamNote}</p></div>
              )}
              {game.status !== "cancelled" && !cancelled && (
                <div className={g.links}>
                  {data.canManage && <a className={g.link} href={`/spiele/${game.id}/vorbereitung`}><ClipboardPen size={18} aria-hidden />{t("vorbereitung")}</a>}
                  {data.canRecord && game.status !== "final" && <a className={g.link} href={`/spiele/${game.id}/live`}><Radio size={18} aria-hidden />{t("liveErfassen")}</a>}
                  <a className={g.link} href={`/spiele/${game.id}`}><FileText size={18} aria-hidden />{t("spielbericht")}</a>
                </div>
              )}
              {data.canManage && !cancelled && (
                <Actions>
                  <Button onPress={() => setEditing(game.id)}><Pencil size={18} aria-hidden />{t("spielBearbeiten")}</Button>
                  <Button variant="danger" onPress={() => remove(game)}><Trash2 size={18} aria-hidden />{t("spielLoeschen")}</Button>
                </Actions>
              )}
            </Surface>
          )}
          <Lineup gameId={game.id} opponent={game.opponent} cancelled={cancelled || game.status === "cancelled"} />
        </div>
      ))}
      {editing === "new" && (
        <GameForm teamId={teamId} eventId={eventId} tournament={tournament} tz={tz} window={[startsAt, endsAt]} game={null}
          onDone={(msg) => { setEditing(null); if (msg) toast.show(msg); load(); }} />
      )}
      {data.canAdd && !cancelled && editing !== "new" && (
        <Actions>
          <Button variant={data.games.length ? "secondary" : "primary"} onPress={() => setEditing("new")}>
            <Plus size={18} aria-hidden />{data.games.length ? t("weiteresSpielAnlegen") : t("spieldatenAnlegen")}
          </Button>
        </Actions>
      )}
      {data.games.length === 0 && <p className={g.hint}>{t("mitGegnerUndWettbewerb")}</p>}
    </Section>
  );
}

/** Anlegen oder Bearbeiten. Beim Bearbeiten zusätzlich Stand und Endergebnis (von Hand; sonst aus den erfassten Toren gerechnet). */
function GameForm({ teamId, eventId, tournament, tz, window: [evStart, evEnd], game, onDone }: {
  teamId: string; eventId: string; tournament: boolean; tz: string; window: [string, string]; game: Game | null; onDone: (msg?: string) => void;
}) {
  const t = useTranslations("termin.spiel");
  const [competitions, setCompetitions] = useState<Competition[] | null>(null);
  const [competitionId, setCompetitionId] = useState(game?.competition?.id ?? "");
  const [status, setStatus] = useState<GameStatus>(game?.status ?? "scheduled");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api<{ competitions: Competition[] }>(`/teams/${teamId}/competitions`).then((r) => setCompetitions(r.competitions)).catch(() => setCompetitions([]));
  }, [teamId]);
  const active = (competitions ?? []).filter((c) => !c.archived || c.id === game?.competition?.id);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => { const v = String(f.get(k) ?? "").trim(); return v === "" ? null : Number(v); };
    setSaving(true); setError("");
    try {
      let compId: string | null = competitionId || null;
      if (competitionId === "new") {
        const c = await api<Competition>(`/teams/${teamId}/competitions`, { method: "POST", body: { name: String(f.get("compName")), kind: String(f.get("compKind")) } });
        compId = c.id;
        // Schlägt das Spiel danach fehl, nutzt der nächste Versuch diesen Wettbewerb, statt einen zweiten gleichen anzulegen.
        setCompetitions((cs) => [...(cs ?? []), c]);
        setCompetitionId(c.id);
      }
      const place = String(f.get("place"));
      const start = tournament && f.get("startsAt") ? localToUtc(String(f.get("startsAt")), tz) : null;
      if (start && isNaN(start.getTime())) throw new Error(t("bitteDieAnwurfzeitVollstaendig"));
      const body: Record<string, unknown> = {
        opponent: String(f.get("opponent")), home: place === "neutral" ? null : place === "home",
        competitionId: compId, periods: num("periods") ?? 3, periodMinutes: num("periodMinutes") ?? 20, overtimeMinutes: num("overtimeMinutes"),
      };
      if (tournament) body.startsAt = start ? start.toISOString() : null;
      if (!game) {
        await api(`/events/${eventId}/games`, { method: "POST", body });
        onDone(t("spielAngelegt"));
        return;
      }
      const gf = num("goalsFor"); const ga = num("goalsAgainst");
      if ((gf === null) !== (ga === null)) throw new Error(t("bitteBeideToreEintragen"));
      body.status = status;
      const score = gf === null || ga === null ? null : { goalsFor: gf, goalsAgainst: ga, overtime: (String(f.get("overtime")) || null) as "ot" | "so" | null };
      const old = game.score;
      const same = score === null ? old === null : !!old && old.goalsFor === score.goalsFor && old.goalsAgainst === score.goalsAgainst && old.overtime === score.overtime;
      // Unverändert: nicht mitschicken, sonst würde ein aus den Ereignissen gerechneter Endstand zu einem „von Hand“ eingetragenen.
      if (!same) body.score = score;
      await api(`/games/${game.id}`, { method: "PATCH", body });
      onDone(t("spielGespeichert"));
    } catch (err: any) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <Surface as="form" onSubmit={submit} aria-label={game ? t("spielBearbeiten") : t("spielAnlegen")} className={g.form}>
      <Field label={t("gegner")} name="opponent" required maxLength={80} defaultValue={game?.opponent ?? ""} autoComplete="off" />
      <SelectField label={t("spielort")} name="place" defaultValue={game ? (game.home === null ? "neutral" : game.home ? "home" : "away") : "home"}>
        <option value="home">{t("heimspiel")}</option><option value="away">{t("auswaertsspiel")}</option><option value="neutral">{t("neutral")}</option>
      </SelectField>
      {competitions && (
        <SelectField label={t("wettbewerb")} name="competition" value={competitionId} onChange={(e) => setCompetitionId(e.target.value)}>
          <option value="">{t("keinWettbewerb")}</option>
          {active.map((c) => <option key={c.id} value={c.id}>{c.name} ({COMPETITION_KIND_L[c.kind]}){c.archived ? t("archiviert") : ""}</option>)}
          <option value="new">{t("neuerWettbewerb")}</option>
        </SelectField>
      )}
      {competitionId === "new" && (
        <div className={g.pair}>
          <Field label={t("nameDesWettbewerbs")} name="compName" required maxLength={80} hint={t("zumBeispielDieLiga")} />
          <SelectField label={t("art")} name="compKind" defaultValue="league">
            {COMPETITION_KINDS.map((k) => <option key={k} value={k}>{COMPETITION_KIND_L[k]}</option>)}
          </SelectField>
        </div>
      )}
      {tournament && (
        <Field label={t("anwurf")} name="startsAt" type="datetime-local" defaultValue={game ? (game.startsAt ? utcToLocal(new Date(game.startsAt), tz) : "") : utcToLocal(new Date(evStart), tz)}
          min={utcToLocal(new Date(evStart), tz)} max={utcToLocal(new Date(new Date(evEnd).getTime() - 60_000), tz)}
          hint={t("beimTurnierHatJedes")} />
      )}
      <div className={g.triple}>
        <Field label={t("drittel")} name="periods" type="number" min={1} max={5} required defaultValue={game?.periods ?? 3} />
        <Field label={t("minutenJeDrittel")} name="periodMinutes" type="number" min={5} max={30} required defaultValue={game?.periodMinutes ?? 20} />
        <Field label={t("verlaengerungMin")} name="overtimeMinutes" type="number" min={1} max={20} defaultValue={game?.overtimeMinutes ?? ""} hint={t("leerKeine")} />
      </div>
      {game && (
        <>
          <SelectField label={t("stand")} name="status" value={status} onChange={(e) => setStatus(e.target.value as GameStatus)}>
            {GAME_STATUSES.map((st) => <option key={st} value={st}>{GAME_STATUS_L[st]}</option>)}
          </SelectField>
          <fieldset className={g.fieldset}>
            <legend className={g.legend}>{t("endstand2")}</legend>
            <div className={g.triple}>
              <Field label={t("toreEigenesTeam")} name="goalsFor" type="number" min={0} max={99} defaultValue={game.score?.goalsFor ?? ""} />
              <Field label={t("tore", { opponent: game.opponent })} name="goalsAgainst" type="number" min={0} max={99} defaultValue={game.score?.goalsAgainst ?? ""} />
              <SelectField label={t("entschieden")} name="overtime" defaultValue={game.score?.overtime ?? ""}>
                <option value="">{t("inDerRegulaerenZeit")}</option><option value="ot">{t("nachVerlaengerung")}</option><option value="so">{t("nachPenaltyschiessen")}</option>
              </SelectField>
            </div>
            <p className={g.hint}>{t("fuerBeendetBrauchtDas")}</p>
          </fieldset>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving}>{game ? t("speichern") : t("spielAnlegen")}</Button>
        <Button type="button" onPress={() => onDone()}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}

// ---------- Aufstellung ----------

interface LineupRow { playerId: string; name: string; line: number | null; slot: LineupSlot; dressed: boolean; goalieOrder: number | null }
interface Candidate { playerId: string; name: string; position: "goalie" | "defense" | "forward" | null; rsvp: string | null; number: number | null }
interface LineupData { canManage: boolean; complete: boolean; saved: boolean; entries: LineupRow[]; candidates: Candidate[] }

/** Platz als ein Wert für die Auswahl: "" = nicht dabei, "G1"/"G2", "1-LW" … "4-RD", "X" (ohne Reihe), "R" (nur im Kader, nicht im Spielbericht). */
type Spot = string;
const spotOf = (e: Pick<LineupEntry, "line" | "slot" | "dressed" | "goalieOrder">): Spot =>
  e.slot === "G" ? `G${e.goalieOrder}` : e.slot === "X" ? (e.dressed ? "X" : "R") : `${e.line}-${e.slot}`;
function entryOf(playerId: string, spot: Spot): LineupEntry | null {
  if (!spot) return null;
  if (spot === "G1" || spot === "G2") return { playerId, line: null, slot: "G", dressed: true, goalieOrder: Number(spot[1]) };
  if (spot === "X" || spot === "R") return { playerId, line: null, slot: "X", dressed: spot === "X", goalieOrder: null };
  const [line, slot] = spot.split("-");
  return { playerId, line: Number(line), slot: slot as LineupSlot, dressed: true, goalieOrder: null };
}

function Lineup({ gameId, opponent, cancelled }: { gameId: string; opponent: string; cancelled: boolean }) {
  const t = useTranslations("termin.spiel");
  const toast = useToast();
  const [data, setData] = useState<LineupData | null>(null);
  const [editing, setEditing] = useState(false);
  const [spots, setSpots] = useState<Record<string, Spot>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const loading = useSectionLoad();
  const load = useCallback(() => {
    api<LineupData>(`/games/${gameId}/lineup`).then(setData).catch((e) => { setData(null); loading.fail(e); });
  }, [gameId]);
  useEffect(() => { load(); }, [load]);
  if (loading.error) return <LoadError onRetry={() => { loading.clear(); load(); }}>{t("aufstellungFehler", { grund: loading.error })}</LoadError>;
  if (!data || (!data.canManage && data.entries.length === 0)) return null;

  async function startEdit() {
    // Frisch laden: gerade Nominierte (Gäste) sollen in der Auswahl stehen.
    setError("");
    try {
      const d = await api<LineupData>(`/games/${gameId}/lineup`);
      setData(d);
      // Nur Eingeladene: wer nicht mehr eingeladen ist, fiele beim Speichern sonst mit einer Fehlermeldung auf.
      const invited = new Set(d.candidates.map((c) => c.playerId));
      setSpots(Object.fromEntries(d.entries.filter((e) => invited.has(e.playerId)).map((e) => [e.playerId, spotOf(e)])));
      setEditing(true);
    } catch (e: any) { setError(e.message); }
  }
  async function suggest() {
    setError("");
    try {
      const r = await api<{ entries: LineupEntry[] }>(`/games/${gameId}/lineup/suggestion`);
      setSpots(Object.fromEntries(r.entries.map((e) => [e.playerId, spotOf(e)])));
      toast.show(r.entries.length ? t("ausDenZusagenVorbelegt") : t("nochKeineZusagenZum"));
    } catch (e: any) { setError(e.message); }
  }
  const entries = Object.entries(spots).map(([id, sp]) => entryOf(id, sp)).filter((e): e is LineupEntry => e !== null);
  const problem = editing ? lineupProblem(entries) : null;
  async function save() {
    setSaving(true); setError("");
    try {
      await api(`/games/${gameId}/lineup`, { method: "PUT", body: { entries } });
      toast.show(t("aufstellungGespeichert")); setEditing(false); load();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  const title = t("aufstellungGegen", { opponent });
  if (editing) {
    return (
      <Surface className={g.lineupEdit} aria-label={title}>
        <h3 className={g.subTitle}>{title}</h3>
        <p className={g.hint}>{t("eingeladenSindSpielerGaeste", { length: data.candidates.length })}</p>
        <Actions><Button onPress={suggest}><Wand2 size={18} aria-hidden />{t("ausZusagenVorbelegen")}</Button></Actions>
        <ul className={g.pick}>
          {data.candidates.map((c) => (
            <li key={c.playerId} className={g.pickRow}>
              <span className={g.pickName}>
                {c.number !== null && <span className={g.pickNumber}>{c.number}</span>}{c.name}
                <span className={g.pickSub}>{[c.position ? (POSITION_L as Record<string, string>)[c.position] : null, c.rsvp ? RSVP_SHORT_L[c.rsvp] : t("keineAntwort")].filter(Boolean).join(", ")}</span>
              </span>
              <select aria-label={t("platzFuer", { name: c.name })} className={g.pickSelect} value={spots[c.playerId] ?? ""}
                onChange={(e) => setSpots((cur) => ({ ...cur, [c.playerId]: e.target.value }))}>
                <option value="">{t("nichtDabei")}</option>
                <optgroup label={t("torhueter")}><option value="G1">{t("torhueter1Start")}</option><option value="G2">{t("torhueter2")}</option></optgroup>
                {LINEUP_LINES.map((l) => (
                  <optgroup key={l} label={t("reihe", { l })}>
                    {[...FORWARD_SLOTS, ...DEFENSE_SLOTS].map((sl) => <option key={sl} value={`${l}-${sl}`}>{t("reihe2", { l, v2: LINEUP_SLOT_L[sl] })}</option>)}
                  </optgroup>
                ))}
                <optgroup label={t("sonst")}><option value="X">{t("ohneReiheImSpielbericht")}</option><option value="R">{t("nurImKaderNicht")}</option></optgroup>
              </select>
            </li>
          ))}
        </ul>
        {(problem || error) && <Notice tone="error">{problem ?? error}</Notice>}
        <Actions>
          <Button variant="primary" onPress={save} isDisabled={saving || problem !== null}>{t("aufstellungSpeichern")}</Button>
          <Button onPress={() => setEditing(false)}>{t("abbrechen")}</Button>
        </Actions>
        <WhoSees>{t("dieGanzeAufstellungSehen")}</WhoSees>
      </Surface>
    );
  }

  const goalies = data.entries.filter((e) => e.slot === "G").sort((a, b) => (a.goalieOrder ?? 0) - (b.goalieOrder ?? 0));
  const lines = LINEUP_LINES.map((l) => ({ l, rows: data.entries.filter((e) => e.line === l) })).filter((x) => x.rows.length);
  const loose = data.entries.filter((e) => e.slot === "X" && e.dressed);
  const reserve = data.entries.filter((e) => e.slot === "X" && !e.dressed);
  const at = (rows: LineupRow[], sl: LineupSlot) => rows.find((r) => r.slot === sl)?.name ?? "–";
  return (
    <div className={g.lineup}>
      <h3 className={g.subTitle}>{title}</h3>
      {data.entries.length === 0 ? (
        <p className={g.hint}>{t("nochKeineAufstellung")}</p>
      ) : (
        <div className={g.lines}>
          {goalies.length > 0 && (
            <Surface className={g.line}>
              <h4 className={g.lineTitle}>{t("tor")}</h4>
              <ul className={g.spots}>{goalies.map((e) => <li key={e.playerId}><span className={g.spotLabel}>{e.goalieOrder === 1 ? t("start") : t("ersatz")}</span>{e.name}</li>)}</ul>
            </Surface>
          )}
          {lines.map(({ l, rows }) => (
            <Surface key={l} className={g.line}>
              <h4 className={g.lineTitle}>{t("reihe", { l })}</h4>
              <ul className={g.spots}>
                {data.complete
                  ? [...FORWARD_SLOTS, ...DEFENSE_SLOTS].map((sl) => <li key={sl}><span className={g.spotLabel}>{sl}</span>{at(rows, sl)}</li>)
                  : rows.map((e) => <li key={e.playerId}><span className={g.spotLabel}>{e.slot}</span>{e.name}</li>)}
              </ul>
            </Surface>
          ))}
          {loose.length > 0 && (
            <Surface className={g.line}><h4 className={g.lineTitle}>{t("ohneReihe")}</h4><ul className={g.spots}>{loose.map((e) => <li key={e.playerId}>{e.name}</li>)}</ul></Surface>
          )}
          {reserve.length > 0 && (
            <Surface className={g.line}><h4 className={g.lineTitle}>{t("nurImKader")}</h4><ul className={g.spots}>{reserve.map((e) => <li key={e.playerId}>{e.name}</li>)}</ul></Surface>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {data.canManage && !cancelled && (
        <Actions><Button onPress={startEdit}><Users size={18} aria-hidden />{data.saved ? t("aufstellungAendern") : t("aufstellungPlanen")}</Button></Actions>
      )}
      {!data.complete && <WhoSees>{t("duSiehstNurDen")}</WhoSees>}
    </div>
  );
}
