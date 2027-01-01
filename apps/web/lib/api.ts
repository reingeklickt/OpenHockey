"use client";
import { useEffect, useState } from "react";
import { dropForeignPush, registerServiceWorker, syncAfterLogin } from "./push";
import { isLocale } from "@openhockey/shared";
import { appLocale, currentLocale, setLocaleCookie, tx } from "./locale";

export class ApiError extends Error {
  /** `retryAfterMs`: Wartezeit aus `Retry-After`, wenn der Server eine nennt. */
  constructor(public status: number, message: string, public body?: any, public retryAfterMs?: number) { super(message); }
}

/** `Retry-After` als Sekunden oder HTTP-Datum; ohne gültige Angabe `undefined`. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const s = Number(value);
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

const CLUB_KEY = "oh-club";
export const getClub = () => (typeof localStorage === "undefined" ? null : localStorage.getItem(CLUB_KEY));
export function setClub(id: string | null) {
  if (id) localStorage.setItem(CLUB_KEY, id); else localStorage.removeItem(CLUB_KEY);
}

/** Feldnamen der API in der Sprache der Person, für die Details eines 400ers ("endDate: …" wird zu "Ende: …"). */
const FIELDS = ["name", "startDate", "endDate", "firstName", "lastName", "birthDate", "ageGroup", "seasonId", "teamId", "email", "password", "csv",
  "startsAt", "endsAt", "location", "until", "validFrom", "at", "clubName"] as const;
const fieldLabel = (field: string): string | undefined =>
  (FIELDS as readonly string[]).includes(field) ? tx()(`felder.${field as (typeof FIELDS)[number]}`) : undefined;

/** So viele Details zeigt eine Meldung höchstens: ein ganzer Kader (z. B. fehlende Video-Einwilligungen), darüber die Zahl der übrigen. */
const MAX_DETAILS = 30;

/** Macht aus den Details eines 400ers einen lesbaren Satz. Unbekannte Feldnamen werden weggelassen, damit nichts Technisches erscheint. */
export function detailText(details: unknown): string {
  if (!Array.isArray(details)) return "";
  const parts = details.filter((d): d is string => typeof d === "string" && d.length > 0).map((d) => {
    const m = /^([A-Za-z0-9_.]+): (.+)$/.exec(d);
    if (!m) return d;
    const label = fieldLabel(m[1]!.split(".").at(-1)!);
    return label && !m[2]!.startsWith(label) ? `${label}: ${m[2]}` : m[2]!;
  });
  return joinDetails(parts);
}

/** Einzelne Meldungen zu einem Satz: ohne Doppelte, höchstens `MAX_DETAILS`, dahinter die Zahl der übrigen. */
export function joinDetails(parts: string[]): string {
  const all = [...new Set(parts)];
  const more = all.length - MAX_DETAILS;
  return all.slice(0, MAX_DETAILS).join("; ") + (more > 0 ? ` ${tx()("fehler.weitere", { count: more })}` : "");
}

const NEST_DEFAULTS = new Set(["Bad Request", "Unauthorized", "Forbidden", "Forbidden resource", "Not Found", "Conflict", "Internal Server Error"]);

/** Text zum Statuscode in der Sprache der Person. Eigene Servermeldungen (z. B. "Kein Platz mehr frei") bleiben erhalten; englische Standardtexte von Nest nie. */
export function errorText(status: number, serverMessage?: unknown, retryAfter?: string | null, details?: unknown): string {
  const t = tx();
  if (status === 429) {
    const s = Number(retryAfter);
    return Number.isFinite(s) && s > 0 ? t("fehler.zuVieleMinuten", { minutes: Math.max(1, Math.ceil(s / 60)) }) : t("fehler.zuViele");
  }
  if (status >= 500) return t("fehler.server");
  const custom = typeof serverMessage === "string" && serverMessage && !NEST_DEFAULTS.has(serverMessage) ? serverMessage : null;
  const why = status === 400 ? detailText(details) : "";
  if (custom) return why ? `${custom.replace(/\.$/, "")}: ${why}` : custom;
  if (status === 400) return why ? t("fehler.eingabenGrund", { why }) : t("fehler.eingaben");
  if (status === 401) return t("fehler.nichtAngemeldet");
  if (status === 403) return t("fehler.keinRecht");
  if (status === 404) return t("fehler.nichtGefunden");
  if (status === 409) return t("fehler.konflikt");
  return t("fehler.allgemein");
}

/** Meldung, wenn der Server nicht erreichbar ist (Funkloch in der Halle). */
export const offlineText = () => tx()("fehler.offline");

/** `signal` bricht die Anfrage ab (gilt dann wie „kein Netz“), damit ein neuer Versuch wirklich neu anfragt. */
interface ApiInit {
  method?: string; body?: unknown; signal?: AbortSignal;
  /** `Idempotency-Key` für Vorgänge mit Geld: dieselbe Anfrage noch einmal ergibt dieselbe Antwort (`useMoneyPost`). */
  key?: string;
}

/** Laufende POST-Anfragen je Verein, Adresse und Inhalt. */
const pending = new Map<string, Promise<unknown>>();

/**
 * Anfrage an die API. Ein zweites gleiches POST, während das erste noch läuft (Doppelklick, langsames Netz), wartet auf dessen
 * Antwort, statt alles doppelt anzulegen oder „gibt es schon“ zu melden (QA 25.12.: zwei Termine, zwei Mails an alle Familien).
 */
export function api<T = unknown>(path: string, init?: ApiInit): Promise<T> {
  if (init?.method !== "POST") return request<T>(path, init);
  const key = JSON.stringify([getClub(), path, init.body ?? null]);
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const p = request<T>(path, init).finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}

async function request<T>(path: string, init?: ApiInit): Promise<T> {
  const club = getClub();
  const headers: Record<string, string> = {};
  if (init?.body) headers["content-type"] = "application/json";
  if (init?.key) headers["idempotency-key"] = init.key;
  if (club) headers["x-club-id"] = club; // Vereins-Umschalter; Zugang prüft immer der Server
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: init?.signal,
    });
  } catch {
    // Kein Netz oder Server weg: der Browser meldet nur „Failed to fetch“ (englisch, ohne Hinweis, was zu tun ist).
    throw new ApiError(0, offlineText());
  }
  if (res.status === 401) { window.location.href = `/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`; throw new ApiError(401, tx()("fehler.nichtAngemeldet")); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const retryAfter = res.headers.get("retry-after") ?? res.headers.get("x-retry-after");
    throw new ApiError(res.status, errorText(res.status, j.message, retryAfter, j.details), j, retryAfterMs(retryAfter));
  }
  if (res.status === 204) return undefined as T; // kein Inhalt (z. B. DELETE): res.json() würde sonst werfen
  return res.json() as Promise<T>;
}

export interface Me {
  user: { id: string; name: string; email: string; notifyEmail: boolean; notifyPush: boolean; notifyReminders: boolean; deactivateAt: string | null; locale: string };
  club: { id: string; name: string; timezone: string; tint?: { tint: string; onTint: string; tintText: string; tintTextDark: string }; accents?: string[]; logoVersion?: number | null } | null;
  clubs: { id: string; name: string }[];
  activeClubId: string | null;
  canTransfer: boolean;
  teams: { id: string; name: string; canCreateEvents: boolean; canViewNames: boolean; canViewContacts: boolean; canPlanTraining: boolean; canRecordAttendance: boolean; canViewAttendance: boolean; canManageGames: boolean; canRecordGames: boolean; canViewTests: boolean; canManageTests: boolean; canViewSurveys?: boolean; canManageSurveys?: boolean; canViewWellness?: boolean; canViewLoad?: boolean; canRecordHealth?: boolean; canViewHealthStatus?: boolean; canViewVideo?: boolean; canAnnotateVideo?: boolean; canManageVideo?: boolean; canManageAssessments?: boolean; archived: boolean; areaId?: string | null; areaName: string | null }[];
  isAdmin: boolean;
  /** #324: zweiter Faktor. `missing`: hier Pflicht, aber nicht eingerichtet; Admin-Rolle und sensible Rechte ruhen so lange. */
  mfa: { enabled: boolean; required: boolean; missing: boolean };
  /** M26: mit dem Vereinskonto angemeldet: nur dieser Verein, endet fest. Kontoweite Einstellungen brauchen das Passwort. */
  office?: { provider: string; expiresAt: string } | null;
  clubRoles: string[];
  /** Nur Testsysteme: Rollen wechseln. `self`: eigener Name, solange man in einem anderen Konto ist. */
  roleSwitch?: { self: string | null } | null;
  children: string[];
  kids: { id: string; firstName: string }[];
  /** Kinder ab der Altersgrenze, für die noch eine eigene Einwilligung läuft (nur Widerruf), mit den Zwecken. */
  revokeOnly?: { id: string; purposes: string[] }[];
  canManagePlayers: boolean;
  canManageTeams: boolean;
  /** M11: aktive Module (Ids aus dem Modulkatalog). */
  modules: string[];
  groupIds: string[];
  canManageGroups: boolean;
  /** #93: Maßnahmen über mehrere Teams pflegen; Zahl kommender Maßnahmen mit eigener Teilnahme. */
  canManageMeasures?: boolean;
  upcomingMeasures?: number;
  /** M22: Partner des Vereins sehen. */
  canViewPartners?: boolean;
  /** M27: Adressbuch des Vereins sehen (`member:view`). */
  canViewMembers?: boolean;
  /** M29: Finanzen sehen, ändern, Bankkonten des Vereins ändern. */
  canViewFinance?: boolean;
  canManageFinance?: boolean;
  canBankFinance?: boolean;
  /** M27 Teil C: eigene Mitgliedschaft oder die eines Kindes unter „Mein Konto“. */
  hasMembership?: boolean;
  /** M27 Teil C: offene Anträge und ungesehene Änderungen von Mitgliedern; `null` ohne das Recht dazu. */
  memberTodo?: number | null;
  /** M15 Teil C: Wertekatalog der Statistik pflegen. */
  canManageMetrics: boolean;
  canViewOrg: boolean;
  /** #56: Erweiterungen mit einer Seite für diese Person. */
  hasExtensions?: boolean;
  /** #325: Es gibt Lesezugriffe auf sensible Daten der eigenen Spieler, auch wenn die Bereiche jetzt aus sind. */
  hasAccessLog?: boolean;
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
  catch { throw new ApiError(0, offlineText()); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, errorText(res.status, j.message, null, j.details), j);
  }
  return res.json() as Promise<T>;
}

/** Lädt eine Datei von der API (z. B. DSGVO-Auskunft) und bietet sie zum Speichern an. */
export async function download(path: string, filename: string) {
  const club = getClub();
  const res = await fetch(`/api${path}`, { headers: club ? { "x-club-id": club } : {} }).catch(() => { throw new ApiError(0, offlineText()); });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, errorText(res.status, j.message, null, j.details));
  }
  saveFile(filename, await res.blob());
}
/** Bietet eine Datei zum Speichern an, deren Inhalt schon da ist. */
export function saveFile(filename: string, content: Blob | string) {
  const url = URL.createObjectURL(typeof content === "string" ? new Blob([content], { type: "text/csv;charset=utf-8" }) : content);
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const LOCALE_SYNC = "oh-locale-sync";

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
      void (m.office ? dropForeignPush(m.user.id).catch(() => {}) : syncAfterLogin(m.user.id)); // Push gilt kontoweit, mit dem Vereinskonto gesperrt (M26)
      // Sprache des Kontos gilt nach der Anmeldung: Cookie angleichen und einmal neu laden (Schutz gegen Schleife, falls Cookies gesperrt sind).
      if (isLocale(m.user.locale) && m.user.locale !== currentLocale()) {
        if (sessionStorage.getItem(LOCALE_SYNC) !== m.user.locale) {
          sessionStorage.setItem(LOCALE_SYNC, m.user.locale); setLocaleCookie(m.user.locale); window.location.reload(); return;
        }
      } else sessionStorage.removeItem(LOCALE_SYNC);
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

export function fmt(iso: string, tz: string) {
  const d = new Date(iso);
  const year = (x: Date) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, year: "numeric" }).format(x);
  // Das Jahr erscheint nur, wenn der Termin nicht im laufenden Jahr liegt.
  const withYear = year(d) !== year(new Date());
  return new Intl.DateTimeFormat(appLocale(), { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", ...(withYear ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" }).format(d);
}

/** Status-Pille je Antwort (DESIGN.md „Status“): Zusage grün, Absage rot, Vielleicht/Offen gelb bzw. grau. */
export const STATUS_TONE = { yes: "success", no: "error", maybe: "warning", open: "neutral" } as const;
export const toneOf = (status: string) => STATUS_TONE[status as keyof typeof STATUS_TONE] ?? "neutral";

/** Uhrzeit von–bis im Vereins-Zeitraum, z. B. „18:00–19:30 Uhr“. */
export function timeRange(startIso: string, endIso: string, tz: string) {
  const t = (iso: string) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  return tx()("allgemein.uhrSuffix", { time: `${t(startIso)}–${t(endIso)}` });
}

/** Datum ohne Uhrzeit, z. B. „Di., 22.12.“ (Jahr nur außerhalb des laufenden Jahres). */
export function dateLabel(iso: string, tz: string) {
  const d = new Date(iso);
  const year = (x: Date) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, year: "numeric" }).format(x);
  return new Intl.DateTimeFormat(appLocale(), { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", ...(year(d) !== year(new Date()) ? { year: "numeric" } : {}) }).format(d);
}
