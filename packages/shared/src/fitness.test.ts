import { describe, expect, it } from "vitest";
import { mergeCloudLoad } from "./fitness";

const row = (source: string, value: number, day = "2026-12-01", playerId = "a") => ({ playerId, day, value, source });

describe("mergeCloudLoad (#171): dieselbe Einheit in Fragebogen und Uhr zählt einmal", () => {
  it("je Spieler und Tag gilt die größere Summe, Cloud oder alles andere", () => {
    const rows = [row("survey", 300), row("derived", 100), row("adapter:polar", 350), row("survey", 200, "2026-12-02"), row("adapter:polar", 150, "2026-12-02"), row("adapter:polar", 120, "2026-12-02")];
    expect(mergeCloudLoad(rows)).toEqual([rows[0], rows[1], rows[4], rows[5]]);
  });
  it("andere Spieler und Tage mit nur einer Quelle bleiben", () => {
    const rows = [row("survey", 300), row("adapter:polar", 50, "2026-12-01", "b"), row("adapter:csv", 10, "2026-12-03")];
    expect(mergeCloudLoad(rows)).toEqual(rows);
  });
});
