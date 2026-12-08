"use client";
import { useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const CLUB_KEY = "oh-club";
export const getClub = () => (typeof localStorage === "undefined" ? null : localStorage.getItem(CLUB_KEY));
export function setClub(id: string | null) {
  if (id) localStorage.setItem(CLUB_KEY, id); else localStorage.removeItem(CLUB_KEY);
}

export async function api<T = unknown>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const club = getClub();
  const headers: Record<string, string> = {};
  if (init?.body) headers["content-type"] = "application/json";
  if (club) headers["x-club-id"] = club; // Vereins-Umschalter; Zugang prüft immer der Server
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? "GET",
    headers,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401) { window.location.href = `/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`; throw new ApiError(401, "Nicht angemeldet"); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, typeof j.message === "string" ? j.message : `Fehler ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export interface Me {
  user: { id: string; name: string; email: string; notifyEmail: boolean };
  club: { id: string; name: string; timezone: string } | null;
  clubs: { id: string; name: string }[];
  activeClubId: string | null;
  canTransfer: boolean;
  teams: { id: string; name: string; canCreateEvents: boolean }[];
  isAdmin: boolean;
  clubRoles: string[];
  children: string[];
}

export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    api<Me>("/me").then((m) => {
      // Gespeicherter Verein passt nicht mehr (Zugang entfallen): Wahl verwerfen und neu laden.
      if (getClub() && m.clubs.length > 0 && !m.clubs.some((c) => c.id === getClub())) { setClub(null); window.location.reload(); return; }
      // Genau ein Verein: keine Wahl nötig. Mehrere und keiner gewählt: erster Verein, Umschalter zeigt die anderen.
      if (m.activeClubId === null && m.clubs.length > 1 && !getClub()) { setClub(m.clubs[0]!.id); window.location.reload(); return; }
      setMe(m);
    }).catch(async (e) => {
      if (getClub()) { setClub(null); window.location.reload(); } else setMe(null);
    });
  }, []);
  return me;
}

export const TYPE_DE: Record<string, string> = { training: "Training", game: "Spiel", tournament: "Turnier" };
export const STATUS_DE: Record<string, string> = { yes: "Zugesagt", no: "Abgesagt", maybe: "Vielleicht", open: "Offen" };

export function fmt(iso: string, tz: string) {
  return new Intl.DateTimeFormat("de-DE", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
