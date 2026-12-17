import { describe, expect, it } from "vitest";
import { gamePatchSchema, lineFromSubgroupName, lineupProblem, lineupSchema, suggestLineup, type LineupCandidate } from "./games";

const c = (playerId: string, position: LineupCandidate["position"], rsvp: LineupCandidate["rsvp"] = "yes", number: number | null = null): LineupCandidate =>
  ({ playerId, name: playerId, position, rsvp, number });

describe("lineFromSubgroupName", () => {
  it.each([
    ["1. Reihe", 1], ["Reihe 2", 2], ["3. Sturmreihe", 3], ["2 Reihe", 2], ["4. Verteidigungsreihe", 4],
    ["Torhüter", null], ["Reihe 5", null], ["Förderkader", null], ["10. Reihe", null],
  ])("%s → %s", (name, n) => expect(lineFromSubgroupName(name)).toBe(n));
});

describe("suggestLineup", () => {
  it("nimmt nur Zusagen und setzt Torhüter nach Rückennummer", () => {
    const out = suggestLineup([c("g2", "goalie", "yes", 30), c("g1", "goalie", "yes", 1), c("g3", "goalie", "yes", 40), c("f-no", "forward", "no"), c("f-maybe", "forward", "maybe")]);
    expect(out).toEqual([
      { playerId: "g1", line: null, slot: "G", dressed: true, goalieOrder: 1 },
      { playerId: "g2", line: null, slot: "G", dressed: true, goalieOrder: 2 },
      { playerId: "g3", line: null, slot: "X", dressed: false, goalieOrder: null },
    ]);
  });

  it("füllt Reihen der Reihe nach und setzt Überzählige ohne Reihe", () => {
    const fw = Array.from({ length: 13 }, (_, i) => c(`f${i + 1}`, "forward", "yes", i + 1));
    const out = suggestLineup(fw);
    expect(out.filter((e) => e.line === 1).map((e) => e.slot)).toEqual(["LW", "C", "RW"]);
    expect(out.filter((e) => e.line === 4)).toHaveLength(3);
    expect(out.at(-1)).toEqual({ playerId: "f13", line: null, slot: "X", dressed: true, goalieOrder: null });
    expect(lineupProblem(out)).toBeNull();
  });

  it("übernimmt Reihen aus Teilgruppen und füllt danach auf", () => {
    const players = [c("a", "forward", "yes", 9), c("b", "defense", "yes", 4), c("d", "forward", "yes", 1), c("e", "defense", "yes", 2)];
    const out = suggestLineup(players, [{ name: "2. Reihe", playerIds: ["a", "b"] }, { name: "Torhüter", playerIds: ["d"] }]);
    expect(out.find((e) => e.playerId === "a")).toMatchObject({ line: 2, slot: "LW" });
    expect(out.find((e) => e.playerId === "b")).toMatchObject({ line: 2, slot: "LD" });
    expect(out.find((e) => e.playerId === "d")).toMatchObject({ line: 1, slot: "LW" });
    expect(out.find((e) => e.playerId === "e")).toMatchObject({ line: 1, slot: "LD" });
  });

  it("volle Reihe aus der Teilgruppe: Rest wandert in freie Reihen", () => {
    const fw = ["a", "b", "c", "d"].map((id, i) => c(id, "forward", "yes", i + 1));
    const out = suggestLineup(fw, [{ name: "1. Reihe", playerIds: ["a", "b", "c", "d"] }]);
    expect(out.filter((e) => e.line === 1)).toHaveLength(3);
    expect(out.find((e) => e.playerId === "d")).toMatchObject({ line: 2 });
  });

  it("Spieler ohne Position steht ohne Reihe im Spielbericht", () => {
    expect(suggestLineup([c("x", null)])).toEqual([{ playerId: "x", line: null, slot: "X", dressed: true, goalieOrder: null }]);
  });
});

describe("lineupSchema", () => {
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  it("lehnt doppelte Plätze, Spieler und Torhüter ab", () => {
    expect(lineupSchema.safeParse({ entries: [{ playerId: id(1), line: 1, slot: "C" }, { playerId: id(2), line: 1, slot: "C" }] }).success).toBe(false);
    expect(lineupSchema.safeParse({ entries: [{ playerId: id(1), line: 1, slot: "C" }, { playerId: id(1), line: 2, slot: "C" }] }).success).toBe(false);
    expect(lineupSchema.safeParse({ entries: [{ playerId: id(1), slot: "G", goalieOrder: 1 }, { playerId: id(2), slot: "G", goalieOrder: 1 }] }).success).toBe(false);
    expect(lineupSchema.safeParse({ entries: [{ playerId: id(1), slot: "G" }] }).success).toBe(false);
    expect(lineupSchema.safeParse({ entries: [{ playerId: id(1), slot: "C" }] }).success).toBe(false);
    expect(lineupSchema.safeParse({ entries: [{ playerId: id(1), line: 2, slot: "X" }] }).success).toBe(false);
  });
  it("nimmt eine gültige Aufstellung an", () => {
    const r = lineupSchema.safeParse({ entries: [
      { playerId: id(1), slot: "G", goalieOrder: 1 }, { playerId: id(2), line: 1, slot: "C" },
      { playerId: id(3), line: 1, slot: "LD" }, { playerId: id(4), slot: "X", dressed: false },
    ] });
    expect(r.success).toBe(true);
  });
});

describe("gamePatchSchema", () => {
  it("Verlängerung braucht einen Sieger", () => {
    expect(gamePatchSchema.safeParse({ score: { goalsFor: 2, goalsAgainst: 2, overtime: "ot" } }).success).toBe(false);
    expect(gamePatchSchema.safeParse({ score: { goalsFor: 3, goalsAgainst: 2, overtime: "so" } }).success).toBe(true);
    expect(gamePatchSchema.safeParse({ score: { goalsFor: 2, goalsAgainst: 2 } }).success).toBe(true);
  });
});
