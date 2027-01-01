import { describe, expect, it } from "vitest";
import { dailySeries, loadContextTeams, loadQuestions, loadRatio, loadZone, LOAD_TEMPLATE, metricDefinitionSchema, playerLoad, sessionLoad, surveyQuestionSchema } from "./index";

describe("v0.9.0 Teil G: Belastung", () => {
  it("Einheit = Anstrengung × Minuten", () => {
    expect(sessionLoad(6, 90)).toBe(540);
    expect(sessionLoad(0, 60)).toBe(0);
  });
  it("Tagesreihe summiert je Tag, Lücken bleiben unbekannt, eine erfasste 0 ist ein Ruhetag", () => {
    expect(dailySeries([{ day: "2026-12-01", value: 100 }, { day: "2026-12-01", value: 50 }, { day: "2026-12-03", value: 0 }], "2026-12-01", "2026-12-04")).toEqual([150, null, 0, null]);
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
  // #280: `ago` = Tage vor dem 30.11.2026 (0 = heute).
  const to = "2026-11-30";
  const at = (ago: number, value: number) => ({ day: new Date(Date.UTC(2026, 10, 30 - ago)).toISOString().slice(0, 10), value });
  const span = (from: number, until: number, value: number) => Array.from({ length: from - until + 1 }, (_, i) => at(until + i, value));
  for (const method of ["ewma", "rolling"] as const) describe(`Erfassung (${method})`, () => {
    it("eine einzelne Messung vor 21 oder mehr Tagen ergibt keinen Bereich", () => {
      expect(playerLoad([at(21, 500)], to, method)).toMatchObject({ enough: false, known: 1, rest: 0, knownAcute: 0, week: 0, acute: null, ratio: null, zone: null });
      expect(playerLoad([at(40, 500), at(0, 500)], to, method)).toMatchObject({ enough: false, known: 1, zone: null });
    });
    it("kurze Historie: 20 lückenlose Tage reichen nicht, 21 schon", () => {
      expect(playerLoad(span(19, 0, 300), to, method)).toMatchObject({ enough: false, known: 20, week: 2100 });
      const r = playerLoad(span(20, 0, 300), to, method);
      expect(r).toMatchObject({ enough: true, known: 21, zone: "normal" });
      expect(r.ratio).toBeCloseTo(1, 5);
    });
    it("Lücken zählen nicht als Belastung 0", () => {
      const r = playerLoad([...span(27, 14, 300), ...span(11, 7, 300), ...span(4, 0, 300)], to, method);
      expect(r).toMatchObject({ enough: true, known: 24, knownAcute: 5, rest: 0 });
      expect(r.acute).toBeCloseTo(300, 5);
      expect(r.ratio).toBeCloseTo(1, 5);
    });
    it("bestätigte Ruhetage senken das Verhältnis, unbekannte Tage nehmen es weg", () => {
      const before = span(27, 7, 300);
      const rest = playerLoad([...before, at(6, 300), at(5, 300), ...span(4, 0, 0)], to, method);
      expect(rest).toMatchObject({ enough: true, known: 28, rest: 5, zone: "low" });
      expect(playerLoad([...before, at(6, 300), at(5, 300)], to, method)).toMatchObject({ enough: false, known: 23, knownAcute: 2, zone: null });
    });
    it("nur Ruhetage: genug erfasst, aber kein Verhältnis", () => {
      expect(playerLoad(span(27, 0, 0), to, method)).toMatchObject({ enough: true, rest: 28, week: 0, ratio: null, zone: null });
    });
    it("Mindestzahl je Team; für 7 Tage gilt derselbe Anteil", () => {
      const pts = span(27, 12, 300).concat(span(3, 0, 300));
      expect(playerLoad(pts, to, method)).toMatchObject({ enough: false, known: 20, minAcute: 5 });
      expect(playerLoad(pts, to, method, undefined, 14)).toMatchObject({ enough: true, minDays: 14, minAcute: 4 });
      expect(playerLoad(span(27, 1, 300), to, method, undefined, 28)).toMatchObject({ enough: false, known: 27, minAcute: 7 });
    });
  });
  it("gewichtet: der erste Wert der Reihe zieht das Ergebnis nicht", () => {
    // Ein harter Tag vor 27 Tagen, danach gleichmäßig 300. Mit dem ersten Wert als Startwert läge das chronische Mittel bei über 400.
    expect(loadRatio([1500, ...new Array(27).fill(300)], "ewma").chronic).toBeLessThan(330);
  });
  it("Vorlage und Fragen gültig", () => {
    for (const e of LOAD_TEMPLATE) expect(metricDefinitionSchema.safeParse(e.definition).success).toBe(true);
    const qs = loadQuestions(new Map(LOAD_TEMPLATE.map((e, i) => [e.key, `00000000-0000-4000-8000-00000000000${i}`])));
    expect(qs.length).toBe(2);
    for (const q of qs) expect(surveyQuestionSchema.safeParse(q).success).toBe(true);
  });
});

describe("loadContextTeams: stabiler Standard (#319)", () => {
  const m = (id: string, kind: "primary" | "secondary" | "guest", from: string) => ({ id, name: id.toUpperCase(), kind, validFrom: new Date(from) });
  it("Stammteam vor Zweitteam vor Gast, dann die ältere Zuordnung, dann die ID; jede Reihenfolge ergibt dasselbe", () => {
    const all = [m("c", "guest", "2025-01-01"), m("b", "secondary", "2025-01-01"), m("e", "primary", "2026-09-01"), m("d", "primary", "2026-08-01"), m("a", "secondary", "2025-01-01"), m("d", "guest", "2024-01-01")];
    for (const list of [all, [...all].reverse()]) expect(loadContextTeams(list).map((t) => t.id)).toEqual(["d", "e", "a", "b", "c"]);
    expect(loadContextTeams(all)[0]).toEqual({ id: "d", name: "D" });
    expect(loadContextTeams([])).toEqual([]);
  });
});
