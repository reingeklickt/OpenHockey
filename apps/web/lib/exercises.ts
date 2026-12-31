"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";

export interface ExerciseRow { id: string; title: string; durationMin: number | null; tags: string[]; visibility: string; hasImage: boolean; authorName: string; mine: boolean; archived: boolean }
interface Answer { items: ExerciseRow[]; total: number; tags: { tag: string; n: number }[] }

/**
 * Übungen aus dem Katalog zu einer Suche. Treffer gehören immer zur aktuellen Suche (#380): Bis ihre Antwort da ist, ist `data` leer,
 * auch nach einem Fehler. `more` lädt die Fortsetzung langer Listen (#374).
 */
export function useExercises({ q = "", tag = "", archived = false }: { q?: string; tag?: string; archived?: boolean } = {}) {
  const p = new URLSearchParams();
  if (q.trim()) p.set("q", q.trim());
  if (tag) p.set("tag", tag);
  if (archived) p.set("archived", "1");
  const search = p.toString();
  const [found, setFound] = useState<(Answer & { search: string }) | null>(null);
  const [failed, setFailed] = useState<{ search: string; message: string } | null>(null);
  const [moreError, setMoreError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [again, setAgain] = useState(0);
  const current = useRef(search);
  current.current = search;
  const typed = useRef(q);
  useEffect(() => {
    let stale = false;
    // Nur beim Tippen warten, nicht beim Öffnen, beim Wechsel des Bestands oder bei „Erneut versuchen“.
    const wait = typed.current === q ? 0 : 250;
    typed.current = q;
    const h = setTimeout(() => {
      api<Answer>(`/exercises?${search}`)
        .then((d) => { if (!stale) { setFound({ ...d, search }); setFailed(null); setMoreError(""); } })
        .catch((e: Error) => { if (!stale) setFailed({ search, message: e.message }); });
    }, wait);
    return () => { stale = true; clearTimeout(h); };
  }, [q, search, again]);
  const data = found?.search === search ? found : null;
  async function more() {
    if (!data || loadingMore) return;
    setLoadingMore(true); setMoreError("");
    try {
      const next = await api<Answer>(`/exercises?${search}${search ? "&" : ""}offset=${data.items.length}`);
      if (current.current !== search) return;
      const have = new Set(data.items.map((x) => x.id));
      setFound({ ...next, search, items: [...data.items, ...next.items.filter((x) => !have.has(x.id))] });
    } catch (e) { if (current.current === search) setMoreError((e as Error).message); } finally { setLoadingMore(false); }
  }
  return {
    data, error: !data && failed?.search === search ? failed.message : "", retry: () => { setFailed(null); setAgain((n) => n + 1); },
    more, moreError, loadingMore,
  };
}
