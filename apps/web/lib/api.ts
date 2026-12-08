"use client";
import { useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = unknown>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? "GET",
    headers: init?.body ? { "content-type": "application/json" } : undefined,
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
  teams: { id: string; name: string; canCreateEvents: boolean }[];
  isAdmin: boolean;
  clubRoles: string[];
  children: string[];
}

export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { api<Me>("/me").then(setMe).catch(() => {}); }, []);
  return me;
}

export const TYPE_DE: Record<string, string> = { training: "Training", game: "Spiel", tournament: "Turnier" };
export const STATUS_DE: Record<string, string> = { yes: "Zugesagt", no: "Abgesagt", maybe: "Vielleicht", open: "Offen" };

export function fmt(iso: string, tz: string) {
  return new Intl.DateTimeFormat("de-DE", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
