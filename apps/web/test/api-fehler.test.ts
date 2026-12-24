import { describe, expect, it } from "vitest";
import { detailText } from "../lib/api";

describe("Details eines 400ers", () => {
  it("nennt alle Namen eines ganzen Kaders, statt nach fünf still abzubrechen (QA 24.12.)", () => {
    const names = Array.from({ length: 18 }, (_, i) => `Spieler ${i + 1}`);
    expect(detailText(names).split("; ")).toEqual(names);
  });
  it("sagt bei sehr langen Listen, wie viele fehlen, und zählt Doppelte einmal", () => {
    const text = detailText([...Array.from({ length: 33 }, (_, i) => `Spieler ${i + 1}`), "Spieler 1"]);
    expect(text).toContain("Spieler 30");
    expect(text).not.toContain("Spieler 31");
    expect(text).toMatch(/und 3 weitere$/);
  });
});
