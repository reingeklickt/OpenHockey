/**
 * QA 21.12.: Teamnamen mit Zahlen in natürlicher Reihenfolge („U9“ vor „U11“ vor „U20“), Umlaute wie im Deutschen.
 * Postgres sortiert Text Zeichen für Zeichen (dort stand „U9“ hinter „U20“), daher im Code sortieren.
 */
const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

export function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}

/** Sortiert eine Kopie nach `name` (natürliche Reihenfolge). */
export function byName<T extends { name: string }>(list: readonly T[]): T[] {
  return [...list].sort((x, y) => compareNames(x.name, y.name));
}

/** Personen nach Nachname, dann Vorname. */
export function byPersonName<T extends { firstName: string; lastName: string }>(list: readonly T[]): T[] {
  return [...list].sort((x, y) => compareNames(x.lastName, y.lastName) || compareNames(x.firstName, y.firstName));
}
