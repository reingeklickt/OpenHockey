import { describe, expect, it } from "vitest";
import { catalogProblem, ICE_HOCKEY_TEMPLATE, metricCreateSchema, metricDefinitionSchema, type MetricDefinition } from "./index";

describe("M15 Teil B: Wertekatalog", () => {
  it("Vorlage Eishockey ist gültig, vollständig und ohne Kreise", () => {
    for (const e of ICE_HOCKEY_TEMPLATE) expect(metricDefinitionSchema.safeParse(e.definition).success, e.key).toBe(true);
    expect(catalogProblem(ICE_HOCKEY_TEMPLATE)).toBeNull();
    const shorts = (scope: string) => ICE_HOCKEY_TEMPLATE.filter((e) => e.scope === scope).map((e) => e.short);
    // Übliche Werte (Plan, Vorgabe Nico 17.12.)
    expect(shorts("player")).toEqual(expect.arrayContaining(["Sp", "T", "V", "P", "+/−", "SM", "ÜT", "ÜP", "UT", "UP", "ST", "S", "S%", "BG", "BV", "B%", "GS", "EZ"]));
    expect(shorts("goalie")).toEqual(expect.arrayContaining(["Sp", "SvB", "S", "U", "N", "NV", "Min", "SG", "Par", "GT", "Fq%", "GTS", "SoG"]));
    expect(shorts("team")).toEqual(expect.arrayContaining(["S", "U", "N", "NV", "T", "GT", "SG", "ÜG", "ÜZ%", "US", "UZ%", "SM", "B%"]));
    expect(ICE_HOCKEY_TEMPLATE.map((e) => ({ key: e.key, short: e.short, definition: e.definition }))).toMatchSnapshot();
  });

  it("findet fehlende Schlüssel, Kreise und zu tiefe Formeln", () => {
    const c = (terms: string[], op: "sum" | "ratio" = "sum"): MetricDefinition => ({ kind: "combine", op, terms });
    const base = { key: "a", definition: { kind: "event_count", type: "goal" } as MetricDefinition };
    expect(catalogProblem([base, { key: "b", definition: c(["x"]) }])).toContain("Unbekannter Wert");
    expect(catalogProblem([{ key: "p", definition: c(["q"]) }, { key: "q", definition: c(["p"]) }])).toContain("Kreis");
    expect(catalogProblem([base, { key: "b", definition: c(["a"]) }, { key: "c", definition: c(["b"]) }, { key: "d", definition: c(["c"]) }])).toBeNull();
    expect(catalogProblem([base, { key: "b", definition: c(["a"]) }, { key: "c", definition: c(["b"]) }, { key: "d", definition: c(["c"]) }, { key: "e", definition: c(["d"]) }])).toContain("zu tief");
    expect(catalogProblem([base, base])).toContain("nur einmal");
  });

  it("keine Formelsprache: unbekannte Felder und Arten werden abgelehnt", () => {
    expect(metricDefinitionSchema.safeParse({ kind: "combine", op: "ratio", terms: ["a"] }).success).toBe(false);
    expect(metricDefinitionSchema.safeParse({ kind: "eval", code: "1+1" }).success).toBe(false);
    expect(metricDefinitionSchema.safeParse({ kind: "event_count", type: "goal", formula: "x" }).success).toBe(false);
    expect(metricCreateSchema.safeParse({ key: "Check", name: "Check", short: "C", valueType: "count", definition: { kind: "event_count", type: "tally", tallyKey: "check" } }).success).toBe(false);
    expect(metricCreateSchema.safeParse({ key: "checks", name: "Checks", short: "Ch", valueType: "count", definition: { kind: "event_count", type: "tally", tallyKey: "checks", role: ["actor"] } }).success).toBe(true);
  });
});
