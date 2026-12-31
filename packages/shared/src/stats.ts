import { z } from "zod";
import type { MetricDefinition } from "./metrics";

/**
 * M15 Teil C: Rechenkern der Statistik (Plan docs/M15-Plan.md, „Werte als Daten“ und „Übliche Eishockey-Statistik“).
 * Reine Funktion ohne Datenbank: Die API lädt Spiele, Ereignisse, Aufstellungen und Messwerte und ruft `computeStats`.
 * Jede Zahl folgt aus den Rohdaten; gespeichert wird nichts davon.
 */

export interface StatsGame {
  id: string; periods: number; periodMinutes: number; overtimeMinutes: number | null;
  goalsFor: number | null; goalsAgainst: number | null; overtime: "ot" | "so" | null;
}
export interface StatsEvent {
  gameId: string; type: string; side: "for" | "against" | string; period: number; clockSec: number | null; seq: number;
  strength: string | null; emptyNet: boolean; shotKind: string; shotResult: string | null;
  penaltyKind: string | null; penaltyMinutes: number | null; coincidental: boolean; tallyKey: string | null;
  players: readonly { playerId: string; role: string }[];
}
export interface StatsLineup { gameId: string; playerId: string; slot: string; dressed: boolean; goalieOrder: number | null }
export interface StatsMeasurement { gameId: string | null; playerId: string; metricKey: string; value: number; measuredAt?: Date | string }
export interface StatsMetric { key: string; definition: MetricDefinition }

export type StatValues = Record<string, number | null>;
export interface StatsResult {
  /** Werte je Spieler (alle Spieler, die in einem der Spiele aufgestellt oder an einem Ereignis beteiligt waren). */
  players: Map<string, StatValues>;
  /** Werte fürs Team (Teamwerte; Spielerwerte als Summe ergeben hier keinen Sinn und bleiben leer). */
  team: StatValues;
  /** Tore und Gegentore je Abschnitt (Verlängerung als eigener Abschnitt, Penaltyschießen nicht). */
  periods: { period: number; for: number; against: number }[];
}

const isGoal = (e: StatsEvent) => e.type === "goal" && e.shotKind !== "shootout";
const order = (a: StatsEvent, b: StatsEvent) => a.period - b.period || a.seq - b.seq;

/** Ergebnis aus Sicht des eigenen Teams. Ohne Endstand: null. */
export function gameResult(g: StatsGame): "win" | "tie" | "loss" | "otl" | null {
  if (g.goalsFor === null || g.goalsAgainst === null) return null;
  if (g.goalsFor > g.goalsAgainst) return "win";
  if (g.goalsFor === g.goalsAgainst) return "tie";
  return g.overtime ? "otl" : "loss";
}

/** Zeitpunkt in Sekunden seit Spielbeginn. Ohne Spielzeit: Beginn des Abschnitts. */
function at(g: StatsGame, period: number, clockSec: number | null) {
  const reg = g.periodMinutes * 60;
  const ot = (g.overtimeMinutes ?? 5) * 60;
  const base = period <= g.periods ? (period - 1) * reg : g.periods * reg + (period - g.periods - 1) * ot;
  const len = period <= g.periods ? reg : ot;
  return base + Math.min(clockSec ?? 0, len);
}

/**
 * Spielende in Sekunden: reguläre Zeit, plus Verlängerung, wenn es eine gab. Eine Verlängerung endet mit dem entscheidenden Tor
 * (mit Spielzeit bis dahin, sonst ganz); ein Penaltyschießen zählt nicht zur Spielzeit, die Verlängerung davor schon ganz.
 */
function gameEnd(g: StatsGame, goals: StatsEvent[]) {
  const reg = g.periods * g.periodMinutes * 60;
  const lastOt = goals.filter((e) => e.period > g.periods).sort(order).at(-1);
  if (g.overtime === "ot" && lastOt) return at(g, lastOt.period, lastOt.clockSec ?? (g.overtimeMinutes ?? 5) * 60);
  if (g.overtime === "so" || g.overtime === "ot") return reg + (g.overtimeMinutes ?? 5) * 60;
  return reg;
}

interface GoalieGame { seconds: Map<string, number>; starter: string | null; decision: string | null; inNetAt: (e: StatsEvent) => string | null; wholeGame: string | null }

/** Wer stand wann im Tor: Starter aus der Aufstellung, danach Torhüterwechsel (raus ohne rein = leeres Tor). */
function goalieGame(g: StatsGame, events: StatsEvent[], lineup: StatsLineup[]): GoalieGame {
  const starter = lineup.filter((l) => l.slot === "G" && l.dressed).sort((a, b) => (a.goalieOrder ?? 99) - (b.goalieOrder ?? 99))[0]?.playerId ?? null;
  const changes = events.filter((e) => e.type === "goalie_change" && e.side === "for").sort(order);
  const goals = events.filter(isGoal);
  const end = gameEnd(g, goals);
  const seconds = new Map<string, number>();
  let current = starter;
  let from = 0;
  const add = (who: string | null, until: number) => { if (who && until > from) seconds.set(who, (seconds.get(who) ?? 0) + (until - from)); };
  for (const c of changes) {
    const t = Math.min(at(g, c.period, c.clockSec), end);
    add(current, t);
    from = Math.max(from, t);
    current = c.players.find((p) => p.role === "goalie_in")?.playerId ?? null;
  }
  add(current, end);
  const inNetAt = (e: StatsEvent) => {
    const marked = e.players.find((p) => p.role === "goalie_on_ice")?.playerId;
    if (marked) return marked;
    let who = starter;
    for (const c of changes) { if (order(c, e) < 0) who = c.players.find((p) => p.role === "goalie_in")?.playerId ?? null; }
    return who;
  };
  // Entscheidung: Torhüter beim entscheidenden Tor; Penaltyschießen und ohne Tore: wer am Ende im Tor stand; Unentschieden: meiste Zeit.
  const result = gameResult(g);
  let decision: string | null = null;
  if (result === "tie") decision = [...seconds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  else if (result) {
    const decisive = decisiveGoal(goals, g);
    decision = decisive && g.overtime !== "so" ? inNetAt(decisive) : current ?? [...seconds.keys()].at(-1) ?? null;
  }
  const played = [...seconds.entries()].filter(([, s]) => s > 0);
  return { seconds, starter, decision, inNetAt, wholeGame: played.length === 1 && played[0]![1] >= end ? played[0]![0] : null };
}

/** Siegtor bzw. entscheidendes Gegentor: das Tor, mit dem der Sieger ein Tor mehr hat als der Verlierer am Ende. */
function decisiveGoal(goals: StatsEvent[], g: StatsGame): StatsEvent | null {
  if (g.overtime === "so") return null;
  const gf = goals.filter((e) => e.side === "for").sort(order);
  const ga = goals.filter((e) => e.side === "against").sort(order);
  if (gf.length > ga.length) return gf[ga.length] ?? null;
  if (ga.length > gf.length) return ga[gf.length] ?? null;
  return null;
}

function matches(e: StatsEvent, d: Extract<MetricDefinition, { kind: "event_count" }>) {
  if (e.type !== d.type) return false;
  if (d.side && e.side !== d.side) return false;
  if (d.strength && !d.strength.includes((e.strength ?? "even") as never)) return false;
  if (d.shotKind && !d.shotKind.includes(e.shotKind as never)) return false;
  if (d.shotResult && !d.shotResult.includes((e.shotResult ?? "") as never)) return false;
  if (d.emptyNet !== undefined && e.emptyNet !== d.emptyNet) return false;
  if (d.penaltyKind && !d.penaltyKind.includes((e.penaltyKind ?? "") as never)) return false;
  if (d.coincidental !== undefined && e.coincidental !== d.coincidental) return false;
  if (d.tallyKey && e.tallyKey !== d.tallyKey) return false;
  return true;
}

/**
 * Rechnet alle Werte des Katalogs für die übergebenen Spiele. Teilen durch null ergibt `null` (leer), nicht 0.
 * Ereignisse gelöschter oder fremder Spiele darf die API gar nicht erst übergeben.
 */
export function computeStats(input: {
  games: readonly StatsGame[]; events: readonly StatsEvent[]; lineups: readonly StatsLineup[];
  measurements?: readonly StatsMeasurement[]; metrics: readonly StatsMetric[];
}): StatsResult {
  const { games, metrics } = input;
  const gameIds = new Set(games.map((g) => g.id));
  const raw = input.events.filter((e) => gameIds.has(e.gameId));
  const lineups = input.lineups.filter((l) => gameIds.has(l.gameId));
  const measurements = (input.measurements ?? []).filter((m) => m.gameId !== null && gameIds.has(m.gameId));
  const rawByGame = new Map<string, StatsEvent[]>();
  for (const e of raw) rawByGame.set(e.gameId, [...(rawByGame.get(e.gameId) ?? []), e]);
  const luByGame = new Map<string, StatsLineup[]>();
  for (const l of lineups) luByGame.set(l.gameId, [...(luByGame.get(l.gameId) ?? []), l]);
  const goalies = new Map(games.map((g) => [g.id, goalieGame(g, rawByGame.get(g.id) ?? [], luByGame.get(g.id) ?? [])]));
  // Schüsse und Tore gegen ohne Angabe des Torhüters (z. B. im Bericht nachgetragen): Torhüter aus Aufstellung und Wechseln.
  const events = raw.map((e) => {
    if (e.side !== "against" || (e.type !== "goal" && e.type !== "shot") || e.emptyNet || e.players.some((x) => x.role === "goalie_on_ice")) return e;
    const who = goalies.get(e.gameId)!.inNetAt(e);
    return who ? { ...e, players: [...e.players, { playerId: who, role: "goalie_on_ice" }] } : e;
  });
  const evByGame = new Map<string, StatsEvent[]>();
  for (const e of events) evByGame.set(e.gameId, [...(evByGame.get(e.gameId) ?? []), e]);

  const playerIds = new Set<string>([...lineups.map((l) => l.playerId), ...events.flatMap((e) => e.players.map((p) => p.playerId))]);
  const base = new Map<string, Map<string, number>>(); // Schlüssel → Spieler → Wert (ohne Spieler: "" = Team)
  const add = (key: string, who: string, v: number) => {
    const m = base.get(key) ?? new Map<string, number>();
    m.set(who, (m.get(who) ?? 0) + v);
    base.set(key, m);
  };
  const defs = new Map(metrics.map((m) => [m.key, m.definition]));

  for (const [key, d] of defs) {
    base.set(key, new Map());
    switch (d.kind) {
      case "event_count":
        for (const e of events) {
          if (!matches(e, d)) continue;
          const v = d.sum === "penalty_minutes" ? e.penaltyMinutes ?? 0 : 1;
          if (d.role) for (const p of e.players) { if (d.role.includes(p.role as never)) add(key, p.playerId, v); }
          else add(key, "", v);
        }
        break;
      case "plus_minus":
        for (const e of events) {
          if (e.type !== "goal" || e.shotKind !== "regular") continue;
          const s = e.strength ?? "even";
          const delta = e.side === "for" ? (s === "even" || s === "sh" ? 1 : 0) : (s === "even" || s === "pp" ? -1 : 0);
          if (!delta) continue;
          for (const p of e.players) if (p.role === "on_ice") add(key, p.playerId, delta);
        }
        break;
      case "games":
        for (const g of games) {
          const r = gameResult(g);
          const gg = goalies.get(g.id)!;
          if (d.from === "team") {
            if (!d.filter || d.filter === r || (d.filter === "shutout" && realAgainst(g) === 0)) add(key, "", 1);
          } else if (d.from === "lineup") {
            if (d.filter && d.filter !== r) continue;
            // Gespielt hat, wer eingesetzt aufgestellt ist oder in einem Ereignis des Spiels vorkommt. So zählen auch Spiele ohne
            // oder mit unvollständiger Aufstellung (z. B. nur Torhüter eingetragen); wer ein Ereignis hat, war im Einsatz.
            const played = new Set([
              ...(luByGame.get(g.id) ?? []).filter((l) => l.dressed).map((l) => l.playerId),
              ...(evByGame.get(g.id) ?? []).flatMap((e) => e.players.map((x) => x.playerId)),
            ]);
            for (const pid of played) add(key, pid, 1);
          } else if (d.from === "goalie_start") {
            if (gg.starter && (gg.seconds.get(gg.starter) ?? 0) > 0) add(key, gg.starter, 1);
          } else {
            for (const [pid, s] of gg.seconds) {
              if (s <= 0) continue;
              if (!d.filter) add(key, pid, 1);
              else if (d.filter === "shutout") { if (gg.wholeGame === pid && realAgainst(g) === 0) add(key, pid, 1); }
              else if (gg.decision === pid && d.filter === r) add(key, pid, 1);
            }
          }
        }
        break;
      case "builtin":
        if (d.name === "goalie_minutes") {
          for (const gg of goalies.values()) for (const [pid, s] of gg.seconds) add(key, pid, s / 60);
        } else {
          for (const g of games) {
            const goals = (evByGame.get(g.id) ?? []).filter(isGoal);
            const dg = decisiveGoal(goals, g);
            if (dg && dg.side === "for") for (const p of dg.players) if (p.role === "scorer") add(key, p.playerId, 1);
          }
        }
        break;
      case "recorded": {
        const byPlayer = new Map<string, { v: number; at: number }[]>();
        for (const m of measurements) if (m.metricKey === key) byPlayer.set(m.playerId, [...(byPlayer.get(m.playerId) ?? []), { v: Number(m.value), at: m.measuredAt ? new Date(m.measuredAt).getTime() : 0 }]);
        for (const [pid, vs] of byPlayer) {
          const v = d.agg === "sum" ? vs.reduce((s, x) => s + x.v, 0) : d.agg === "avg" ? vs.reduce((s, x) => s + x.v, 0) / vs.length : vs.sort((a, b) => a.at - b.at).at(-1)!.v;
          base.get(key)!.set(pid, v);
        }
        break;
      }
      case "combine":
        break;
    }
  }

  // Zusammengesetzte Werte je Spieler und fürs Team, in Abhängigkeitsreihenfolge (Zyklen hat der Katalog schon ausgeschlossen).
  const valueOf = (who: string, memo: Map<string, number | null>) => {
    const get = (key: string, depth: number): number | null => {
      if (memo.has(key)) return memo.get(key)!;
      const d = defs.get(key);
      if (!d || depth > 4) return null;
      let v: number | null;
      if (d.kind === "combine") {
        const t = d.terms.map((x) => get(x, depth + 1));
        const scale = d.scale ?? 1;
        const [a, b] = t;
        switch (d.op) {
          case "sum": v = t.every((x) => x === null) ? null : t.reduce<number>((s, x) => s + (x ?? 0), 0); break;
          case "diff": v = a === null || a === undefined || b === null || b === undefined ? null : a - b; break;
          case "ratio": v = a === null || a === undefined || !b ? null : (a / b) * scale; break;
          case "inv_ratio": v = a === null || a === undefined || !b ? null : (1 - a / b) * scale; break;
          case "per60": v = a === null || a === undefined || !b ? null : (a * 60) / b; break;
        }
      } else {
        v = base.get(key)?.get(who) ?? (d.kind === "recorded" ? null : 0);
      }
      memo.set(key, v);
      return v;
    };
    const out: StatValues = {};
    for (const k of defs.keys()) out[k] = get(k, 0);
    return out;
  };

  const players = new Map<string, StatValues>();
  for (const pid of playerIds) players.set(pid, valueOf(pid, new Map()));
  const team = valueOf("", new Map());

  const per = new Map<number, { for: number; against: number }>();
  for (const e of events) {
    if (!isGoal(e)) continue;
    const p = per.get(e.period) ?? { for: 0, against: 0 };
    if (e.side === "for") p.for++; else p.against++;
    per.set(e.period, p);
  }
  return { players, team, periods: [...per.entries()].sort((a, b) => a[0] - b[0]).map(([period, v]) => ({ period, ...v })) };
}

/** Gegentore ohne das Extra-Tor des Penaltyschießens (für „ohne Gegentor“). */
function realAgainst(g: StatsGame) {
  if (g.goalsAgainst === null || g.goalsFor === null) return null;
  return g.goalsAgainst - (g.overtime === "so" && g.goalsAgainst > g.goalsFor ? 1 : 0);
}

/** Knöpfe der Live-Seite, die ein Team abwählen kann. Eigene Knöpfe als `tally:<schlüssel>`. */
export const LIVE_BUTTONS = ["goal", "shot", "faceoff", "penalty", "block", "goalie_change"] as const;
export type LiveButton = (typeof LIVE_BUTTONS)[number];
export const LIVE_BUTTON_DE: Readonly<Record<(typeof LIVE_BUTTONS)[number], string>> = {
  goal: "Tore", shot: "Schüsse", faceoff: "Bullys", penalty: "Strafen", block: "Geblockte Schüsse", goalie_change: "Torhüterwechsel",
};
const TALLY_BUTTON = /^tally:[a-z][a-z0-9_]{0,39}$/;

/** Einstellungen je Team (D4 und Auswahl). Leere Listen heißen „alles aus der Vorlage“. */
export const statSettingsSchema = z.object({
  playerVisibility: z.enum(["own", "team"]),
  captured: z.array(z.string().refine((v) => (LIVE_BUTTONS as readonly string[]).includes(v) || TALLY_BUTTON.test(v), "Unbekannter Knopf")).max(40)
    .refine((xs) => new Set(xs).size === xs.length, "Jeder Knopf nur einmal"),
  shownMetrics: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(80).refine((xs) => new Set(xs).size === xs.length, "Jeder Wert nur einmal"),
}).strict();
export type StatSettings = z.infer<typeof statSettingsSchema>;

/** Standardspalten, solange ein Team keine eigene Auswahl getroffen hat (`shownMetrics` leer). Übliche Reihenfolge im Eishockey. */
export const DEFAULT_SHOWN: Readonly<Record<"player" | "goalie" | "team", readonly string[]>> = {
  player: ["gp", "goals", "assists", "points", "plus_minus", "pim", "ppg", "shg", "gwg", "shots", "shot_pct", "fo_pct", "blocks"],
  goalie: ["g_gp", "g_gs", "g_w", "g_l", "g_otl", "g_min", "g_sa", "g_ga", "g_saves", "g_sv_pct", "g_gaa", "g_so"],
  team: ["t_gp", "t_w", "t_t", "t_l", "t_otl", "t_gf", "t_ga", "t_sf", "t_sa", "t_ppo", "t_ppg", "t_pp_pct", "t_shs", "t_ppga", "t_pk_pct", "t_pim", "t_fo_pct"],
};

/** Spalten je Umfang: eigene Auswahl in Katalogreihenfolge, sonst Standard (plus eigene, nicht archivierte Werte des Vereins). */
export function shownColumns<M extends { key: string; scope: string; archived: boolean; standard: boolean }>(
  metrics: readonly M[], shown: readonly string[], scope: "player" | "goalie" | "team",
): M[] {
  const inScope = metrics.filter((m) => m.scope === scope && !m.archived);
  if (shown.length) return inScope.filter((m) => shown.includes(m.key));
  const byKey = new Map(inScope.map((m) => [m.key, m]));
  return [...DEFAULT_SHOWN[scope].flatMap((k) => byKey.get(k) ?? []), ...inScope.filter((m) => !m.standard)];
}

/** Anzeige eines Werts: Quote mit einer Nachkommastelle, Zeit als m:ss, Schnitt mit zwei Stellen, fehlend als „–“. */
export function formatStat(value: number | null | undefined, valueType: string, locale = "de-DE"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (valueType === "percent") return `${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}\u00a0%`;
  if (valueType === "time") {
    const total = Math.round(value * 60);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }
  if (valueType === "number" && !Number.isInteger(value)) return value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value.toLocaleString(locale, { maximumFractionDigits: 2 });
}
