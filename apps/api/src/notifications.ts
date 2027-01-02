import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { randomBytes, createHash } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { formatLocal, intlLocale, toLocale, translateServerText, type Locale, type MemberRequestKind } from "@openhockey/shared";
import { decryptSecret, isReminderKind, isTestEmail, schema as s, SYSTEM_MAIL_KINDS, type Db } from "@openhockey/db";
import type { Auth } from "./auth";
import { pushEnabled, type Config } from "./config";
import { careerHolders } from "./career-reminder";
import { formerSince } from "./former";
import { mailRatePerMinute, type Mail, type SendMail } from "./mailer";
import { memberRequestMail } from "./member-mail";
import { applicationMail } from "./application-mail";
import { hashToken, newToken } from "./secret-token";
import { renderMail, type MailPayload } from "./mail-texts";
import { sweepSurveyRounds } from "./survey-rounds";
import { APP_LINK_KINDS, buildPush, noticePath, type SendPush } from "./push";
import { purgeIdleFeeds } from "./calendar-feed";
import { sweepOffice } from "./office";
import { reviewEndedConsents } from "./video-reviews";
import { runRetention } from "./retention";
import { ReminderPlanner, REMINDER_SWEEP_MS } from "./reminders";
import { sweepPollReminders } from "./poll-reminders";
import type { FitnessSync } from "./fitness-sync";
import type { ConnectionSync } from "./connection-sync";
import type { OfficeCalendarSync } from "./office-calendar";
import type { ExtensionEvents } from "./extensions";
import { AUTH, CONFIG, CONNECTION_SYNC, DB, EXTENSION_EVENTS, FITNESS_SYNC, MAILER, OFFICE_CALENDAR, PUSH_SENDER, VIDEO_STORAGE } from "./tokens";
import type { VideoStorage } from "./video-storage";
import { actionLabels } from "./sensitive-grants";
import type { TwoFactorChange } from "./two-factor";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 10 * 60_000; // so lange gilt eine Zeile als "in Arbeit", bevor sie erneut versucht wird
/** Gesamtfrist je Push-Lauf. Muss deutlich unter LEASE_MS liegen, sonst holt der nächste Lauf dieselben Zeilen (Doppel-Pushes). */
export const PUSH_RUN_BUDGET_MS = 120_000;
const PUSH_CONCURRENCY = 5; // Zeilen gleichzeitig; je Zeile gehen alle Geräte parallel raus (höchstens 10, je 5 s Timeout)
const PUSH_PAUSE_MS = 15 * 60_000; // nach 401/403 bei mindestens zwei Abos und ohne einen Erfolg im selben Lauf (meist falsche VAPID-Daten) so lange nichts senden
const CONFIG_ERRORS_DROP = 3; // so viele 401/403 in Folge, dann wird das einzelne Abo verworfen (veraltet oder absichtlich falsch)
/** Versendete und endgültig fehlgeschlagene Zeilen werden nach dieser Frist gelöscht (sie enthalten Vornamen von Kindern). */
export const OUTBOX_RETENTION_MS = 30 * 24 * 3600_000;
const PURGE_EVERY_MS = 3600_000;
const PURGE_BATCH = 1000;
const INVITE_VALID_MS = 7 * 24 * 3600 * 1000;
/** M8: Ohne Takt seit so langer Zeit meldet `/health` den Worker als ausgefallen (Takt alle 15 s). */
export const WORKER_STALE_MS = 60_000;
type Payload = MailPayload;
/** Arten, deren Text die Kinder selbst nennt: dort keine zusätzliche Zeile "Für: ...". */
const NAMES_IN_BODY = new Set(["reminder_rsvp", "carpool_deleted", "carpool_rider_removed", "poll_reminder", "survey_open", "survey_reminder", "video_review"]);

/** Mailtext. Nur Vornamen der Kinder, keine Gesundheitsdaten. Texte je Art in `mail-texts.ts`. */
export function buildMail(kind: string, p: Payload, to: { name: string; email: string; locale?: string }, webUrl: string, clubId?: string): Mail {
  const locale = toLocale(to.locale);
  const en = locale === "en";
  const who = p.children?.length && !NAMES_IN_BODY.has(kind) ? `${en ? "For" : "Für"}: ${p.children.join(", ")}\n` : "";
  // Wie bei Push: Link direkt zum Termin, mit Verein (ohne Anmeldung führt die App über die Anmeldung dorthin zurück).
  const path = noticePath(kind, p);
  const link = path ? `${webUrl}${path}${clubId ? `${path.includes("?") ? "&" : "?"}club=${encodeURIComponent(clubId)}` : ""}` : `${webUrl}/`;
  const footer = en
    ? `\n${APP_LINK_KINDS.has(kind) ? "Open in the app" : p.withoutAccess ? "Your events" : "Replies and details"}: ${link}\nYou can unsubscribe from these emails in the app under “Notifications”.`
    : `\n${APP_LINK_KINDS.has(kind) ? "In der App öffnen" : p.withoutAccess ? "Deine Termine" : "Zusagen und Details"}: ${link}\nDiese Mails kannst du in der App unter „Benachrichtigungen“ abbestellen.`;
  const { subject, body } = renderMail(kind, p, webUrl, locale);
  return { to: to.email, subject: `OpenHockey: ${subject}`, text: `${en ? "Hello" : "Hallo"} ${to.name},\n\n${who}${body}\n${footer}` };
}

/**
 * Holt fällige Einträge aus der Outbox (SKIP LOCKED) und versendet sie. Fehler werden wiederholt, nicht verloren.
 * Eine Zeile je Kanal: ein Push-Fehler wiederholt keine Mail und umgekehrt. Mail und Push laufen getrennt,
 * ein langsamer Push-Dienst hält keine Mails auf.
 */
@Injectable()
export class NotificationWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private purgeTimer?: NodeJS.Timeout;
  private reminderTimer?: NodeJS.Timeout;
  /** M5: Erinnerungen. Läuft im selben Prozess, Sicherheit gegen Doppelversand kommt aus `reminder_runs`. */
  readonly reminders: ReminderPlanner;
  private readonly busy = { email: false, push: false };
  private pushPausedUntil = 0;
  /** Je Push-Lauf: Erfolge und Abos mit 401/403. Der Lauf läuft nie parallel (busy-Sperre). */
  private pushRun = { ok: 0, okSubs: new Set<string>(), cfgSubs: new Set<string>(), cfgUsers: new Set<string>() };
  /** 401/403 in Folge je Abo, einmal je Lauf gezählt (nur im Speicher; ein Neustart setzt zurück, das ist unkritisch). */
  private readonly cfgStreak = new Map<string, number>();
  /** Gesamtfrist je Push-Lauf (für Tests überschreibbar). */
  pushBudgetMs = PUSH_RUN_BUDGET_MS;
  private readonly log = new Logger("Notifications");
  /**
   * M8: Herzschlag für `/health`. Gesetzt am Anfang jedes Takts, unabhängig von der `busy`-Sperre: ein hängender Versand
   * blockiert nur seinen Kanal, nicht den Takt. `null`: Worker läuft nicht (Tests rufen `runOnce()` selbst auf).
   */
  lastTickAt: number | null = null;
  constructor(
    @Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config,
    @Inject(MAILER) private readonly send: SendMail, @Inject(PUSH_SENDER) private readonly sendPush: SendPush,
    @Inject(AUTH) private readonly auth?: Auth,
    @Optional() @Inject(VIDEO_STORAGE) private readonly storage?: VideoStorage,
    @Optional() @Inject(FITNESS_SYNC) private readonly fitness?: FitnessSync,
    @Optional() @Inject(EXTENSION_EVENTS) private readonly extensions?: ExtensionEvents,
    @Optional() @Inject(CONNECTION_SYNC) private readonly connections?: ConnectionSync,
    @Optional() @Inject(OFFICE_CALENDAR) private readonly officeCalendar?: OfficeCalendarSync,
  ) {
    this.reminders = new ReminderPlanner(db, { pushEnabled: pushEnabled(cfg) });
  }

  onModuleInit() {
    if (this.cfg.NODE_ENV === "test") return; // Tests rufen runOnce() selbst auf
    this.lastTickAt = Date.now();
    this.timer = setInterval(() => {
      this.lastTickAt = Date.now();
      this.runOnce().catch((e) => this.log.error(String(e)));
      this.extensions?.sweep().catch((e) => this.log.error(`Erweiterungen: ${String(e)}`)); // #56
    }, 15_000);
    const purge = () => {
      this.purgeOld().catch((e) => this.log.error(String(e)));
      purgeIdleFeeds(this.db).catch((e) => this.log.error(`Kalender-Abos: ${String(e)}`)); // M6: 180 Tage ohne Abruf
      runRetention(this.db, new Date(), this.storage).catch((e) => this.log.error(`Löschfristen: ${String(e)}`)); // Audit-Log, Nachweise, Konten im Archiv
      reviewEndedConsents(this.db, new Date(), { pushEnabled: pushEnabled(this.cfg) }).catch((e) => this.log.error(`Videos prüfen: ${String(e)}`)); // #49
    };
    purge();
    this.purgeTimer = setInterval(purge, PURGE_EVERY_MS);
    // Fehler im Planer halten den Versand nicht auf: eigener Takt, nächster Versuch im nächsten Lauf.
    this.reminderTimer = setInterval(() => {
      this.reminders.sweep().catch((e) => this.log.error(`Erinnerungen: ${String(e)}`));
      sweepPollReminders(this.db, { pushEnabled: pushEnabled(this.cfg) }).catch((e) => this.log.error(`Abstimmungs-Erinnerungen: ${String(e)}`)); // M12
      sweepSurveyRounds(this.db, { pushEnabled: pushEnabled(this.cfg) }).catch((e) => this.log.error(`Fragebögen: ${String(e)}`)); // v0.9.0 Teil D
      this.fitness?.sweep().catch((e) => this.log.error(`Fitnessdaten: ${String(e)}`)); // #171
      sweepOffice(this.db).catch((e) => this.log.error(`Vereinskonto: ${String(e)}`)); // M26
      this.officeCalendar?.sweep().catch((e) => this.log.error(`Vereinskalender: ${String(e)}`)); // M26 Teil B
      this.connections?.sweep().catch((e) => this.log.error(`Anschlüsse: ${String(e)}`)); // M23
    }, REMINDER_SWEEP_MS);
  }
  onModuleDestroy() {
    for (const t of [this.timer, this.purgeTimer, this.reminderTimer]) if (t) clearInterval(t);
  }

  /** M8: Lief der Takt in den letzten 60 s? Ohne laufenden Worker (Tests) gilt er als gesund. */
  heartbeatOk(now = Date.now()): boolean {
    return this.lastTickAt === null || now - this.lastTickAt <= WORKER_STALE_MS;
  }

  /** Löscht alte `sent`/`failed`-Zeilen in Blöcken (keine lange Sperre). `pending` bleibt immer. */
  async purgeOld(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - OUTBOX_RETENTION_MS);
    let total = 0;
    for (;;) {
      const gone = await this.db.delete(s.notifications).where(inArray(s.notifications.id,
        this.db.select({ id: s.notifications.id }).from(s.notifications)
          .where(and(inArray(s.notifications.status, ["sent", "failed"]), lt(s.notifications.createdAt, before))).limit(PURGE_BATCH),
      )).returning({ id: s.notifications.id });
      total += gone.length;
      if (gone.length < PURGE_BATCH) return total;
    }
  }

  /** M27 Teil D: Mail zum Aufnahmeantrag. `null`: Der Antrag ist inzwischen bestätigt, abgelaufen oder gelöscht, es gibt nichts zu verschicken. */
  private async applicationMail(confirmationId: string, kind: string): Promise<Mail | null> {
    const c = s.applicationConfirmations, a = s.memberApplications;
    const [x] = await this.db.select({ c, a, club: s.clubs.name, timezone: s.clubs.timezone }).from(c).innerJoin(a, eq(a.id, c.applicationId)).innerJoin(s.clubs, eq(s.clubs.id, c.clubId)).where(eq(c.id, confirmationId));
    if (!x) return null;
    const to = x.c.email, locale = toLocale(x.a.locale);
    if (kind === "application_complete") return { to, ...applicationMail({ kind: "complete" }, x.club, locale) };
    if (kind === "application_decided") return { to, ...applicationMail({ kind: "decided", accepted: x.a.status === "accepted" }, x.club, locale) };
    if (kind !== "application_confirm") throw new Error(`Unbekannte Mail ohne Konto: ${kind}`);
    // Link erst jetzt, in der Datenbank nur der Hash. Ein erneuter Versuch erzeugt einen neuen.
    const token = newToken();
    const [open] = await this.db.update(c).set({ tokenHash: hashToken(token) }).where(and(eq(c.id, confirmationId), isNull(c.confirmedAt),
      sql`exists (select 1 from ${a} where ${a.id} = ${c.applicationId} and ${a.status} = 'unconfirmed' and ${a.expiresAt} > now())`)).returning({ id: c.id });
    return open ? { to, ...applicationMail({ kind: "confirm", first: x.c.position === 0, url: `${this.cfg.WEB_URL}/aufnahme/bestaetigen?token=${token}`, until: x.a.expiresAt, timezone: x.timezone }, x.club, locale) } : null;
  }

  /** Text für Mails, die unabhängig von `notify_email` rausgehen. `null`: nichts mehr zu senden (z. B. Einladung zurückgezogen). */
  private async systemMail(n: typeof s.notifications.$inferSelect, user: { id: string; name: string; email: string; locale?: string }): Promise<Mail | null> {
    const locale: Locale = toLocale(user.locale);
    const en = locale === "en";
    const [club] = await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, n.clubId));
    const clubName = club?.name ?? (en ? "Your club" : "Dein Verein");
    const p = n.payload as { invitationId?: string; playerName?: string };
    const web = this.cfg.WEB_URL;
    const fmt = (iso: string, tz: string) => formatLocal(new Date(iso), tz, intlLocale(locale));
    const mail = (subject: string, text: string): Mail => ({ to: user.email, subject: `OpenHockey: ${subject}`, text: `${en ? "Hello" : "Hallo"} ${user.name},\n\n${text}` });
    switch (n.kind) {
      case "invite_new": {
        // Link erst jetzt: kein Token liegt in der Outbox. Ein erneuter Versuch erzeugt einen neuen Link.
        if (!this.auth) throw new Error("Auth fehlt im Worker");
        const ctx = await this.auth.$context;
        const token = randomBytes(24).toString("base64url");
        await ctx.internalAdapter.createVerificationValue({ value: user.id, identifier: `reset-password:${token}`, expiresAt: new Date(Date.now() + INVITE_VALID_MS) });
        const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(`${web}/reset`)}`;
        // M7: Spielerkonto nennt den Spieler, damit eine falsch eingegebene E-Mail beim Empfänger auffällt.
        if (en) return mail(`Invitation to ${clubName}`, `${clubName} has invited you${p.playerName ? ` as the athlete ${p.playerName}` : ""} to OpenHockey. Use this link to set your password (valid for 7 days):\n${url}\n\nAfterwards, sign in at ${web}/ with your email address.${p.playerName ? `\n\nYou are not ${p.playerName}? Then ignore this email and let the club know.` : ""}`);
        const as = p.playerName ? ` als Athlet ${p.playerName}` : "";
        return mail(`Einladung zu ${clubName}`, `${clubName} hat dich${as} zu OpenHockey eingeladen. Mit diesem Link legst du dein Passwort fest (7 Tage gültig):\n${url}\n\nDanach meldest du dich unter ${web}/ mit deiner E-Mail an.${p.playerName ? `\n\nDu bist nicht ${p.playerName}? Dann ignoriere diese E-Mail und sag dem Verein Bescheid.` : ""}`);
      }
      case "invite_existing": {
        const token = randomBytes(24).toString("base64url");
        const [inv] = await this.db.update(s.clubInvitations).set({ tokenHash: createHash("sha256").update(token).digest("hex") })
          .where(and(eq(s.clubInvitations.id, p.invitationId ?? "00000000-0000-0000-0000-000000000000"), gt(s.clubInvitations.expiresAt, new Date()))).returning({ id: s.clubInvitations.id });
        if (!inv) return null; // zurückgezogen, bestätigt oder abgelaufen
        if (en) return mail(`Invitation to ${clubName}`, `${clubName} would like to add the club to your existing OpenHockey account${p.playerName ? ` (as the athlete account of ${p.playerName})` : ""}. Nothing happens until you confirm. Sign in and confirm or decline (valid for 7 days):\n${web}/invite?token=${token}\n\nIf you did not expect this invitation, ignore this email.`);
        return mail(`Einladung zu ${clubName}`, `${clubName} möchte dein bestehendes OpenHockey-Konto um den Verein ergänzen${p.playerName ? ` (als Athletenkonto von ${p.playerName})` : ""}. Bis du bestätigst, passiert nichts. Melde dich an und bestätige oder lehne ab (7 Tage gültig):\n${web}/invite?token=${token}\n\nWenn du die Einladung nicht erwartest, ignoriere diese E-Mail.`);
      }
      case "invite_notice":
        return mail(clubName, en ? `${clubName} uses OpenHockey with your account. Sign in: ${web}/` : `${clubName} nutzt OpenHockey mit deinem Konto. Anmelden: ${web}/`);
      case "erasure_request":
        return en
          ? mail(`Erasure request (${clubName})`, `Erasure of the data in OpenHockey was requested for ${p.playerName ?? "an athlete"}.\nPlease check (e.g. club membership) and anonymise under ${web}/stammdaten or reply to the person.`)
          : mail(`Löschantrag (${clubName})`, `Für ${p.playerName ?? "einen Athleten"} wurde die Löschung der Daten in OpenHockey beantragt.\nBitte prüfen (z. B. Vereinsmitgliedschaft) und unter ${web}/stammdaten anonymisieren oder der Person antworten.`);
      case "member_request_received": case "member_request_decided": {
        // M27 Teil C: Eingangsbestätigung sofort (beim Austritt der Nachweis, dass die Erklärung angekommen ist), später die Entscheidung.
        const q = n.payload as { request: MemberRequestKind; name: string; on?: string | null; accepted?: boolean; leave?: boolean; note?: string | null };
        return memberRequestMail(n.kind === "member_request_received", q, clubName, `${web}/konto/mitgliedschaft`, locale, mail);
      }
      case "applications_waiting": {
        const where = `${web}/mitglieder/antraege`;
        return en
          ? mail(`Membership applications are waiting (${clubName})`, `At least one membership application has been waiting for a decision for more than 14 days. Applications nobody decides on are deleted after 180 days.\nDecide here: ${where}`)
          : mail(`Aufnahmeanträge warten (${clubName})`, `Mindestens ein Aufnahmeantrag wartet seit mehr als 14 Tagen auf eine Entscheidung. Anträge, über die niemand entscheidet, werden nach 180 Tagen gelöscht.\nHier entscheiden: ${where}`);
      }
      case "applications_limit": {
        const where = `${web}/verwaltung/module/member_applications`;
        return en
          ? mail(`Very many membership applications (${clubName})`, `An unusual number of membership applications has arrived within 24 hours. OpenHockey is not accepting more for now. If this is not a membership drive, someone may be misusing the form: you can take it offline for a while here: ${where}`)
          : mail(`Sehr viele Aufnahmeanträge (${clubName})`, `In 24 Stunden sind ungewöhnlich viele Aufnahmeanträge eingegangen. OpenHockey nimmt vorerst keine weiteren an. Falls gerade keine Werbeaktion läuft, missbraucht vielleicht jemand das Formular. Hier könnt ihr es eine Weile abschalten: ${where}`);
      }
      case "office_changed": {
        // M26: Sicherheitshinweis wie beim zweiten Faktor, immer per Mail.
        const q = n.payload as { change?: string; provider?: string };
        const linked = q.change === "linked";
        const name = q.provider ?? "?";
        return en
          ? mail(linked ? "Club account linked" : "Club account unlinked", `${linked ? `Your OpenHockey account is now linked to your ${name} account at ${clubName}. You can use it to sign in.` : `Your OpenHockey account is no longer linked to your ${name} account at ${clubName}. You sign in with your password.`}\n\nThat wasn't you? Set a new password right away (${web}/forgot) and let your club know.`)
          : mail(linked ? "Vereinskonto verknüpft" : "Vereinskonto getrennt", `${linked ? `Dein OpenHockey-Konto ist jetzt mit deinem Konto bei ${name} (${clubName}) verknüpft. Du kannst dich damit anmelden.` : `Dein OpenHockey-Konto ist nicht mehr mit deinem Konto bei ${name} (${clubName}) verknüpft. Du meldest dich mit deinem Passwort an.`}\n\nDas warst du nicht? Setze sofort ein neues Passwort (${web}/forgot) und sag deinem Verein Bescheid.`);
      }
      case "office_secret_expires": {
        const q = n.payload as { provider?: string; on?: string };
        const on = q.on ? new Date(`${q.on}T12:00:00Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" }) : "?";
        const where = `${web}/verwaltung/module/office`;
        return en
          ? mail(`Credentials expire soon (${clubName})`, `The client secret for ${q.provider ?? "?"} expires on ${on}. After that nobody can sign in with the club account and the club calendar there is no longer updated; passwords keep working.\nCreate a new one there and enter it here: ${where}`)
          : mail(`Zugangsdaten laufen ab (${clubName})`, `Das Client-Geheimnis für ${q.provider ?? "?"} läuft am ${on} ab. Danach kann sich niemand mehr mit dem Vereinskonto anmelden und der Vereinskalender dort bleibt stehen, Passwörter funktionieren weiter.\nBitte dort ein neues erstellen und hier eintragen: ${where}`);
      }
      case "office_calendar_failed": {
        // M26 Teil B: ein Hinweis je Störung (`office-calendar.ts`).
        const q = n.payload as { provider?: string; error?: string };
        const name = q.provider ?? "?";
        const where = `${web}/verwaltung/module/office_calendar`;
        const text = q.error === "gone"
          ? (en ? `The OpenHockey calendar at ${name} no longer exists. Connect it again to create a new one.` : `Den Kalender von OpenHockey gibt es bei ${name} nicht mehr. Verbindet ihn neu, dann legt OpenHockey einen neuen an.`)
          : q.error === "reauth"
            ? (en ? `${name} no longer accepts the access to the club calendar, for example because the password or the secret changed. Until you connect it again, events there are not updated.` : `${name} nimmt den Zugang zum Vereinskalender nicht mehr an, zum Beispiel weil sich dort Passwort oder Geheimnis geändert haben. Bis ihr ihn neu verbindet, werden die Termine dort nicht aktualisiert.`)
            : (en ? `${name} has not been reachable for several days. Events in the club calendar may be out of date; OpenHockey keeps trying.` : `${name} ist seit mehreren Tagen nicht erreichbar. Termine im Vereinskalender können veraltet sein, OpenHockey versucht es weiter.`);
        return en ? mail(`Club calendar not working (${clubName})`, `${text}\nCheck here: ${where}`) : mail(`Vereinskalender gestört (${clubName})`, `${text}\nHier prüfen: ${where}`);
      }
      case "connection_failed": {
        // M23: ein Hinweis je Störung (`connection-sync.ts`).
        const q = n.payload as { name?: string; error?: string };
        const name = q.name ?? "?";
        const where = `${web}/verwaltung/module/connections`;
        if (q.error === "reauth") return en
          ? mail(`Connection not working (${clubName})`, `The connection “${name}” rejects the credentials. No new games are fetched until they are entered again.\nCheck here: ${where}`)
          : mail(`Anschluss gestört (${clubName})`, `Der Anschluss „${name}“ lehnt die Zugangsdaten ab. Bis sie neu eingetragen sind, kommen keine neuen Spiele.\nHier prüfen: ${where}`);
        return en
          ? mail(`Connection not working (${clubName})`, `The connection “${name}” has not been reachable for several days. OpenHockey keeps trying.\nCheck here: ${where}`)
          : mail(`Anschluss gestört (${clubName})`, `Der Anschluss „${name}“ ist seit mehreren Tagen nicht erreichbar. OpenHockey versucht es weiter.\nHier prüfen: ${where}`);
      }
      case "carpool_cancelled": {
        const q = n.payload as { teamName?: string; startsAt?: string; departurePlace?: string; departsAt?: string; timezone?: string };
        const tz = q.timezone ?? "Europe/Berlin";
        const when = q.startsAt ? fmt(q.startsAt, tz) : "";
        const dep = q.departsAt ? `, ${fmt(q.departsAt, tz)}` : "";
        if (en) return mail(`Carpool cancelled: ${q.teamName ?? clubName}, ${when}`,
          `The carpool for ${p.playerName ?? "your child"} to ${q.teamName ?? ""} on ${when} (from ${q.departurePlace ?? "?"}${dep}) is cancelled because the driver deleted their account.\nPlease arrange the ride again: ${web}/`);
        return mail(`Fahrgemeinschaft entfällt: ${q.teamName ?? clubName}, ${when}`,
          `Die Fahrgemeinschaft für ${p.playerName ?? "dein Kind"} zum Termin ${q.teamName ?? ""} am ${when} (ab ${q.departurePlace ?? "?"}${dep}) entfällt, weil die fahrende Person ihr Konto gelöscht hat.\nBitte die Fahrt neu organisieren: ${web}/`);
      }
      case "helper_freed": {
        const q = n.payload as { kind?: string; teamName?: string; startsAt?: string; timezone?: string };
        const when = q.startsAt ? fmt(q.startsAt, q.timezone ?? "Europe/Berlin") : "";
        if (en) return mail(`Helper duty open again: ${q.teamName ?? clubName}, ${when}`,
          `The helper duty “${q.kind ?? "?"}” for ${q.teamName ?? ""} on ${when} is open again because the assigned person deleted their account.\nPlease fill it: ${web}/`);
        return mail(`Helferdienst wieder offen: ${q.teamName ?? clubName}, ${when}`,
          `Der Helferdienst „${q.kind ?? "?"}“ zum Termin ${q.teamName ?? ""} am ${when} ist wieder offen, weil die eingetragene Person ihr Konto gelöscht hat.\nBitte neu besetzen: ${web}/`);
      }
      case "age_limit_notice": {
        const q = n.payload as { limit?: number; limitDate?: string };
        const limit = q.limit ?? 16;
        if (en) {
          const d = q.limitDate ? q.limitDate.split("-").reverse().join("/") : "soon";
          const kid = p.playerName ?? "Your child", k = p.playerName ?? "your child";
          return mail(`${kid} turns ${limit}`,
            `${kid} turns ${limit} on ${d}. From then on, ${k} replies to events themselves and decides whether you keep seeing the events and may reply for ${k}.\n`
            + `For this, ${k} needs their own account with their own email address. Please ask the club for it if not done yet.\n\nOpenHockey: ${web}/`);
        }
        const d = q.limitDate ? q.limitDate.split("-").reverse().join(".") : "bald";
        return mail(`${p.playerName ?? "Dein Kind"} wird ${limit}`,
          `${p.playerName ?? "Dein Kind"} wird am ${d} ${limit} Jahre alt. Ab dann sagt ${p.playerName ?? "dein Kind"} selbst zu und entscheidet selbst, ob du die Termine weiter siehst und für ${p.playerName ?? "dein Kind"} antworten darfst.\n`
          + `Dafür braucht ${p.playerName ?? "dein Kind"} ein eigenes Konto mit eigener E-Mail. Bitte den Verein darum bitten, falls noch nicht geschehen.\n\nOpenHockey: ${web}/`);
      }
      case "career_reminder": {
        const q = n.payload as { playerId?: string; dueOn?: string };
        const [pl] = q.playerId ? await this.db.select({ id: s.players.id, firstName: s.players.firstName, userId: s.players.userId }).from(s.players)
          .where(and(eq(s.players.id, q.playerId), eq(s.players.clubId, n.clubId), isNull(s.players.anonymizedAt))) : [];
        if (!pl) return null; // inzwischen anonymisiert: keine Datei mehr
        // Seit dem Einreihen kann sich der Zugang geändert haben oder der Spieler wieder ein Team haben.
        const now = new Date();
        if (!(await formerSince(this.db, [pl.id], now, "UTC")).has(pl.id) || !(await careerHolders(this.db, n.clubId, [pl.id], now)).get(pl.id)?.includes(user.id)) return null;
        const self = pl.userId === user.id;
        // Mit Verein: Nach einem Wechsel ist oft schon der neue ausgewählt, dort gibt es diesen Spieler nicht.
        const link = `${web}/spieler/${pl.id}?club=${encodeURIComponent(n.clubId)}`;
        if (en) {
          const due = q.dueOn ? ` The club may delete the data from ${q.dueOn.split("-").reverse().join("/")}.` : " The club may delete the data at some point.";
          return mail(self ? "Save your career file" : `Save ${pl.firstName}'s career file`,
            `${self ? "You are" : `${pl.firstName} is`} no longer in a team at ${clubName}.${due} After that, stations, achievements and results cannot be restored.\n`
            + `Download the career file before then and keep it. A new club that uses OpenHockey can read it in:\n${link}\n\nAlready saved? Then there is nothing to do.`);
        }
        const due = q.dueOn ? ` Ab dem ${q.dueOn.split("-").reverse().join(".")} kann der Verein die Daten löschen.` : " Der Verein kann die Daten irgendwann löschen.";
        return mail(self ? "Sichere deine Karrieredatei" : `Karrieredatei von ${pl.firstName} sichern`,
          `${self ? "Du bist" : `${pl.firstName} ist`} bei ${clubName} in keinem Team mehr.${due} Danach lassen sich Stationen, Erfolge und Ergebnisse nicht wiederherstellen.\n`
          + `Lade die Karrieredatei vorher herunter und hebe sie auf. Ein neuer Verein mit OpenHockey kann sie einlesen:\n${link}\n\nSchon gesichert? Dann ist nichts zu tun.`);
      }
      case "mfa_changed": {
        // Sicherheitshinweis: immer per Mail, damit eine fremde Änderung auffällt.
        const change = (n.payload as { change?: TwoFactorChange }).change ?? "reset";
        const what: Record<TwoFactorChange, [string, string]> = {
          on: ["Der zweite Faktor für dein Konto ist eingerichtet. Alle anderen Anmeldungen wurden beendet.", "The second factor for your account is set up. All other sessions were signed out."],
          off: ["Der zweite Faktor für dein Konto wurde abgeschaltet.", "The second factor for your account was turned off."],
          codes: ["Für dein Konto wurden neue Wiederherstellungscodes erstellt. Die alten gelten nicht mehr.", "New recovery codes were created for your account. The old ones no longer work."],
          reset: ["Der zweite Faktor für dein Konto wurde zurückgesetzt, alle Anmeldungen wurden beendet. Du meldest dich wieder nur mit deinem Passwort an.", "The second factor for your account was reset and all sessions were signed out. You now sign in with your password only."],
        };
        return en
          ? mail("Your second factor has changed", `${what[change][1]}\n\nThat wasn't you? Set a new password right away (${web}/forgot) and let your club know.`)
          : mail("Dein zweiter Faktor wurde geändert", `${what[change][0]}\n\nDas warst du nicht und hast es nicht erbeten? Setze sofort ein neues Passwort (${web}/forgot) und sag deinem Verein Bescheid.`);
      }
      case "sensitive_grant": {
        // #325: neuer Zugriff auf sensible Daten über eine Gruppe. Name erst beim Versand: Er steht nicht im Postausgang.
        const q = n.payload as { personId?: string; groups?: string[]; actions?: string[] };
        const [person] = q.personId ? await this.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, q.personId)) : [];
        if (!person) return null;
        const groups = (q.groups ?? []).join(", ");
        const list = actionLabels(q.actions ?? []).map((x) => `- ${en ? translateServerText(x, "en") : x}`).join("\n");
        return en
          ? mail(`New access to sensitive data (${clubName})`, `${person.name} now has access to sensitive data through a group (${groups}):\n${list}\n\nAll admins of the club receive this email. Not intended? Remove the person from the group: ${web}/gruppen`)
          : mail(`Neuer Zugriff auf sensible Daten (${clubName})`, `${person.name} hat über eine Gruppe (${groups}) neu Zugriff auf sensible Daten:\n${list}\n\nDiese Mail bekommen alle Admins des Vereins. Nicht gewollt? Nimm die Person wieder aus der Gruppe: ${web}/gruppen`);
      }
      case "finance_iban_changed": {
        // M29: Name und IBAN stehen nicht im Postausgang, die Nummer auch nicht in der Mail.
        const q = n.payload as { personId?: string; account?: string };
        const [person] = q.personId ? await this.db.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, q.personId)) : [];
        const who = person?.name ?? (en ? "A person without an account" : "Eine Person ohne Konto");
        return en
          ? mail(`Bank details changed (${clubName})`, `${who} entered or changed the IBAN of the account “${q.account}”. New invoices ask payers to transfer to it.\n\nAll admins and everyone allowed to change bank details receive this email. Not intended? Check the account right away: ${web}/finanzen/einstellungen`)
          : mail(`Bankverbindung geändert (${clubName})`, `${who} hat die IBAN des Kontos „${q.account}“ eingetragen oder geändert. Neue Rechnungen nennen sie für die Überweisung.\n\nDiese Mail bekommen alle Admins und alle, die Bankverbindungen ändern dürfen. Nicht gewollt? Prüfe das Konto sofort: ${web}/finanzen/einstellungen`);
      }
      case "consent_revoked":
        return en
          ? mail(`Consent withdrawn (${clubName})`, `Consent to data processing in OpenHockey was withdrawn for ${p.playerName ?? "an athlete"}.\nPlease check under ${web}/stammdaten how to proceed.`)
          : mail(`Einwilligung widerrufen (${clubName})`, `Für ${p.playerName ?? "einen Athleten"} wurde die Einwilligung zur Datenverarbeitung in OpenHockey widerrufen.\nBitte unter ${web}/stammdaten prüfen, wie es weitergeht.`);
    }
    return null;
  }

  async runOnce(limit = 50): Promise<{ sent: number; failed: number }> {
    const guard = (ch: "email" | "push", run: () => Promise<{ sent: number; failed: number }>) => {
      if (this.busy[ch]) return Promise.resolve({ sent: 0, failed: 0 });
      this.busy[ch] = true;
      return run().finally(() => { this.busy[ch] = false; });
    };
    const [m, p] = await Promise.all([guard("email", () => this.runEmail(this.emailBatch(limit))), guard("push", () => this.runPush(limit))]);
    return { sent: m.sent + p.sent, failed: m.failed + p.failed };
  }

  /** Mails je Takt (15 s), damit eine Grenze des Mailanbieters je Minute eingehalten wird. */
  private emailBatch(limit: number): number {
    const perMinute = mailRatePerMinute(this.cfg);
    return perMinute ? Math.max(1, Math.min(limit, Math.floor(perMinute / 4))) : limit;
  }

  /**
   * Kurz beanspruchen: Zeilen für LEASE_MS "reservieren", Transaktion endet sofort. Fällig nach der Uhr der Datenbank: `new Date()` ist auf
   * Millisekunden abgeschnitten, eine gerade eingereihte Zeile (Mikrosekunden) galt sonst manchmal als noch nicht fällig.
   */
  private claim(channel: "email" | "push", limit: number) {
    return this.db.transaction(async (tx) => {
      const ids = (await tx.select({ id: s.notifications.id }).from(s.notifications)
        .where(and(eq(s.notifications.status, "pending"), eq(s.notifications.channel, channel), lte(s.notifications.nextAttemptAt, sql`now()`)))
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
        if (n.confirmationId) { // M27 Teil D: Empfänger ohne Konto
          const m = await this.applicationMail(n.confirmationId, n.kind);
          if (m) await this.send(m);
          await this.markSent(n.id);
          sent++;
          continue;
        }
        const [user] = await this.db.select().from(s.users).where(eq(s.users.id, n.userId!));
        if (!user) throw new Error("Empfänger existiert nicht mehr");
        // Konten aus einer Testverein-Datei: Mail aus und eine Adresse, die es nicht gibt. Nur bewusst verschickte Einladungen gehen raus.
        const unreachable = !user.notifyEmail && isTestEmail(user.email) && !n.kind.startsWith("invite_");
        if (SYSTEM_MAIL_KINDS.has(n.kind) && !unreachable) {
          const m = await this.systemMail(n, user);
          if (m) await this.send(m);
        } else if (user.notifyEmail && (!isReminderKind(n.kind) || user.notifyReminders)) await this.send(buildMail(n.kind, n.payload as Payload, user, this.cfg.WEB_URL, n.clubId));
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
    const [user] = await this.db.select().from(s.users).where(eq(s.users.id, n.userId!));
    if (!user) throw new Error("Empfänger existiert nicht mehr");
    // Zum Sendezeitpunkt abgeschaltet oder alle Geräte weg: wie bei der Mail erledigt, nichts senden.
    const subs = user.notifyPush && (!isReminderKind(n.kind) || user.notifyReminders) ? await this.db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, user.id)) : [];
    if (subs.length === 0) { await this.markSent(n.id); return "sent"; }
    const msg = buildPush(n.kind, n.payload as any, n.clubId, toLocale(user.locale));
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
