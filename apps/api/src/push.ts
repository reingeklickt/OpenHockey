import { createHash } from "node:crypto";
import * as webpush from "web-push";
import { formatLocal } from "@openhockey/shared";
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
interface PushPayload {
  eventId?: string; teamName: string; type: keyof typeof TYPE_DE; startsAt: string; location: string; timezone: string; count?: number; toTeamName?: string;
  /** M12: Mitteilung. Push nennt nur das Ziel (z. B. „U11“), nie Titel oder Text: der Absender kann dort Namen schreiben. */
  announcementId?: string; targetLabel?: string;
}
export interface PushMessage { title: string; body: string; url: string; ttl: number; topic?: string }

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Klick-Ziel in Push und Mail: die Terminseite, außer bei Teamwechseln (der Termin gehört zum alten Team). */
export function eventPath(kind: string, eventId?: string): string | null {
  return eventId && kind !== "player_transferred" && kind !== "player_left" ? `/events/${encodeURIComponent(eventId)}` : null;
}

/** M12: Klick-Ziel in Push und Mail für jede Art: Mitteilung oder Termin (eine Stelle für beide Kanäle). */
export function noticePath(kind: string, p: { eventId?: string; announcementId?: string }): string | null {
  if (ANNOUNCEMENT_KINDS.has(kind)) return p.announcementId ? `/mitteilungen/${encodeURIComponent(p.announcementId)}` : "/mitteilungen";
  return eventPath(kind, p.eventId);
}
export const ANNOUNCEMENT_KINDS: ReadonlySet<string> = new Set(["announcement", "poll_reminder"]);

/**
 * Text für den Sperrbildschirm. Bewusst knapp: Art, Team, Zeit, Ort-Kurzform. Keine Kindernamen, keine Gesundheitsnähe
 * (strenger als die Mail). Das Klick-Ziel enthält den Verein, damit die App im richtigen Verein öffnet.
 */
export function buildPush(kind: string, p: PushPayload, clubId: string): PushMessage {
  const fmt = (iso: string) => formatLocal(new Date(iso), p.timezone);
  const what = `${TYPE_DE[p.type] ?? "Termin"} ${p.teamName}`;
  const place = p.location ? `, ${short(p.location, 40)}` : "";
  const club = `club=${encodeURIComponent(clubId)}`;
  const path = noticePath(kind, p);
  const url = path ? `${path}?${club}` : `/me?${club}`;
  if (ANNOUNCEMENT_KINDS.has(kind)) {
    // Eigenes Topic je Mitteilung: ersetzt keine Terminmeldung. Ohne Titel und Text (Sperrbildschirm).
    const at = p.announcementId ? pushTopic(`a:${p.announcementId}:${kind}`) : undefined;
    const to = p.targetLabel ? short(p.targetLabel, 60) : "dein Verein";
    return kind === "announcement"
      ? { title: "Neue Mitteilung", body: `An ${to}, Details in der App`, url, ttl: 3 * 24 * 3600, topic: at }
      : { title: "Abstimmung endet bald", body: `An ${to}, du hast noch nicht abgestimmt`, url, ttl: 24 * 3600, topic: at };
  }
  const topic = p.eventId && kind !== "player_transferred" ? pushTopic(p.eventId) : undefined;
  switch (kind) {
    case "event_created":
      return p.count && p.count > 1
        ? { title: "Neue Termine", body: `${p.count} neue Termine ${p.teamName}, ab ${fmt(p.startsAt)}${place}`, url, ttl: 12 * 3600, topic }
        : { title: "Neuer Termin", body: `${what}: ${fmt(p.startsAt)}${place}`, url, ttl: 12 * 3600, topic };
    case "event_updated":
      return { title: "Termin geändert", body: `${what}: ${fmt(p.startsAt)}${place}`, url, ttl: 12 * 3600, topic };
    case "player_transferred":
      return { title: "Teamwechsel", body: "Teamwechsel, Details in der App", url, ttl: 12 * 3600 };
    case "player_left":
      // Sperrbildschirm: kein Kindername.
      return { title: "Kader geändert", body: "Kader geändert, Details in der App", url, ttl: 12 * 3600 };
  }
  // M5: Erinnerungen und Hinweise zu Diensten/Fahrten. Eigenes Topic je Art: ersetzt keine Terminänderung und umgekehrt.
  // Ohne Kinder- und Personennamen (Sperrbildschirm).
  const t = p.eventId ? pushTopic(`${p.eventId}:${kind}`) : undefined;
  const when = `${what}, ${fmt(p.startsAt)}`;
  const REMINDER_TTL = 6 * 3600; // nach dem Termin ist eine Erinnerung nutzlos
  switch (kind) {
    case "reminder_rsvp": return { title: "Zusage fehlt", body: when, url, ttl: REMINDER_TTL, topic: t };
    case "reminder_helper": return { title: "Dein Dienst", body: `${when}${place}`, url, ttl: REMINDER_TTL, topic: t };
    case "reminder_open": return { title: "Offene Dienste", body: when, url, ttl: REMINDER_TTL, topic: t };
    case "helper_removed": return { title: "Aus Dienst ausgetragen", body: when, url, ttl: 12 * 3600, topic: t };
    case "helper_task_deleted": return { title: "Dienst gestrichen", body: when, url, ttl: 12 * 3600, topic: t };
    case "helper_reopened": return { title: "Dienst wieder offen", body: when, url, ttl: 12 * 3600, topic: t };
    case "helper_taken": return { title: "Dienst übernommen", body: `${when}, du bist frei`, url, ttl: 12 * 3600, topic: t };
    case "helper_takeover": return { title: "Dein Dienst", body: `${when}${place}`, url, ttl: 12 * 3600, topic: t };
    case "carpool_deleted": return { title: "Fahrgemeinschaft gestrichen", body: when, url, ttl: 12 * 3600, topic: t };
    case "carpool_rider_removed": return { title: "Mitfahrt entfällt", body: when, url, ttl: 12 * 3600, topic: t };
    default:
      return { title: "Termin abgesagt", body: `${what}: ${fmt(p.startsAt)}`, url, ttl: 24 * 3600, topic };
  }
}
