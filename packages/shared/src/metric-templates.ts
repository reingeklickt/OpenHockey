import type { MetricDefinition, MetricTemplateEntry } from "./metrics";

/**
 * M15 Teil B: Vorlage Eishockey (Vorgabe Nico 17.12.: die im Eishockey üblichen Werte, Kürzel und Definitionen).
 * Fester Standard: Der Verein kann umbenennen, ausblenden und je Team abwählen, aber die Definition nicht ändern.
 * Einträge ohne eigenes Kürzel in der Liste des Plans (z. B. „gehaltene Schüsse“) sind Bausteine für Quoten.
 * Eingespielt mit `seedMetricTemplate` (idempotent über (club_id, key)).
 */
const SK = ["defense", "forward"] as MetricTemplateEntry["positions"];
const G = ["goalie"] as MetricTemplateEntry["positions"];
const GOALS: MetricDefinition = { kind: "event_count", type: "goal", role: ["scorer"], side: "for", shotKind: ["regular", "penalty_shot"] };
const ev = (d: Omit<Extract<MetricDefinition, { kind: "event_count" }>, "kind">): MetricDefinition => ({ kind: "event_count", ...d });
const cb = (op: "sum" | "diff" | "ratio" | "inv_ratio" | "per60", terms: string[], scale?: number): MetricDefinition =>
  (scale ? { kind: "combine", op, terms, scale } : { kind: "combine", op, terms });

type Row = [key: string, name: string, short: string, def: MetricDefinition, extra?: Partial<MetricTemplateEntry>];

const skater: Row[] = [
  ["gp", "Spiele", "Sp", { kind: "games", from: "lineup" }],
  ["goals", "Tore", "T", GOALS],
  ["assists", "Vorlagen", "V", ev({ type: "goal", role: ["assist1", "assist2"], side: "for", shotKind: ["regular"] })],
  ["points", "Punkte", "P", cb("sum", ["goals", "assists"]), { origin: "computed" }],
  ["plus_minus", "Plus/Minus", "+/−", { kind: "plus_minus" }, { valueType: "number" }],
  ["pim", "Strafminuten", "SM", ev({ type: "penalty", role: ["penalized"], side: "for", sum: "penalty_minutes" }), { better: "lower", unit: "min" }],
  ["ppg", "Überzahltore", "ÜT", ev({ type: "goal", role: ["scorer"], side: "for", strength: ["pp"], shotKind: ["regular", "penalty_shot"] })],
  ["ppa", "Überzahlvorlagen", "ÜV", ev({ type: "goal", role: ["assist1", "assist2"], side: "for", strength: ["pp"], shotKind: ["regular"] })],
  ["ppp", "Überzahlpunkte", "ÜP", cb("sum", ["ppg", "ppa"]), { origin: "computed" }],
  ["shg", "Unterzahltore", "UT", ev({ type: "goal", role: ["scorer"], side: "for", strength: ["sh"], shotKind: ["regular", "penalty_shot"] })],
  ["sha", "Unterzahlvorlagen", "UV", ev({ type: "goal", role: ["assist1", "assist2"], side: "for", strength: ["sh"], shotKind: ["regular"] })],
  ["shp", "Unterzahlpunkte", "UP", cb("sum", ["shg", "sha"]), { origin: "computed" }],
  ["gwg", "Siegtore", "ST", { kind: "builtin", name: "game_winning_goals" }, { origin: "computed" }],
  ["shots_saved", "Gehaltene Schüsse", "GhS", ev({ type: "shot", role: ["shooter"], side: "for", shotResult: ["saved"] })],
  ["shots", "Schüsse aufs Tor", "S", cb("sum", ["shots_saved", "goals"]), { origin: "computed" }],
  ["shot_pct", "Schussquote", "S%", cb("ratio", ["goals", "shots"], 100), { origin: "computed", valueType: "percent" }],
  ["fo_won", "Bullys gewonnen", "BG", ev({ type: "faceoff", role: ["faceoff_win"] })],
  ["fo_lost", "Bullys verloren", "BV", ev({ type: "faceoff", role: ["faceoff_loss"] }), { better: "lower" }],
  ["fo_total", "Bullys", "B", cb("sum", ["fo_won", "fo_lost"]), { origin: "computed", better: "none" }],
  ["fo_pct", "Bullyquote", "B%", cb("ratio", ["fo_won", "fo_total"], 100), { origin: "computed", valueType: "percent" }],
  ["blocks", "Geblockte Schüsse", "GS", ev({ type: "block", role: ["blocker"], side: "for" })],
  ["toi", "Eiszeit", "EZ", { kind: "recorded", agg: "sum" }, { origin: "recorded", valueType: "time", unit: "min", better: "none" }],
];

const goalie: Row[] = [
  ["g_gp", "Spiele (Torhüter)", "Sp", { kind: "games", from: "goalie" }],
  ["g_gs", "Spiele von Beginn", "SvB", { kind: "games", from: "goalie_start" }],
  ["g_w", "Siege", "S", { kind: "games", from: "goalie", filter: "win" }],
  ["g_t", "Unentschieden", "U", { kind: "games", from: "goalie", filter: "tie" }, { better: "none" }],
  ["g_l", "Niederlagen", "N", { kind: "games", from: "goalie", filter: "loss" }, { better: "lower" }],
  ["g_otl", "Niederlagen nach Verlängerung oder Penaltyschießen", "NV", { kind: "games", from: "goalie", filter: "otl" }, { better: "lower" }],
  ["g_min", "Minuten", "Min", { kind: "builtin", name: "goalie_minutes" }, { origin: "computed", valueType: "time", unit: "min", better: "none" }],
  ["g_saves", "Paraden", "Par", ev({ type: "shot", role: ["goalie_on_ice"], side: "against", shotResult: ["saved"] })],
  ["g_ga", "Gegentore", "GT", ev({ type: "goal", role: ["goalie_on_ice"], side: "against", emptyNet: false, shotKind: ["regular", "penalty_shot"] }), { better: "lower" }],
  ["g_sa", "Schüsse gegen", "SG", cb("sum", ["g_saves", "g_ga"]), { origin: "computed", better: "none" }],
  ["g_sv_pct", "Fangquote", "Fq%", cb("ratio", ["g_saves", "g_sa"], 100), { origin: "computed", valueType: "percent" }],
  ["g_gaa", "Gegentorschnitt", "GTS", cb("per60", ["g_ga", "g_min"]), { origin: "computed", valueType: "number", better: "lower" }],
  ["g_so", "Spiele ohne Gegentor", "SoG", { kind: "games", from: "goalie", filter: "shutout" }],
];

const PP_CHANCE = ["minor", "double_minor", "major", "match"] as ("minor" | "double_minor" | "major" | "match")[];
const team: Row[] = [
  ["t_gp", "Spiele (Team)", "Sp", { kind: "games", from: "team" }],
  ["t_w", "Siege (Team)", "S", { kind: "games", from: "team", filter: "win" }],
  ["t_t", "Unentschieden (Team)", "U", { kind: "games", from: "team", filter: "tie" }, { better: "none" }],
  ["t_l", "Niederlagen (Team)", "N", { kind: "games", from: "team", filter: "loss" }, { better: "lower" }],
  ["t_otl", "Niederlagen nach Verlängerung oder Penaltyschießen (Team)", "NV", { kind: "games", from: "team", filter: "otl" }, { better: "lower" }],
  ["t_gf", "Tore (Team)", "T", ev({ type: "goal", side: "for", shotKind: ["regular", "penalty_shot"] })],
  ["t_ga", "Gegentore (Team)", "GT", ev({ type: "goal", side: "against", shotKind: ["regular", "penalty_shot"] }), { better: "lower" }],
  ["t_sf_saved", "Gehaltene eigene Schüsse (Team)", "GhS", ev({ type: "shot", side: "for", shotResult: ["saved"] })],
  ["t_sa_saved", "Gehaltene Schüsse gegen (Team)", "GhG", ev({ type: "shot", side: "against", shotResult: ["saved"] })],
  ["t_sf", "Schüsse (Team)", "S", cb("sum", ["t_sf_saved", "t_gf"]), { origin: "computed" }],
  ["t_sa", "Schüsse gegen (Team)", "SG", cb("sum", ["t_sa_saved", "t_ga"]), { origin: "computed", better: "lower" }],
  ["t_ppo", "Überzahlgelegenheiten", "ÜG", ev({ type: "penalty", side: "against", penaltyKind: PP_CHANCE, coincidental: false }), { better: "none" }],
  ["t_ppg", "Überzahltore (Team)", "ÜT", ev({ type: "goal", side: "for", strength: ["pp"], shotKind: ["regular", "penalty_shot"] })],
  ["t_pp_pct", "Überzahlquote", "ÜZ%", cb("ratio", ["t_ppg", "t_ppo"], 100), { origin: "computed", valueType: "percent" }],
  ["t_shs", "Unterzahlsituationen", "US", ev({ type: "penalty", side: "for", penaltyKind: PP_CHANCE, coincidental: false }), { better: "lower" }],
  ["t_ppga", "Überzahlgegentore", "ÜGT", ev({ type: "goal", side: "against", strength: ["sh"], shotKind: ["regular", "penalty_shot"] }), { better: "lower" }],
  ["t_pk_pct", "Unterzahlquote", "UZ%", cb("inv_ratio", ["t_ppga", "t_shs"], 100), { origin: "computed", valueType: "percent" }],
  ["t_pim", "Strafminuten (Team)", "SM", ev({ type: "penalty", side: "for", sum: "penalty_minutes" }), { better: "lower", unit: "min" }],
  ["t_fo_won", "Bullys gewonnen (Team)", "BG", ev({ type: "faceoff", side: "for" })],
  ["t_fo_lost", "Bullys verloren (Team)", "BV", ev({ type: "faceoff", side: "against" }), { better: "lower" }],
  ["t_fo_total", "Bullys (Team)", "B", cb("sum", ["t_fo_won", "t_fo_lost"]), { origin: "computed", better: "none" }],
  ["t_fo_pct", "Bullyquote (Team)", "B%", cb("ratio", ["t_fo_won", "t_fo_total"], 100), { origin: "computed", valueType: "percent" }],
];

const build = (rows: Row[], scope: MetricTemplateEntry["scope"], positions: MetricTemplateEntry["positions"]): MetricTemplateEntry[] =>
  rows.map(([key, name, short, definition, extra]) => ({
    key, name, short, definition, scope, positions,
    valueType: "count", better: "higher", category: "game", origin: "event", ...extra,
  }));

/** Alle Standardwerte in Anzeigereihenfolge. `key` ist zugleich `template_key`. */
export const ICE_HOCKEY_TEMPLATE: readonly MetricTemplateEntry[] = [
  ...build(skater, "player", SK),
  ...build(goalie, "goalie", G),
  ...build(team, "team", []),
];

/**
 * M16: Vorlage Eishockey-Tests (Kategorie `test`, allgemein beschriebene Tests, keine Markennamen) und Körpermaße (`body`).
 * Schlüssel mit festem Präfix `test_` bzw. `body_`; eigene Werte dürfen diese Präfixe nicht nutzen (RESERVED_METRIC_PREFIX).
 * Eingespielt zusammen mit der Vorlage Eishockey (`seedMetricTemplate`); Körpermaße zusätzlich per Migration 0031.
 */
type TestRow = [key: string, name: string, short: string, unit: string, valueType: "time" | "number" | "count", better: "higher" | "lower",
  attempts: number, decimals: number, group: "ice" | "athletic" | "endurance" | "strength" | "balance" | "technique", min: number, max: number,
  extra?: { pick?: "best" | "avg" | "last" | "avg_best2"; distance?: number }];
const tests: TestRow[] = [
  ["test_sprint_ice_fwd", "Sprint vorwärts auf dem Eis (30 m)", "SprV", "s", "time", "lower", 2, 2, "ice", 2, 20],
  ["test_sprint_ice_bwd", "Sprint rückwärts auf dem Eis (30 m)", "SprR", "s", "time", "lower", 2, 2, "ice", 2, 25],
  ["test_agility_ice", "Wendigkeitsparcours auf dem Eis", "Wend", "s", "time", "lower", 2, 2, "ice", 5, 60],
  ["test_sprint_30", "Sprint 30 m (Halle oder Platz)", "S30", "s", "time", "lower", 2, 2, "athletic", 3, 15],
  ["test_shuttle_5_10_5", "Pendelsprint 5-10-5", "5105", "s", "time", "lower", 2, 2, "athletic", 3, 15],
  ["test_broad_jump", "Standweitsprung", "SWS", "cm", "number", "higher", 3, 0, "athletic", 50, 400],
  ["test_pushups", "Liegestütze in 60 Sekunden", "LS", "Anzahl", "count", "higher", 1, 0, "athletic", 0, 150],
  ["test_pullups", "Klimmzüge", "KZ", "Anzahl", "count", "higher", 1, 0, "athletic", 0, 60],
  ["test_shuttle_run", "Pendellauf mit Stufen", "PL", "Stufe", "number", "higher", 1, 1, "endurance", 1, 25],
  // v0.9.0 Teil N: Grundtests Nachwuchs (eigene Beschreibung, keine Normwerte; Richtwerte trägt der Verein selbst ein).
  ["test_plank", "Unterarmstütz (halten)", "UAS", "s", "time", "higher", 1, 0, "athletic", 0, 900],
  ["test_pushups_cadence", "Liegestütze im Takt (50 pro Minute)", "LST", "Anzahl", "count", "higher", 1, 0, "athletic", 0, 300],
  ["test_shuttle_300_off", "Pendellauf 300 m neben dem Eis (Mittel aus 2 Läufen)", "P300", "s", "time", "lower", 2, 1, "endurance", 40, 200, { pick: "avg", distance: 300 }],
  ["test_shuttle_300_ice", "Pendellauf 300 m auf dem Eis (Mittel aus 2 Läufen)", "P300E", "s", "time", "lower", 2, 1, "endurance", 30, 200, { pick: "avg", distance: 300 }],
  ["test_tech_transition", "Technik U13: Übergang vorwärts und rückwärts (Bewertung 1–5)", "TÜb", "Punkte", "number", "higher", 2, 0, "technique", 1, 5],
  ["test_tech_edges", "Technik U13: Gleichgewicht und Kanten (Bewertung 1–5)", "TKa", "Punkte", "number", "higher", 2, 0, "technique", 1, 5],
  ["test_tech_puck", "Technik U13: Scheibenführung und Täuschen (Bewertung 1–5)", "TSch", "Punkte", "number", "higher", 2, 0, "technique", 1, 5],
  ["test_tech_skater", "Technikparcours ab U15 Feldspieler (Bewertung 1–5)", "TFS", "Punkte", "number", "higher", 2, 0, "technique", 1, 5],
  ["test_tech_goalie", "Technikparcours ab U15 Torhüter (Bewertung 1–5)", "TTH", "Punkte", "number", "higher", 2, 0, "technique", 1, 5],
  // M21 Teil B: weitere leistungsdiagnostische Tests, eigene allgemeine Beschreibungen (keine Markennamen, keine Normwerte).
  ["test_jump_cmj", "Sprung aus dem Stand mit Ausholbewegung (Höhe)", "SprA", "cm", "number", "higher", 3, 1, "athletic", 5, 90],
  ["test_jump_sj", "Sprung aus der Hocke ohne Ausholen (Höhe)", "SprH", "cm", "number", "higher", 3, 1, "athletic", 5, 90],
  ["test_hop_single", "Weitsprung einbeinig", "WE", "cm", "number", "higher", 3, 0, "athletic", 30, 300],
  ["test_intermittent_run", "Intervall-Laufstrecke mit Erholungspausen (Stufentest)", "IntL", "m", "number", "higher", 1, 0, "endurance", 40, 4000],
  ["test_squat_3rm", "Kniebeuge, 3 Wiederholungen (Last)", "KB3", "kg", "number", "higher", 1, 1, "strength", 0, 300],
  ["test_bench_3rm", "Bankdrücken, 3 Wiederholungen (Last)", "BD3", "kg", "number", "higher", 1, 1, "strength", 0, 250],
  ["test_deadlift_3rm", "Kreuzheben, 3 Wiederholungen (Last)", "KH3", "kg", "number", "higher", 1, 1, "strength", 0, 350],
  ["test_core_chain", "Rumpfstütz im Wechsel (Haltezeit)", "RSW", "s", "time", "higher", 1, 0, "strength", 0, 600],
  ["test_balance_y", "Gleichgewicht einbeinig, Reichweite in drei Richtungen (% der Beinlänge)", "GlR", "%", "number", "higher", 1, 1, "balance", 30, 150],
  ["test_ankle_wall", "Knie-zur-Wand-Abstand (Sprunggelenk)", "KzW", "cm", "number", "higher", 2, 1, "balance", 0, 25],
];

export const TEST_TEMPLATE: readonly MetricTemplateEntry[] = tests.map(([key, name, short, unit, valueType, better, attempts, decimals, group, min, max, extra]) => ({
  key, name, short, unit, valueType, better, category: "test", origin: "recorded", scope: "player", positions: [],
  definition: { kind: "recorded", agg: "last", attempts, pick: extra?.pick ?? "best", min, max, decimals, group, ...(extra?.distance ? { distance: extra.distance } : {}) },
}));

/** Körpermaße: ein Wert je Messung, das Profil zeigt den letzten. Grenzen wie die alten Spalten (M10). */
export const BODY_TEMPLATE: readonly MetricTemplateEntry[] = [
  { key: "body_height", name: "Größe", short: "Gr", unit: "cm", valueType: "number", better: "none", category: "body", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "last", min: 80, max: 230, decimals: 0 } },
  { key: "body_weight", name: "Gewicht", short: "Gew", unit: "kg", valueType: "number", better: "none", category: "body", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "last", min: 15, max: 150, decimals: 1 } },
  // M21 Teil B: Sitzhöhe, im Wachstum zusammen mit der Größe nützlich. BMI wird aus Größe und Gewicht angezeigt, nicht gespeichert.
  { key: "body_sitting_height", name: "Sitzhöhe", short: "SitzH", unit: "cm", valueType: "number", better: "none", category: "body", origin: "recorded", scope: "player", positions: [],
    definition: { kind: "recorded", agg: "last", min: 40, max: 130, decimals: 0 } },
];
