import { z } from "zod";
import type { OfficeProviderId } from "@openhockey/shared";
import { readLimited, retryAfter } from "../connections/provider";
import { CloudAuthError, CloudUnavailableError } from "../errors";

/** Ein Termin, wie er beim Anbieter steht. Mehr geht nie hinaus: keine Personen, keine Notiz, keine Eingeladenen. */
export interface CalendarEntry { title: string; location: string; text: string; startsAt: Date; endsAt: Date }

/** Den Kalender gibt es beim Anbieter nicht mehr, oder das Konto hat keinen. */
export class CalendarGoneError extends Error {}
/** Der Anbieter nimmt genau diesen Eintrag nicht an; andere können trotzdem gelingen. */
export class EntryRejectedError extends Error {}

/**
 * M26 Teil B: eigener Kalender beim Anbieter, nur schreibend. `key`: Kennung des Termins in OpenHockey (UUID). `remoteId` leer heißt beim
 * Ändern und Löschen: Ein früheres Anlegen blieb ohne Antwort, der Eintrag könnte schon da sein.
 */
export interface OfficeCalendarApi {
  create(token: string, name: string, tz: string): Promise<string>;
  exists(token: string, calendarId: string): Promise<boolean>;
  /** Löscht den Kalender mit allen Einträgen. Fehlt er schon, ist das auch recht. */
  drop(token: string, calendarId: string): Promise<void>;
  add(token: string, calendarId: string, key: string, entry: CalendarEntry): Promise<string>;
  put(token: string, calendarId: string, key: string, remoteId: string | null, entry: CalendarEntry): Promise<string>;
  remove(token: string, calendarId: string, key: string, remoteId: string | null): Promise<void>;
}

const TIMEOUT_MS = 15_000;
const created = z.object({ id: z.string().min(1).max(1000) });
const found = z.object({ value: z.array(created) });
/** Google meldet auch eine erreichte Grenze als 403. */
const GOOGLE_LIMITS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded"]);
const googleError = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })) }) });

class NotFound extends Error {}
class Exists extends EntryRejectedError {}

/** Eine Anfrage an den Anbieter. Weiterleitungen und Antworten über 5 MB sind Störungen. Inhalte kommen nie in die Meldung. */
async function call(id: OfficeProviderId, token: string, method: string, url: string, body?: object): Promise<unknown> {
  let res: Response, text: string;
  try {
    res = await fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json", authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    text = await readLimited(res);
  } catch (e) {
    if (e instanceof CloudUnavailableError) throw new CloudUnavailableError(`${id} ${method}: too_large`);
    throw new CloudUnavailableError(`${id} ${method}: ${e instanceof Error ? e.name : "Fehler"}`);
  }
  const what = `${id} ${method}: ${res.status}`;
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { if (res.ok) throw new CloudUnavailableError(`${what} no_json`); }
  if (res.ok) return json;
  const wait = retryAfter(res.headers.get("retry-after"));
  if (res.status === 403) {
    const g = googleError.safeParse(json);
    if (g.success && g.data.error.errors.some((x) => GOOGLE_LIMITS.has(x.reason))) throw new CloudUnavailableError(what, wait);
  }
  if (res.status === 401 || res.status === 403) throw new CloudAuthError(what);
  if (res.status === 404 || res.status === 410) throw new NotFound(what);
  if (res.status === 409) throw new Exists(what);
  if (res.status === 429 || res.status >= 500 || res.status === 408) throw new CloudUnavailableError(what, wait);
  throw new EntryRejectedError(what);
}

function read<T extends z.ZodType>(id: OfficeProviderId, schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new CloudUnavailableError(`${id}: unerwartete Antwort`);
  return r.data;
}
/** Beim Anlegen kann nur der Kalender selbst fehlen. */
const inCalendar = <T>(p: Promise<T>): Promise<T> => p.catch((e: unknown) => { throw e instanceof NotFound ? new CalendarGoneError(e.message) : e; });
const orMissing = <T, D>(p: Promise<T>, missing: D): Promise<T | D> => p.catch((e: unknown) => { if (e instanceof NotFound) return missing; throw e; });

function google(base: string): OfficeCalendarApi {
  const http = (token: string, method: string, path: string, body?: object) => call("google", token, method, `${base}${path}`, body);
  const at = (cal: string) => `/calendars/${encodeURIComponent(cal)}`;
  /** Google lässt die Kennung selbst wählen: Die des Termins ohne Striche, damit nie zwei Einträge für einen Termin entstehen. */
  const own = (key: string) => key.replaceAll("-", "");
  const body = (e: CalendarEntry) => ({
    summary: e.title, location: e.location, description: e.text, start: { dateTime: e.startsAt.toISOString() }, end: { dateTime: e.endsAt.toISOString() },
    status: "confirmed", transparency: "transparent", reminders: { useDefault: false },
  });
  const update = (token: string, cal: string, key: string, e: CalendarEntry) => http(token, "PUT", `${at(cal)}/events/${own(key)}`, body(e));
  const self: OfficeCalendarApi = {
    create: async (token, name, tz) => read("google", created, await http(token, "POST", "/calendars", { summary: name, timeZone: tz })).id,
    exists: (token, cal) => orMissing(http(token, "GET", at(cal)).then(() => true), false),
    drop: async (token, cal) => { await orMissing(http(token, "DELETE", at(cal)), null); },
    async add(token, cal, key, e) {
      try { await inCalendar(http(token, "POST", `${at(cal)}/events`, { id: own(key), ...body(e) })); }
      // Gibt es schon, auch als gelöschter Eintrag: denselben wieder bestätigen.
      catch (err) { if (!(err instanceof Exists)) throw err; await inCalendar(update(token, cal, key, e)); }
      return own(key);
    },
    async put(token, cal, key, _remoteId, e) {
      return (await orMissing(update(token, cal, key, e).then(() => own(key)), null)) ?? self.add(token, cal, key, e);
    },
    remove: async (token, cal, key) => { await orMissing(http(token, "DELETE", `${at(cal)}/events/${own(key)}`), null); },
  };
  return self;
}

/** Eigene, unsichtbare Angabe am Eintrag: Daran erkennt OpenHockey ihn wieder, wenn die Antwort auf das Anlegen ausblieb. */
const MS_KEY = "String {5b1a0a0e-6c0f-4d0e-9a53-2f1f6f0c7d26} Name OpenHockeyEvent";

function microsoft(base: string): OfficeCalendarApi {
  const http = (token: string, method: string, path: string, body?: object) => call("microsoft", token, method, `${base}/me${path}`, body);
  const at = (cal: string) => `/calendars/${encodeURIComponent(cal)}`;
  const time = (d: Date) => ({ dateTime: d.toISOString().slice(0, 19), timeZone: "UTC" });
  const body = (e: CalendarEntry) => ({
    subject: e.title, location: { displayName: e.location }, body: { contentType: "text", content: e.text }, start: time(e.startsAt), end: time(e.endsAt),
    showAs: "free", isReminderOn: false,
  });
  async function find(token: string, cal: string, key: string): Promise<string | null> {
    const q = new URLSearchParams({ $filter: `singleValueExtendedProperties/Any(ep: ep/id eq '${MS_KEY}' and ep/value eq '${key}')`, $select: "id", $top: "1" });
    return read("microsoft", found, await inCalendar(http(token, "GET", `${at(cal)}/events?${q}`))).value[0]?.id ?? null;
  }
  const self: OfficeCalendarApi = {
    async create(token, name) {
      // Kalender mit gleichem Namen lehnt Microsoft ab, etwa einen früheren, dessen Termine stehen bleiben sollten.
      for (let n = 1; ; n++) {
        try { return read("microsoft", created, await inCalendar(http(token, "POST", "/calendars", { name: n === 1 ? name : `${name} (${n})` }))).id; }
        catch (e) { if (!(e instanceof Exists)) throw e; if (n === 9) throw new EntryRejectedError(e.message); }
      }
    },
    exists: (token, cal) => orMissing(http(token, "GET", `${at(cal)}?$select=id`).then(() => true), false),
    drop: async (token, cal) => { await orMissing(http(token, "DELETE", at(cal)), null); },
    add: async (token, cal, key, e) => read("microsoft", created, await inCalendar(http(token, "POST", `${at(cal)}/events`, { ...body(e), singleValueExtendedProperties: [{ id: MS_KEY, value: key }] }))).id,
    async put(token, cal, key, remoteId, e) {
      const known = remoteId ?? (await find(token, cal, key));
      const done = known && (await orMissing(http(token, "PATCH", `/events/${encodeURIComponent(known)}`, body(e)).then(() => known), null));
      return done || self.add(token, cal, key, e);
    },
    async remove(token, cal, key, remoteId) {
      const known = remoteId ?? (await find(token, cal, key));
      if (known) await orMissing(http(token, "DELETE", `/events/${encodeURIComponent(known)}`), null);
    },
  };
  return self;
}

/** Adressen fest im Code. `base`: Nachbau für Tests (`OFFICE_TEST_URL`). */
export const officeCalendarApi = (id: OfficeProviderId, base?: string): OfficeCalendarApi =>
  id === "google" ? google(base ? `${base}/api/google` : "https://www.googleapis.com/calendar/v3") : microsoft(base ? `${base}/api/microsoft` : "https://graph.microsoft.com/v1.0");
