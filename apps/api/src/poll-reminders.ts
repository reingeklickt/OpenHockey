import { and, eq, gt, isNotNull, lte, sql } from "drizzle-orm";
import { enqueueUserNotices, loadModules, schema as s, type Db } from "@openhockey/db";
import { asTargets, recipientsOf, targetLabel, targetsOf } from "./announcement-access";
import { clubTimezone } from "./event-access";

/** M12: So lange vor dem Fristende einer Abstimmung geht die Erinnerung an alle, deren Stimme fehlt. */
export const POLL_REMINDER_BEFORE_MS = 24 * 3600_000;
/** Höchstens so viele Abstimmungen je Lauf, der Rest folgt im nächsten. */
const BATCH = 100;

/**
 * M12: Erinnerung „Abstimmung endet bald“ genau einmal je Abstimmung (`poll_reminder_runs`, Primärschlüssel). Fällig 24 Stunden vor der Frist.
 * Wurde die Abstimmung erst innerhalb dieser 24 Stunden gesendet, entfällt die Erinnerung (die Mitteilung ist frisch).
 * Empfänger erst jetzt bestimmt: Team-Abstimmung = Konten mit einem Spieler ohne Stimme, sonst Konten ohne Stimme. Absender nie.
 */
export async function sweepPollReminders(db: Db, opts: { pushEnabled: boolean }, now = new Date()): Promise<{ polls: number; queued: number }> {
  const due = await db.select({
    id: s.announcements.id, clubId: s.announcements.clubId, authorUserId: s.announcements.authorUserId, title: s.announcements.title,
    pollQuestion: s.announcements.pollQuestion, pollClosesAt: s.announcements.pollClosesAt, createdAt: s.announcements.createdAt,
  }).from(s.announcements)
    .where(and(isNotNull(s.announcements.pollQuestion), gt(s.announcements.pollClosesAt, now),
      lte(s.announcements.pollClosesAt, new Date(now.getTime() + POLL_REMINDER_BEFORE_MS)),
      sql`not exists (select 1 from ${s.pollReminderRuns} r where r.announcement_id = ${s.announcements.id})`))
    .orderBy(s.announcements.pollClosesAt).limit(BATCH);
  let polls = 0, queued = 0;
  for (const p of due) {
    const n = await db.transaction(async (tx) => {
      // Genau einmal, auch bei zwei Instanzen: wer die Zeile nicht anlegen kann, hört auf.
      const claimed = await tx.insert(s.pollReminderRuns).values({ announcementId: p.id, sentAt: now }).onConflictDoNothing().returning();
      if (!claimed.length) return null;
      if (p.createdAt.getTime() > p.pollClosesAt!.getTime() - POLL_REMINDER_BEFORE_MS) return 0;
      if (!(await loadModules(db, p.clubId)).has("announcements")) return 0;
      const rows = (await targetsOf(tx, [p.id])).get(p.id) ?? [];
      const targets = asTargets(rows);
      const { userIds, playersByUser } = await recipientsOf(tx, p.clubId, targets, now, p.authorUserId);
      const ballots = new Set((await tx.select({ key: s.pollBallots.voterKey }).from(s.pollBallots).where(eq(s.pollBallots.announcementId, p.id))).map((b) => b.key));
      const team = targets.some((t) => "teamId" in t);
      const tz = await clubTimezone(tx, p.clubId);
      const base = {
        announcementId: p.id, title: p.title, pollQuestion: p.pollQuestion, closesAt: p.pollClosesAt!.toISOString(), targetLabel: targetLabel(rows), timezone: tz,
        teamName: "", type: "training" as const, startsAt: now.toISOString(), location: "",
      };
      const items: { userId: string; payload: Record<string, unknown> }[] = [];
      for (const userId of userIds) {
        if (team) {
          // Nur wer für einen Spieler abstimmen darf (Eltern, Spielerkonto); Trainerstab ohne Spieler stimmt nicht ab.
          const open = (playersByUser.get(userId) ?? []).filter((pl) => !ballots.has(`p:${pl.id}`));
          if (open.length) items.push({ userId, payload: { ...base, children: open.map((pl) => pl.name) } });
        } else if (!ballots.has(`u:${userId}`)) items.push({ userId, payload: base });
      }
      return items.length ? enqueueUserNotices(tx, p.clubId, "poll_reminder", items as any, opts) : 0;
    });
    if (n !== null) { polls++; queued += n; }
  }
  return { polls, queued };
}
