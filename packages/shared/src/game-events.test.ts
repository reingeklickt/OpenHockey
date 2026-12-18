import { describe, expect, it } from "vitest";
import { gameClockProblem, gameEventProblem, gameEventSchema, gamePatchSchema, scoreFromEvents, type GameEventInput } from "./index";

const A = "00000000-0000-4000-8000-00000000000a", B = "00000000-0000-4000-8000-00000000000b", C = "00000000-0000-4000-8000-00000000000c";
const ev = (e: Partial<GameEventInput> & Pick<GameEventInput, "type" | "side">): GameEventInput => gameEventSchema.parse({ period: 1, seq: 1, ...e });

describe("M15 Teil B: Spielereignisse", () => {
  it("Tor mit zwei Vorlagen ist gültig; dritte Vorlage, doppelte Rolle und Vorlage = Schütze nicht", () => {
    expect(gameEventProblem(ev({ type: "goal", side: "for", strength: "pp", players: [{ playerId: A, role: "scorer" }, { playerId: B, role: "assist1" }, { playerId: C, role: "assist2" }] }), 3)).toBeNull();
    expect(gameEventProblem(ev({ type: "goal", side: "for", players: [{ playerId: A, role: "scorer" }, { playerId: A, role: "assist1" }] }), 3)).toContain("verschiedene");
    expect(gameEventProblem(ev({ type: "goal", side: "for", players: [{ playerId: A, role: "scorer" }, { playerId: B, role: "assist2" }] }), 3)).toContain("1. Vorlage");
    expect(gameEventProblem(ev({ type: "goal", side: "for", players: [{ playerId: A, role: "scorer" }, { playerId: B, role: "scorer" }] }), 3)).toContain("einen Torschützen");
    expect(gameEventProblem(ev({ type: "goal", side: "for", players: [{ playerId: A, role: "scorer" }, { playerId: A, role: "scorer" }] }), 3)).toContain("einmal je Rolle");
  });

  it("Gegentor ohne eigene Schützen; Penaltyschießen ohne Vorlagen und nur nach der Spielzeit", () => {
    expect(gameEventProblem(ev({ type: "goal", side: "against", players: [{ playerId: A, role: "scorer" }] }), 3)).toContain("passt nicht");
    expect(gameEventProblem(ev({ type: "goal", side: "against", opponentNumber: 17, players: [{ playerId: A, role: "goalie_on_ice" }] }), 3)).toBeNull();
    expect(gameEventProblem(ev({ type: "goal", side: "for", shotKind: "shootout", period: 3, players: [{ playerId: A, role: "scorer" }] }), 3)).toContain("nach der regulären");
    expect(gameEventProblem(ev({ type: "goal", side: "for", shotKind: "shootout", period: 5, players: [{ playerId: A, role: "scorer" }, { playerId: B, role: "assist1" }] }), 3)).toContain("keine Vorlagen");
  });

  it("Strafe braucht eine Art, Stärke nur bei Toren, Schuss braucht ein Ergebnis", () => {
    expect(gameEventProblem(ev({ type: "penalty", side: "for", players: [{ playerId: A, role: "penalized" }] }), 3)).toContain("Art der Strafe");
    expect(gameEventProblem(ev({ type: "penalty", side: "for", penaltyKind: "minor", players: [{ playerId: A, role: "penalized" }] }), 3)).toBeNull();
    expect(gameEventProblem(ev({ type: "penalty", side: "against", penaltyKind: "match", opponentNumber: 4 }), 3)).toBeNull();
    expect(gameEventProblem(ev({ type: "shot", side: "for", strength: "pp", shotResult: "saved" }), 3)).toContain("nur bei Toren");
    expect(gameEventProblem(ev({ type: "shot", side: "for" }), 3)).toContain("Ergebnis");
    expect(gameEventProblem(ev({ type: "shot", side: "for", shotResult: "goal" }), 3)).toContain("als Tor");
    expect(gameEventProblem(ev({ type: "faceoff", side: "for", players: [{ playerId: A, role: "faceoff_loss" }] }), 3)).toContain("gewonnen");
    expect(gameEventProblem(ev({ type: "goalie_change", side: "for" }), 3)).toContain("ins Tor");
    expect(gameEventProblem(ev({ type: "goal", side: "for", period: 9 }), 3)).toContain("außerhalb");
  });

  it("Endstand aus Ereignissen: Penaltys zählen, Verlängerung, Penaltyschießen als ein Tor, Gelöschtes nicht", () => {
    const g = (side: "for" | "against", period = 1, shotKind = "regular", deletedAt: Date | null = null) => ({ type: "goal", side, period, shotKind, deletedAt });
    expect(scoreFromEvents([], 3)).toEqual({ goalsFor: 0, goalsAgainst: 0, overtime: null });
    expect(scoreFromEvents([g("for"), g("for", 2, "penalty_shot"), g("against"), g("against", 3, "regular", new Date())], 3)).toEqual({ goalsFor: 2, goalsAgainst: 1, overtime: null });
    expect(scoreFromEvents([g("for"), g("against"), g("for", 4)], 3)).toEqual({ goalsFor: 2, goalsAgainst: 1, overtime: "ot" });
    expect(scoreFromEvents([g("for"), g("against"), g("for", 5, "shootout"), g("against", 5, "shootout"), g("against", 5, "shootout")], 3)).toEqual({ goalsFor: 1, goalsAgainst: 2, overtime: "so" });
    // Penaltyschießen noch offen (gleich viele): kein Sieger
    expect(scoreFromEvents([g("for", 5, "shootout"), g("against", 5, "shootout")], 3)).toEqual({ goalsFor: 0, goalsAgainst: 0, overtime: null });
    expect(scoreFromEvents([{ type: "shot", side: "for", period: 1, shotKind: "regular" }], 3).goalsFor).toBe(0);
  });

  it("QA Teil A: nach Verlängerung oder Penaltyschießen genau ein Tor Abstand", () => {
    expect(gamePatchSchema.safeParse({ score: { goalsFor: 5, goalsAgainst: 3, overtime: "ot" } }).success).toBe(false);
    expect(gamePatchSchema.safeParse({ score: { goalsFor: 4, goalsAgainst: 3, overtime: "so" } }).success).toBe(true);
  });

  // Regression: ISSUE-003 — Spielzeit nach dem Ende des Abschnitts (20:30 im 20-Minuten-Drittel) wurde angenommen
  // Found by /qa on 2026-12-18
  // Report: openhockey/qa-18-12-m15b/QA-M15-Teil-B.md
  it("Spielzeit höchstens bis zum Ende des Abschnitts (Drittel, Verlängerung)", () => {
    const g = { periods: 3, periodMinutes: 20, overtimeMinutes: 5 };
    expect(gameClockProblem(1200, 3, g)).toBeNull();
    expect(gameClockProblem(1230, 3, g)).toContain("20 Minuten");
    expect(gameClockProblem(300, 4, g)).toBeNull();
    expect(gameClockProblem(301, 4, g)).toContain("5 Minuten");
    expect(gameClockProblem(1000, 4, { ...g, overtimeMinutes: null })).toBeNull();
    expect(gameClockProblem(null, 3, g)).toBeNull();
  });
});
