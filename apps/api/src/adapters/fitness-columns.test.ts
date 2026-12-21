import { describe, expect, it } from "vitest";
import { parseFitnessCsv } from "./fitness";

/** QA 21.12.: eine Spalte „schlaf“ (statt schlaf_stunden) fiel still weg; die Vorschau nennt nicht erkannte Spalten jetzt. */
describe("Fitness-CSV: nicht erkannte Spalten", () => {
  const modules = new Set(["wellness", "load"]);
  it("nennt nicht erkannte Spalten, datum und id zählen nicht dazu", () => {
    const r = parseFitnessCsv("datum;id;minuten;schlaf;Kalorien\n18.12.2026;a1;60;7,5;400\n", modules);
    expect(r.errors).toEqual([]);
    expect(r.ignored).toEqual(["schlaf", "kalorien"]);
    expect(r.rows[0]!.values).toEqual({ load_minutes: 60 });
  });
  it("ohne fremde Spalten ist die Liste leer", () => {
    expect(parseFitnessCsv("datum;schlaf_stunden\n18.12.2026;7,5\n", modules).ignored).toEqual([]);
  });
});
