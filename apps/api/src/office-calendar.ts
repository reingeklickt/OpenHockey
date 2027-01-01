import { createHash } from "node:crypto";
import { Logger } from "@nestjs/common";
import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { OFFICE_NAMES, toLocale, type OfficeProviderId } from "@openhockey/shared";
import { clubAdminIds, decryptSecret, encryptSecret, enqueueSystemMail, loadModules, schema as s, type Db, type Tx } from "@openhockey/db";
import { CloudAuthError, CloudUnavailableError } from "./adapters/errors";
import { CalendarGoneError, EntryRejectedError, type CalendarEntry } from "./adapters/office/calendar";
import type { OfficeProviders } from "./adapters/office/oidc";
import { calendarTitle, FEED_FUTURE_DAYS, FEED_PAST_DAYS } from "./calendar-feed";
import { pgCode } from "./http";
import { CALENDAR_HINT } from "./mail-texts";
import { officeClient } from "./office";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
/** Etwas unter dem Takt des Workers (5 Minuten), damit kein Lauf ausfällt, weil er ein paar Sekunden zu früh kommt. */
const SYNC_EVERY_MS = 4 * MINUTE;
const RETRY_MS = 15 * MINUTE;
/** So lange bleibt ein Kalender belegt, falls der Server mitten im Lauf endet. Vorher hört ein Lauf von selbst auf. */
const LEASE_MS = 10 * MINUTE, RUN_MS = 8 * MINUTE;
/** Ist der Anbieter so lange nicht erreichbar, erfahren es die Admins. Abgelehnter Zugang und gelöschter Kalender sofort. */
const NOTIFY_AFTER_MS = 3 * DAY;
/** Der erste Lauf kann tausende Termine haben: in Portionen, die nächsten zuerst. */
export const OFFICE_WRITES_PER_RUN = 200;
/** „Jetzt abgleichen“ antwortet nach so vielen; den Rest holt der Worker. */
export const OFFICE_WRITES_MANUAL = 20;
const BATCH = 20;

type Calendar = typeof s.officeCalendars.$inferSelect;
type Problem = "reauth" | "unavailable" | "gone";
interface Change { eventId: string; remoteId: string | null; known: boolean; /** Leer: entfernen. */ entry?: { value: CalendarEntry; hash: string } }

/** Der Kalender wurde während des Laufs getrennt oder neu verbunden. Dann zählt das Ergebnis nicht. */
class Superseded extends Error {}

/**
 * M26 Teil B: hält den Vereinskalender beim Anbieter aktuell. Nur in eine Richtung: Verglichen werden die Termine in OpenHockey mit dem, was
 * zuletzt geschrieben wurde, geschrieben werden nur Unterschiede. So geht auch nach einer Störung nichts verloren, egal wo ein Termin geändert
 * wurde. Hinaus gehen Art, Team, Zeit, Ort und Link, nie Personen oder Notizen; Termine nur für Teilgruppen oder Nominierte bleiben weg.
 */
export class OfficeCalendarSync {
  private readonly log = new Logger("Vereinskalender");
  private running = false;
  constructor(private readonly db: Db, private readonly providers: OfficeProviders, private readonly cfg: { APP_SECRET: string; WEB_URL: string }) {}

  async sweep(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let synced = 0;
    const began = Date.now();
    try {
      const c = s.officeCalendars;
      for (const { id } of await this.db.select({ id: c.id }).from(c).where(lte(c.nextSyncAt, now)).orderBy(c.nextSyncAt).limit(BATCH)) {
        // Die Kalender davor können Minuten gebraucht haben: Die Sperre zählt ab jetzt, nicht ab Beginn des Takts.
        try { if (await this.sync(id, { now: new Date(now.getTime() + Date.now() - began) })) synced++; }
        catch (e) { this.log.error(`Kalender ${id}: ${e instanceof Error ? e.name : "Fehler"}`); }
      }
      return synced;
    } finally { this.running = false; }
  }

  /** Gleicht einen Kalender ab. `false`: gerade belegt, noch nicht fällig oder Modul aus. `manual`: auch vor der Zeit, und immer mit Anfrage. */
  async sync(id: string, { now = new Date(), manual = false, max }: { now?: Date; manual?: boolean; max?: number } = {}): Promise<boolean> {
    const c = s.officeCalendars;
    const [cal] = await this.db.update(c).set({ lockedUntil: new Date(now.getTime() + LEASE_MS) })
      .where(and(eq(c.id, id), manual ? undefined : lte(c.nextSyncAt, now), or(isNull(c.lockedUntil), lte(c.lockedUntil, now)))).returning();
    if (!cal) return false;
    try { return await this.run(cal, now, manual, max ?? (manual ? OFFICE_WRITES_MANUAL : OFFICE_WRITES_PER_RUN)); }
    catch (e) { if (e instanceof Superseded) return false; throw e; }
    // Nur die eigene Sperre lösen, auch wenn inzwischen neu verbunden wurde.
    finally { await this.db.update(c).set({ lockedUntil: null }).where(and(eq(c.id, id), eq(c.lockedUntil, cal.lockedUntil!))); }
  }

  private async run(cal: Calendar, now: Date, manual: boolean, max: number): Promise<boolean> {
    const id = cal.id;
    const later = (ms: number) => new Date(now.getTime() + ms);
    if (!(await this.allowed(cal))) {
      await this.finish(cal, { nextSyncAt: later(SYNC_EVERY_MS) });
      return false;
    }
    const started = Date.now();
    let changes: Change[] = [], done = 0, problem: { kind: Problem; retryAfterMs: number | null } | null = null, asked = false;
    try {
      changes = await this.changes(cal, now);
      // Ohne Änderungen reicht einmal am Tag: Das hält den Zugang am Leben und zeigt, ob es den Kalender noch gibt.
      asked = manual || changes.length > 0 || !!cal.lastError || !cal.checkedAt || cal.checkedAt <= later(-DAY);
      if (asked) {
        const token = await this.access(cal);
        const api = this.providers[cal.provider as OfficeProviderId].calendar;
        if (!(await api.exists(token, cal.calendarId))) throw new CalendarGoneError("calendar_missing");
        for (const x of changes.slice(0, max)) {
          if (Date.now() - started > RUN_MS || !(await this.allowed(cal))) break; // Modul aus gilt sofort
          try { await this.write(cal, token, x); done++; }
          catch (e) {
            // Dieser eine Eintrag geht nicht: Die anderen sollen trotzdem ankommen, der nächste Lauf versucht ihn wieder.
            if (!(e instanceof EntryRejectedError)) throw e;
            this.log.warn(`Kalender ${id}, Termin ${x.eventId}: ${e.message}`);
          }
        }
      }
    } catch (e) {
      if (e instanceof Superseded) throw e;
      const known = e instanceof CalendarGoneError || e instanceof CloudAuthError || e instanceof CloudUnavailableError;
      // Auch Unerwartetes muss irgendwann bei den Admins ankommen. Bei unbekannten Fehlern nur die Art: Die Meldung könnte einen Zugang enthalten.
      const kind: Problem = e instanceof CalendarGoneError ? "gone" : e instanceof CloudAuthError ? "reauth" : "unavailable";
      this.log.warn(`Kalender ${id}: ${known ? e.message : e instanceof Error ? e.name : "Fehler"}`);
      problem = { kind, retryAfterMs: e instanceof CloudUnavailableError ? e.retryAfterMs : null };
    }
    const pending = changes.length - done;
    if (problem) await this.failed(cal, problem, pending, now);
    else await this.finish(cal, { pending, lastSyncAt: now, ...(asked ? { checkedAt: now } : {}), lastError: null, failingSince: null, notifiedAt: null, nextSyncAt: manual && pending ? now : later(SYNC_EVERY_MS) });
    return true;
  }

  /** Darf dieser Lauf noch schreiben? Nach einem neuen Verbinden oder Trennen gehört der Kalender nicht mehr ihm. */
  private async allowed(cal: Calendar): Promise<boolean> {
    const c = s.officeCalendars;
    if (!(await this.db.select({ id: c.id }).from(c).where(and(eq(c.id, cal.id), eq(c.refreshTokenEnc, cal.refreshTokenEnc)))).length) throw new Superseded();
    return (await loadModules(this.db, cal.clubId)).has("office_calendar");
  }

  /** Zugang für diesen Lauf. Ein neuer dauerhafter Zugang wird gespeichert, bevor irgendetwas anderes schiefgehen kann: Der alte gilt dann nicht mehr. */
  async access(cal: Calendar): Promise<string> {
    const a = s.officeAccounts, c = s.officeCalendars;
    const [account] = await this.db.select().from(a).where(and(eq(a.clubId, cal.clubId), eq(a.provider, cal.provider)));
    if (!account) throw new Superseded();
    let client, old: string;
    // Nicht mehr lesbar (anderes APP_SECRET): Da hilft nur neu eintragen und neu verbinden.
    try { client = officeClient(account, this.cfg.APP_SECRET); old = decryptSecret(cal.refreshTokenEnc, this.cfg.APP_SECRET); } catch { throw new CloudAuthError("unreadable"); }
    const { accessToken, refreshToken } = await this.providers[cal.provider as OfficeProviderId].refresh(client, old);
    if (refreshToken !== old) {
      const refreshTokenEnc = encryptSecret(refreshToken, this.cfg.APP_SECRET);
      const saved = await this.db.update(c).set({ refreshTokenEnc }).where(and(eq(c.id, cal.id), eq(c.refreshTokenEnc, cal.refreshTokenEnc))).returning({ id: c.id });
      if (!saved.length) throw new Superseded();
      cal.refreshTokenEnc = refreshTokenEnc;
    }
    return accessToken;
  }

  /** Unterschiede zwischen den Terminen und dem zuletzt Geschriebenen: erst was weg muss, dann der Rest, die nächsten Termine zuerst. */
  private async changes(cal: Calendar, now: Date): Promise<Change[]> {
    const e = s.events, m = s.officeCalendarEvents;
    const from = new Date(now.getTime() - FEED_PAST_DAYS * DAY), to = new Date(now.getTime() + FEED_FUTURE_DAYS * DAY);
    const forAll = and(eq(s.teams.clubId, cal.clubId), isNull(e.subgroupId), eq(e.nominatedOnly, false));
    const events = await this.db.select({ id: e.id, type: e.type, status: e.status, startsAt: e.startsAt, endsAt: e.endsAt, location: e.location, teamName: s.teams.name })
      .from(e).innerJoin(s.teams, eq(s.teams.id, e.teamId)).where(and(forAll, gte(e.startsAt, from), lte(e.startsAt, to)));
    const rows = new Map((await this.db.select().from(m).where(eq(m.calendarId, cal.id))).map((r) => [r.eventId, r]));
    const locale = toLocale(cal.locale);
    const distance = (x: { startsAt: Date }) => Math.abs(x.startsAt.getTime() - now.getTime());
    const puts: Change[] = [];
    for (const x of events.sort((a, b) => distance(a) - distance(b) || (a.id < b.id ? -1 : 1))) {
      const row = rows.get(x.id);
      rows.delete(x.id);
      const { title, url } = calendarTitle(x, cal.clubId, this.cfg.WEB_URL, locale);
      const value: CalendarEntry = { title, location: x.location, text: `${CALENDAR_HINT[locale]}: ${url}`, startsAt: x.startsAt, endsAt: x.endsAt };
      const hash = createHash("sha256").update(JSON.stringify(value)).digest("base64url");
      if (!row?.remoteId || row.contentHash !== hash) puts.push({ eventId: x.id, remoteId: row?.remoteId ?? null, known: !!row, entry: { value, hash } });
    }
    const left = [...rows.keys()];
    if (!left.length) return puts;
    // Nur älter geworden: Der Eintrag bleibt als Rückblick stehen, OpenHockey kümmert sich nicht mehr darum.
    const old = (await this.db.select({ id: e.id }).from(e).innerJoin(s.teams, eq(s.teams.id, e.teamId)).where(and(forAll, lte(e.startsAt, from), inArray(e.id, left)))).map((x) => x.id);
    if (old.length) await this.db.delete(m).where(and(eq(m.calendarId, cal.id), inArray(m.eventId, old)));
    const aged = new Set(old);
    return [...left.filter((id) => !aged.has(id)).map((id) => ({ eventId: id, remoteId: rows.get(id)!.remoteId, known: true })), ...puts];
  }

  private async write(cal: Calendar, token: string, x: Change): Promise<void> {
    const api = this.providers[cal.provider as OfficeProviderId].calendar;
    const m = s.officeCalendarEvents, here = and(eq(m.calendarId, cal.id), eq(m.eventId, x.eventId));
    if (!x.entry) {
      await api.remove(token, cal.calendarId, x.eventId, x.remoteId);
      await this.db.delete(m).where(here);
      return;
    }
    const { value, hash } = x.entry;
    // Erst merken, dann anlegen: Bricht es dazwischen ab, sucht der nächste Lauf den Eintrag, statt einen zweiten anzulegen.
    if (!x.known) {
      const mine = await this.db.insert(m).values({ calendarId: cal.id, eventId: x.eventId, contentHash: hash }).onConflictDoNothing().returning({ id: m.eventId })
        .catch((e: unknown) => { throw pgCode(e) === "23503" ? new Superseded() : e; });
      if (!mine.length) throw new Superseded(); // ein anderer Lauf legt ihn gerade an
    }
    const remoteId = x.known ? await api.put(token, cal.calendarId, x.eventId, x.remoteId, value) : await api.add(token, cal.calendarId, x.eventId, value);
    if (!(await this.db.update(m).set({ remoteId, contentHash: hash }).where(here).returning({ id: m.eventId })).length) throw new Superseded();
  }

  /** Hält das Ergebnis fest. Wurde inzwischen neu verbunden, gilt der neue Stand. */
  private async finish(cal: Calendar, set: Partial<typeof s.officeCalendars.$inferInsert>, q: Db | Tx = this.db) {
    const c = s.officeCalendars;
    return q.update(c).set(set).where(and(eq(c.id, cal.id), eq(c.refreshTokenEnc, cal.refreshTokenEnc))).returning({ id: c.id });
  }

  private async failed(cal: Calendar, p: { kind: Problem; retryAfterMs: number | null }, pending: number, now: Date) {
    const since = cal.failingSince ?? now;
    const wait = p.kind === "unavailable" ? Math.max(RETRY_MS, Math.min(p.retryAfterMs ?? 0, DAY)) : DAY;
    const notify = !cal.notifiedAt && (p.kind !== "unavailable" || now.getTime() - since.getTime() >= NOTIFY_AFTER_MS);
    await this.db.transaction(async (tx) => {
      const saved = await this.finish(cal, { pending, lastError: p.kind, failingSince: since, nextSyncAt: new Date(now.getTime() + wait), ...(notify ? { notifiedAt: now } : {}) }, tx);
      if (saved.length && notify) await enqueueSystemMail(tx, cal.clubId, await clubAdminIds(tx, cal.clubId), "office_calendar_failed", { provider: OFFICE_NAMES[cal.provider as OfficeProviderId], error: p.kind });
    });
  }
}
