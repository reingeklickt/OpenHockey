import { createHash } from "node:crypto";
import * as webpush from "web-push";
import { formatLocal, intlLocale, translateServerText, type Locale } from "@openhockey/shared";
import { pushEnabled, type Config } from "./config";

/** Standard-Push-Dienste der Browser. Erweiterbar über PUSH_ENDPOINT_ALLOWLIST. Eintrag mit `*.` = beliebige Unterdomäne. */
const DEFAULT_HOSTS = [
  "fcm.googleapis.com", "*.push.services.mozilla.com", "*.push.apple.com", "*.notify.windows.com",
];

const hostMatches = (host: string, pattern: string) =>
  pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1 : host === pattern;

const isLoopback = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";

/**
 * Schutz vor SSRF: Der Server ruft die vom Client gelieferte Adresse auf. Erlaubt sind nur https, kein Login in der URL,
 * Standardport und Hosts bekannter Push-Dienste. Der Host kommt aus der geparsten URL, nicht aus einem Textvergleich.
 * Loopback nur bei NODE_ENV=test (Pseudo-Push-Dienst in Tests).
 */
export function isAllowedPushEndpoint(raw: string, cfg: Pick<Config, "NODE_ENV" | "PUSH_ENDPOINT_ALLOWLIST">): boolean {
  if (raw.length > 2048) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (cfg.NODE_ENV === "test" && isLoopback(host)) return true;
  if (u.port && u.port !== "443") return false;
  const extra = (cfg.PUSH_ENDPOINT_ALLOWLIST ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return [...DEFAULT_HOSTS, ...extra].some((p) => hostMatches(host, p));
}

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface PushOptions { ttl: number; topic?: string; urgency: "normal" }
/** `status` 0 = Netzfehler oder Zeitüberschreitung. */
export type SendPush = (to: PushTarget, body: string, opts: PushOptions) => Promise<{ status: number }>;

export const PUSH_TIMEOUT_MS = 5_000;

/** Adapter für `web-push`. Ohne Schlüssel: Push ist aus, der Sender wird nie aufgerufen. */
export function createPushSender(cfg: Config): SendPush {
  if (!pushEnabled(cfg)) return async () => { throw new Error("Push ist nicht konfiguriert"); };
  const vapid = { subject: cfg.VAPID_SUBJECT!, publicKey: cfg.VAPID_PUBLIC_KEY!, privateKey: cfg.VAPID_PRIVATE_KEY! };
  return async (to, body, opts) => {
    try {
      const r = await webpush.sendNotification(
        { endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, body,
        { vapidDetails: vapid, TTL: opts.ttl, topic: opts.topic, urgency: opts.urgency, timeout: PUSH_TIMEOUT_MS, ...(testAgent ? { agent: testAgent } : {}) },
      );
      return { status: r.statusCode };
    } catch (e: any) {
      return { status: typeof e?.statusCode === "number" ? e.statusCode : 0 };
    }
  };
}

/** Nur für den Integrationstest (selbstsigniertes Zertifikat des Pseudo-Push-Dienstes). */
let testAgent: import("node:https").Agent | undefined;
export function setPushTestAgent(a: import("node:https").Agent | undefined) { testAgent = a; }

/** Topic (RFC 8030): höchstens 32 Zeichen Base64url. Gekürzter Hash der Termin-ID, damit ein Update eine ältere Meldung ersetzt. */
export function pushTopic(eventId: string): string {
  return createHash("sha256").update(eventId).digest("base64url").slice(0, 32);
}

const TYPE_DE = { training: "Training", game: "Spiel", tournament: "Turnier" } as const;
const TYPE_EN: Record<keyof typeof TYPE_DE, string> = { training: "Practice", game: "Game", tournament: "Tournament" };

/** v0.9.0 Teil C: Push-Texte je Sprache (Konto-Sprache des Empfängers). */
const PT = {
  de: {
    event: "Termin", yourClub: "dein Verein", newAnn: "Neue Mitteilung", annBody: (to: string) => `An ${to}, Details in der App`,
    pollSoon: "Abstimmung endet bald", pollBody: (to: string) => `An ${to}, du hast noch nicht abgestimmt`,
    survey: "Neuer Fragebogen", surveySoon: "Fragebogen noch offen", surveyBody: (team: string, at: string) => `An ${team}, offen bis ${at}`,
    videoReview: "Videos prüfen", videoReviewBody: (team: string, at: string) => `${team}, bis ${at}`,
    newEvents: "Neue Termine", newEventsBody: (n: number, team: string, at: string) => `${n} neue Termine ${team}, ab ${at}`,
    newEvent: "Neuer Termin", changed: "Termin geändert", changedMany: "Termine geändert", changedManyBody: (n: number, team: string) => `${n} Termine ${team}, Details in der App`, transfer: "Teamwechsel", transferBody: "Teamwechsel, Details in der App",
    squad: "Kader geändert", squadBody: "Kader geändert, Details in der App", cancelled: "Termin abgesagt", free: "du bist frei",
    reminder_rsvp: "Zusage fehlt", reminder_helper: "Dein Dienst", reminder_open: "Offene Dienste", helper_removed: "Aus Dienst ausgetragen",
    helper_task_deleted: "Dienst gestrichen", helper_reopened: "Dienst wieder offen", helper_taken: "Dienst übernommen", helper_takeover: "Dein Dienst",
    carpool_deleted: "Fahrgemeinschaft gestrichen", carpool_rider_removed: "Mitfahrt entfällt",
  },
  en: {
    event: "Event", yourClub: "your club", newAnn: "New announcement", annBody: (to: string) => `To ${to}, details in the app`,
    pollSoon: "Poll closes soon", pollBody: (to: string) => `To ${to}, you have not voted yet`,
    survey: "New survey", surveySoon: "Survey still open", surveyBody: (team: string, at: string) => `For ${team}, open until ${at}`,
    videoReview: "Review videos", videoReviewBody: (team: string, at: string) => `${team}, by ${at}`,
    newEvents: "New events", newEventsBody: (n: number, team: string, at: string) => `${n} new events ${team}, from ${at}`,
    newEvent: "New event", changed: "Event changed", changedMany: "Events changed", changedManyBody: (n: number, team: string) => `${n} events ${team}, details in the app`, transfer: "Team change", transferBody: "Team change, details in the app",
    squad: "Squad changed", squadBody: "Squad changed, details in the app", cancelled: "Event cancelled", free: "you are free",
    reminder_rsvp: "Reply missing", reminder_helper: "Your duty", reminder_open: "Open duties", helper_removed: "Removed from duty",
    helper_task_deleted: "Duty removed", helper_reopened: "Duty open again", helper_taken: "Duty taken over", helper_takeover: "Your duty",
    carpool_deleted: "Carpool removed", carpool_rider_removed: "Ride cancelled",
  },
} satisfies Record<Locale, unknown>;
interface PushPayload {
  eventId?: string; teamName: string; type: keyof typeof TYPE_DE; startsAt: string; location: string; timezone: string; count?: number; toTeamName?: string;
  /** M12: Mitteilung. Push nennt nur das Ziel (z. B. „U11“), nie Titel oder Text: der Absender kann dort Namen schreiben. */
  announcementId?: string; targetLabel?: string;
  /** v0.9.0 Teil D: Durchgang eines Fragebogens. Push nennt nur Team und Schluss, nie den Titel. */
  surveyRoundId?: string; closesAt?: string | null;
  /** #49: Videos eines Teams prüfen. Push nennt Team und Frist, nie das Kind. */
  teamId?: string;
  /** Die Person sieht den Termin nicht mehr (nicht nominiert, andere Teilgruppe). */
  withoutAccess?: boolean;
}
export interface PushMessage { title: string; body: string; url: string; ttl: number; topic?: string }

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Klick-Ziel in Push und Mail: die Terminseite, außer bei Teamwechseln (der Termin gehört zum alten Team). */
export function eventPath(kind: string, eventId?: string): string | null {
  return eventId && kind !== "player_transferred" && kind !== "player_left" ? `/events/${encodeURIComponent(eventId)}` : null;
}

/** M12: Klick-Ziel in Push und Mail für jede Art: Mitteilung oder Termin (eine Stelle für beide Kanäle). */
export function noticePath(kind: string, p: { eventId?: string; announcementId?: string; surveyRoundId?: string; teamId?: string; withoutAccess?: boolean }): string | null {
  // Der Termin wäre für diese Person „nicht gefunden“: stattdessen zu den eigenen Terminen.
  if (p.withoutAccess) return "/me";
  if (kind === "video_review") return p.teamId ? `/video?team=${encodeURIComponent(p.teamId)}` : "/video";
  if (SURVEY_NOTICE_KINDS.has(kind)) return p.surveyRoundId ? `/umfragen/runde/${encodeURIComponent(p.surveyRoundId)}` : "/umfragen";
  if (ANNOUNCEMENT_KINDS.has(kind)) return p.announcementId ? `/mitteilungen/${encodeURIComponent(p.announcementId)}` : "/mitteilungen";
  return eventPath(kind, p.eventId);
}
export const ANNOUNCEMENT_KINDS: ReadonlySet<string> = new Set(["announcement", "poll_reminder"]);
export const SURVEY_NOTICE_KINDS: ReadonlySet<string> = new Set(["survey_open", "survey_reminder"]);
/** Arten, deren Link „In der App öffnen“ heißt (kein Termin). */
export const APP_LINK_KINDS: ReadonlySet<string> = new Set([...ANNOUNCEMENT_KINDS, ...SURVEY_NOTICE_KINDS, "video_review"]);

/**
 * Text für den Sperrbildschirm. Bewusst knapp: Art, Team, Zeit, Ort-Kurzform. Keine Kindernamen, keine Gesundheitsnähe
 * (strenger als die Mail). Das Klick-Ziel enthält den Verein, damit die App im richtigen Verein öffnet.
 */
export function buildPush(kind: string, p: PushPayload, clubId: string, locale: Locale = "de"): PushMessage {
  const T = PT[locale];
  const fmt = (iso: string) => formatLocal(new Date(iso), p.timezone, intlLocale(locale));
  const what = `${(locale === "en" ? TYPE_EN : TYPE_DE)[p.type] ?? T.event} ${p.teamName}`;
  const place = p.location ? `, ${short(p.location, 40)}` : "";
  const club = `club=${encodeURIComponent(clubId)}`;
  const path = noticePath(kind, p);
  const url = path ? `${path}${path.includes("?") ? "&" : "?"}${club}` : `/me?${club}`;
  if (ANNOUNCEMENT_KINDS.has(kind)) {
    // Eigenes Topic je Mitteilung: ersetzt keine Terminmeldung. Ohne Titel und Text (Sperrbildschirm).
    const at = p.announcementId ? pushTopic(`a:${p.announcementId}:${kind}`) : undefined;
    const to = p.targetLabel ? short(translateServerText(p.targetLabel, locale), 60) : T.yourClub;
    return kind === "announcement"
      ? { title: T.newAnn, body: T.annBody(to), url, ttl: 3 * 24 * 3600, topic: at }
      : { title: T.pollSoon, body: T.pollBody(to), url, ttl: 24 * 3600, topic: at };
  }
  if (SURVEY_NOTICE_KINDS.has(kind)) {
    const st = p.surveyRoundId ? pushTopic(`s:${p.surveyRoundId}`) : undefined;
    const body = T.surveyBody(p.teamName, p.closesAt ? fmt(p.closesAt) : "?");
    return kind === "survey_open" ? { title: T.survey, body, url, ttl: 12 * 3600, topic: st } : { title: T.surveySoon, body, url, ttl: 12 * 3600, topic: st };
  }
  if (kind === "video_review") return { title: T.videoReview, body: T.videoReviewBody(p.teamName, p.closesAt ? fmt(p.closesAt) : "?"), url, ttl: 3 * 24 * 3600, topic: p.teamId ? pushTopic(`v:${p.teamId}`) : undefined };
  const topic = p.eventId && kind !== "player_transferred" ? pushTopic(p.eventId) : undefined;
  switch (kind) {
    case "event_created":
      return p.count && p.count > 1
        ? { title: T.newEvents, body: `${T.newEventsBody(p.count, p.teamName, fmt(p.startsAt))}${place}`, url, ttl: 12 * 3600, topic }
        : { title: T.newEvent, body: `${what}: ${fmt(p.startsAt)}${place}`, url, ttl: 12 * 3600, topic };
    case "event_updated":
      if (p.count && p.count > 1) return { title: T.changedMany, body: T.changedManyBody(p.count, p.teamName), url, ttl: 12 * 3600, topic };
      return { title: T.changed, body: `${what}: ${fmt(p.startsAt)}${place}`, url, ttl: 12 * 3600, topic };
    case "player_transferred":
      return { title: T.transfer, body: T.transferBody, url, ttl: 12 * 3600 };
    case "player_left":
      // Sperrbildschirm: kein Kindername.
      return { title: T.squad, body: T.squadBody, url, ttl: 12 * 3600 };
  }
  // M5: Erinnerungen und Hinweise zu Diensten/Fahrten. Eigenes Topic je Art: ersetzt keine Terminänderung und umgekehrt.
  // Ohne Kinder- und Personennamen (Sperrbildschirm).
  const t = p.eventId ? pushTopic(`${p.eventId}:${kind}`) : undefined;
  const when = `${what}, ${fmt(p.startsAt)}`;
  const REMINDER_TTL = 6 * 3600; // nach dem Termin ist eine Erinnerung nutzlos
  switch (kind) {
    case "reminder_rsvp": return { title: T.reminder_rsvp, body: when, url, ttl: REMINDER_TTL, topic: t };
    case "reminder_helper": return { title: T.reminder_helper, body: `${when}${place}`, url, ttl: REMINDER_TTL, topic: t };
    case "reminder_open": return { title: T.reminder_open, body: when, url, ttl: REMINDER_TTL, topic: t };
    case "helper_removed": return { title: T.helper_removed, body: when, url, ttl: 12 * 3600, topic: t };
    case "helper_task_deleted": return { title: T.helper_task_deleted, body: when, url, ttl: 12 * 3600, topic: t };
    case "helper_reopened": return { title: T.helper_reopened, body: when, url, ttl: 12 * 3600, topic: t };
    case "helper_taken": return { title: T.helper_taken, body: `${when}, ${T.free}`, url, ttl: 12 * 3600, topic: t };
    case "helper_takeover": return { title: T.helper_takeover, body: `${when}${place}`, url, ttl: 12 * 3600, topic: t };
    case "carpool_deleted": return { title: T.carpool_deleted, body: when, url, ttl: 12 * 3600, topic: t };
    case "carpool_rider_removed": return { title: T.carpool_rider_removed, body: when, url, ttl: 12 * 3600, topic: t };
    default:
      return { title: T.cancelled, body: `${what}: ${fmt(p.startsAt)}`, url, ttl: 24 * 3600, topic };
  }
}
