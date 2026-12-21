import { describe, expect, it } from "vitest";
import { parseDecimal } from "../lib/decimal";

/** QA 21.12.: Zahl-Antworten in Fragebögen (z. B. Schlafstunden) nahmen kein Komma an, aus „8,5“ wurde „85“. */
describe("parseDecimal", () => {
  it("nimmt Komma und Punkt, auch negativ", () => {
    expect(parseDecimal("8,5")).toBe(8.5);
    expect(parseDecimal(" 8.5 ")).toBe(8.5);
    expect(parseDecimal("7")).toBe(7);
    expect(parseDecimal("-2,25")).toBe(-2.25);
  });
  it("leer ist null, Unsinn ist NaN", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("  ")).toBeNull();
    expect(parseDecimal("8,")).toBeNaN();
    expect(parseDecimal("1.000,5")).toBeNaN();
    expect(parseDecimal("acht")).toBeNaN();
  });
});
