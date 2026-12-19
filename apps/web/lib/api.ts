"use client";
import { useEffect, useState } from "react";
import { registerServiceWorker, syncAfterLogin } from "./push";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: any) { super(message); }
}

const CLUB_KEY = "oh-club";
export const getClub = () => (typeof localStorage === "undefined" ? null : localStorage.getItem(CLUB_KEY));
export function setClub(id: string | null) {
  if (id) localStorage.setItem(CLUB_KEY, id); else localStorage.removeItem(CLUB_KEY);
}

/** Feldnamen der API auf Deutsch, für die Details eines 400ers ("endDate: …" wird zu "Ende: …"). */
const FIELD_DE: Record<string, string> = {
  name: "Name", startDate: "Beginn", endDate: "Ende", firstName: "Vorname", lastName: "Nachname", birthDate: "Geburtsdatum",
  ageGroup: "Altersklasse", seasonId: "Saison", teamId: "Team", email: "E-Mail", password: "Passwort", csv: "Datei",
  startsAt: "Beginn", endsAt: "Ende", location: "Ort", until: "Bis", validFrom: "Gültig ab", at: "Zeitpunkt",
};

/** Macht aus den Details eines 400ers einen lesbaren Satz. Unbekannte Feldnamen werden weggelassen, damit nichts Technisches erscheint. */
export function detailText(details: unknown): string {
  if (!Array.isArray(details)) return "";
  const parts = details.filter((d): d is string => typeof d === "string" && d.length > 0).slice(0, 5).map((d) => {
    const m = /^([A-Za-z0-9_.]+): (.+)$/.exec(d);
    if (!m) return d;
    const label = FIELD_DE[m[1]!.split(".").at(-1)!];
    return label && !m[2]!.startsWith(label) ? `${label}: ${m[2]}` : m[2]!;
  });
  return [...new Set(parts)].join("; ");
}

const NEST_DEFAULTS = new Set(["Bad Request", "Unauthorized", "Forbidden", "Forbidden resource", "Not Found", "Conflict", "Internal Server Error"]);

/** Deutscher Text zum Statuscode. Eigene, bewusst deutsche Servermeldungen (z. B. "Kein Platz mehr frei") bleiben erhalten; englische Standardtexte nie. */
export function errorText(status: number, serverMessage?: unknown, retryAfter?: string | null, details?: unknown): string {
  if (status === 429) {
    const s = Number(retryAfter);
    return Number.isFinite(s) && s > 0 ? `Zu viele Versuche. Bitte in ${Math.ceil(s / 60) <= 1 ? "einer Minute" : `${Math.ceil(s / 60)} Minuten`} erneut probieren.` : "Zu viele Versuche. Bitte gleich noch einmal probieren.";
  }
  if (status >= 500) return "Da ist etwas schiefgelaufen. Bitte später erneut versuchen.";
  const custom = typeof serverMessage === "string" && serverMessage && !NEST_DEFAULTS.has(serverMessage) ? serverMessage : null;
  const why = status === 400 ? detailText(details) : "";
  if (custom) return why ? `${custom.replace(/\.$/, "")}: ${why}` : custom;
  if (status === 400) return why ? `Bitte Eingaben prüfen: ${why}` : "Bitte Eingaben prüfen.";
  if (status === 401) return "Nicht angemeldet.";
  if (status === 403) return "Dazu fehlt dir die Berechtigung.";
  if (status === 404) return "Nicht gefunden.";
  if (status === 409) return "Das wurde zwischenzeitlich geändert. Bitte Seite neu laden.";
  return "Das hat nicht geklappt. Bitte erneut versuchen.";
}

/** Meldung, wenn der Server nicht erreichbar ist (Funkloch in der Halle). */
export const OFFLINE_TEXT = "Keine Verbindung. Bitte prüfe das Internet und versuche es erneut.";

export async function api<T = unknown>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const club = getClub();
  const headers: Record<string, string> = {};
  if (init?.body) headers["content-type"] = "application/json";
  if (club) headers["x-club-id"] = club; // Vereins-Umschalter; Zugang prüft immer der Server
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    // Kein Netz oder Server weg: der Browser meldet nur „Failed to fetch“ (englisch, ohne Hinweis, was zu tun ist).
    throw new ApiError(0, OFFLINE_TEXT);
  }
  if (res.status === 401) { window.location.href = `/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`; throw new ApiError(401, "Nicht angemeldet"); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, errorText(res.status, j.message, res.headers.get("retry-after") ?? res.headers.get("x-retry-after"), j.details), j);
  }
  if (res.status === 204) return undefined as T; // kein Inhalt (z. B. DELETE): res.json() würde sonst werfen
  return res.json() as Promise<T>;
}

export interface Me {
  user: { id: string; name: string; email: string; notifyEmail: boolean; notifyPush: boolean; notifyReminders: boolean; deactivateAt: string | null };
  club: { id: string; name: string; timezone: string; tint?: { tint: string; onTint: string; tintText: string; tintTextDark: string } } | null;
  clubs: { id: string; name: string }[];
  activeClubId: string | null;
  canTransfer: boolean;
  teams: { id: string; name: string; canCreateEvents: boolean; canViewNames: boolean; canViewContacts: boolean; canPlanTraining: boolean; canRecordAttendance: boolean; canViewAttendance: boolean; canManageGames: boolean; canRecordGames: boolean; canViewTests: boolean; canManageTests: boolean; archived: boolean; areaName: string | null }[];
  isAdmin: boolean;
  clubRoles: string[];
  children: string[];
  kids: { id: string; firstName: string }[];
  canManagePlayers: boolean;
  canManageTeams: boolean;
  /** M11: aktive Module (Ids aus dem Modulkatalog). */
  modules: string[];
  groupIds: string[];
  canManageGroups: boolean;
  /** M15 Teil C: Wertekatalog der Statistik pflegen. */
  canManageMetrics: boolean;
  canViewOrg: boolean;
  /** M12: ungelesene Mitteilungen; null, wenn das Modul aus ist. */
  unreadAnnouncements: number | null;
}

/** Schickt eine Datei roh an die API (M13: Bild einer Übung). Antwort wie bei `api`. */
export async function upload<T = unknown>(path: string, file: Blob): Promise<T> {
  const club = getClub();
  const headers: Record<string, string> = { "content-type": file.type || "application/octet-stream" };
  if (club) headers["x-club-id"] = club;
  let res: Response;
  try { res = await fetch(`/api${path}`, { method: "PUT", headers, body: file }); }
  catch { throw new ApiError(0, OFFLINE_TEXT); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, errorText(res.status, j.message, null, j.details), j);
  }
  return res.json() as Promise<T>;
}

/** Lädt eine Datei von der API (z. B. DSGVO-Auskunft) und bietet sie zum Speichern an. */
export async function download(path: string, filename: string) {
  const club = getClub();
  const res = await fetch(`/api${path}`, { headers: club ? { "x-club-id": club } : {} }).catch(() => { throw new ApiError(0, OFFLINE_TEXT); });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, errorText(res.status, j.message, null, j.details));
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Eine /me-Anfrage pro Seitenaufruf, damit Shell und Seite denselben Stand zur selben Zeit bekommen (M9). */
let meRequest: Promise<Me> | null = null;
const loadMe = () => (meRequest ??= api<Me>("/me").catch((e) => { meRequest = null; throw e; }));

export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    // Klick-Ziel einer Push-Meldung: ?club=<id> wählt einmalig den Verein. Ob das Konto dort Mitglied ist, prüft der Server (sonst fällt die Wahl unten weg).
    // Der Parameter bleibt in der Adresse, bis /me geklappt hat: Ohne Anmeldung landet er so im ?next= (Link aus Mail
    // in einem anderen Browser) und wählt nach der Anmeldung den richtigen Verein.
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("club");
    if (wanted && /^[0-9a-f-]{36}$/i.test(wanted)) setClub(wanted);
    registerServiceWorker();
    loadMe().then((m) => {
      if (wanted) {
        params.delete("club");
        const q = params.toString();
        window.history.replaceState(null, "", window.location.pathname + (q ? `?${q}` : "") + window.location.hash);
      }
      void syncAfterLogin(m.user.id);
      // Gespeicherter Verein passt nicht mehr (Zugang entfallen): Wahl verwerfen und neu laden.
      if (getClub() && m.clubs.length > 0 && !m.clubs.some((c) => c.id === getClub())) { setClub(null); window.location.reload(); return; }
      // Genau ein Verein: keine Wahl nötig. Mehrere und keiner gewählt: erster Verein, Umschalter zeigt die anderen.
      if (m.activeClubId === null && m.clubs.length > 1 && !getClub()) { setClub(m.clubs[0]!.id); window.location.reload(); return; }
      setMe(m);
    }).catch(async (e) => {
      // Nicht angemeldet: api() leitet schon zur Anmeldung um, die Vereinswahl bleibt für danach.
      if (e instanceof ApiError && e.status === 401) return;
      if (getClub()) { setClub(null); window.location.reload(); } else setMe(null);
    });
  }, []);
  return me;
}

export const TYPE_DE: Record<string, string> = { training: "Training", game: "Spiel", tournament: "Turnier" };
export const STATUS_DE: Record<string, string> = { yes: "Zugesagt", no: "Abgesagt", maybe: "Vielleicht", open: "Offen" };

export function fmt(iso: string, tz: string) {
  const d = new Date(iso);
  const year = (x: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: tz, year: "numeric" }).format(x);
  // Das Jahr erscheint nur, wenn der Termin nicht im laufenden Jahr liegt.
  const withYear = year(d) !== year(new Date());
  return new Intl.DateTimeFormat("de-DE", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", ...(withYear ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" }).format(d);
}

/** Status-Pille je Antwort (DESIGN.md „Status“): Zusage grün, Absage rot, Vielleicht/Offen gelb bzw. grau. */
export const STATUS_TONE = { yes: "success", no: "error", maybe: "warning", open: "neutral" } as const;
export const toneOf = (status: string) => STATUS_TONE[status as keyof typeof STATUS_TONE] ?? "neutral";

/** Uhrzeit von–bis im Vereins-Zeitraum, z. B. „18:00–19:30 Uhr“. */
export function timeRange(startIso: string, endIso: string, tz: string) {
  const t = (iso: string) => new Intl.DateTimeFormat("de-DE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  return `${t(startIso)}–${t(endIso)} Uhr`;
}

/** Datum ohne Uhrzeit, z. B. „Di., 22.12.“ (Jahr nur außerhalb des laufenden Jahres). */
export function dateLabel(iso: string, tz: string) {
  const d = new Date(iso);
  const year = (x: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: tz, year: "numeric" }).format(x);
  return new Intl.DateTimeFormat("de-DE", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", ...(year(d) !== year(new Date()) ? { year: "numeric" } : {}) }).format(d);
}
