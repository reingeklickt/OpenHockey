import { describe, expect, it } from "vitest";
import { mondayOf, weekOffset } from "../lib/views";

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
