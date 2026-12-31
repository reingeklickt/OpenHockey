import { describe, expect, it } from "vitest";
import { ICE_HOCKEY_TEMPLATE } from "./metric-templates";
import { catalogProblem } from "./metrics";
import { computeStats, gameResult, type StatsEvent, type StatsGame, type StatsLineup } from "./stats";

const metrics = ICE_HOCKEY_TEMPLATE.map((m) => ({ key: m.key, definition: m.definition }));
const game = (over: Partial<StatsGame> = {}): StatsGame => ({ id: "g1", periods: 3, periodMinutes: 20, overtimeMinutes: 5, goalsFor: null, goalsAgainst: null, overtime: null, ...over });
let seq = 0;
const ev = (e: Partial<StatsEvent> & Pick<StatsEvent, "type" | "side">): StatsEvent => ({
  gameId: "g1", period: 1, clockSec: null, seq: ++seq, strength: null, emptyNet: false, shotKind: "regular", shotResult: e.type === "goal" ? "goal" : null,
  penaltyKind: null, penaltyMinutes: null, coincidental: false, tallyKey: null, players: [], ...e,
});
const p = (playerId: string, role: string) => ({ playerId, role });
const lu = (playerId: string, slot = "C", extra: Partial<StatsLineup> = {}): StatsLineup => ({ gameId: "g1", playerId, slot, dressed: true, goalieOrder: slot === "G" ? 1 : null, ...extra });
const run = (games: StatsGame[], events: StatsEvent[], lineups: StatsLineup[] = []) => computeStats({ games, events, lineups, metrics });

describe("M15 Teil C: Rechenkern", () => {
  it("Vorlage ist ein gültiger Katalog", () => {
    expect(catalogProblem(metrics)).toBeNull();
  });

  it("leere Spiele: Zähler 0, Quoten leer statt 0", () => {
    const r = run([game({ goalsFor: 0, goalsAgainst: 0 })], [], [lu("a")]);
    expect(r.players.get("a")).toMatchObject({ gp: 1, goals: 0, points: 0, shot_pct: null, fo_pct: null });
    expect(r.team).toMatchObject({ t_gp: 1, t_t: 1, t_pp_pct: null, t_pk_pct: null });
  });

  it("Spiel ohne Aufstellung: wer in einem Ereignis vorkommt, hat gespielt (QA ISSUE-001)", () => {
    const g2 = game({ id: "g2", goalsFor: 1, goalsAgainst: 0 });
    const r = run([game({ goalsFor: 1, goalsAgainst: 0 }), g2], [
      ev({ type: "goal", side: "for", players: [p("a", "scorer"), p("b", "assist1"), p("c", "on_ice")] }),
      ev({ gameId: "g2", type: "goal", side: "for", players: [p("a", "scorer")] }),
    ], [lu("a", "C", { gameId: "g2" }), lu("d", "LW", { gameId: "g2" })]);
    // g1 ohne Aufstellung: a, b, c aus den Ereignissen. g2 mit Aufstellung: Aufstellung (d ohne Ereignis spielt mit) plus Ereignisse.
    expect(r.players.get("a")!.gp).toBe(2);
    expect(r.players.get("b")!.gp).toBe(1);
    expect(r.players.get("c")!.gp).toBe(1);
    expect(r.players.get("d")!.gp).toBe(1);
  });

  it("Aufstellung nur mit Torhüter: Feldspieler mit Ereignis haben trotzdem gespielt (Review PR 119)", () => {
    const r = run([game({ goalsFor: 1, goalsAgainst: 0 })], [
      ev({ type: "goal", side: "for", players: [p("a", "scorer"), p("b", "assist1")] }),
    ], [lu("g", "G"), lu("x", "C", { dressed: false })]);
    expect(r.players.get("g")!.gp).toBe(1);
    expect(r.players.get("a")!.gp).toBe(1);
    expect(r.players.get("b")!.gp).toBe(1);
    expect(r.players.get("x")!.gp).toBe(0);
  });

  it("Tore, Vorlagen, Punkte, Überzahl- und Unterzahlpunkte, Schussquote", () => {
    const r = run([game({ goalsFor: 3, goalsAgainst: 0 })], [
      ev({ type: "goal", side: "for", strength: "pp", players: [p("a", "scorer"), p("b", "assist1"), p("c", "assist2")] }),
      ev({ type: "goal", side: "for", strength: "sh", players: [p("b", "scorer"), p("a", "assist1")] }),
      ev({ type: "goal", side: "for", shotKind: "penalty_shot", players: [p("a", "scorer")] }),
      ev({ type: "shot", side: "for", shotResult: "saved", players: [p("a", "shooter")] }),
      ev({ type: "shot", side: "for", shotResult: "missed", players: [p("a", "shooter")] }),
    ]);
    expect(r.players.get("a")).toMatchObject({ goals: 2, assists: 1, points: 3, ppg: 1, ppp: 1, shp: 1, shots: 3 });
    expect(r.players.get("a")!.shot_pct).toBeCloseTo(66.67, 1);
    expect(r.players.get("b")).toMatchObject({ goals: 1, assists: 1, ppa: 1, shg: 1, shp: 1 });
    expect(r.team).toMatchObject({ t_gf: 3, t_sf: 4, t_ppg: 1 });
  });

  it("Plus/Minus: Überzahltor ohne Plus, Unterzahl-Gegentor ohne Minus, Gegentor in eigener Überzahl mit Minus, Penalty nie", () => {
    const ice = [p("a", "on_ice"), p("b", "on_ice")];
    const r = run([game()], [
      ev({ type: "goal", side: "for", strength: "even", players: ice }),
      ev({ type: "goal", side: "for", strength: "sh", players: ice }),
      ev({ type: "goal", side: "for", strength: "pp", players: ice }),
      ev({ type: "goal", side: "against", strength: "sh", players: ice }),
      ev({ type: "goal", side: "against", strength: "pp", players: [p("a", "on_ice")] }),
      ev({ type: "goal", side: "against", strength: "even", emptyNet: true, players: [p("b", "on_ice")] }),
      ev({ type: "goal", side: "for", shotKind: "penalty_shot", players: ice }),
    ]);
    expect(r.players.get("a")!.plus_minus).toBe(1);
    expect(r.players.get("b")!.plus_minus).toBe(1);
  });

  it("Penaltyschießen zählt nur für den Sieg: kein Tor, kein Siegtor, Torhüter bekommt Sieg", () => {
    const g = game({ goalsFor: 3, goalsAgainst: 2, overtime: "so" });
    const r = run([g], [
      ev({ type: "goal", side: "for", players: [p("a", "scorer")] }),
      ev({ type: "goal", side: "for", players: [p("a", "scorer")] }),
      ev({ type: "goal", side: "against", players: [p("g", "goalie_on_ice")] }),
      ev({ type: "goal", side: "against", players: [p("g", "goalie_on_ice")] }),
      ev({ type: "goal", side: "for", period: 5, shotKind: "shootout", players: [p("b", "scorer")] }),
    ], [lu("a"), lu("b"), lu("g", "G")]);
    expect(r.players.get("b")).toMatchObject({ goals: 0, gwg: 0 });
    expect(r.players.get("a")!.gwg).toBe(0);
    expect(r.players.get("g")).toMatchObject({ g_w: 1, g_ga: 2, g_gp: 1, g_gs: 1, g_so: 0 });
    // Verlängerung ganz gespielt (5 Min.), Penaltyschießen nicht: 65 Minuten
    expect(r.players.get("g")!.g_min).toBe(65);
    expect(gameResult(g)).toBe("win");
  });

  it("Siegtor bei Verlängerung, kein Siegtor bei Unentschieden; Siegtor bei 5:2 ist das dritte Tor", () => {
    const ot = run([game({ goalsFor: 2, goalsAgainst: 1, overtime: "ot" })], [
      ev({ type: "goal", side: "for", players: [p("a", "scorer")] }),
      ev({ type: "goal", side: "against" }),
      ev({ type: "goal", side: "for", period: 4, clockSec: 90, players: [p("b", "scorer")] }),
    ], [lu("g", "G")]);
    expect(ot.players.get("b")!.gwg).toBe(1);
    // Verlängerung endet mit dem Tor nach 1:30
    expect(ot.players.get("g")!.g_min).toBe(61.5);
    const tie = run([game({ goalsFor: 1, goalsAgainst: 1 })], [ev({ type: "goal", side: "for", players: [p("a", "scorer")] }), ev({ type: "goal", side: "against" })], [lu("g", "G")]);
    expect(tie.players.get("a")!.gwg).toBe(0);
    expect(tie.players.get("g")).toMatchObject({ g_t: 1, g_w: 0 });
    const five = run([game({ goalsFor: 5, goalsAgainst: 2 })], [
      ...["a", "b", "c", "d", "e"].map((s) => ev({ type: "goal", side: "for", players: [p(s, "scorer")] })),
      ev({ type: "goal", side: "against" }), ev({ type: "goal", side: "against" }),
    ]);
    expect(five.players.get("c")!.gwg).toBe(1);
    expect(five.players.get("d")!.gwg).toBe(0);
  });

  it("Torhüterwechsel im 2. Drittel: Minuten, Gegentore je Torhüter, Entscheidung, kein Spiel ohne Gegentor bei zwei Torhütern", () => {
    const g = game({ goalsFor: 1, goalsAgainst: 2 });
    const r = run([g], [
      ev({ type: "goal", side: "against", period: 1 }),
      ev({ type: "goalie_change", side: "for", period: 2, clockSec: 600, players: [p("h", "goalie_in"), p("g", "goalie_out")] }),
      ev({ type: "goal", side: "for", period: 2, players: [p("a", "scorer")] }),
      ev({ type: "goal", side: "against", period: 3 }),
      ev({ type: "shot", side: "against", period: 3, shotResult: "saved" }),
    ], [lu("g", "G"), lu("h", "G", { goalieOrder: 2 })]);
    expect(r.players.get("g")).toMatchObject({ g_min: 30, g_ga: 1, g_gs: 1, g_l: 0 });
    expect(r.players.get("h")).toMatchObject({ g_min: 30, g_ga: 1, g_saves: 1, g_l: 1, g_gs: 0, g_gp: 1 });
    expect(r.players.get("h")!.g_sv_pct).toBe(50);
    expect(r.players.get("h")!.g_gaa).toBe(2);
  });

  it("Spiel ohne Gegentor nur bei einem Torhüter über die ganze Zeit; Tor ins leere Tor zählt nicht gegen den Torhüter", () => {
    const so = run([game({ goalsFor: 2, goalsAgainst: 0 })], [ev({ type: "goal", side: "for" }), ev({ type: "goal", side: "for" })], [lu("g", "G")]);
    expect(so.players.get("g")).toMatchObject({ g_so: 1, g_w: 1, g_min: 60 });
    const en = run([game({ goalsFor: 1, goalsAgainst: 2 })], [
      ev({ type: "goal", side: "for" }), ev({ type: "goal", side: "against", players: [p("g", "goalie_on_ice")] }),
      ev({ type: "goal", side: "against", emptyNet: true }),
    ], [lu("g", "G")]);
    expect(en.players.get("g")).toMatchObject({ g_ga: 1, g_l: 1 });
    expect(en.team).toMatchObject({ t_ga: 2 });
  });

  it("Überzahlgelegenheiten: 2+2 eine, Matchstrafe ja, Disziplinarstrafe und gleichzeitige nein; Quoten", () => {
    const r = run([game({ goalsFor: 1, goalsAgainst: 1 })], [
      ev({ type: "penalty", side: "against", penaltyKind: "double_minor", penaltyMinutes: 4 }),
      ev({ type: "penalty", side: "against", penaltyKind: "match", penaltyMinutes: 25 }),
      ev({ type: "penalty", side: "against", penaltyKind: "misconduct", penaltyMinutes: 10 }),
      ev({ type: "penalty", side: "against", penaltyKind: "minor", penaltyMinutes: 2, coincidental: true }),
      ev({ type: "penalty", side: "for", penaltyKind: "minor", penaltyMinutes: 2, players: [p("a", "penalized")] }),
      ev({ type: "penalty", side: "for", penaltyKind: "minor", penaltyMinutes: 2, coincidental: true, players: [p("b", "penalized")] }),
      ev({ type: "goal", side: "for", strength: "pp" }),
      ev({ type: "goal", side: "against", strength: "sh" }),
    ]);
    expect(r.team).toMatchObject({ t_ppo: 2, t_ppg: 1, t_pp_pct: 50, t_shs: 1, t_ppga: 1, t_pk_pct: 0, t_pim: 4 });
    expect(r.players.get("a")!.pim).toBe(2);
  });

  it("Bullys, geblockte Schüsse, Team-Bilanz über mehrere Spiele, Tore je Drittel", () => {
    const g2 = game({ id: "g2", goalsFor: 2, goalsAgainst: 3, overtime: "ot" });
    const r = run([game({ goalsFor: 1, goalsAgainst: 0 }), g2], [
      ev({ type: "faceoff", side: "for", players: [p("a", "faceoff_win")] }),
      ev({ type: "faceoff", side: "against", players: [p("a", "faceoff_loss")] }),
      ev({ type: "faceoff", side: "for", players: [p("a", "faceoff_win")] }),
      ev({ type: "block", side: "for", players: [p("b", "blocker")] }),
      ev({ type: "goal", side: "for", period: 2 }),
      ev({ gameId: "g2", type: "goal", side: "against", period: 1 }),
      ev({ gameId: "fremd", type: "goal", side: "for" }),
    ]);
    expect(r.players.get("a")!.fo_pct).toBeCloseTo(66.67, 1);
    expect(r.players.get("b")!.blocks).toBe(1);
    expect(r.team).toMatchObject({ t_gp: 2, t_w: 1, t_otl: 1, t_l: 0, t_fo_won: 2, t_fo_lost: 1, t_gf: 1 });
    expect(r.periods).toEqual([{ period: 1, for: 0, against: 1 }, { period: 2, for: 1, against: 0 }]);
  });

  it("Ersatz ohne Einsatz zählt nicht als Spiel; erfasster Wert (Eiszeit) als Summe", () => {
    const r = computeStats({
      games: [game()], events: [], lineups: [lu("a"), lu("b", "X", { dressed: false })], metrics,
      measurements: [{ gameId: "g1", playerId: "a", metricKey: "toi", value: 14.5 }],
    });
    expect(r.players.get("a")).toMatchObject({ gp: 1, toi: 14.5 });
    expect(r.players.get("b")).toMatchObject({ gp: 0, toi: null });
  });
});

describe("Anzeige", () => {
  it("formatStat und Standardspalten", async () => {
    const { formatStat, shownColumns, DEFAULT_SHOWN } = await import("./stats");
    expect(formatStat(null, "count")).toBe("–");
    expect(formatStat(45.456, "percent")).toBe("45,5\u00a0%");
    expect(formatStat(61.5, "time")).toBe("61:30");
    expect(formatStat(2, "number")).toBe("2");
    expect(formatStat(2.5, "number")).toBe("2,50");
    expect(formatStat(1234.5, "number", "en-GB")).toBe("1,234.50");
    expect(formatStat(45.456, "percent", "en-GB")).toBe("45.5\u00a0%");
    const m = (key: string, scope: string, standard = true, archived = false) => ({ key, scope, standard, archived });
    const cat = [m("goals", "player"), m("gp", "player"), m("x", "player", false), m("y", "player", false, true), m("g_gp", "goalie")];
    expect(shownColumns(cat, [], "player").map((c) => c.key)).toEqual(["gp", "goals", "x"]);
    expect(shownColumns(cat, ["goals", "x"], "player").map((c) => c.key)).toEqual(["goals", "x"]);
    expect(DEFAULT_SHOWN.team).toContain("t_pp_pct");
  });
});
