import { localToUtc, type PlayerPosition, type SelfEditField, type Shoots } from "@openhockey/shared";
import type { Me } from "./api";
import { appLocale, tx } from "./locale";

/** Antworten der Lese-Endpunkte aus M9 Teil D (apps/api/src/views.controller.ts). */
export interface CalEvent {
  id: string; teamId: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; status: string; canEdit: boolean;
  /** M10: Halle; `visible: false` = Belegung eines fremden Teams (nur bei Hallenfilter für den Stab), ohne Link. */
  venueId: string | null; venueName: string | null; visible: boolean;
  /** 0.9.0: Termin nur für eine Teilgruppe. */
  subgroupName?: string | null;
  /** Termin nur für nominierte Spieler. */
  nominatedOnly?: boolean;
}
export interface Overview {
  team: { id: string; name: string; ageGroup: string | null };
  /** M10 Teil E: Eiszeiten des Teams (gültige und künftige Blöcke). */
  iceSlots: { id: string; venueName: string; weekday: number; startsAt: string; endsAt: string; validFrom: string; validTo: string | null; note: string | null }[];
  players: { id: string; firstName: string; lastName: string; number: number | null; position: PlayerPosition | null; kind?: "primary" | "secondary" | "guest"; eventsScope?: "all" | "nominated"; loan: { direction: "in" | "out"; otherClub: string; endsOn: string } | null; participation: { yes: number; total: number }; unavailableUntil: string | null }[];
  upcoming: { id: string; type: string; startsAt: string; endsAt: string; location: string; status: string; subgroupName?: string | null; nominatedOnly?: boolean; counts: { yes: number; maybe: number; no: number; open: number }; freeHelperSlots: number }[];
}
/** Zusatz im Titel eines Termins, der nicht für das ganze Team ist: „, Torhüter“ oder „, nur Nominierte“. */
export const audienceSuffix = (e: { subgroupName?: string | null; nominatedOnly?: boolean }) =>
  e.subgroupName ? `, ${e.subgroupName}` : e.nominatedOnly ? `, ${tx()("allgemein.nurNominierte")}` : "";
/** Der Termin ist nur für Nominierte, aber noch niemand ist ausgewählt: es fehlt etwas, auch wenn keine Antwort offen ist. */
export const nobodyNominated = (e: Pick<Overview["upcoming"][number], "nominatedOnly" | "counts">) =>
  !!e.nominatedOnly && e.counts.yes + e.counts.maybe + e.counts.no + e.counts.open === 0;
export interface ProfileEvent { id: string; teamName: string; type: string; startsAt: string; endsAt: string; location: string; status: string; answer: string }
export interface Profile {
  id: string; firstName: string; lastName: string; teams: { id: string; name: string }[];
  participation: { yes: number; total: number } | null; unavailableUntil: string | null;
  next: ProfileEvent[]; last: ProfileEvent[];
  manage: {
    birthDate: string | null; parents: { name: string; email: string }[]; account: "active" | "invited" | null;
    history: { team: string; season: string; from: string; to: string | null }[]; reviewDueOn: string | null;
  } | null;
  /** M10 Teil C: ehemalig seit (YYYY-MM-DD) und Leihen (laufend und künftig). */
  formerSince: string | null;
  clubTransfers: { id: string; direction: "in" | "out"; otherClub: string; transferredOn: string; note: string | null }[];
  loans: { id: string; direction: "in" | "out"; otherClub: string; startsOn: string; endsOn: string; note: string | null }[];
  canManage: boolean;
  /** M10: sportliche Angaben; Größe/Gewicht nur bei eingeschaltetem Vereinsschalter (sonst null). */
  sport: { position: PlayerPosition | null; shoots: Shoots | null; heightCm: number | null; weightKg: number | null; heightOn: string | null; weightOn: string | null; numbers: { teamId: string; teamName: string; number: number | null }[] };
  edit: { sport: boolean; selfFields: SelfEditField[]; bodyMetrics: boolean };
  canEditAvailability: boolean;
}

/** Teams, deren Kader jemand sehen darf (Trainerstab, Admin, Kader); archivierte Teams bleiben draußen. */
export const kaderTeams = (me: Me | null) => me?.teams.filter((t) => t.canViewNames && !t.archived) ?? [];

/** M13: Teams, für die es unter „Training“ etwas gibt: Training planen oder Anwesenheit/Bericht sehen. */
export const trainingTeams = (me: Me | null) => me?.teams.filter((t) => !t.archived && (t.canPlanTraining || t.canViewAttendance)) ?? [];

/** „8 von 10 (80 %)“; ohne vergangene Termine „noch keine Termine“. */
export function participationText(p: { yes: number; total: number } | null) {
  if (!p) return "";
  if (p.total === 0) return tx()("kader.keineVergangenenTermine");
  return tx()("kader.beteiligungQuote", { yes: p.yes, total: p.total, pct: Math.round((p.yes / p.total) * 100) }); // geschütztes Leerzeichen: „(0“ und „%)“ nicht trennen
}

/** Ausfall zählt nur, solange das Datum nicht vorbei ist (Datum ohne Uhrzeit, YYYY-MM-DD). */
export const stillUnavailable = (until: string | null, today: string) => !!until && until >= today;

/** Heutiges Datum (YYYY-MM-DD) in der Zeitzone des Vereins. */
export function todayIn(tz: string, at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Tag (YYYY-MM-DD) eines Zeitpunkts in der Vereinszeitzone. */
export const dayKey = (iso: string, tz: string) => todayIn(tz, new Date(iso));

function dayFormat(d: string, o: Intl.DateTimeFormatOptions) {
  const at = new Date(`${d}T12:00:00Z`);
  // Vertipptes Jahr mit fünf Stellen: unverändert zeigen statt abzustürzen, die Meldung dazu kommt vom Server.
  if (Number.isNaN(at.getTime())) return d;
  return new Intl.DateTimeFormat(appLocale(), { timeZone: "UTC", day: "2-digit", month: "2-digit", ...o }).format(at);
}

/** Datum ohne Wochentag in der Sprache der Seite, z. B. „12.01.2027“ (Englisch „12/01/2027“), aus YYYY-MM-DD; ohne Datum leer. */
export const numericDay = (d: string) => (d ? dayFormat(d, { year: "numeric" }) : "");

/** Kurzes Datum „24.12.“ (Englisch „24/12“), mit Jahr nur, wenn es nicht das laufende ist. */
export const shortDay = (d: string, today: string) => (d.slice(0, 4) === today.slice(0, 4) ? dayFormat(d, {}) : numericDay(d));

/** Monat als „YYYY-MM“ verschieben. */
export function shiftMonth(m: string, by: number) {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Beginn und Ende (exklusiv) eines Monats in der Vereinszeitzone, als UTC-Zeitpunkte für GET /events. */
export function monthRange(m: string, tz: string) {
  return { from: localToUtc(`${m}-01T00:00`, tz), to: localToUtc(`${shiftMonth(m, 1)}-01T00:00`, tz) };
}

/** Alle Tage des Monatsrasters (Montag bis Sonntag, inkl. Tage der Nachbarmonate), als YYYY-MM-DD. */
export function monthGrid(m: string) {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Montag = 0
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  return Array.from({ length: cells }, (_, i) => new Date(Date.UTC(y, mo - 1, 1 - lead + i)).toISOString().slice(0, 10));
}

export const monthLabel = (m: string) =>
  new Intl.DateTimeFormat(appLocale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T12:00:00Z`));

/** Suchparameter lesen und schreiben, ohne die Seite neu zu laden (Filter bleiben im Link teilbar). */
export const getParam = (k: string) => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(k));
export function setParams(p: Record<string, string | null>) {
  const u = new URL(window.location.href);
  for (const [k, v] of Object.entries(p)) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
  window.history.replaceState(null, "", u);
}

/**
 * Vereinfachung 21.12. (Teil B): wie viele Kalenderwochen (Montag bis Sonntag) ein Tag nach der Woche von `today` liegt.
 * 0 = diese Woche, 1 = nächste Woche; beide Werte als YYYY-MM-DD in der Vereinszeitzone.
 */
export function weekOffset(day: string, today: string): number {
  const monday = (d: string) => {
    const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    return t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000;
  };
  return Math.round((monday(day) - monday(today)) / (7 * 86_400_000));
}

/** Montag (YYYY-MM-DD) der Woche eines Tags. */
export function mondayOf(day: string): string {
  const t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Vereinfachung 21.12. (U3): nächster Tag (YYYY-MM-DD) mit ISO-Wochentag `weekday` (1 = Montag) ab `today`. Heute zählt nur,
 * wenn die Uhrzeit `start` (HH:MM) noch nicht vorbei ist (`now` als HH:MM).
 */
export function nextWeekday(today: string, now: string, weekday: number, start: string) {
  const d = new Date(`${today}T12:00:00Z`);
  const iso = ((d.getUTCDay() + 6) % 7) + 1;
  let add = (weekday - iso + 7) % 7;
  if (add === 0 && start <= now) add = 7;
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}

/**
 * Nächster Tag, an dem ein Eiszeit-Block wirklich gilt; `null`, wenn vor `validTo` keiner mehr kommt. Eiszeiten der nächsten
 * Saison stehen oft schon im Plan: Sie schlagen ihren ersten Tag vor, nicht die kommende Woche.
 */
export function nextSlotDay(x: { weekday: number; startsAt: string; validFrom: string; validTo: string | null }, today: string, now: string): string | null {
  const day = x.validFrom > today ? nextWeekday(x.validFrom, "", x.weekday, x.startsAt) : nextWeekday(today, now, x.weekday, x.startsAt);
  return x.validTo && day > x.validTo ? null : day;
}

/** Lokaler Zeitpunkt „YYYY-MM-DDTHH:MM“ plus Minuten, wieder als lokaler Zeitpunkt (ohne Zeitzone, wie `datetime-local`). */
export function plusMinutes(local: string, minutes: number) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return "";
  const d = new Date(`${local}:00Z`);
  return new Date(d.getTime() + minutes * 60_000).toISOString().slice(0, 16);
}

/**
 * Beginn und Ende eines Termins im Formular (QA 22.12., ISSUE-001): Das Ende wandert mit dem Beginn mit, die Dauer bleibt.
 * Vorher blieb es nach „Eiszeit übernehmen“ und beim Verschieben eines Termins auf dem alten Tag stehen.
 * `minutes` = bekannte Dauer; `null`, solange das Ende nicht nach dem Beginn liegt (z. B. Ende zuerst eingetragen).
 * `fixedEnd` = zuerst eingetragenes Ende (anderer Tag als der Beginn oder davor): Kommt der Beginn auf diesen Tag, gilt es
 * wieder. Sonst machte „erst Ende, dann Beginn verschieben“ aus 75 Minuten eine Woche (/review PR #201).
 */
export interface Span { start: string; end: string; minutes: number | null; fixedEnd?: string }
function minutesBetween(start: string, end: string): number | null {
  if (!start || !end) return null;
  const m = (Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`)) / 60_000;
  return m > 0 ? m : null;
}
const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10);
export const spanOf = (start: string, end: string): Span => ({ start, end, minutes: minutesBetween(start, end) });
export const withEnd = (x: Span, end: string): Span => {
  const next = spanOf(x.start, end);
  return end && (next.minutes === null || !sameDay(x.start, end)) ? { ...next, fixedEnd: end } : next;
};
/** Halb getippte Daten (leerer Beginn) lassen Ende und Dauer stehen; Zwischenstände beim Tippen ändern `fixedEnd` nicht. */
export const withStart = (x: Span, start: string): Span => {
  if (x.fixedEnd && start < x.fixedEnd && sameDay(start, x.fixedEnd)) return { ...spanOf(start, x.fixedEnd), fixedEnd: x.fixedEnd };
  return x.minutes === null ? { ...x, start } : { ...x, start, end: plusMinutes(start, x.minutes) || x.end };
};

/** Spiel für „Live erfassen“ auf „Heute“: das laufende, sonst das nächste offene. Beim Turnier stehen Spiele ohne Anwurfzeit vorn. */
export function gameToRecord<G extends { status: string }>(games: readonly G[]): G | undefined {
  return games.find((g) => g.status === "live") ?? games.find((g) => g.status === "scheduled");
}
