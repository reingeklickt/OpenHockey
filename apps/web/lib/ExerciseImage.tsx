"use client";
import { useEffect, useState } from "react";
import { getClub } from "./api";
import s from "../app/training/training.module.css";

/**
 * Bild einer Übung (M13). Wird mit dem Vereins-Header geladen (ein <img src> schickt ihn nicht mit, bei mehreren Vereinen
 * gäbe es sonst 400) und als Objekt-URL angezeigt. `version` erzwingt nach einem neuen Bild das Neuladen.
 */
export function ExerciseImage({ exerciseId, version, alt }: { exerciseId: string; version?: number | null; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    const club = getClub();
    fetch(`/api/exercises/${exerciseId}/image${version ? `?v=${version}` : ""}`, { headers: club ? { "x-club-id": club } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && !gone) { made = URL.createObjectURL(b); setUrl(made); } })
      .catch(() => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [exerciseId, version]);
  if (!url) return null;
  // eslint-disable-next-line @next/next/no-img-element -- Objekt-URL, keine Optimierung möglich
  return <img src={url} alt={alt} className={s.image} />;
}
