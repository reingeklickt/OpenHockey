import ical, { ICalEventStatus } from "ical-generator";
import { and, isNull, lt, or } from "drizzle-orm";
import { schema as s, type Db } from "@openhockey/db";
import { toLocale, type Locale } from "@openhockey/shared";
import { TYPE_L } from "./mail-texts";
import { eventPath } from "./push";

/** Zeitfenster und Obergrenze des Kalender-Abos (M6-Plan Abschnitt 1). */
export const FEED_PAST_DAYS = 30;
export const FEED_FUTURE_DAYS = 365;
export const FEED_LIMIT = 1000;
/** Abo ohne Abruf so lange: wird beim Aufräumen gelöscht. */
export const FEED_IDLE_DAYS = 180;

/** Löscht Abos, die seit FEED_IDLE_DAYS nicht abgerufen wurden (nie abgerufene zählen ab dem Anlegen). */
export async function purgeIdleFeeds(db: Db, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - FEED_IDLE_DAYS * 24 * 3600_000);
  const gone = await db.delete(s.calendarFeeds).where(or(
    lt(s.calendarFeeds.lastFetchedAt, before),
    and(isNull(s.calendarFeeds.lastFetchedAt), lt(s.calendarFeeds.createdAt, before)),
  )).returning({ id: s.calendarFeeds.id });
  return gone.length;
}

export interface FeedEvent {
  id: string;
  type: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  location: string;
  note: string | null;
  updatedAt: Date;
  teamName: string;
}

/** Titel und Link eines Termins, gleich im persönlichen Abo und im Vereinskalender beim Anbieter (M26). Nie mit Personendaten. */
export function calendarTitle(e: Pick<FeedEvent, "id" | "type" | "status" | "teamName">, clubId: string, webUrl: string, locale: Locale): { title: string; url: string } {
  const en = toLocale(locale) === "en";
  const label = `${TYPE_L[en ? "en" : "de"][e.type as keyof (typeof TYPE_L)["de"]] ?? e.type} ${e.teamName}`;
  return {
    title: e.status === "cancelled" ? `${en ? "Cancelled" : "Abgesagt"}: ${label}` : label,
    // Gleicher Link wie in Mail und Push (Terminseite im richtigen Verein).
    url: `${webUrl.replace(/\/+$/, "")}${eventPath("calendar", e.id)}?club=${encodeURIComponent(clubId)}`,
  };
}

/**
 * Baut die iCal-Datei. Bewusst ohne Personendaten: keine Kindernamen, keine Zusagen, keine Helfer oder Fahrer.
 * Zeiten in UTC (`...Z`): Serien sind einzelne Termine ohne RRULE, die Kalender-App rechnet in die eigene Zeit um.
 */
/** `locale`: Sprache im Konto der Person, der das Abo gehört (v0.9.0 Teil C). */
export function buildFeed(events: FeedEvent[], club: { id: string; name: string }, webUrl: string, locale: Locale = "de"): string {
  const en = toLocale(locale) === "en";
  const cal = ical({
    name: `OpenHockey – ${club.name}`,
    prodId: { company: "OpenHockey", product: en ? "Calendar feed" : "Kalender-Abo", language: en ? "EN" : "DE" },
    ttl: 3600, // X-PUBLISHED-TTL/REFRESH-INTERVAL: Apple und Outlook beachten es, Google hat einen eigenen Takt.
  });
  for (const e of events) {
    const { title, url } = calendarTitle(e, club.id, webUrl, locale);
    cal.createEvent({
      id: `${e.id}@openhockey`,
      start: e.startsAt,
      end: e.endsAt,
      stamp: e.updatedAt,
      lastModified: e.updatedAt,
      summary: title,
      location: e.location,
      description: [e.note, `${en ? "Event" : "Zum Termin"}: ${url}`].filter(Boolean).join("\n\n"),
      url,
      status: e.status === "cancelled" ? ICalEventStatus.CANCELLED : ICalEventStatus.CONFIRMED,
    });
  }
  return cal.toString();
}
