"use client";
import { useState } from "react";
import { ApiError } from "./api";
import { LoadError, Section } from "./ui";

/**
 * Ladefehler eines einzelnen Abschnitts. 403 und 404 heißen: kein Recht oder Bereich ausgeschaltet, der Abschnitt fehlt
 * dann einfach. Alles andere (kein Netz, Serverfehler) sagt der Abschnitt, statt still zu verschwinden.
 */
export function useSectionLoad() {
  const [error, setError] = useState("");
  const [fail] = useState(() => (e: unknown) => {
    const hidden = e instanceof ApiError && (e.status === 403 || e.status === 404);
    setError(hidden ? "" : e instanceof Error ? e.message : String(e));
  });
  const [clear] = useState(() => () => setError(""));
  return { error, fail, clear };
}

/** Der Abschnitt mit Überschrift, Meldung und „Erneut versuchen“. */
export function SectionLoadError({ title, label, load, retry }: { title: string; label?: string; load: ReturnType<typeof useSectionLoad>; retry: () => unknown }) {
  return <Section title={title} label={label}><LoadError onRetry={() => { load.clear(); void retry(); }}>{load.error}</LoadError></Section>;
}
