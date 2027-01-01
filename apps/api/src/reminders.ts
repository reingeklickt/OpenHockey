import { Logger } from "@nestjs/common";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { ageLimitDate, isSendableNow, localDate, reminderDueAt, REMINDER_SEND_WINDOW, utcToLocal } from "@openhockey/shared";
import { enqueueSystemMail, enqueueUserNotices, eventRecipients, groupMemberIds, loadModules, schema as s, staffOrAdminIds, type Db, type ReminderKind, type Tx } from "@openhockey/db";
import { careerReminderCandidates, remindIfDue } from "./career-reminder";

/** Takt des Planers. Genauigkeit von Minuten genügt; "genau einmal" sichert die Datenbank, nicht der Takt. */
export const REMINDER_SWEEP_MS = 5 * 60_000;
/** Höchstens so viele Termine je Art und Lauf, sortiert nach Beginn. Der Rest folgt im nächsten Lauf. */
export const REMINDER_BATCH = 200;
/** "Zusage fehlt" entfällt, wenn der Termin weniger als so lange vor der Fälligkeit angelegt wurde (die `event_created`-Mail ist frisch). */
export const FRESH_EVENT_MS = 12 * 3600_000;
/** Wesentliche Verschiebung (D4): anderer Kalendertag in Vereinszeit oder mindestens so viele Sekunden Unterschied. */
export const SIGNIFICANT_SHIFT_S = 2 * 3600;
/** "Offene Dienste": so lange nach dem Anlegen des jüngsten Dienstes wird noch nicht entschieden. */
export const OPEN_GRACE_MS = 6 * 3600_000;
/** M7: So viele Tage vor dem Stichtag der Altersgrenze geht der Hinweis an die Eltern. */
export const AGE_NOTICE_DAYS = 30;

/** Rollt die Entscheidung zurück: nichts offen, die Art bleibt für einen späteren Lauf frei. */
class NothingOpen extends Error {}

const DEFAULT_HOURS: Record<ReminderKind, number> = { reminder_rsvp: 48, reminder_helper: 24, reminder_open: 72 };
const HOURS_COLUMN = {
  reminder_rsvp: s.clubSettings.reminderRsvpHours,
  reminder_helper: s.clubSettings.reminderHelperHours,
  reminder_open: s.clubSettings.reminderOpenHours,
} as const;

interface Candidate {
  id: string; teamId: string; subgroupId: string | null; clubId: string; teamName: string; type: "training" | "game" | "tournament"; startsAt: Date; location: string;
  createdAt: Date; timezone: string; hours: number;
}

/** "Wesentlich verschoben" gegenüber der Startzeit der letzten Erinnerung, in SQL, damit es unter derselben Zeilensperre gilt. */
const significant = (oldStarts: any, newStarts: any, tz: any) => sql`(abs(extract(epoch from (${newStarts} - ${oldStarts}))) >= ${SIGNIFICANT_SHIFT_S}
  or (${newStarts} at time zone ${tz})::date <> (${oldStarts} at time zone ${tz})::date)`;

/**
 * Planer für Erinnerungen (M5, Form A): sucht fällige Termine, entscheidet je Termin und Art genau einmal (Tabelle `reminder_runs`)
 * und bestimmt die Empfänger erst jetzt, sodass Verschieben, Absagen, Zusagen und Kaderwechsel automatisch wirken.
 */
export class ReminderPlanner {
  private readonly log = new Logger("Reminders");
  private running = false;
  constructor(private readonly db: Db, private readonly opts: { pushEnabled: boolean }) {}

  async sweep(now = new Date()): Promise<{ queued: number; skipped: number; events: number }> {
    if (this.running) return { queued: 0, skipped: 0, events: 0 };
    this.running = true;
    try {
      const total = { queued: 0, skipped: 0, events: 0 };
      for (const kind of ["reminder_rsvp", "reminder_helper", "reminder_open"] as const) {
        for (const ev of await this.candidates(kind, now)) {
          try {
            const r = await this.handle(kind, ev, now);
            if (r === "skipped") total.skipped++;
            else if (typeof r === "number") { total.events++; total.queued += r; }
          } catch (e) {
            // Ein Termin mit Fehler hält die anderen nicht auf; die Transaktion ist zurückgerollt, der nächste Lauf versucht es erneut.
            this.log.error(`Erinnerung ${kind} für Termin ${ev.id}: ${String(e)}`);
          }
        }
      }
      try { await this.ageLimitNotices(now); } catch (e) { this.log.error(`Altersgrenze: ${String(e)}`); }
      try { await this.careerReminders(now); } catch (e) { this.log.error(`Karrieredatei: ${String(e)}`); }
      return total;
    } finally {
      this.running = false;
    }
  }

  /**
   * M7: Vorlauf vor dem Stichtag der Altersgrenze. Spieler ohne eigenes Konto, Stichtag in 1 bis 30 Tagen (Vereinszeit):
   * eine Systemmail an die Eltern, genau einmal je Spieler und Stichtag (`age_limit_notices`). Nur im Sendefenster (08–21 Uhr).
   * Verpasste Läufe holt der nächste nach, solange der Stichtag noch nicht erreicht ist; danach nichts mehr (käme zu spät).
   */
  async ageLimitNotices(now = new Date()): Promise<number> {
    const rows = await this.db.select({
      id: s.players.id, clubId: s.players.clubId, firstName: s.players.firstName, birthDate: s.players.birthDate,
      limit: sql<number>`coalesce(${s.clubSettings.parentProxyAgeLimit}, 16)`, timezone: s.clubs.timezone,
    }).from(s.players)
      .innerJoin(s.clubs, eq(s.clubs.id, s.players.clubId))
      .leftJoin(s.clubSettings, eq(s.clubSettings.clubId, s.players.clubId))
      // Grobfilter in SQL (Geburtstag plus Grenze grob im Fenster), genau rechnet `ageLimitDate` wie die Rechte.
      .where(and(isNull(s.players.userId), isNull(s.players.anonymizedAt),
        // Schon benachrichtigt (Stichtag noch in der Zukunft) oder ohne aktiven Elternteil: nicht jeden Lauf erneut prüfen.
        sql`not exists (select 1 from ${s.ageLimitNotices} n where n.player_id = ${s.players.id} and n.limit_date >= ${now.toISOString().slice(0, 10)}::date - 2::int)`,
        sql`exists (select 1 from ${s.parentPlayerLinks} l where l.player_id = ${s.players.id} and l.valid_from <= ${now}::timestamptz and (l.valid_to is null or l.valid_to > ${now}::timestamptz))`,
        sql`(${s.players.birthDate} + make_interval(years => coalesce(${s.clubSettings.parentProxyAgeLimit}, 16)))::date between ${now.toISOString().slice(0, 10)}::date - 2::int and ${now.toISOString().slice(0, 10)}::date + ${AGE_NOTICE_DAYS + 2}::int`));
    let queued = 0;
    for (const p of rows) {
      const hm = utcToLocal(now, p.timezone).slice(11, 16);
      if (hm < REMINDER_SEND_WINDOW.from || hm >= REMINDER_SEND_WINDOW.to) continue;
      const today = localDate(now, p.timezone);
      const last = new Date(Date.parse(`${today}T00:00:00Z`) + AGE_NOTICE_DAYS * 86400_000).toISOString().slice(0, 10);
      const limitDate = ageLimitDate(new Date(p.birthDate), p.limit);
      if (!(limitDate > today && limitDate <= last)) continue;
      queued += await this.db.transaction(async (tx) => {
        const parents = (await tx.select({ id: s.parentPlayerLinks.parentUserId }).from(s.parentPlayerLinks).where(and(eq(s.parentPlayerLinks.playerId, p.id),
          lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))))).map((r) => r.id);
        if (parents.length === 0) return 0; // niemand verliert etwas; ein später verknüpfter Elternteil bekommt die Mail im nächsten Lauf
        const [mark] = await tx.insert(s.ageLimitNotices).values({ playerId: p.id, limitDate }).onConflictDoNothing().returning();
        if (!mark) return 0;
        await enqueueSystemMail(tx, p.clubId, parents, "age_limit_notice", { playerName: p.firstName, limit: p.limit, limitDate });
        return parents.length;
      });
    }
    return queued;
  }

  /** M24: einmal 30 Tage vor „Löschung fällig“ an die Karrieredatei erinnern, nur im Sendefenster (08–21 Uhr). Regeln in `career-reminder.ts`. */
  async careerReminders(now = new Date()): Promise<number> {
    let queued = 0;
    for (const c of await careerReminderCandidates(this.db, now)) {
      const hm = utcToLocal(now, c.timezone).slice(11, 16);
      if (hm < REMINDER_SEND_WINDOW.from || hm >= REMINDER_SEND_WINDOW.to) continue;
      try { queued += await remindIfDue(this.db, c, now); } catch (e) { this.log.error(`Karrieredatei, Spieler ${c.id}: ${String(e)}`); }
    }
    return queued;
  }

  /**
   * Termine, für die die Art bald fällig sein kann: geplant, Beginn mehr als 2 h entfernt und höchstens Vorlauf + 24 h entfernt
   * (die Ruhezeit schiebt höchstens um weniger als 24 h nach vorn), noch ohne Erinnerung für die aktuelle Startzeit.
   */
  private async candidates(kind: ReminderKind, now: Date): Promise<Candidate[]> {
    const hours = sql<number>`coalesce(${HOURS_COLUMN[kind]}, ${DEFAULT_HOURS[kind]})`;
    const rows = await this.db.select({
      id: s.events.id, teamId: s.events.teamId, subgroupId: s.events.subgroupId, clubId: s.teams.clubId, teamName: s.teams.name, type: s.events.type, startsAt: s.events.startsAt,
      location: s.events.location, createdAt: s.events.createdAt, timezone: s.clubs.timezone, hours,
    }).from(s.events)
      .innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .innerJoin(s.clubs, eq(s.clubs.id, s.teams.clubId))
      .leftJoin(s.clubSettings, eq(s.clubSettings.clubId, s.clubs.id))
      .where(and(
        eq(s.events.status, "planned"),
        sql`${s.events.startsAt} > ${new Date(now.getTime() + 2 * 3600_000)}`,
        sql`${hours} > 0`,
        // Ohne das Modul „Helferdienste“ erinnert niemand an Dienste; die Dienste selbst bleiben gespeichert.
        kind === "reminder_rsvp" ? undefined : sql`not exists (select 1 from ${s.clubModules} cm where cm.club_id = ${s.clubs.id} and cm.module_id = 'duties' and not cm.enabled)`,
        sql`${s.events.startsAt} <= ${now}::timestamptz + make_interval(hours => ${hours} + 24)`,
        sql`not exists (select 1 from ${s.reminderRuns} r where r.event_id = ${s.events.id} and r.kind = ${kind}
          and not ${significant(sql`r.starts_at`, s.events.startsAt, s.clubs.timezone)})`,
        // "Offene Dienste" erst entscheiden, wenn der Termin Dienste hat und davon etwas offen ist (Nico, 12.12.): sonst verbraucht
        // ein kurzfristig angelegter oder gerade voller Termin die Erinnerung, bevor sie etwas zu sagen hat. Frisch angelegte
        // Dienste bekommen eine Schonfrist, damit der Trainerstab nicht Minuten nach dem Anlegen erfährt, dass sie offen sind.
        kind === "reminder_open" ? sql`exists (select 1 from ${s.helperTasks} ht where ht.event_id = ${s.events.id}
          and ht.slots > (select count(*) from ${s.helperSignups} hs where hs.task_id = ht.id and hs.offered_at is null))
          and not exists (select 1 from ${s.helperTasks} ht where ht.event_id = ${s.events.id}
          and ht.created_at > ${new Date(now.getTime() - OPEN_GRACE_MS)})` : undefined,
      ))
      .orderBy(s.events.startsAt).limit(REMINDER_BATCH);
    return rows.map((r) => ({ ...r, hours: Number(r.hours) }));
  }

  /** Eine Entscheidung je Termin und Art, in einer Transaktion. Rückgabe: Zahl der Outbox-Zeilen, "skipped" oder "not-due". */
  private async handle(kind: ReminderKind, ev: Candidate, now: Date): Promise<number | "skipped" | "not-due"> {
    const due = reminderDueAt(ev.startsAt, ev.hours, ev.timezone);
    if (!due || due > now) return "not-due";
    // Nachholen nur tagsüber (08:00 bis 21:00) und nie näher als 2 h vor Beginn; sonst wartet der Termin auf den nächsten Lauf.
    if (!isSendableNow(now, ev.startsAt, ev.timezone)) return "not-due";
    const skip = kind === "reminder_rsvp" && ev.createdAt.getTime() > due.getTime() - FRESH_EVENT_MS;
    const run = this.db.transaction(async (tx) => {
      const won = await tx.execute(sql`
        insert into ${s.reminderRuns} (event_id, kind, starts_at, sent_at, skipped)
        values (${ev.id}, ${kind}, ${ev.startsAt}, ${now}, ${skip})
        on conflict (event_id, kind) do update set starts_at = excluded.starts_at, sent_at = excluded.sent_at, skipped = excluded.skipped
        where ${significant(sql`${s.reminderRuns}.starts_at`, sql`excluded.starts_at`, ev.timezone)}
        returning event_id`);
      if (won.rows.length === 0) return "not-due" as const; // andere Instanz war schneller oder keine wesentliche Verschiebung
      if (skip) return "skipped" as const;
      const base = { eventId: ev.id, teamName: ev.teamName, type: ev.type, startsAt: ev.startsAt.toISOString(), location: ev.location, timezone: ev.timezone };
      const items = kind === "reminder_rsvp" ? await rsvpReminderItems(tx, ev, now, base)
        : kind === "reminder_helper" ? await this.helperItems(tx, ev, base)
          : await this.openItems(tx, ev, base);
      // Zwischen Suche und Sperre voll geworden: nicht als entschieden vermerken.
      if (kind === "reminder_open" && items.length === 0) throw new NothingOpen();
      return enqueueUserNotices(tx, ev.clubId, kind, items, { pushEnabled: this.opts.pushEnabled });
    });
    return run.catch((e) => { if (e instanceof NothingOpen) return "not-due" as const; throw e; });
  }

  /** "Dein Dienst": alle Eingetragenen, auch mit offenem Tauschangebot (bis zur Übernahme zuständig), je Konto eine Nachricht. */
  private async helperItems(tx: Tx, ev: Candidate, base: Record<string, unknown>) {
    const rows = await tx.select({ userId: s.helperSignups.userId, kind: s.helperTasks.kind, offeredAt: s.helperSignups.offeredAt })
      .from(s.helperSignups).innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId))
      .where(eq(s.helperTasks.eventId, ev.id)).orderBy(s.helperTasks.kind);
    const byUser = new Map<string, { kinds: string[]; offered: boolean }>();
    for (const r of rows) {
      const u = byUser.get(r.userId) ?? { kinds: [], offered: false };
      u.kinds.push(r.kind);
      u.offered ||= r.offeredAt !== null;
      byUser.set(r.userId, u);
    }
    return [...byUser].map(([userId, u]) => ({ userId, payload: { ...base, taskKinds: u.kinds, offered: u.offered } }));
  }

  /**
   * "Offene Dienste": freie Plätze und noch nicht übernommene Tauschangebote, an den Trainerstab (sonst Admins).
   * M12: Dienste einer Gruppe gehen zusätzlich an deren laufende Mitglieder, nur mit den Diensten dieser Gruppe (Modul Gruppen an).
   */
  private async openItems(tx: Tx, ev: Candidate, base: Record<string, unknown>) {
    const tasks = await tx.select({ id: s.helperTasks.id, kind: s.helperTasks.kind, slots: s.helperTasks.slots, groupId: s.helperTasks.groupId }).from(s.helperTasks)
      .where(eq(s.helperTasks.eventId, ev.id)).orderBy(s.helperTasks.kind);
    if (tasks.length === 0) return [];
    const signups = await tx.select({ taskId: s.helperSignups.taskId, offered: isNotNull(s.helperSignups.offeredAt) }).from(s.helperSignups)
      .where(inArray(s.helperSignups.taskId, tasks.map((t) => t.id)));
    const open = tasks.map((t) => {
      const mine = signups.filter((x) => x.taskId === t.id);
      return { kind: t.kind, groupId: t.groupId, open: Math.max(0, t.slots - mine.length) + mine.filter((x) => x.offered).length };
    }).filter((o) => o.open > 0);
    if (open.length === 0) return [];
    const strip = (list: typeof open) => list.map(({ kind, open: n }) => ({ kind, open: n }));
    const to = await staffOrAdminIds(tx, ev.teamId, ev.clubId);
    const items = to.map((userId) => ({ userId, payload: { ...base, open: strip(open) } }));
    const groupIds = [...new Set(open.map((o) => o.groupId).filter((g): g is string => !!g))];
    if (groupIds.length && (await loadModules(tx as unknown as Db, ev.clubId)).has("groups")) {
      const staff = new Set(to);
      const perUser = new Map<string, typeof open>();
      for (const g of groupIds) {
        for (const userId of await groupMemberIds(tx, g, ev.clubId, new Date())) {
          if (staff.has(userId)) continue; // Trainerstab bekommt schon alle offenen Dienste
          perUser.set(userId, [...(perUser.get(userId) ?? []), ...open.filter((o) => o.groupId === g)]);
        }
      }
      for (const [userId, list] of perUser) items.push({ userId, payload: { ...base, open: strip(list) } });
    }
    return items;
  }
}

/**
 * "Zusage fehlt": gleiche Empfänger wie Terminmails, nur Kinder ohne Antwort und ohne Ausfallmeldung, die den Termin abdeckt.
 * Auch für „Familien erinnern“ am Termin (Trainerstab, von Hand).
 */
export async function rsvpReminderItems(tx: Tx, ev: Pick<Candidate, "id" | "teamId" | "clubId" | "startsAt" | "subgroupId" | "timezone">, now: Date, base: Record<string, unknown>) {
  const recipients = await eventRecipients(tx, ev.teamId, ev.clubId, ev.startsAt, now, undefined, { id: ev.id, subgroupId: ev.subgroupId });
  if (recipients.length === 0) return [];
  const all = [...new Set(recipients.flatMap((r) => r.playerIds))];
  const answered = new Set((await tx.select({ id: s.rsvps.playerId }).from(s.rsvps)
    .where(and(eq(s.rsvps.eventId, ev.id), inArray(s.rsvps.playerId, all)))).map((r) => r.id));
  // Ausfallmeldung "nicht verfügbar bis ca. Datum": deckt den Termin ab, wenn sein Kalendertag (Vereinszeit) nicht danach liegt.
  const absent = new Set((await tx.select({ id: s.availabilityNotices.playerId }).from(s.availabilityNotices)
    .where(and(inArray(s.availabilityNotices.playerId, all), isNull(s.availabilityNotices.clearedAt),
      gte(s.availabilityNotices.untilDate, localDate(ev.startsAt, ev.timezone))))).map((r) => r.id));
  return recipients.flatMap((r) => {
    const open = r.playerIds.map((id, i) => ({ id, name: r.children[i]! })).filter((k) => !answered.has(k.id) && !absent.has(k.id));
    const selfName = open.find((k) => k.id === r.selfPlayerId)?.name;
    return open.length ? [{ userId: r.userId, payload: { ...base, children: open.map((k) => k.name), selfName } }] : [];
  });
}
