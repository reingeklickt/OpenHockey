import { z } from "zod";

/**
 * M15 Teil A: Wettbewerbe, Spiele und Aufstellung. Eingaben (zod) und die Vorbelegung der Aufstellung als reine Funktion.
 * Eine Quelle für API und Web (Plan docs/M15-Plan.md).
 */

export const COMPETITION_KINDS = ["league", "cup", "tournament", "friendly"] as const;
export type CompetitionKind = (typeof COMPETITION_KINDS)[number];
export const COMPETITION_KIND_DE: Readonly<Record<CompetitionKind, string>> = {
  league: "Liga", cup: "Pokal", tournament: "Turnier", friendly: "Freundschaftsspiel",
};

export const GAME_STATUSES = ["scheduled", "live", "final", "cancelled"] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];
export const GAME_STATUS_DE: Readonly<Record<GameStatus, string>> = {
  scheduled: "Geplant", live: "Läuft", final: "Beendet", cancelled: "Ausgefallen",
};

/** Reihen und Positionen in der Aufstellung. G = Torhüter, X = ohne feste Reihe. */
export const LINEUP_LINES = [1, 2, 3, 4] as const;
export const FORWARD_SLOTS = ["LW", "C", "RW"] as const;
export const DEFENSE_SLOTS = ["LD", "RD"] as const;
export const LINEUP_SLOTS = [...FORWARD_SLOTS, ...DEFENSE_SLOTS, "G", "X"] as const;
export type LineupSlot = (typeof LINEUP_SLOTS)[number];
export const LINEUP_SLOT_DE: Readonly<Record<LineupSlot, string>> = {
  LW: "Linker Flügel", C: "Mitte", RW: "Rechter Flügel", LD: "Linker Verteidiger", RD: "Rechter Verteidiger", G: "Torhüter", X: "Ohne Reihe",
};
/** Höchstens so viele Spieler in einer Aufstellung (Kader plus Nominierte, großzügig). */
export const LINEUP_MAX = 40;

const oneLine = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]*$/, "Nur eine Zeile");

export const competitionSchema = z.object({
  name: oneLine(80),
  kind: z.enum(COMPETITION_KINDS),
}).strict();

export const competitionPatchSchema = z.object({
  name: oneLine(80).optional(),
  kind: z.enum(COMPETITION_KINDS).optional(),
  archived: z.boolean().optional(),
}).strict();

const goals = z.number().int().min(0).max(99);

export const gameSchema = z.object({
  opponent: oneLine(80),
  home: z.boolean().nullable().default(true),
  competitionId: z.string().uuid().nullable().default(null),
  startsAt: z.string().datetime({ offset: true }).nullable().default(null),
  periods: z.number().int().min(1).max(5).default(3),
  periodMinutes: z.number().int().min(5).max(30).default(20),
  overtimeMinutes: z.number().int().min(1).max(20).nullable().default(null),
}).strict();

/** Ändern: alle Felder optional; Endstand nur paarweise und nur von Hand (Teil B rechnet ihn aus Ereignissen). */
export const gamePatchSchema = z.object({
  opponent: oneLine(80).optional(),
  home: z.boolean().nullable().optional(),
  competitionId: z.string().uuid().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(),
  periods: z.number().int().min(1).max(5).optional(),
  periodMinutes: z.number().int().min(5).max(30).optional(),
  overtimeMinutes: z.number().int().min(1).max(20).nullable().optional(),
  status: z.enum(GAME_STATUSES).optional(),
  score: z.object({ goalsFor: goals, goalsAgainst: goals, overtime: z.enum(["ot", "so"]).nullable().default(null) }).strict().nullable().optional(),
}).strict().refine((p) => !(p.score && p.score.overtime && p.score.goalsFor === p.score.goalsAgainst), {
  message: "Nach Verlängerung oder Penaltyschießen gibt es einen Sieger", path: ["score"],
}).refine((p) => !(p.score && p.score.overtime && Math.abs(p.score.goalsFor - p.score.goalsAgainst) !== 1), {
  // QA Teil A: Verlängerung endet mit dem ersten Tor, das Penaltyschießen zählt als ein Tor: Abstand immer genau eins.
  message: "Nach Verlängerung oder Penaltyschießen steht es genau ein Tor auseinander", path: ["score"],
});

export const lineupEntrySchema = z.object({
  playerId: z.string().uuid(),
  line: z.number().int().min(1).max(4).nullable().default(null),
  slot: z.enum(LINEUP_SLOTS),
  dressed: z.boolean().default(true),
  goalieOrder: z.number().int().min(1).max(2).nullable().default(null),
}).strict();
export type LineupEntry = z.infer<typeof lineupEntrySchema>;

/** Gleiche Regeln wie die CHECKs in Migration 0027, damit die API verständliche Meldungen gibt statt Datenbankfehler. */
export function lineupProblem(entries: readonly LineupEntry[]): string | null {
  const ids = new Set<string>();
  const spots = new Set<string>();
  const goalies = new Set<number>();
  for (const e of entries) {
    if (ids.has(e.playerId)) return "Jeder Spieler nur einmal in der Aufstellung";
    ids.add(e.playerId);
    if (e.slot === "G") {
      if (e.line !== null) return "Torhüter stehen in keiner Reihe";
      if (e.goalieOrder === null) return "Torhüter brauchen eine Reihenfolge (1 = Starter)";
      if (goalies.has(e.goalieOrder)) return "Nur ein Starter und ein Ersatztorhüter";
      goalies.add(e.goalieOrder);
      continue;
    }
    if (e.goalieOrder !== null) return "Reihenfolge gibt es nur bei Torhütern";
    if (e.slot === "X") { if (e.line !== null) return "Ohne Reihe heißt ohne Reihennummer"; continue; }
    if (e.line === null) return "Feldspieler brauchen eine Reihe";
    const k = `${e.line}:${e.slot}`;
    if (spots.has(k)) return `Reihe ${e.line}: Position ${e.slot} doppelt besetzt`;
    spots.add(k);
  }
  return null;
}

export const lineupSchema = z.object({ entries: z.array(lineupEntrySchema).max(LINEUP_MAX) }).strict()
  .superRefine((v, ctx) => { const p = lineupProblem(v.entries); if (p) ctx.addIssue({ code: z.ZodIssueCode.custom, message: p, path: ["entries"] }); });

export interface LineupCandidate {
  playerId: string;
  name: string;
  /** Position im Team bzw. am Spieler (M10/M14); null = unbekannt. */
  position: "goalie" | "defense" | "forward" | null;
  rsvp: "yes" | "no" | "maybe" | null;
  /** Rückennummer im Team, für eine stabile Reihenfolge. */
  number: number | null;
}

/** Nummer aus Teilgruppen wie „1. Reihe“, „Reihe 2“, „3. Sturmreihe“ (nur 1–4). */
export function lineFromSubgroupName(name: string): number | null {
  const m = /(?:^|\s)([1-4])\.?\s*(?:sturm|verteidigungs|abwehr)?reihe\b/i.exec(name) ?? /\breihe\s*([1-4])\b/i.exec(name);
  return m ? Number(m[1]) : null;
}

const byNumber = (a: LineupCandidate, b: LineupCandidate) =>
  (a.number ?? 999) - (b.number ?? 999) || a.name.localeCompare(b.name, "de");

/**
 * Vorschlag für die Aufstellung (Plan M15 Teil A): nur Spieler mit Zusage. Torhüter nach Rückennummer (1 Starter, 2 Ersatz,
 * weitere ohne Reihe und nicht im Spielbericht). Teilgruppen mit „Reihe“ im Namen setzen Feldspieler in ihre Reihe;
 * die übrigen füllen freie Plätze ab Reihe 1. Wer keinen Platz findet oder keine Position hat, steht ohne Reihe (im Spielbericht).
 * Der Trainerstab ändert danach von Hand; die Funktion speichert nichts.
 */
export function suggestLineup(candidates: readonly LineupCandidate[], subgroups: readonly { name: string; playerIds: readonly string[] }[] = []): LineupEntry[] {
  const yes = candidates.filter((c) => c.rsvp === "yes").sort(byNumber);
  const out: LineupEntry[] = [];
  const free = new Map<string, boolean>();
  for (const l of LINEUP_LINES) for (const s of [...FORWARD_SLOTS, ...DEFENSE_SLOTS]) free.set(`${l}:${s}`, true);
  const take = (c: LineupCandidate, line: number): boolean => {
    const slots = c.position === "defense" ? DEFENSE_SLOTS : c.position === "forward" ? FORWARD_SLOTS : [];
    for (const s of slots) {
      if (free.get(`${line}:${s}`)) { free.set(`${line}:${s}`, false); out.push({ playerId: c.playerId, line, slot: s, dressed: true, goalieOrder: null }); return true; }
    }
    return false;
  };
  const placed = new Set<string>();
  let goalie = 0;
  for (const c of yes.filter((x) => x.position === "goalie")) {
    goalie += 1;
    out.push(goalie <= 2
      ? { playerId: c.playerId, line: null, slot: "G", dressed: true, goalieOrder: goalie }
      : { playerId: c.playerId, line: null, slot: "X", dressed: false, goalieOrder: null });
    placed.add(c.playerId);
  }
  const lineOf = new Map<string, number>();
  for (const g of subgroups) {
    const n = lineFromSubgroupName(g.name);
    if (n) for (const p of g.playerIds) if (!lineOf.has(p)) lineOf.set(p, n);
  }
  for (const c of yes) {
    const n = lineOf.get(c.playerId);
    if (placed.has(c.playerId) || n === undefined) continue;
    if (take(c, n)) placed.add(c.playerId);
  }
  for (const c of yes) {
    if (placed.has(c.playerId)) continue;
    if (LINEUP_LINES.some((l) => take(c, l))) { placed.add(c.playerId); continue; }
    out.push({ playerId: c.playerId, line: null, slot: "X", dressed: true, goalieOrder: null });
    placed.add(c.playerId);
  }
  return out;
}
