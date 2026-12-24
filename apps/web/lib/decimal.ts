/**
 * Zahl aus einem Eingabefeld: „8,5“ und „8.5“ ergeben 8,5, leer ergibt null, alles andere NaN. Für Felder mit
 * `inputMode="decimal"` statt `type="number"`: dort verliert der Browser je nach Sprache das Komma (QA 21.12.: „8,5“ → 85).
 */
export function parseDecimal(v: string): number | null {
  const t = v.trim();
  if (t === "") return null;
  return /^-?\d+([.,]\d+)?$/.test(t) ? Number(t.replace(",", ".")) : Number.NaN;
}

/** Gespeicherte Zahl für ein Eingabefeld, ungerundet: `parseDecimal` liest daraus genau denselben Wert, sonst änderte Speichern ihn still. */
export const decimalText = (v: number, locale: string) => v.toLocaleString(locale, { maximumFractionDigits: 20, useGrouping: false });
