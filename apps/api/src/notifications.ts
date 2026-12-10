import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { and, eq, inArray, lte } from "drizzle-orm";
import { formatLocal } from "@openhockey/shared";
import { decryptSecret, schema as s, type Db } from "@openhockey/db";
import { pushEnabled, type Config } from "./config";
import type { Mail, SendMail } from "./mailer";
import { buildPush, type SendPush } from "./push";
import { CONFIG, DB, MAILER, PUSH_SENDER } from "./tokens";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 10 * 60_000; // so lange gilt eine Zeile als "in Arbeit", bevor sie erneut versucht wird
/** Gesamtfrist je Push-Lauf. Muss deutlich unter LEASE_MS liegen, sonst holt der nächste Lauf dieselben Zeilen (Doppel-Pushes). */
export const PUSH_RUN_BUDGET_MS = 120_000;
const PUSH_CONCURRENCY = 5; // Zeilen gleichzeitig; je Zeile gehen alle Geräte parallel raus (höchstens 10, je 5 s Timeout)
const PUSH_PAUSE_MS = 15 * 60_000; // nach 401/403 bei mindestens zwei Abos und ohne einen Erfolg im selben Lauf (meist falsche VAPID-Daten) so lange nichts senden
const CONFIG_ERRORS_DROP = 3; // so viele 401/403 in Folge, dann wird das einzelne Abo verworfen (veraltet oder absichtlich falsch)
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

/**
 * Holt fällige Einträge aus der Outbox (SKIP LOCKED) und versendet sie. Fehler werden wiederholt, nicht verloren.
 * Eine Zeile je Kanal: ein Push-Fehler wiederholt keine Mail und umgekehrt. Mail und Push laufen getrennt,
 * ein langsamer Push-Dienst hält keine Mails auf.
 */
@Injectable()
export class NotificationWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly busy = { email: false, push: false };
  private pushPausedUntil = 0;
  /** Je Push-Lauf: Erfolge und Abos mit 401/403. Der Lauf läuft nie parallel (busy-Sperre). */
  private pushRun = { ok: 0, okSubs: new Set<string>(), cfgSubs: new Set<string>(), cfgUsers: new Set<string>() };
  /** 401/403 in Folge je Abo, einmal je Lauf gezählt (nur im Speicher; ein Neustart setzt zurück, das ist unkritisch). */
  private readonly cfgStreak = new Map<string, number>();
  /** Gesamtfrist je Push-Lauf (für Tests überschreibbar). */
  pushBudgetMs = PUSH_RUN_BUDGET_MS;
  private readonly log = new Logger("Notifications");
  constructor(
    @Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config,
    @Inject(MAILER) private readonly send: SendMail, @Inject(PUSH_SENDER) private readonly sendPush: SendPush,
  ) {}

  onModuleInit() {
    if (this.cfg.NODE_ENV === "test") return; // Tests rufen runOnce() selbst auf
    this.timer = setInterval(() => this.runOnce().catch((e) => this.log.error(String(e))), 15_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async runOnce(limit = 50): Promise<{ sent: number; failed: number }> {
    const guard = (ch: "email" | "push", run: () => Promise<{ sent: number; failed: number }>) => {
      if (this.busy[ch]) return Promise.resolve({ sent: 0, failed: 0 });
      this.busy[ch] = true;
      return run().finally(() => { this.busy[ch] = false; });
    };
    const [m, p] = await Promise.all([guard("email", () => this.runEmail(limit)), guard("push", () => this.runPush(limit))]);
    return { sent: m.sent + p.sent, failed: m.failed + p.failed };
  }

  /** Kurz beanspruchen: Zeilen für LEASE_MS "reservieren", Transaktion endet sofort. */
  private claim(channel: "email" | "push", limit: number) {
    return this.db.transaction(async (tx) => {
      const ids = (await tx.select({ id: s.notifications.id }).from(s.notifications)
        .where(and(eq(s.notifications.status, "pending"), eq(s.notifications.channel, channel), lte(s.notifications.nextAttemptAt, new Date())))
        .orderBy(s.notifications.nextAttemptAt).limit(limit).for("update", { skipLocked: true })).map((r) => r.id);
      if (ids.length === 0) return [];
      return tx.update(s.notifications).set({ nextAttemptAt: new Date(Date.now() + LEASE_MS) })
        .where(inArray(s.notifications.id, ids)).returning();
    });
  }

  private markSent(id: string) {
    return this.db.update(s.notifications).set({ status: "sent", sentAt: new Date() }).where(eq(s.notifications.id, id));
  }
  private async markError(n: { id: string; attempts: number }, e: unknown, final = false) {
    const attempts = n.attempts + 1;
    await this.db.update(s.notifications).set({
      attempts, lastError: String(e).slice(0, 500), status: final || attempts >= MAX_ATTEMPTS ? "failed" : "pending",
      nextAttemptAt: new Date(Date.now() + 2 ** attempts * 60_000),
    }).where(eq(s.notifications.id, n.id));
  }

  /** Außerhalb jeder Transaktion senden und pro Zeile sofort markieren. Ein Absturz kostet höchstens die Mail in Arbeit. */
  private async runEmail(limit: number) {
    let sent = 0, failed = 0;
    for (const n of await this.claim("email", limit)) {
      try {
        const [user] = await this.db.select().from(s.users).where(eq(s.users.id, n.userId));
        if (!user) throw new Error("Empfänger existiert nicht mehr");
        if (user.notifyEmail) await this.send(buildMail(n.kind, n.payload as Payload, user, this.cfg.WEB_URL));
        await this.markSent(n.id);
        sent++;
      } catch (e) { await this.markError(n, e); failed++; }
    }
    return { sent, failed };
  }

  private async runPush(limit: number) {
    if (!pushEnabled(this.cfg) || Date.now() < this.pushPausedUntil) return { sent: 0, failed: 0 };
    const due = await this.claim("push", limit);
    const deadline = Date.now() + this.pushBudgetMs;
    this.pushRun = { ok: 0, okSubs: new Set(), cfgSubs: new Set(), cfgUsers: new Set() };
    let sent = 0, failed = 0, next = 0;
    const release = (ids: string[]) => ids.length
      ? this.db.update(s.notifications).set({ nextAttemptAt: new Date(Date.now() + (this.pushPausedUntil > Date.now() ? PUSH_PAUSE_MS : 0)) }).where(inArray(s.notifications.id, ids))
      : Promise.resolve();
    const worker = async () => {
      while (next < due.length) {
        if (Date.now() >= deadline || Date.now() < this.pushPausedUntil) return;
        const n = due[next++]!;
        try {
          const r = await this.pushOne(n);
          if (r === "sent") sent++; else failed++; // "retry" zählt als Fehlversuch
        } catch (e) { await this.markError(n, e); failed++; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, due.length) }, worker));
    // Schutzschalter erst am Ende: Ein einzelnes Abo (veraltet nach VAPID-Wechsel oder absichtlich falsch) pausiert nichts.
    // Nur wenn mindestens zwei verschiedene Konten 401/403 melden und kein einziges Gerät Erfolg hatte, spricht alles für falsche VAPID-Daten.
    if (this.pushRun.ok === 0 && this.pushRun.cfgUsers.size >= 2) {
      this.pushPausedUntil = Date.now() + PUSH_PAUSE_MS;
      this.log.error(`Push-Dienst lehnt ab (HTTP 401/403 bei ${this.pushRun.cfgSubs.size} Abos von ${this.pushRun.cfgUsers.size} Konten, kein Erfolg). VAPID-Schlüssel und VAPID_SUBJECT prüfen. Push pausiert 15 Minuten.`);
    } else {
      if (this.pushRun.ok === 0 && this.pushRun.cfgSubs.size > 0) this.log.warn(`Push: ${this.pushRun.cfgSubs.size} Abo(s) eines Kontos mit HTTP 401/403, kein Erfolg. Bei Dauerfehlern VAPID-Schlüssel und VAPID_SUBJECT prüfen.`);
      // Streak höchstens einmal je Abo und Lauf; Abos mit Erfolg im Lauf werden zurückgesetzt. Verworfen wird nie bei ausgelöstem Schutzschalter.
      for (const id of this.pushRun.okSubs) this.cfgStreak.delete(id);
      const drop: string[] = [];
      for (const id of this.pushRun.cfgSubs) {
        if (this.pushRun.okSubs.has(id)) continue;
        const streak = (this.cfgStreak.get(id) ?? 0) + 1;
        if (streak >= CONFIG_ERRORS_DROP) { this.cfgStreak.delete(id); drop.push(id); } else this.cfgStreak.set(id, streak);
      }
      if (drop.length) await this.db.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.id, drop));
    }
    // Nicht mehr begonnene Zeilen (Frist oder Pause) sofort zurück in die Warteschlange, ohne Versuch zu zählen.
    await release(due.slice(next).map((n) => n.id));
    return { sent, failed };
  }

  /** Eine Push-Zeile an alle Geräte des Empfängers. */
  private async pushOne(n: typeof s.notifications.$inferSelect): Promise<"sent" | "failed" | "retry"> {
    const [user] = await this.db.select().from(s.users).where(eq(s.users.id, n.userId));
    if (!user) throw new Error("Empfänger existiert nicht mehr");
    // Zum Sendezeitpunkt abgeschaltet oder alle Geräte weg: wie bei der Mail erledigt, nichts senden.
    const subs = user.notifyPush ? await this.db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, user.id)) : [];
    if (subs.length === 0) { await this.markSent(n.id); return "sent"; }
    const msg = buildPush(n.kind, n.payload as any, n.clubId);
    const body = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url });
    const results = await Promise.all(subs.map(async (sub) => {
      let status: number;
      try {
        status = (await this.sendPush({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: decryptSecret(sub.authEnc, this.cfg.APP_SECRET) }, body,
          { ttl: msg.ttl, topic: msg.topic, urgency: "normal" })).status;
      } catch { status = 0; }
      return { sub, status };
    }));
    const ok = results.filter((r) => r.status >= 200 && r.status < 300);
    // 400 meint beim Push-Dienst ein ungültiges Abo (nicht die Konfiguration): wie 404/410 löschen.
    const dead = results.filter((r) => [400, 404, 410].includes(r.status));
    const config = results.filter((r) => r.status === 401 || r.status === 403);
    const temp = results.filter((r) => !ok.includes(r) && !dead.includes(r) && !config.includes(r));
    if (ok.length) await this.db.update(s.pushSubscriptions).set({ lastSuccessAt: new Date(), lastError: null }).where(inArray(s.pushSubscriptions.id, ok.map((r) => r.sub.id)));
    this.pushRun.ok += ok.length;
    for (const r of ok) this.pushRun.okSubs.add(r.sub.id);
    for (const r of config) { this.pushRun.cfgSubs.add(r.sub.id); this.pushRun.cfgUsers.add(r.sub.userId); }
    if (dead.length) await this.db.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.id, dead.map((r) => r.sub.id)));
    for (const r of [...config, ...temp]) await this.db.update(s.pushSubscriptions).set({ lastError: `HTTP ${r.status}` }).where(eq(s.pushSubscriptions.id, r.sub.id));
    // Teilerfolg gilt als gesendet, damit das erfolgreiche Gerät nicht erneut klingelt.
    if (ok.length) { await this.markSent(n.id); return "sent"; }
    if (config.length) {
      // Meist falsche VAPID-Schlüssel oder ein veraltetes Abo: Zeile sofort failed. Pausiert wird erst am Ende des Laufs.
      await this.markError(n, `Push-Dienst lehnt ab (HTTP ${config[0]!.status}), VAPID-Konfiguration prüfen`, true);
      return "failed";
    }
    if (temp.length) { await this.markError(n, `Push vorübergehend fehlgeschlagen (HTTP ${temp[0]!.status})`); return "retry"; }
    await this.markSent(n.id); // nur tote Abos: nichts mehr zu tun
    return "sent";
  }
}
