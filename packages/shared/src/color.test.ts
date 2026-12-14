import { describe, expect, it } from "vitest";
import { clubAppearanceSchema, contrast, DEFAULT_TINT, deriveTint, MIN_TEXT_CONTRAST, SURFACE, tintCssVars } from "./color";

const EDGE = ["#FFFFFF", "#000000", "#FFFF00", "#FFD400", "#7CFC00", "#00FF7F", "#8B0000", "#C0281F", "#0000FF", "#00FFFF", "#FF69B4", "#808080", "#1A1D21", "#F2F4F6"];

describe("Vereinsfarbe", () => {
  it("Standardfarbe hat die Werte aus DESIGN.md und erfüllt 4.5:1", () => {
    const t = deriveTint(null);
    expect(t).toEqual({ tint: DEFAULT_TINT, onTint: "#FFFFFF", tintText: DEFAULT_TINT, tintTextDark: "#6AA8EC" });
    expect(contrast(t.tintText, SURFACE.group)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(t.tintTextDark, SURFACE.groupDark)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(t.tint, t.onTint)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it.each(EDGE)("%s: Text hell und dunkel mindestens 4.5:1, Schrift auf der Fläche die bessere", (c) => {
    const t = deriveTint(c);
    expect(t.tint).toBe(c);
    expect(contrast(t.tintText, SURFACE.group)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrast(t.tintTextDark, SURFACE.groupDark)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    const other = t.onTint === "#FFFFFF" ? SURFACE.text : "#FFFFFF";
    expect(contrast(t.tint, t.onTint)).toBeGreaterThanOrEqual(contrast(t.tint, other));
  });

  it("Hellgelb bekommt dunkle Schrift und abgedunkelten Text", () => {
    const t = deriveTint("#FFFF00");
    expect(t.onTint).toBe(SURFACE.text);
    expect(t.tintText).not.toBe("#FFFF00");
  });

  it("ungültige Werte fallen auf die Standardfarbe zurück und werden vom Schema abgelehnt", () => {
    for (const bad of ["red", "#12345", "#1234567", "#GGGGGG", "#fff", "url(x)", "#0B5CAD;color:red"]) {
      expect(deriveTint(bad).tint).toBe(DEFAULT_TINT);
      expect(clubAppearanceSchema.safeParse({ color: bad }).success).toBe(false);
    }
    expect(clubAppearanceSchema.safeParse({ color: null }).success).toBe(true);
    expect(clubAppearanceSchema.safeParse({ color: "#a1b2c3" }).success).toBe(true);
    expect(clubAppearanceSchema.safeParse({ color: "#a1b2c3", x: 1 }).success).toBe(false);
  });

  it("Kleinbuchstaben werden vereinheitlicht, CSS-Variablen nur aus Hexwerten", () => {
    expect(deriveTint("#0b5cad").tint).toBe(DEFAULT_TINT);
    const v = tintCssVars("#aa0000");
    expect(Object.keys(v)).toEqual(["--tint", "--on-tint", "--tint-text", "--tint-text-dark"]);
    for (const val of Object.values(v)) expect(val).toMatch(/^#[0-9A-F]{6}$/);
  });
});
