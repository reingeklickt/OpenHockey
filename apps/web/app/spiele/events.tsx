"use client";
import { tx } from "../../lib/locale";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { gameClockProblem, gameEventProblem, PENALTY_KINDS, type GameEventInput, type GameEventRole, type GameEventType, type PenaltyKind } from "@openhockey/shared";
import type { ReactNode } from "react";
import { Actions, Button, Field, Notice, SelectField, Segmented, StatusPill, Surface, Toggle } from "../../lib/ui";
import sp from "./spiele.module.css";
import { GAME_EVENT_TYPE_L, OVERTIME_L, PENALTY_KIND_L, SHOT_RESULT_L, STRENGTH_L, localizedAt } from "../../lib/labels";

/** M15 Teil B: gemeinsame Teile der Live-Seite und des Spielberichts (ein Ereignis-Formular, Plan „Codequalität“). */

export interface GameInfo {
  id: string; eventId: string; startsAt: string; home: boolean | null; status: "scheduled" | "live" | "final" | "cancelled";
  periods: number; periodMinutes: number; overtimeMinutes: number | null; opponent: string; scoreSource: string;
  score: { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null } | null;
}
export interface EventPlayer { playerId: string; role: GameEventRole; name?: string }
export interface GameEventView {
  id: string; type: GameEventType; side: "for" | "against"; period: number; clockSec: number | null; seq: number;
  strength: "even" | "pp" | "sh" | null; emptyNet: boolean; shotKind: "regular" | "penalty_shot" | "shootout"; shotResult: "goal" | "saved" | "missed" | "blocked" | null;
  penaltyKind: PenaltyKind | null; penaltyMinutes: number | null; coincidental: boolean; opponentNumber: number | null; tallyKey: string | null;
  source: "live" | "report"; revision: number; recordedAt: string; deleted: boolean; players: EventPlayer[];
}
export interface TallyButton { key: string; name: string; short: string; tallyKey: string }
export interface EventsResponse {
  serverTime: string; canRecord: boolean; complete: boolean; others: string[]; game: GameInfo; events: GameEventView[];
  /** M15 Teil C: Einstellungen des Teams für die Live-Seite (nur für Erfassende, beim vollen Abruf). Leere Liste = alle Standardknöpfe. */
  live?: { captured: string[]; tallies: TallyButton[] };
}
export interface RosterPlayer {
  id: string; name: string; number: number | null; position: "goalie" | "defense" | "forward" | null;
  line: number | null; slot: string | null; dressed: boolean | null; goalieOrder: number | null;
}

export const isGoalie = (p: RosterPlayer) => p.slot === "G" || (p.slot === null && p.position === "goalie");
export const playerLabel = (p: RosterPlayer) => (p.number !== null ? `${p.number} ${p.name}` : p.name);

/** „1. Drittel“, bei anderer Einteilung „1. Abschnitt“; danach Verlängerung. */
export function periodLabel(n: number, periods: number) {
  if (n <= periods) return `${n}. ${periods === 3 ? tx()("spiele.ereignisse.drittel") : tx()("spiele.ereignisse.abschnitt")}`;
  return n === periods + 1 ? tx()("spiele.ereignisse.verlaengerung") : tx()("spiele.ereignisse.nteVerlaengerung", { n: n - periods });
}
export const clockLabel = (sec: number | null) => (sec === null ? null : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);
export function scoreText(sc: { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null } | null) {
  return sc ? `${sc.goalsFor}:${sc.goalsAgainst}${sc.overtime ? ` ${OVERTIME_L[sc.overtime]}` : ""}` : "–:–";
}

const STATUS_TONE = { scheduled: "neutral", live: "warning", final: "success", cancelled: "error" } as const;
const STATUS_L = localizedAt("spiele.ereignisse.statusL", ["scheduled", "live", "final", "cancelled"] as const);

/** Zählt Schüsse je Seite (Schüsse und Tore, ohne Penaltyschießen). */
export function shotCounts(events: GameEventView[]) {
  const n = { for: 0, against: 0 };
  for (const e of events) if ((e.type === "shot" || e.type === "goal") && e.shotKind !== "shootout") n[e.side]++;
  return n;
}

/** Zwischenstand nach jedem Tor (ohne Penaltyschießen), Ereignisse in zeitlicher Reihenfolge übergeben. */
export function runningScore(chronological: GameEventView[]) {
  const m = new Map<string, string>();
  let f = 0; let a = 0;
  for (const e of chronological) {
    if (e.type !== "goal" || e.shotKind === "shootout") continue;
    if (e.side === "for") f++; else a++;
    m.set(e.id, `${f}:${a}`);
  }
  return m;
}

/**
 * Anzeigetafel für Live-Seite und Spielbericht: links wir, rechts der Gegner, Stand in der Mitte, darunter die Schüsse.
 * Die Spalten der Live-Knöpfe stehen genau darunter (gleiche Seite, gleiche Spalte).
 */
export function GameBoard({ game, score, shots, live, children }: {
  game: Pick<GameInfo, "status" | "opponent">; score: GameInfo["score"]; shots: { for: number; against: number }; live?: boolean; children?: ReactNode;
}) {
  const t = useTranslations("spiele.ereignisse");
  return (
    <Surface aria-label={t("spielstand")} className={sp.boardSurface}>
      <div className={sp.board}>
        <p className={sp.team}>{t("wir")}</p>
        <p className={sp.bigScore} aria-live={live ? "polite" : undefined} aria-label={t("spielstand2", { v1: scoreText(score) })}>{scoreText(score)}</p>
        <p className={`${sp.team} ${sp.teamThem}`}>{game.opponent}</p>
      </div>
      <dl className={sp.shots}>
        <dd>{shots.for}</dd><dt>{t("schuesse")}</dt><dd>{shots.against}</dd>
      </dl>
      <div className={sp.boardMeta}>
        <StatusPill tone={STATUS_TONE[game.status]}>{STATUS_L[game.status]}</StatusPill>
        {children}
      </div>
    </Surface>
  );
}

const byRole = (e: { players: EventPlayer[] }, role: GameEventRole) => e.players.filter((p) => p.role === role).map((p) => p.name ?? "").filter(Boolean);

/** Eine Zeile Text je Ereignis, z. B. „Tor für uns, Anna Beispiel (Ben, Carl), Überzahl“. Namen nur, soweit die API sie liefert. */
export function eventText(e: GameEventView, opponent: string, tallies: TallyButton[] = []): { title: string; detail: string } {
  const side = e.side === "for" ? tx()("spiele.ereignisse.fuerUns") : tx()("spiele.ereignisse.fuer", { opponent });
  const parts: string[] = [];
  switch (e.type) {
    case "goal": {
      const scorer = byRole(e, "scorer")[0];
      const assists = [...byRole(e, "assist1"), ...byRole(e, "assist2")];
      if (scorer) parts.push(assists.length ? `${scorer} (${assists.join(", ")})` : scorer);
      // Nur die eigene Beteiligung sichtbar (Eltern, Spieler): die Vorlage ohne Torschützen nennen (/qa v0.7.0).
      else if (assists.length) parts.push(tx()("spiele.ereignisse.vorlagen", { names: assists.join(", ") }));
      if (e.strength && e.strength !== "even") parts.push(STRENGTH_L[e.strength]);
      if (e.emptyNet) parts.push(tx()("spiele.ereignisse.leeresTorKlein"));
      if (e.shotKind === "penalty_shot") parts.push("Penalty");
      if (e.shotKind === "shootout") parts.push(tx()("spiele.ereignisse.penaltyschiessen"));
      return { title: e.shotKind === "shootout" ? tx()("spiele.ereignisse.penaltyVerwandelt", { side }) : tx()("spiele.ereignisse.tor", { side }), detail: parts.join(", ") };
    }
    case "shot": {
      const who = e.side === "for" ? byRole(e, "shooter")[0] : byRole(e, "goalie_on_ice")[0];
      if (who) parts.push(who);
      if (e.shotResult) parts.push(SHOT_RESULT_L[e.shotResult]);
      if (e.shotKind === "shootout") parts.push(tx()("spiele.ereignisse.penaltyschiessen"));
      return { title: e.side === "for" ? tx()("spiele.ereignisse.schussVonUns") : tx()("spiele.ereignisse.schussVon", { opponent }), detail: parts.join(", ") };
    }
    case "faceoff": {
      const who = byRole(e, e.side === "for" ? "faceoff_win" : "faceoff_loss")[0];
      return { title: e.side === "for" ? tx()("spiele.ereignisse.bullyGewonnen") : tx()("spiele.ereignisse.bullyVerloren"), detail: who ?? "" };
    }
    case "penalty": {
      const who = e.side === "for" ? byRole(e, "penalized")[0] : e.opponentNumber !== null ? tx()("spiele.ereignisse.nr", { opponentNumber: e.opponentNumber }) : null;
      if (who) parts.push(who);
      if (e.penaltyKind) parts.push(PENALTY_KIND_L[e.penaltyKind]);
      if (e.coincidental) parts.push("gleichzeitig");
      return { title: e.side === "for" ? tx()("spiele.ereignisse.strafeGegenUns") : tx()("spiele.ereignisse.strafeGegen", { opponent }), detail: parts.join(", ") };
    }
    case "goalie_change": {
      const inn = byRole(e, "goalie_in")[0]; const out = byRole(e, "goalie_out")[0];
      return { title: tx()("spiele.ereignisse.torhueterwechsel"), detail: [inn && tx()("spiele.ereignisse.rein", { name: inn }), out && tx()("spiele.ereignisse.raus", { name: out })].filter(Boolean).join(", ") };
    }
    case "block":
      return { title: tx()("spiele.ereignisse.schussGeblockt"), detail: byRole(e, "blocker")[0] ?? "" };
    default:
      return { title: tallies.find((x) => x.tallyKey === e.tallyKey)?.name ?? GAME_EVENT_TYPE_L[e.type], detail: byRole(e, "actor")[0] ?? "" };
  }
}

export interface EventDraft { type: GameEventType; side: "for" | "against"; period: number; event?: GameEventView; /** Eigener Wert (Typ `tally`): welcher Knopf. */ tally?: TallyButton; /** Vorbelegung (Live: Torhüter im Tor, Reihe auf dem Eis). */ preset?: EventPlayer[] }

/**
 * Formular für ein Ereignis, gleich für Live-Seite und Spielbericht. Prüft mit derselben Regel wie die API (`gameEventProblem`).
 * Leere Auswahl ist erlaubt: an der Bande zählt zuerst, dass das Tor drin ist; Namen lassen sich im Bericht nachtragen.
 */
export function EventForm({ draft, game, roster, report, onSubmit, onCancel }: {
  draft: EventDraft; game: Pick<GameInfo, "periods" | "periodMinutes" | "overtimeMinutes">; roster: RosterPlayer[]; report: boolean;
  onSubmit: (body: GameEventInput) => void | Promise<void>; onCancel: () => void;
}) {
  const t = useTranslations("spiele.ereignisse");
  const e = draft.event;
  const periods = game.periods;
  const start = e?.players ?? draft.preset ?? [];
  const role = (r: GameEventRole | null) => (r ? start.find((p) => p.role === r)?.playerId ?? "" : "");
  const [type, setType] = useState<GameEventType>(draft.type);
  const [side, setSide] = useState<"for" | "against">(draft.side);
  const [period, setPeriod] = useState(String(draft.period));
  const [clock, setClock] = useState(clockLabel(e?.clockSec ?? null) ?? "");
  const [main, setMain] = useState(() => role(mainRole(draft.type, draft.side)));
  const [a1, setA1] = useState(role("assist1"));
  const [a2, setA2] = useState(role("assist2"));
  const [goalieOut, setGoalieOut] = useState(role("goalie_out"));
  const [onIce, setOnIce] = useState<string[]>(start.filter((p) => p.role === "on_ice").map((p) => p.playerId));
  const [strength, setStrength] = useState<"even" | "pp" | "sh">(e?.strength ?? "even");
  const [emptyNet, setEmptyNet] = useState(e?.emptyNet ?? false);
  const [shotKind, setShotKind] = useState<"regular" | "penalty_shot" | "shootout">(e?.shotKind ?? "regular");
  const [shotResult, setShotResult] = useState<"saved" | "missed" | "blocked">(e?.shotResult && e.shotResult !== "goal" ? e.shotResult : "saved");
  const [penaltyKind, setPenaltyKind] = useState<PenaltyKind>(e?.penaltyKind ?? "minor");
  const [coincidental, setCoincidental] = useState(e?.coincidental ?? false);
  const [oppNo, setOppNo] = useState(e?.opponentNumber !== null && e?.opponentNumber !== undefined ? String(e.opponentNumber) : "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Mit Aufstellung: nur wer darin spielt (nicht „Nur im Kader“, keine Absagen). Wer schon im Ereignis steht, bleibt wählbar.
  const hasLineup = roster.some((p) => p.dressed !== null);
  const dressed = roster.filter((p) => (hasLineup ? p.dressed === true : true) || start.some((x) => x.playerId === p.id));
  const skaters = dressed.filter((p) => !isGoalie(p));
  const goalies = dressed.filter(isGoalie);
  const lines = useMemo(() => [...new Set(skaters.map((p) => p.line).filter((l): l is number => l !== null))].sort(), [skaters]);
  const p = Number(period);
  const shootout = shotKind === "shootout";

  function body(): GameEventInput {
    const players: GameEventInput["players"] = [];
    const add = (playerId: string, r: GameEventRole) => { if (playerId) players.push({ playerId, role: r }); };
    const mr = mainRole(type, side);
    if (mr) add(main, mr);
    if (type === "goal" && side === "for" && shotKind === "regular") { add(a1, "assist1"); add(a2, "assist2"); }
    if (type === "goal" && !shootout) for (const id of onIce) add(id, "on_ice");
    if (type === "goalie_change") add(goalieOut, "goalie_out");
    let clockSec: number | null = null;
    if (clock.trim()) {
      const m = /^(\d{1,2}):([0-5]\d)$/.exec(clock.trim());
      clockSec = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
    }
    return {
      type, side, period: p, clockSec, seq: draft.event?.seq ?? 0,
      strength: type === "goal" && !shootout ? strength : null, emptyNet: type === "goal" && !shootout && emptyNet,
      shotKind: type === "goal" || type === "shot" ? shotKind : "regular",
      shotResult: type === "shot" ? shotResult : null,
      penaltyKind: type === "penalty" ? penaltyKind : null, coincidental: type === "penalty" && coincidental,
      opponentNumber: type === "penalty" && side === "against" && oppNo.trim() ? Number(oppNo) : null,
      tallyKey: type === "tally" ? (draft.tally?.tallyKey ?? draft.event?.tallyKey ?? null) : null, source: report ? "report" : "live", players,
    };
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const b = body();
    if (Number.isNaN(b.clockSec) || (b.clockSec ?? 0) > 1800) { setError(t("spielzeitBitteAlsMinuten")); return; }
    if (b.opponentNumber !== null && (!Number.isInteger(b.opponentNumber) || b.opponentNumber < 0 || b.opponentNumber > 99)) { setError(t("rueckennummer0Bis99")); return; }
    const problem = gameEventProblem(b, periods) ?? (b.shotKind === "shootout" ? null : gameClockProblem(b.clockSec, b.period, game));
    if (problem) { setError(`${problem}.`); return; }
    setSaving(true); setError("");
    try { await onSubmit(b); } catch (err: any) { setError(err.message); } finally { setSaving(false); }
  }

  const select = (label: string, value: string, set: (v: string) => void, list: RosterPlayer[], exclude: string[] = []) => (
    <SelectField label={label} value={value} onChange={(x) => set(x.target.value)}>
      <option value="">{t("niemandAusgewaehlt")}</option>
      {list.filter((x) => !exclude.includes(x.id) || x.id === value).map((x) => <option key={x.id} value={x.id}>{playerLabel(x)}</option>)}
    </SelectField>
  );
  const periodOptions = Array.from({ length: periods + (report || p > periods ? 2 : 1) }, (_, i) => i + 1);

  return (
    <Surface as="form" onSubmit={submit} aria-label={t("erfassen", { v1: draft.tally?.name ?? GAME_EVENT_TYPE_L[type] })} className={sp.form}>
      {error && <Notice tone="error">{error}</Notice>}
      {!e && type !== "tally" && (
        <SelectField label={t("ereignis")} value={`${type}:${side}`} onChange={(x) => { const [t, s] = x.target.value.split(":"); setType(t as GameEventType); setSide(s as "for" | "against"); setMain(""); }}>
          {formTypes().map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </SelectField>
      )}
      <div className={sp.pair}>
        <SelectField label={t("abschnitt")} value={period} onChange={(x) => setPeriod(x.target.value)}>
          {periodOptions.map((n) => <option key={n} value={n}>{periodLabel(n, periods)}</option>)}
        </SelectField>
        {report && <Field label={t("spielzeit")} hint={t("minutenSekundenImAbschnitt")} inputMode="numeric" placeholder="12:34" value={clock} onChange={(x) => setClock(x.target.value)} />}
      </div>

      {(type === "goal" || type === "shot") && p > periods && (
        <Toggle label={t("penaltyschiessen")} checked={shootout} onChange={(v) => setShotKind(v ? "shootout" : "regular")} />
      )}
      {(type === "goal" || type === "shot") && !shootout && (
        <Toggle label={t("penalty")} hint={t("strafschussWaehrendDesSpiels")} checked={shotKind === "penalty_shot"} onChange={(v) => setShotKind(v ? "penalty_shot" : "regular")} />
      )}

      {type === "goal" && side === "for" && <>
        {select(t("torschuetze"), main, setMain, dressed, [a1, a2])}
        {shotKind === "regular" && <div className={sp.pair}>
          {select(t("n1Vorlage"), a1, setA1, dressed, [main, a2])}
          {select(t("n2Vorlage"), a2, setA2, dressed, [main, a1])}
        </div>}
      </>}
      {type === "goal" && side === "against" && select(t("torhueterImTor"), main, setMain, goalies.length ? goalies : dressed)}
      {type === "goal" && !shootout && <>
        <div className={sp.field}>
          <span className={sp.label}>{t("staerkeAusUnsererSicht")}</span>
          <Segmented label={t("staerkeAusUnsererSicht")} fill value={strength} onChange={setStrength}
            options={[{ id: "even", label: t("gleich") }, { id: "pp", label: t("ueberzahl") }, { id: "sh", label: t("unterzahl") }]} />
        </div>
        <Toggle label={t("leeresTor")} hint={side === "for" ? t("derGegnerHatteKeinen") : t("unserTorWarLeer")} checked={emptyNet} onChange={setEmptyNet} />
        {skaters.length > 0 && (
          <fieldset className={sp.fieldset}>
            <legend className={sp.label}>{t("aufDemEisFuer")}</legend>
            {lines.length > 0 && (
              <div className={sp.lineButtons}>
                {lines.map((l) => (
                  <Button key={l} variant="plain" onPress={() => setOnIce(skaters.filter((x) => x.line === l).map((x) => x.id))}>{tx()("spiele.ereignisse.nteReihe", { n: l })}</Button>
                ))}
                {onIce.length > 0 && <Button variant="plain" onPress={() => setOnIce([])}>{t("keine")}</Button>}
              </div>
            )}
            <ul className={sp.checks}>
              {skaters.map((x) => (
                <li key={x.id}>
                  <label className={sp.check}>
                    <input type="checkbox" checked={onIce.includes(x.id)} onChange={(c) => setOnIce((cur) => (c.target.checked ? [...cur, x.id] : cur.filter((y) => y !== x.id)))} />
                    <span>{playerLabel(x)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
      </>}

      {type === "shot" && <>
        {side === "for" ? select(t("schuetze"), main, setMain, dressed) : select(t("torhueterImTor"), main, setMain, goalies.length ? goalies : dressed)}
        <div className={sp.field}>
          <span className={sp.label}>{t("ergebnis")}</span>
          <Segmented label={t("ergebnisDesSchusses")} fill value={shotResult} onChange={setShotResult}
            options={[{ id: "saved", label: t("gehalten") }, { id: "missed", label: t("daneben") }, { id: "blocked", label: t("geblockt") }]} />
        </div>
      </>}
      {type === "faceoff" && select(side === "for" ? t("gewonnenVon") : t("verlorenVon"), main, setMain, skaters.length ? skaters : dressed)}
      {type === "block" && select(t("geblocktVon"), main, setMain, skaters.length ? skaters : dressed)}
      {type === "penalty" && <>
        {side === "for" ? select(t("bestrafterSpieler"), main, setMain, dressed)
          : <Field label={t("rueckennummerBeimGegner")} inputMode="numeric" value={oppNo} onChange={(x) => setOppNo(x.target.value)} hint={t("optionalDerGegnerWird")} />}
        <SelectField label={t("strafe")} value={penaltyKind} onChange={(x) => setPenaltyKind(x.target.value as PenaltyKind)}>
          {PENALTY_KINDS.map((k) => <option key={k} value={k}>{PENALTY_KIND_L[k]}</option>)}
        </SelectField>
        <Toggle label={t("gleichzeitigeStrafen")} hint={t("hebtSichMitEiner")} checked={coincidental} onChange={setCoincidental} />
      </>}
      {type === "tally" && select(draft.tally?.name ?? t("spieler"), main, setMain, dressed)}
      {type === "goalie_change" && <div className={sp.pair}>
        {select(t("torhueterRein"), main, setMain, goalies.length ? goalies : dressed, [goalieOut])}
        {select(t("torhueterRaus"), goalieOut, setGoalieOut, goalies.length ? goalies : dressed, [main])}
      </div>}

      <Actions>
        <Button type="submit" variant="primary" isDisabled={saving}>{e ? t("aenderungSpeichern") : t("speichern")}</Button>
        <Button variant="plain" onPress={onCancel}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}

/** Die Rolle, die das Formular als erstes Auswahlfeld zeigt. */
function mainRole(type: GameEventType, side: "for" | "against"): GameEventRole | null {
  switch (type) {
    case "goal": return side === "for" ? "scorer" : "goalie_on_ice";
    case "shot": return side === "for" ? "shooter" : "goalie_on_ice";
    case "faceoff": return side === "for" ? "faceoff_win" : "faceoff_loss";
    case "penalty": return side === "for" ? "penalized" : null;
    case "block": return "blocker";
    case "goalie_change": return "goalie_in";
    default: return "actor";
  }
}

const FORM_TYPE_VALUES = ["goal:for", "goal:against", "shot:for", "shot:against", "faceoff:for", "faceoff:against", "penalty:for", "penalty:against", "block:for", "goalie_change:for"] as const;
const FORM_TYPE_L = localizedAt("spiele.ereignisse.formTypes", ["goal_for", "goal_against", "shot_for", "shot_against", "faceoff_for", "faceoff_against", "penalty_for", "penalty_against", "block_for", "goalie_change_for"] as const);
const formTypes = () => FORM_TYPE_VALUES.map((value) => ({ value, label: FORM_TYPE_L[value.replace(":", "_") as keyof typeof FORM_TYPE_L] }));

