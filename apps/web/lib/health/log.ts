/** Ein Lesezugriff aus dem Gesundheits-Protokoll (neueste zuerst, wie vom Server). */
export interface AccessLogEntry { at: string; action: string; by: string | null; /** Schon zusammengefasste Zugriffe eines Tages; ohne Angabe einer. */ count?: number }
/** Mehrere gleiche Zugriffe hintereinander: dieselbe Person, dieselbe Aktion, derselbe Kalendertag. */
export interface AccessLogGroup { first: string; last: string; action: string; by: string | null; count: number }

/**
 * Fasst aufeinanderfolgende gleiche Zugriffe für die Anzeige zusammen (z. B. „3 ×“ statt drei Zeilen).
 * Das Protokoll selbst bleibt vollständig; `dayOf` liefert den Kalendertag in der Anzeige-Zeitzone.
 */
export function groupAccessLog(log: AccessLogEntry[], dayOf: (iso: string) => string): AccessLogGroup[] {
  const out: AccessLogGroup[] = [];
  for (const l of log) {
    const prev = out[out.length - 1];
    if (prev && prev.action === l.action && prev.by === l.by && dayOf(prev.first) === dayOf(l.at)) {
      prev.first = l.at;
      prev.count += l.count ?? 1;
    } else out.push({ first: l.at, last: l.at, action: l.action, by: l.by, count: l.count ?? 1 });
  }
  return out;
}
