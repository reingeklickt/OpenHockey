import { describe, expect, it } from "vitest";
import {
  BODY_RANGE, BODY_TEMPLATE, bodyEntrySchema, catalogProblem, fitsDecimals, ICE_HOCKEY_TEMPLATE, metricCreateSchema, metricDefinitionSchema,
  bodyBmi, distribution, fitsAgeClass, verdictCounts, RESERVED_METRIC_PREFIX, suggestProgram, TEST_PROGRAM_TEMPLATE, TEST_TEMPLATE, vitalEntrySchema, testCreateSchema, testPatchSchema, testResult, testSpeed,
} from "./index";

describe("M16: welcher Versuch zählt (testResult)", () => {
  it("bester Versuch je nach Richtung", () => {
    expect(testResult([5.2, 4.9, 5.0], "best", "lower")).toBe(4.9);
    expect(testResult([210, 225, 218], "best", "higher")).toBe(225);
  });
  it("Mittel, letzter, Mittel der zwei besten", () => {
    expect(testResult([4, 6], "avg", "lower")).toBe(5);
    expect(testResult([4, 6, 5], "last", "higher")).toBe(5);
    expect(testResult([5.2, 4.9, 5.0], "avg_best2", "lower")).toBeCloseTo(4.95);
    expect(testResult([200, 230, 220], "avg_best2", "higher")).toBe(225);
  });
  it("ein Versuch, keiner, ohne Richtung", () => {
    expect(testResult([7], "avg_best2", "higher")).toBe(7);
    expect(testResult([], "best", "lower")).toBeNull();
    expect(testResult([170, 172], "best", "none")).toBe(172);
  });
});

describe("M16: Vorlagen Tests und Körpermaße", () => {
  it("gültige Definitionen, reservierte Präfixe, eigene Kategorie", () => {
    for (const e of [...TEST_TEMPLATE, ...BODY_TEMPLATE]) {
      expect(metricDefinitionSchema.safeParse(e.definition).success, e.key).toBe(true);
      expect(RESERVED_METRIC_PREFIX.test(e.key), e.key).toBe(true);
      expect(e.definition.kind).toBe("recorded");
    }
    expect(TEST_TEMPLATE.every((e) => e.category === "test" && e.better !== "none")).toBe(true);
    expect(BODY_TEMPLATE.map((e) => [e.key, e.category])).toEqual([["body_height", "body"], ["body_weight", "body"], ["body_sitting_height", "body"]]);
    expect(catalogProblem([...ICE_HOCKEY_TEMPLATE, ...TEST_TEMPLATE, ...BODY_TEMPLATE])).toBeNull();
  });
  it("Grenzen der Körpermaße passen zu BODY_RANGE (eine Quelle für Schema und Migration)", () => {
    for (const [kind, key] of [["height", "body_height"], ["weight", "body_weight"]] as const) {
      const d = BODY_TEMPLATE.find((e) => e.key === key)!.definition as { min: number; max: number; decimals: number };
      expect({ min: d.min, max: d.max, decimals: d.decimals }).toEqual(BODY_RANGE[kind]);
    }
  });
  it("kein Schlüssel und kein Kürzel doppelt", () => {
    const keys = TEST_TEMPLATE.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    const shorts = TEST_TEMPLATE.map((e) => e.short);
    expect(new Set(shorts).size).toBe(shorts.length);
  });
});

describe("M16: Schemas", () => {
  const base = { key: "sprint_20", name: "Sprint 20 m", short: "S20", unit: "s", valueType: "time", better: "lower", group: "athletic" };
  it("eigener Test: Standardwerte, Präfix gesperrt, Grenzen", () => {
    expect(testCreateSchema.parse(base)).toMatchObject({ attempts: 1, pick: "best", decimals: 0, min: null, max: null });
    expect(testCreateSchema.safeParse({ ...base, key: "test_sprint" }).success).toBe(false);
    expect(testCreateSchema.safeParse({ ...base, min: 5, max: 5 }).success).toBe(false);
    expect(testCreateSchema.safeParse({ ...base, valueType: "count", decimals: 1 }).success).toBe(false);
    expect(testCreateSchema.safeParse({ ...base, attempts: 11 }).success).toBe(false);
    expect(testCreateSchema.safeParse({ ...base, better: "none" }).success).toBe(false);
  });
  it("Ändern: Einheit, Richtung und Zählregel nicht änderbar", () => {
    expect(testPatchSchema.safeParse({ unit: "m" }).success).toBe(false);
    expect(testPatchSchema.safeParse({ better: "higher" }).success).toBe(false);
    expect(testPatchSchema.safeParse({ pick: "avg" }).success).toBe(false);
    expect(testPatchSchema.safeParse({ attempts: 3, min: null }).success).toBe(true);
    expect(testPatchSchema.safeParse({}).success).toBe(false);
  });
  it("eigener Spielwert: test_/body_ gesperrt (Befund 4)", () => {
    const own = { name: "Eigen", short: "E", valueType: "count", definition: { kind: "event_count", type: "tally", tallyKey: "body_check" } };
    expect(metricCreateSchema.safeParse({ ...own, key: "body_check" }).success).toBe(false);
    expect(metricCreateSchema.safeParse({ ...own, key: "checks", definition: { kind: "event_count", type: "tally", tallyKey: "checks" } }).success).toBe(true);
  });
  it("Körpermaß: Bereich, Nachkommastellen, Datum", () => {
    expect(bodyEntrySchema.safeParse({ kind: "weight", value: 54.5 }).success).toBe(true);
    expect(bodyEntrySchema.safeParse({ kind: "weight", value: 54.55 }).success).toBe(false);
    expect(bodyEntrySchema.safeParse({ kind: "height", value: 160.5 }).success).toBe(false);
    expect(bodyEntrySchema.safeParse({ kind: "height", value: 79 }).success).toBe(false);
    expect(bodyEntrySchema.safeParse({ kind: "height", value: 160, measuredOn: "2026-13-01" }).success).toBe(false);
    expect(bodyEntrySchema.safeParse({ kind: "height", value: 160, measuredOn: "2026-02-30" }).success).toBe(false);
    expect(bodyEntrySchema.safeParse({ kind: "height", value: 160, measuredOn: "2026-12-01" }).success).toBe(true);
  });
  it("fitsDecimals", () => {
    expect(fitsDecimals(4.25, 2)).toBe(true);
    expect(fitsDecimals(4.255, 2)).toBe(false);
    expect(fitsDecimals(0.1 + 0.2, 1)).toBe(true);
  });
});

describe("M16 Teil B: Testtag und Werte", () => {
  it("testValueProblem prüft Bereich, Nachkommastellen und Anzahlen", async () => {
    const { testValueProblem } = await import("./tests");
    const sprint = { valueType: "time", min: 3, max: 15, decimals: 2, unit: "s" };
    expect(testValueProblem(4.85, sprint)).toBeNull();
    expect(testValueProblem(48.5, sprint)).toMatch(/über 15 s/);
    expect(testValueProblem(2, sprint)).toMatch(/unter 3 s/);
    expect(testValueProblem(4.855, sprint)).toMatch(/2 Nachkommastellen/);
    expect(testValueProblem(20.5, { valueType: "count", decimals: 2 })).toMatch(/ganze Zahl/);
    expect(testValueProblem(12, { valueType: "number" })).toBeNull();
  });
  it("Testtag-Schemas: Datum gültig, Tests eindeutig", async () => {
    const { testDayCreateSchema } = await import("./tests");
    const base = { teamId: "00000000-0000-4000-8000-000000000000", heldOn: "2026-11-20", name: "Herbst", metricKeys: ["test_pushups"] };
    expect(testDayCreateSchema.safeParse(base).success).toBe(true);
    expect(testDayCreateSchema.safeParse({ ...base, heldOn: "2026-02-30" }).success).toBe(false);
    expect(testDayCreateSchema.safeParse({ ...base, metricKeys: [] }).success).toBe(false);
    expect(testDayCreateSchema.safeParse({ ...base, metricKeys: ["a", "a"] }).success).toBe(false);
    // Jedes Testset passt auch an einen Testtag (QA 25.12.): beide haben dieselbe Grenze.
    const { testProgramSchema } = await import("./tests");
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `probe_${i}`);
    for (const [n, ok] of [[40, true], [41, false]] as const) {
      expect(testProgramSchema.safeParse({ name: "Groß", ageFrom: 9, ageTo: 12, keys: keys(n) }).success).toBe(ok);
      expect(testDayCreateSchema.safeParse({ ...base, metricKeys: keys(n) }).success).toBe(ok);
    }
  });
});

describe("M16 Teil C: Richtwerte und Veränderung", () => {
  it("Überschneidung, passender Richtwert, Urteil nach Richtung", async () => {
    const { targetOverlap, targetFor, targetVerdict, testChange, metricTargetsSchema } = await import("./tests");
    expect(targetOverlap([{ ageFrom: 9, ageTo: 10 }, { ageFrom: 11, ageTo: 12 }])).toBeNull();
    expect(targetOverlap([{ ageFrom: 9, ageTo: 11 }, { ageFrom: 11, ageTo: 12 }])).toEqual([0, 1]);
    expect(metricTargetsSchema.safeParse({ targets: [{ ageFrom: 9, ageTo: 11, value: 5 }, { ageFrom: 10, ageTo: 12, value: 4 }] }).success).toBe(false);
    expect(metricTargetsSchema.safeParse({ targets: [{ ageFrom: 3, ageTo: 11, value: 5 }] }).success).toBe(false);
    const ts = [{ ageFrom: 9, ageTo: 10, value: 5 }, { ageFrom: 11, ageTo: 13, value: 4.6 }];
    expect(targetFor(ts, 10)?.value).toBe(5);
    expect(targetFor(ts, 14)).toBeNull();
    expect(targetFor(ts, null)).toBeNull();
    expect(targetVerdict(4.9, 5, "lower")).toBe("reached");
    expect(targetVerdict(5, 5, "lower")).toBe("reached");
    expect(targetVerdict(5.1, 5, "lower")).toBe("missed");
    expect(targetVerdict(170, 180, "higher")).toBe("missed");
    expect(targetVerdict(1, 1, "none")).toBeNull();
    expect(testChange(4.9, 5, "lower")).toEqual({ diff: expect.closeTo(-0.1, 6), trend: "better" });
    expect(testChange(170, 180, "higher")?.trend).toBe("worse");
    expect(testChange(3, 3, "higher")?.trend).toBe("same");
    expect(testChange(3, 2, "none")?.trend).toBe("neutral");
    expect(testChange(null, 2, "higher")).toBeNull();
  });
});

describe("resultDecimals: gerechnete Werte nachvollziehbar (#359)", () => {
  it("zeigt so viele Stellen wie nötig, nie „+0“ für eine echte Änderung", async () => {
    const { resultDecimals, testChange, testResult } = await import("./tests");
    const a = testResult([10, 10, 10], "avg", "higher")!, b = testResult([10, 10, 11], "avg", "higher")!;
    for (const [now, before] of [[b, a], [a, b]] as const) {
      const { diff } = testChange(now, before, "higher")!;
      expect(Math.abs(diff).toFixed(resultDecimals(diff, 0))).toBe("0.33");
    }
    expect([resultDecimals(a, 0), resultDecimals(b, 0)]).toEqual([0, 2]);
    expect(resultDecimals(testResult([10, 11, 3], "avg_best2", "higher")!, 0)).toBe(1); // 10,5
    expect(resultDecimals(testResult([5.12, 5.13], "avg", "lower")!, 2)).toBe(3); // 5,125
    expect(resultDecimals(5.12 - 4.98, 2)).toBe(2); // Rundungsrest der Gleitkommazahl zählt nicht
    expect(resultDecimals(0, 2)).toBe(2);
    expect(resultDecimals(-0.0004, 1, 0)).toBe(4);
  });
});

describe("v0.9.0 Teil N: Grundtests Nachwuchs", () => {
  const get = (k: string) => TEST_TEMPLATE.find((e) => e.key === k)!.definition as { attempts: number; pick: string; min: number; max: number; distance?: number; group: string };
  it("Versuchsregeln und Gruppen", () => {
    expect(get("test_broad_jump")).toMatchObject({ attempts: 3, pick: "best" });
    expect(get("test_shuttle_300_off")).toMatchObject({ attempts: 2, pick: "avg", distance: 300, group: "endurance" });
    expect(get("test_shuttle_300_ice")).toMatchObject({ attempts: 2, pick: "avg", distance: 300 });
    for (const k of ["test_tech_transition", "test_tech_edges", "test_tech_puck", "test_tech_skater", "test_tech_goalie"]) {
      expect(get(k), k).toMatchObject({ attempts: 2, min: 1, max: 5, group: "technique" });
    }
    expect(TEST_TEMPLATE.every((e) => e.name.length <= 80 && e.short.length <= 8)).toBe(true);
  });
  it("Geschwindigkeit aus Strecke und Zeit", () => {
    expect(testSpeed(300, 60)).toBe(5);
    expect(testSpeed(300, 57.3)).toBe(5.24);
    expect(testSpeed(300, 0)).toBeNull();
    expect(testSpeed(undefined, 60)).toBeNull();
    expect(testResult([60, 62], "avg", "lower")).toBe(61);
  });
});

describe("M21 Teil A: Mindest- und Zielwert, Altersklassen, Position und Bereich", () => {
  const AREA = "00000000-0000-4000-8000-0000000000aa";
  it("Einstufung in drei Stufen nach Richtung", async () => {
    const { targetVerdict, targetGapPct, minValueProblem } = await import("./tests");
    expect(targetVerdict(15, 15, "higher", 5)).toBe("reached");
    expect(targetVerdict(8, 15, "higher", 5)).toBe("on_track");
    expect(targetVerdict(4, 15, "higher", 5)).toBe("missed");
    expect(targetVerdict(4.6, 4.5, "lower", 5)).toBe("on_track");
    expect(targetVerdict(5.2, 4.5, "lower", 5)).toBe("missed");
    expect(targetVerdict(8, 15, "higher", null)).toBe("missed");
    expect(targetGapPct(12, 15, "higher")).toBe(-20);
    expect(targetGapPct(4.05, 4.5, "lower")).toBe(10);
    expect(targetGapPct(1, 0, "higher")).toBeNull();
    expect(minValueProblem({ value: 15, minValue: 20 }, "higher")).toBe(true);
    expect(minValueProblem({ value: 4.5, minValue: 4 }, "lower")).toBe(true);
    expect(minValueProblem({ value: 4.5, minValue: 5 }, "lower")).toBe(false);
  });
  it("genauester Richtwert gewinnt, Überschneidung nur im selben Geltungsbereich", async () => {
    const { targetFor, targetOverlap, metricTargetsSchema } = await import("./tests");
    const ts = [
      { ageFrom: 11, ageTo: 12, value: 10, position: "all", areaId: null },
      { ageFrom: 11, ageTo: 12, value: 6, position: "goalie", areaId: null },
      { ageFrom: 11, ageTo: 12, value: 8, position: "all", areaId: AREA },
      { ageFrom: 11, ageTo: 12, value: 7, position: "skater", areaId: AREA },
    ];
    expect(targetOverlap(ts)).toBeNull();
    expect(targetFor(ts, 12)?.value).toBe(10);
    expect(targetFor(ts, 12, { position: "goalie" })?.value).toBe(6);
    expect(targetFor(ts, 12, { position: "goalie", areaId: AREA })?.value).toBe(8);
    expect(targetFor(ts, 12, { position: "skater", areaId: AREA })?.value).toBe(7);
    expect(metricTargetsSchema.safeParse({ targets: [{ ageFrom: 11, ageTo: 12, value: 1 }, { ageFrom: 12, ageTo: 13, value: 2, position: "goalie" }] }).success).toBe(true);
    expect(metricTargetsSchema.safeParse({ targets: [{ ageFrom: 11, ageTo: 12, value: 1, position: "goalie" }, { ageFrom: 12, ageTo: 13, value: 2, position: "goalie" }] }).success).toBe(false);
  });
  it("Alter nach Jahrgang oder am Testtag", async () => {
    const { testAge, testClubSettingsSchema, DEFAULT_AGE_CLASSES } = await import("./tests");
    // Saison 2026/27: Jahrgang 2014 ist im Kalenderjahr des Saisonbeginns 12, egal wann im Jahr getestet wird.
    expect(testAge("2014-11-30", "2027-03-01", "class", "2026-08-01")).toBe(12);
    expect(testAge("2014-11-30", "2027-03-01", "day", "2026-08-01")).toBe(12);
    expect(testAge("2014-11-30", "2026-09-01", "day", "2026-08-01")).toBe(11);
    expect(testAge("2014-11-30", "2026-09-01", "class", null)).toBe(12);
    expect(testClubSettingsSchema.safeParse({ ageBasis: "class", ageClasses: null }).success).toBe(true);
    expect(testClubSettingsSchema.safeParse({ ageBasis: "class", ageClasses: [...DEFAULT_AGE_CLASSES] }).success).toBe(true);
    expect(testClubSettingsSchema.safeParse({ ageBasis: "class", ageClasses: [{ name: "A", ageFrom: 9, ageTo: 11 }, { name: "B", ageFrom: 11, ageTo: 12 }] }).success).toBe(false);
  });
});

describe("M21 Teil B: Testprogramme und Vitalwerte", () => {
  it("Programme nutzen nur Vorlagen-Tests, Kraft mit Gewicht erst ab U17", () => {
    const keys = new Set(TEST_TEMPLATE.map((e) => e.key));
    for (const p of TEST_PROGRAM_TEMPLATE) {
      expect(p.keys.every((k) => keys.has(k)), p.templateKey).toBe(true);
      if (p.ageTo < 15) expect(p.keys.some((k) => k.endsWith("_3rm")), p.templateKey).toBe(false);
    }
  });
  it("Vorschlag: meiste Spieler im Bereich, bei Gleichstand der engere, ohne Treffer keiner", () => {
    const ps = [{ id: "a", ageFrom: 4, ageTo: 10 }, { id: "b", ageFrom: 9, ageTo: 10 }, { id: "c", ageFrom: 11, ageTo: 12 }];
    expect(suggestProgram(ps, [9, 10, 10])?.id).toBe("b");
    expect(suggestProgram(ps, [8, 9, 11])?.id).toBe("a");
    expect(suggestProgram(ps, [30])).toBeNull();
    // Gleich viele Spieler und gleich breit: das vom Verband vorgegebene.
    expect(suggestProgram([ps[1]!, { ...ps[1]!, id: "v", prescribed: true }], [9])?.id).toBe("v");
  });
  it("Altersklasse: Überschneidung reicht, ohne Altersangabe passt ein Test immer", () => {
    const u13 = { ageFrom: 11, ageTo: 12 };
    expect(fitsAgeClass({ ageFrom: 6, ageTo: 11 }, u13)).toBe(true);
    expect(fitsAgeClass({ ageFrom: 13, ageTo: 19 }, u13)).toBe(false);
    expect(fitsAgeClass({ ageFrom: null, ageTo: null }, u13)).toBe(true);
  });
  it("Vitalwerte: Bereich, Nachkommastellen, Blutdruck nur paarweise", () => {
    expect(vitalEntrySchema.safeParse({ values: { vital_resting_hr: 58 } }).success).toBe(true);
    expect(vitalEntrySchema.safeParse({ values: { vital_resting_hr: 58.5 } }).success).toBe(false);
    expect(vitalEntrySchema.safeParse({ values: { vital_bp_sys: 120 } }).success).toBe(false);
    expect(vitalEntrySchema.safeParse({ values: { vital_bp_sys: 80, vital_bp_dia: 90 } }).success).toBe(false);
    expect(vitalEntrySchema.safeParse({ values: {} }).success).toBe(false);
    expect(bodyBmi(180, 81)).toBe(25);
  });
});

describe("M21 Teil C: Soll-Ist-Kennzahlen", () => {
  it("Verteilung erst ab 5 Werten, Median und Quartile", () => {
    expect(distribution([1, 2, 3, 4])).toBeNull();
    expect(distribution([3, 8, 4, 5, 6])).toEqual(expect.objectContaining({ n: 5, median: 5, min: 3, max: 8 }));
  });
  it("Zählung der Stufen und mittlerer Abstand nur über Spieler mit Richtwert", () => {
    const c = verdictCounts([{ verdict: "reached", gapPct: 10 }, { verdict: "missed", gapPct: -20 }, { verdict: null, gapPct: null }]);
    expect(c).toEqual({ n: 3, reached: 1, onTrack: 0, missed: 1, noTarget: 1, meanGapPct: -5 });
  });
});
