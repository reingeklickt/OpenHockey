import { formatHex, interpolate, parse, wcagContrast } from "culori";
import { z } from "zod";

/**
 * M9: Vereinsfarbe (DESIGN.md, Abschnitt „Vereinsfarbe“). Aus einer frei gewählten Farbe werden die Varianten
 * berechnet, die die Oberfläche braucht, so dass Text und Links in beiden Modi mindestens 4.5:1 erreichen.
 * Rein und ohne DOM, damit Web, API und Tests dieselbe Rechnung nutzen.
 */
export const DEFAULT_TINT = "#0B5CAD";
/** Flächen und Text aus DESIGN.md, gegen die geprüft wird. */
export const SURFACE = { group: "#FFFFFF", groupDark: "#1A1D21", text: "#111418", textDark: "#F5F5F7" } as const;
export const MIN_TEXT_CONTRAST = 4.5;
/**
 * Flächen, auf denen Text und Links in Vereinsfarbe stehen (Werte aus tokens.css, per Test abgeglichen): Karten, Seite,
 * Knöpfe (fill) und die Hinweis-, Warn-, Erfolgs- und Fehlerkästen. QA 21.12.: nur gegen `group` geprüft, kamen Links
 * in Hinweiskästen im Dunkelmodus bei jeder eigenen Farbe unter 4.5:1.
 */
export const LINK_SURFACES = {
  light: ["#FFFFFF", "#F2F4F6", "#E9ECEF", "#E6EFF8", "#FBF1DC", "#E6F4EB", "#FCE9E7"],
  dark: ["#1A1D21", "#0E1012", "#2A2E33", "#15263A", "#3A2D10", "#16301F", "#3A1A17"],
} as const;

export const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Bitte eine Farbe im Format #RRGGBB angeben.");
/** Weitere Vereinsfarben neben der Hauptfarbe (Nico 31.12.: eine Hauptfarbe, zwei als Akzent). */
export const ACCENT_COLORS_MAX = 2;
export const accentColorsSchema = z.array(hexColorSchema).max(ACCENT_COLORS_MAX, "Höchstens zwei weitere Farben.");
/** `accents` fehlt: Akzente bleiben, wie sie sind. */
export const clubAppearanceSchema = z.object({ color: hexColorSchema.nullable(), accents: accentColorsSchema.optional() }).strict();
/** Vereinslogo: höchstens so groß beim Hochladen, wie bei Übungsbildern. */
export const CLUB_LOGO_UPLOAD_MAX = 5 * 1024 * 1024;

export interface TintSet {
  /** echte Vereinsfarbe, für Flächen (Primärknopf, Auswahl in der Seitenleiste) */
  tint: string;
  /** Schrift auf `tint`: Weiß oder `text`, je nachdem, was mehr Kontrast hat */
  onTint: string;
  /** Text und Links im hellen Modus, notfalls abgedunkelt */
  tintText: string;
  /** Text und Links im dunklen Modus, aufgehellt */
  tintTextDark: string;
}

export function contrast(a: string, b: string): number {
  return wcagContrast(a, b);
}

/** Mischt `from` schrittweise in Richtung `to`, bis der Kontrast auf allen Flächen `bgs` reicht (wie `color-mix(in srgb, …)`). */
function mixUntil(from: string, to: string, bgs: readonly string[]): string {
  const ok = (c: string) => bgs.every((bg) => contrast(c, bg) >= MIN_TEXT_CONTRAST);
  if (ok(from)) return from.toUpperCase();
  const mix = interpolate([from, to], "rgb");
  for (let i = 1; i <= 100; i++) {
    const c = formatHex(mix(i / 100))!.toUpperCase();
    if (ok(c)) return c;
  }
  return to.toUpperCase();
}

export function deriveTint(color: string | null | undefined): TintSet {
  const ok = color && hexColorSchema.safeParse(color).success && parse(color);
  const tint = (ok ? color! : DEFAULT_TINT).toUpperCase();
  // Für die Standardfarbe gelten die Werte aus DESIGN.md (dort abgestimmt, per Test auf 4.5:1 geprüft).
  if (tint === DEFAULT_TINT) return { tint, onTint: "#FFFFFF", tintText: tint, tintTextDark: "#6AA8EC" };
  const onTint = contrast(tint, "#FFFFFF") >= contrast(tint, SURFACE.text) ? "#FFFFFF" : SURFACE.text;
  return {
    tint,
    onTint,
    tintText: mixUntil(tint, SURFACE.text, LINK_SURFACES.light),
    tintTextDark: mixUntil(tint, SURFACE.textDark, LINK_SURFACES.dark),
  };
}

/** CSS-Variablen für `<html style>`. Nur aus geprüften Hexwerten, nie freie Eingaben (keine CSS-Injektion). */
export function tintCssVars(color: string | null | undefined): Record<string, string> {
  const t = deriveTint(color);
  return { "--tint": t.tint, "--on-tint": t.onTint, "--tint-text": t.tintText, "--tint-text-dark": t.tintTextDark };
}
