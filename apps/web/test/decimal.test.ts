import { describe, expect, it } from "vitest";
import { decimalText, parseDecimal } from "../lib/decimal";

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

/** /review PR 219: Belastungsgrenzen standen auf zwei Stellen gerundet im Feld, das nächste Speichern machte aus 1,304 still 1,3. */
describe("decimalText", () => {
  it("zeigt den gespeicherten Wert ungerundet in der Sprache der Oberfläche", () => {
    expect(decimalText(1.304, "de")).toBe("1,304");
    expect(decimalText(1.304, "en")).toBe("1.304");
    expect(decimalText(0.8, "de")).toBe("0,8");
  });
  it("Hin und zurück ändert nichts", () => {
    for (const v of [0.1, 0.8, 1.3, 1.301, 1.304, 1.23456789, 5, 1234.5]) {
      for (const l of ["de", "en"]) expect(parseDecimal(decimalText(v, l))).toBe(v);
    }
  });
});
