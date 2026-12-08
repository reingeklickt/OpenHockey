import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { and, eq, inArray, lte } from "drizzle-orm";
import { formatLocal } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import type { Config } from "./config";
import type { Mail, SendMail } from "./mailer";
import { CONFIG, DB, MAILER } from "./tokens";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 10 * 60_000; // so lange gilt eine Zeile als "in Arbeit", bevor sie erneut versucht wird
const TYPE_DE = { training: "Training", game: "Spiel", tournament: "Turnier" } as const;

interface Payload {
  eventId?: string; teamName: string; type: keyof typeof TYPE_DE; startsAt: string; location: string; note?: string | null;
  timezone: string; count?: number; fromTeamName?: string; toTeamName?: string; effectiveAt?: string; freed?: { rsvps: number; helpers: number; rides: number }; changes?: string[]; oldStartsAt?: string; oldLocation?: string; children?: string[];
}

/** Mailtext. Nur Vornamen der Kinder, keine Gesundheitsdaten. */
export function buildMail(kind: string, p: Payload, to: { name: string; email: string }, webUrl: string): Mail {
  const fmt = (iso: string) => formatLocal(new Date(iso), p.timezone);
  const what = `${TYPE_DE[p.type] ?? "Termin"} ${p.teamName}`;
  const who = p.children?.length ? `Für: ${p.children.join(", ")}\n` : "";
  const footer = `\nZusagen und Details: ${webUrl}/\nDiese Mails kannst du in der App unter Einstellungen abbestellen.`;
  const extra = p.note ? `\nHinweis: ${p.note}` : "";
  let subject: string, body: string;
  if (kind === "event_created") {
    subject = p.count && p.count > 1 ? `Neue Termine: ${what}` : `Neuer Termin: ${what}, ${fmt(p.startsAt)}`;
    body = p.count && p.count > 1
      ? `${p.count} neue Termine, wöchentlich ab ${fmt(p.startsAt)}.\nOrt: ${p.location}${extra}`
      : `${what}\nWann: ${fmt(p.startsAt)}\nOrt: ${p.location}${extra}`;
  } else if (kind === "event_updated") {
    subject = `Geändert: ${what}, ${fmt(p.startsAt)}`;
    const lines = [`${what} wurde geändert.`, `Wann: ${fmt(p.startsAt)}${p.changes?.includes("time") && p.oldStartsAt ? ` (vorher ${fmt(p.oldStartsAt)})` : ""}`,
      `Ort: ${p.location}${p.changes?.includes("location") && p.oldLocation ? ` (vorher ${p.oldLocation})` : ""}`];
    body = lines.join("\n") + extra;
  } else if (kind === "player_transferred") {
    const kid = p.children?.[0] ?? "Dein Kind";
    subject = `Teamwechsel: ${kid} wechselt zu ${p.toTeamName}`;
    const f = p.freed;
    const reset = f && (f.rsvps || f.helpers || f.rides)
      ? `\nFür künftige Termine von ${p.fromTeamName} wurden ${f.rsvps} Zusagen, ${f.helpers} Helferdienste und ${f.rides} Mitfahrten zurückgesetzt.` : "";
    body = `${kid} wechselt von ${p.fromTeamName} zu ${p.toTeamName}, ab ${fmt(p.effectiveAt ?? p.startsAt)}.${reset}\nBitte für die Termine des neuen Teams neu zu- oder absagen.`;
  } else {
    subject = `Abgesagt: ${what}, ${fmt(p.startsAt)}`;
    body = `${what} am ${fmt(p.startsAt)} (${p.location}) wurde abgesagt.${extra}`;
  }
  return { to: to.email, subject: `OpenHockey: ${subject}`, text: `Hallo ${to.name},\n\n${who}${body}\n${footer}` };
}

/** Holt fällige Einträge aus der Outbox (SKIP LOCKED) und versendet sie. Fehler werden wiederholt, nicht verloren. */
@Injectable()
export class NotificationWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly log = new Logger("Notifications");
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(MAILER) private readonly send: SendMail) {}

  onModuleInit() {
    if (this.cfg.NODE_ENV === "test") return; // Tests rufen runOnce() selbst auf
    this.timer = setInterval(() => this.runOnce().catch((e) => this.log.error(String(e))), 15_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async runOnce(limit = 50): Promise<{ sent: number; failed: number }> {
    // 1. Kurz beanspruchen: Zeilen für LEASE_MS "reservieren", Transaktion endet sofort.
    const due = await this.db.transaction(async (tx) => {
      const ids = (await tx.select({ id: s.notifications.id }).from(s.notifications)
        .where(and(eq(s.notifications.status, "pending"), lte(s.notifications.nextAttemptAt, new Date())))
        .orderBy(s.notifications.nextAttemptAt).limit(limit).for("update", { skipLocked: true })).map((r) => r.id);
      if (ids.length === 0) return [];
      return tx.update(s.notifications).set({ nextAttemptAt: new Date(Date.now() + LEASE_MS) })
        .where(inArray(s.notifications.id, ids)).returning();
    });
    // 2. Außerhalb jeder Transaktion senden und pro Zeile sofort markieren. Ein Absturz kostet höchstens die Mail in Arbeit.
    let sent = 0, failed = 0;
    for (const n of due) {
      try {
        const [user] = await this.db.select().from(s.users).where(eq(s.users.id, n.userId));
        if (!user) throw new Error("Empfänger existiert nicht mehr");
        if (user.notifyEmail) await this.send(buildMail(n.kind, n.payload as Payload, user, this.cfg.WEB_URL));
        await this.db.update(s.notifications).set({ status: "sent", sentAt: new Date() }).where(eq(s.notifications.id, n.id));
        sent++;
      } catch (e) {
        const attempts = n.attempts + 1;
        await this.db.update(s.notifications).set({
          attempts, lastError: String(e).slice(0, 500), status: attempts >= MAX_ATTEMPTS ? "failed" : "pending",
          nextAttemptAt: new Date(Date.now() + 2 ** attempts * 60_000),
        }).where(eq(s.notifications.id, n.id));
        failed++;
      }
    }
    return { sent, failed };
  }
}
