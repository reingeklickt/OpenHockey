import { describe, expect, it } from "vitest";
import { mondayOf, nextWeekday, plusMinutes, spanOf, weekOffset, withEnd, withStart } from "../lib/views";

describe("Wochen der Terminliste (Vereinfachung Teil B)", () => {
  it("zählt Kalenderwochen von Montag bis Sonntag", () => {
    // 21.12.2026 ist ein Montag
    expect(weekOffset("2026-12-21", "2026-12-21")).toBe(0);
    expect(weekOffset("2026-12-27", "2026-12-21")).toBe(0); // Sonntag derselben Woche
    expect(weekOffset("2026-12-28", "2026-12-27")).toBe(1); // Sonntag → nächster Montag
    expect(weekOffset("2027-01-04", "2026-12-23")).toBe(2); // über den Jahreswechsel
  });
  it("findet den Montag der Woche", () => {
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(mondayOf("2026-03-29")).toBe("2026-03-23"); // Zeitumstellung spielt keine Rolle (UTC-Tage)
  });
});

describe("Terminformular: Eiszeit als Vorschlag (Vereinfachung Teil E)", () => {
  it("nextWeekday: nächster passender Tag, heute nur vor Beginn", () => {
    // 2026-12-21 ist ein Montag
    expect(nextWeekday("2026-12-21", "10:00", 3, "17:00")).toBe("2026-12-23");
    expect(nextWeekday("2026-12-21", "10:00", 1, "17:00")).toBe("2026-12-21");
    expect(nextWeekday("2026-12-21", "18:00", 1, "17:00")).toBe("2026-12-28");
    expect(nextWeekday("2026-12-27", "08:00", 1, "17:00")).toBe("2026-12-28");
  });
  it("plusMinutes: über Mitternacht und Monatsende, leer bei ungültiger Eingabe", () => {
    expect(plusMinutes("2026-12-21T17:00", 75)).toBe("2026-12-21T18:15");
    expect(plusMinutes("2026-12-31T23:30", 75)).toBe("2027-01-01T00:45");
    expect(plusMinutes("", 75)).toBe("");
  });
});

// Regression: ISSUE-001, das Ende blieb nach „Eiszeit übernehmen“ und beim Verschieben auf dem alten Tag. Gefunden mit /qa am 22.12.2026.
describe("Beginn und Ende im Terminformular", () => {
  it("das Ende wandert mit dem Beginn mit, die Dauer bleibt", () => {
    expect(withStart(spanOf("2026-12-28T17:00", "2026-12-28T18:15"), "2027-01-11T17:00").end).toBe("2027-01-11T18:15");
    // Eigene Dauer nach dem Ändern des Endes
    const own = withEnd(spanOf("2026-12-28T17:00", "2026-12-28T18:15"), "2026-12-28T19:00");
    expect(withStart(own, "2026-12-31T23:00").end).toBe("2027-01-01T01:00");
  });
  it("Vorgabe ohne Ende, halb getipptes Datum, Ende zuerst eingetragen", () => {
    const fresh = { start: "", end: "", minutes: 75 };
    expect(withStart(fresh, "2026-12-28T17:00").end).toBe("2026-12-28T18:15");
    const gone = withStart(spanOf("2026-12-28T17:00", "2026-12-28T18:15"), "");
    expect(gone).toMatchObject({ start: "", end: "2026-12-28T18:15" });
    expect(withStart(gone, "2026-12-29T17:00").end).toBe("2026-12-29T18:15");
    const endFirst = withEnd(fresh, "2026-12-28T19:30");
    expect(withStart(endFirst, "2026-12-28T18:00")).toEqual({ start: "2026-12-28T18:00", end: "2026-12-28T19:30", minutes: 90 });
  });
});
