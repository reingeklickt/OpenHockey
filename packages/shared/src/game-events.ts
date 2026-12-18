import { z } from "zod";
import { GAME_EVENT_ROLES, GAME_EVENT_TYPES, METRIC_KEY, PENALTY_KINDS, SHOT_KINDS, SHOT_RESULTS, STRENGTHS, type GameEventRole, type PenaltyKind } from "./metrics";

/**
 * M15 Teil B: Spielereignisse (Live-Erfassung und Spielbericht). Ein Schema und eine Regelprüfung für API und Oberfläche,
 * dazu der Endstand aus Ereignissen als reine Funktion.
 */

export const GAME_EVENT_TYPE_DE: Readonly<Record<(typeof GAME_EVENT_TYPES)[number], string>> = {
  goal: "Tor", shot: "Schuss", faceoff: "Bully", penalty: "Strafe", block: "Geblockter Schuss", goalie_change: "Torhüterwechsel", tally: "Eigener Wert",
};
export const PENALTY_KIND_DE: Readonly<Record<PenaltyKind, string>> = {
  minor: "2 Minuten", double_minor: "2+2 Minuten", major: "5 Minuten", misconduct: "10 Minuten (Disziplinarstrafe)",
  game_misconduct: "Spieldauer-Disziplinarstrafe", match: "Matchstrafe",
};
/** Strafminuten je Art (wie im Eishockey üblich). */
export const PENALTY_MINUTES: Readonly<Record<PenaltyKind, number>> = {
  minor: 2, double_minor: 4, major: 5, misconduct: 10, game_misconduct: 20, match: 25,
};
export const STRENGTH_DE = { even: "Gleiche Stärke", pp: "Überzahl", sh: "Unterzahl" } as const;
export const SHOT_RESULT_DE = { goal: "Tor", saved: "Gehalten", missed: "Daneben", blocked: "Geblockt" } as const;
export const EVENT_ROLE_DE: Readonly<Record<GameEventRole, string>> = {
  scorer: "Torschütze", assist1: "1. Vorlage", assist2: "2. Vorlage", shooter: "Schütze", faceoff_win: "Bully gewonnen", faceoff_loss: "Bully verloren",
  penalized: "Bestraft", blocker: "Geblockt von", goalie_in: "Torhüter rein", goalie_out: "Torhüter raus", on_ice: "Auf dem Eis",
  goalie_on_ice: "Torhüter im Tor", actor: "Spieler",
};
/** Höchstens so viele Ereignisse je Spiel (großzügig, gegen versehentliche Schleifen). */
export const GAME_EVENTS_MAX = 2000;

export const gameEventPlayerSchema = z.object({ playerId: z.string().uuid(), role: z.enum(GAME_EVENT_ROLES) }).strict();

/** Körper von `PUT games/:gid/events/:id`. Die ID steht in der Adresse (vom Gerät erzeugt). */
export const gameEventSchema = z.object({
  type: z.enum(GAME_EVENT_TYPES),
  side: z.enum(["for", "against"]),
  period: z.number().int().min(1).max(10),
  clockSec: z.number().int().min(0).max(1800).nullable().default(null),
  seq: z.number().int().min(0).max(1_000_000),
  strength: z.enum(STRENGTHS).nullable().default(null),
  emptyNet: z.boolean().default(false),
  shotKind: z.enum(SHOT_KINDS).default("regular"),
  shotResult: z.enum(SHOT_RESULTS).nullable().default(null),
  penaltyKind: z.enum(PENALTY_KINDS).nullable().default(null),
  coincidental: z.boolean().default(false),
  opponentNumber: z.number().int().min(0).max(99).nullable().default(null),
  tallyKey: z.string().regex(METRIC_KEY).nullable().default(null),
  source: z.enum(["live", "report"]).default("live"),
  /** Korrektur: Stand, den das Gerät zuletzt gesehen hat. Ohne Angabe darf nur das erfassende Konto nachsenden. */
  revision: z.number().int().min(1).optional(),
  players: z.array(gameEventPlayerSchema).max(30).default([]),
}).strict();
export type GameEventInput = z.infer<typeof gameEventSchema>;

const count = (e: GameEventInput, ...roles: GameEventRole[]) => e.players.filter((p) => roles.includes(p.role)).length;

/** Regeln je Ereignistyp. Gibt die erste Meldung zurück oder null (gleich in Oberfläche und API). */
export function gameEventProblem(e: GameEventInput, periods: number): string | null {
  const keys = new Set<string>();
  for (const p of e.players) {
    const k = `${p.playerId}:${p.role}`;
    if (keys.has(k)) return "Jeder Spieler nur einmal je Rolle";
    keys.add(k);
  }
  if (e.period > periods + 5) return "Drittel außerhalb des Spiels";
  const allowed: Record<string, GameEventRole[]> = {
    goal: e.side === "for" ? ["scorer", "assist1", "assist2", "on_ice"] : ["on_ice", "goalie_on_ice"],
    shot: e.side === "for" ? ["shooter"] : ["goalie_on_ice", "blocker"],
    faceoff: ["faceoff_win", "faceoff_loss"],
    penalty: e.side === "for" ? ["penalized"] : [],
    block: e.side === "for" ? ["blocker"] : [],
    goalie_change: e.side === "for" ? ["goalie_in", "goalie_out"] : [],
    tally: ["actor"],
  };
  const bad = e.players.find((p) => !allowed[e.type]!.includes(p.role));
  if (bad) return `Rolle „${bad.role}“ passt nicht zu diesem Ereignis`;
  if (e.type !== "goal" && (e.strength || e.emptyNet)) return "Stärke und leeres Tor gibt es nur bei Toren";
  if (e.type !== "goal" && e.type !== "shot" && e.shotKind !== "regular") return "Penalty gibt es nur bei Schuss oder Tor";
  if (e.type !== "penalty" && (e.penaltyKind || e.coincidental)) return "Strafangaben gibt es nur bei Strafen";
  if (e.type !== "tally" && e.tallyKey) return "Eigener Wert nur beim Ereignis „Eigener Wert“";
  if (e.type === "shot" && e.shotResult === "goal") return "Ein Tor bitte als Tor erfassen";
  switch (e.type) {
    case "goal":
      if (e.shotResult && e.shotResult !== "goal") return "Ein Tor hat das Ergebnis Tor";
      if (e.side === "for" && count(e, "scorer") > 1) return "Ein Tor hat höchstens einen Torschützen";
      if (count(e, "assist1") > 1 || count(e, "assist2") > 1) return "Höchstens zwei Vorlagen je Tor";
      if (count(e, "assist2") && !count(e, "assist1")) return "Die 2. Vorlage braucht eine 1. Vorlage";
      if (e.shotKind !== "regular" && count(e, "assist1", "assist2")) return "Penaltytore haben keine Vorlagen";
      if (e.shotKind === "shootout" && (e.strength || e.emptyNet || count(e, "on_ice"))) return "Im Penaltyschießen zählen nur Schütze und Ergebnis";
      if (e.shotKind === "shootout" && e.period <= periods) return "Penaltyschießen kommt nach der regulären Spielzeit";
      {
        const scorers = new Set(e.players.filter((p) => p.role === "scorer").map((p) => p.playerId));
        if (e.players.some((p) => (p.role === "assist1" || p.role === "assist2") && scorers.has(p.playerId))) return "Torschütze und Vorlage sind verschiedene Spieler";
        const a1 = e.players.find((p) => p.role === "assist1")?.playerId;
        if (a1 && e.players.some((p) => p.role === "assist2" && p.playerId === a1)) return "Die beiden Vorlagen sind verschiedene Spieler";
      }
      if (count(e, "on_ice") > 6 || count(e, "goalie_on_ice") > 1) return "Zu viele Spieler auf dem Eis";
      return null;
    case "shot":
      if (!e.shotResult) return "Bitte das Ergebnis des Schusses angeben";
      if (count(e, "shooter") > 1 || count(e, "goalie_on_ice") > 1 || count(e, "blocker") > 1) return "Je Rolle nur ein Spieler";
      if (count(e, "blocker") && e.shotResult !== "blocked") return "Blocker nur bei geblocktem Schuss";
      return null;
    case "faceoff":
      if (count(e, "faceoff_win") > 1 || count(e, "faceoff_loss") > 1) return "Je Bully ein Gewinner und ein Verlierer";
      if (e.side === "for" && count(e, "faceoff_loss")) return "Gewonnenes Bully: eigener Spieler hat gewonnen";
      if (e.side === "against" && count(e, "faceoff_win")) return "Verlorenes Bully: eigener Spieler hat verloren";
      return null;
    case "penalty":
      if (!e.penaltyKind) return "Bitte die Art der Strafe angeben";
      if (count(e, "penalized") > 1) return "Eine Strafe gilt einem Spieler";
      return null;
    case "goalie_change":
      if (e.side === "for" && !count(e, "goalie_in", "goalie_out")) return "Wer geht ins Tor oder raus?";
      if (count(e, "goalie_in") > 1 || count(e, "goalie_out") > 1) return "Je ein Torhüter rein und raus";
      return null;
    case "tally":
      if (!e.tallyKey) return "Welcher eigene Wert?";
      if (count(e, "actor") > 1) return "Ein Spieler je Eintrag";
      return null;
    default:
      return null;
  }
}

/**
 * Spielzeit im Abschnitt: höchstens bis zu seinem Ende (Drittel = `periodMinutes`, Verlängerung = `overtimeMinutes`,
 * ohne Angabe zur Verlängerung keine Grenze außer der des Schemas). Gleich in Oberfläche und API.
 */
export function gameClockProblem(clockSec: number | null, period: number, game: { periods: number; periodMinutes: number; overtimeMinutes: number | null }): string | null {
  if (clockSec === null) return null;
  const minutes = period <= game.periods ? game.periodMinutes : game.overtimeMinutes;
  if (minutes !== null && clockSec > minutes * 60) {
    return `Die Spielzeit liegt nach dem Ende des Abschnitts (${minutes} Minuten)`;
  }
  return null;
}

/** Minuten einer Strafe aus ihrer Art (gespeichert, damit Summen ohne Nachschlagen gehen). */
export const penaltyMinutesOf = (kind: PenaltyKind | null) => (kind ? PENALTY_MINUTES[kind] : null);

export interface ScoreEvent { type: string; side: "for" | "against" | string; period: number; shotKind: string; deletedAt?: Date | string | null }

/**
 * Endstand aus Ereignissen. Tore in der Spielzeit (auch Penaltys) zählen; ein Tor nach der regulären Zeit heißt Verlängerung.
 * Das Penaltyschießen gibt dem Team mit mehr verwandelten Penaltys ein Tor (üblich) und `so`. Gelöschte Ereignisse zählen nicht.
 */
export function scoreFromEvents(events: readonly ScoreEvent[], periods: number): { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null } {
  let gf = 0, ga = 0, sf = 0, sa = 0, late = false;
  for (const e of events) {
    if (e.deletedAt || e.type !== "goal") continue;
    if (e.shotKind === "shootout") { if (e.side === "for") sf++; else sa++; continue; }
    if (e.side === "for") gf++; else ga++;
    if (e.period > periods) late = true;
  }
  if (gf === ga && sf !== sa) return { goalsFor: gf + (sf > sa ? 1 : 0), goalsAgainst: ga + (sa > sf ? 1 : 0), overtime: "so" };
  return { goalsFor: gf, goalsAgainst: ga, overtime: late && gf !== ga ? "ot" : null };
}
