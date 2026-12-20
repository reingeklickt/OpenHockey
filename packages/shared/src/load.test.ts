import { describe, expect, it } from "vitest";
import { dailySeries, loadQuestions, loadRatio, loadZone, LOAD_TEMPLATE, metricDefinitionSchema, playerLoad, sessionLoad, surveyQuestionSchema } from "./index";

describe("v0.9.0 Teil G: Belastung", () => {
  it("Einheit = Anstrengung × Minuten", () => {
    expect(sessionLoad(6, 90)).toBe(540);
    expect(sessionLoad(0, 60)).toBe(0);
  });
  it("Tagesreihe summiert je Tag, Lücken sind 0", () => {
    expect(dailySeries([{ day: "2026-12-01", value: 100 }, { day: "2026-12-01", value: 50 }, { day: "2026-12-03", value: 10 }], "2026-12-01", "2026-12-04")).toEqual([150, 0, 10, 0]);
  });
  it("gleichbleibende Belastung: Verhältnis 1 (beide Methoden)", () => {
    const flat = new Array(56).fill(300);
    expect(loadRatio(flat, "rolling").ratio).toBeCloseTo(1, 5);
    expect(loadRatio(flat, "ewma").ratio).toBeCloseTo(1, 5);
  });
  it("Sprung in der letzten Woche: Verhältnis über 1,3", () => {
    const series = [...new Array(49).fill(300), ...new Array(7).fill(900)];
    expect(loadRatio(series, "rolling").ratio!).toBeCloseTo(900 / ((21 * 300 + 7 * 900) / 28), 5);
    expect(loadRatio(series, "ewma").ratio!).toBeGreaterThan(1.3);
    expect(loadZone(loadRatio(series, "rolling").ratio)).toBe("very_high");
  });
  it("Bereiche", () => {
    expect(loadZone(0.5)).toBe("low");
    expect(loadZone(1)).toBe("normal");
    expect(loadZone(1.4)).toBe("high");
    expect(loadZone(1.6)).toBe("very_high");
    expect(loadZone(null)).toBeNull();
  });
  it("zu wenig Daten: erst ab 21 Tagen", () => {
    const pts = Array.from({ length: 10 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, "0")}`, value: 300 }));
    expect(playerLoad(pts, "2026-12-10", "ewma")).toMatchObject({ enough: false, days: 10, week: 2100, ratio: null });
    const long = Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), value: 300 }));
    const r = playerLoad(long, "2026-11-30", "rolling");
    expect(r.enough).toBe(true);
    expect(r.ratio).toBeCloseTo(1, 5);
  });
  it("Vorlage und Fragen gültig", () => {
    for (const e of LOAD_TEMPLATE) expect(metricDefinitionSchema.safeParse(e.definition).success).toBe(true);
    const qs = loadQuestions(new Map(LOAD_TEMPLATE.map((e, i) => [e.key, `00000000-0000-4000-8000-00000000000${i}`])));
    expect(qs.length).toBe(2);
    for (const q of qs) expect(surveyQuestionSchema.safeParse(q).success).toBe(true);
  });
});
