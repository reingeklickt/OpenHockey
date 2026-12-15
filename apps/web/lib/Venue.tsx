"use client";
import { useEffect, useState } from "react";
import { api, ApiError, fmt, TYPE_DE } from "./api";
import { Notice } from "./ui";

export interface Venue { id: string; name: string; kind: "ice" | "hall" | "other"; address: string | null; archived: boolean }
export interface VenueList { canManage: boolean; seesOccupancy: boolean; venues: Venue[] }
export interface VenueConflict { teamName: string; type: string; startsAt: string; endsAt: string }

/** Hallen des Vereins (ohne archivierte, außer `archived` für die Pflege). */
export function useVenues(archived = false) {
  const [list, setList] = useState<VenueList | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => { api<VenueList>(`/venues${archived ? "?archived=1" : ""}`).then(setList).catch(() => setList({ canManage: false, seesOccupancy: false, venues: [] })); }, [archived, n]);
  return { list, reload: () => setN((x) => x + 1) };
}

/** 409 VENUE_CONFLICT aus der API: die überschneidenden Termine, sonst null. */
export function venueConflictOf(err: unknown): { conflicts: VenueConflict[]; total: number } | null {
  if (err instanceof ApiError && err.status === 409 && err.body?.code === "VENUE_CONFLICT") return { conflicts: err.body.conflicts ?? [], total: err.body.total ?? 0 };
  return null;
}

/** Warnung bei Überschneidung: welche Termine die Halle schon belegen. Anlegen bleibt möglich („Trotzdem …“). */
export function ConflictWarning({ data, tz, action }: { data: { conflicts: VenueConflict[]; total: number }; tz: string; action: string }) {
  const more = data.total - data.conflicts.length;
  return (
    <Notice tone="warning">
      Die Halle ist zu dieser Zeit schon belegt:
      <ul>
        {data.conflicts.map((c, i) => <li key={i}>{c.teamName}, {TYPE_DE[c.type] ?? c.type}, {fmt(c.startsAt, tz)} bis {new Intl.DateTimeFormat("de-DE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(c.endsAt))}</li>)}
        {more > 0 && <li>und {more} weitere</li>}
      </ul>
      Teilt ihr euch die Fläche, tippe auf „{action}“.
    </Notice>
  );
}
