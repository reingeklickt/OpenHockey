import { and, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { ageOn, CAREER_REMINDER_FRESH_DAYS, CAREER_REMINDER_LEAD_DAYS, localDate } from "@openhockey/shared";
import { enqueueSystemMail, schema as s, type Db, type Tx } from "@openhockey/db";
import { formerSince, reviewDueOn } from "./former";

type Q = Db | Tx;
const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);

/**
 * M24 Teil C: Wer die Karrieredatei je Spieler selbst laden kann: das eigene Konto und Eltern, die (noch) für ihn handeln.
 * Gleiche Regel wie `actsForPlayer`, hier für viele Spieler auf einmal. Konten ohne Passwort zählen nicht: Dort meldet sich niemand an.
 */
export async function careerHolders(q: Q, clubId: string, playerIds: string[], now: Date): Promise<Map<string, string[]>> {
  if (playerIds.length === 0) return new Map();
  const [settings] = await q.select({ limit: s.clubSettings.parentProxyAgeLimit }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  const limit = settings?.limit ?? 16;
  const usable = sql`exists (select 1 from ${s.accounts} where ${s.accounts.userId} = ${s.users.id} and ${s.accounts.password} is not null)`;
  const mine = and(inArray(s.players.id, playerIds), eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt), usable);
  const own = await q.select({ playerId: s.players.id, userId: s.users.id }).from(s.players).innerJoin(s.users, eq(s.users.id, s.players.userId)).where(mine);
  const parents = await q.select({ playerId: s.players.id, userId: s.users.id, birthDate: s.players.birthDate, optIn: s.parentPlayerLinks.playerOptIn })
    .from(s.parentPlayerLinks).innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId)).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId))
    .where(and(mine, lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  const out = new Map<string, Set<string>>();
  for (const r of [...own, ...parents.filter((l) => l.optIn || ageOn(new Date(l.birthDate), now) < limit)]) out.set(r.playerId, (out.get(r.playerId) ?? new Set()).add(r.userId));
  return new Map([...out].map(([id, users]) => [id, [...users]]));
}

/** Eine Erinnerung vor dem letzten Austritt gehört zu einem früheren Abschied und zählt nicht mehr. */
export const validReminder = (remindedAt: Date | null, since: string | undefined, tz: string) =>
  remindedAt && since && localDate(remindedAt, tz) >= since ? remindedAt : null;

/** Merkt die Erinnerung und reiht die Mail ein. Name und Text entstehen erst beim Versand, im Postausgang steht nur die Kennung. */
export async function queueCareerReminder(tx: Tx, clubId: string, playerId: string, userIds: string[], dueOn: string | null, now: Date) {
  await tx.update(s.players).set({ careerRemindedAt: now }).where(eq(s.players.id, playerId));
  await enqueueSystemMail(tx, clubId, userIds, "career_reminder", { playerId, ...(dueOn && dueOn > now.toISOString().slice(0, 10) && { dueOn }) });
}

export interface CareerReminderCandidate { id: string; clubId: string; timezone: string; months: number; setAt: Date }

/** Ehemalige, deren „Löschung fällig“ ungefähr in den nächsten 30 Tagen liegt. Genau rechnet `careerReminderDue`. */
export async function careerReminderCandidates(db: Db, now: Date): Promise<CareerReminderCandidate[]> {
  const today = now.toISOString().slice(0, 10);
  const last = db.select({ playerId: s.teamMemberships.playerId, lastEnd: sql<Date>`max(${s.teamMemberships.validTo})`.as("last_end") }).from(s.teamMemberships)
    .groupBy(s.teamMemberships.playerId).having(sql`bool_and(${s.teamMemberships.validTo} is not null and ${s.teamMemberships.validTo} <= ${now})`).as("last");
  return (await db.select({ id: s.players.id, clubId: s.players.clubId, timezone: s.clubs.timezone, months: s.clubSettings.formerReviewMonths, setAt: s.clubSettings.formerReviewSetAt })
    .from(s.players).innerJoin(s.clubs, eq(s.clubs.id, s.players.clubId)).innerJoin(s.clubSettings, eq(s.clubSettings.clubId, s.players.clubId)).innerJoin(last, eq(last.playerId, s.players.id))
    .where(and(isNull(s.players.anonymizedAt), isNotNull(s.clubSettings.formerReviewMonths),
      // Monatsenden zählen Datenbank und `formerReviewDue` um bis zu drei Tage verschieden, daher der Spielraum.
      sql`(${last.lastEnd} + make_interval(months => ${s.clubSettings.formerReviewMonths}))::date between ${today}::date - 5::int and ${today}::date + ${CAREER_REMINDER_LEAD_DAYS + 5}::int`)))
    .map((r) => ({ ...r, months: r.months! }));
}

/**
 * Fälligkeit, wenn heute von selbst erinnert werden soll, sonst null: ab 30 Tage vorher, nie nach dem Stichtag. Lag der Tag der Erinnerung schon
 * beim Einschalten der Frist zurück, bleibt es bei der Hand des Admins: Sonst bekämen Familien längst Ausgetretener auf einen Schlag Post.
 */
export function careerReminderDue(c: Pick<CareerReminderCandidate, "timezone" | "months" | "setAt">, since: string | undefined, remindedAt: Date | null, now: Date): string | null {
  const due = reviewDueOn(since, c.months);
  if (!due) return null;
  const today = localDate(now, c.timezone);
  const from = shiftDay(due, -CAREER_REMINDER_LEAD_DAYS);
  if (today < from || today >= due || from <= localDate(c.setAt, c.timezone)) return null;
  // Eine Erinnerung von Hand kurz vorher genügt; eine vom Tag des Austritts ist bis dahin vergessen.
  const last = validReminder(remindedAt, since, c.timezone);
  return last && localDate(last, c.timezone) >= shiftDay(from, -CAREER_REMINDER_FRESH_DAYS) ? null : due;
}

/** Erinnert einen Spieler, wenn es heute so weit ist. Zeile gesperrt: zwei Läufe oder ein Klick zugleich ergeben eine Mail. */
export function remindIfDue(db: Db, c: CareerReminderCandidate, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const [p] = await tx.select({ remindedAt: s.players.careerRemindedAt, gone: s.players.anonymizedAt }).from(s.players).where(eq(s.players.id, c.id)).for("update");
    if (!p || p.gone) return 0;
    const due = careerReminderDue(c, (await formerSince(tx, [c.id], now, c.timezone)).get(c.id), p.remindedAt, now);
    // Kann niemand die Datei laden, bleibt es offen: Kommt vor dem Stichtag ein Konto dazu, geht die Mail dann raus.
    const users = due ? (await careerHolders(tx, c.clubId, [c.id], now)).get(c.id) ?? [] : [];
    if (users.length === 0) return 0;
    await queueCareerReminder(tx, c.clubId, c.id, users, due, now);
    return users.length;
  });
}
