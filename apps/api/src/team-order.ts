import { compareNames } from "@openhockey/shared";

/**
 * QA 21.12.: Reihenfolge der Teams in allen Auswahlen wie in der Seitenleiste: nach Bereich (Reihenfolge des Vereins,
 * ohne Bereich zuletzt), darin nach Namen in natürlicher Reihenfolge („U9“ vor „U11“). Postgres sortiert Text Zeichen
 * für Zeichen, daher hier. Ohne Angaben zum Bereich nur nach Namen.
 */
export function sortTeams<T extends { name: string; areaSort?: number | null; areaName?: string | null }>(list: readonly T[]): T[] {
  const last = Number.MAX_SAFE_INTEGER;
  return [...list].sort((x, y) => (x.areaSort ?? last) - (y.areaSort ?? last)
    || compareNames(x.areaName ?? "", y.areaName ?? "")
    || compareNames(x.name, y.name));
}
