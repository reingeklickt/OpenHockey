import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { and, asc, count, countDistinct, desc, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";
import {
  APPLICATION_CONFIRM_DAYS, applicationAnswerSchema, applicationDataSchema, applicationSlugSchema, applicationSubmitSchema, applicationTokenSchema, confirmersOf, isMinorOn, localDate, plainName,
} from "@openhockey/shared";
import { clubAdminIds, enqueueApplicationMail, enqueueSystemMail, loadModules, schema as s, type Db } from "@openhockey/db";
import { areaNames } from "./member-access";
import type { Config } from "./config";
import { parse } from "./http";
import { requestLocale } from "./i18n-filter";
import { PublicThrottlerGuard } from "./public-guard";
import { hashToken, isTokenFormat } from "./secret-token";
import { CONFIG, DB } from "./tokens";

const DAY = 86_400_000;
/**
 * Notgrenze je Verein in 24 Stunden. Bewusst hoch: Die eigentliche Grenze gilt je Absenderadresse, eine niedrige je Verein könnte ein
 * Angreifer nutzen, um echte Anträge auszusperren (F8).
 */
export const APPLICATIONS_PER_DAY = 200;
/** #482: So viele unbestätigte Anträge in 24 Stunden je E-Mail-Adresse. Wer bestätigt, kann sofort weitere stellen. */
export const UNCONFIRMED_PER_EMAIL = 3;
const LINK_GONE = "Dieser Link gilt nicht mehr. Vielleicht ist die Frist abgelaufen oder der Antrag wurde gelöscht.";
const a = s.memberApplications, c = s.applicationConfirmations, ms = s.memberSettings;

/**
 * M27 Teil D: Aufnahmeantrag ohne Konto. Öffentliche Routen laufen nicht durch `AuthGuard`, deshalb prüft der Controller das Modul selbst
 * (F14). Nichts hier verrät, ob jemand schon Mitglied ist: Die Antwort auf einen gültigen Antrag ist immer gleich (F13).
 */
@ApiTags("public")
@Controller("public")
@UseGuards(PublicThrottlerGuard)
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class PublicApplicationsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  /** Veröffentlichtes Formular oder 404, auch wenn es nur am Modul, an der Kennung oder an der Einstellung des Servers liegt. */
  private async form(slug: string) {
    const ok = applicationSlugSchema.safeParse(slug);
    if (!ok.success || !this.cfg.TRUSTED_PROXIES) throw new NotFoundException();
    const [club] = await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone }).from(ms).innerJoin(s.clubs, eq(s.clubs.id, ms.clubId))
      .where(and(eq(ms.applicationSlug, ok.data), eq(ms.applicationPublished, true)));
    if (!club || !(await loadModules(this.db, club.id)).has("member_applications")) throw new NotFoundException();
    const [text] = await this.db.select().from(s.applicationTexts).where(eq(s.applicationTexts.clubId, club.id)).orderBy(desc(s.applicationTexts.version)).limit(1);
    const t = s.membershipTypes;
    const types = await this.db.select({ id: t.id, name: t.name }).from(t).where(and(eq(t.clubId, club.id), eq(t.inApplication, true), isNull(t.archivedAt))).orderBy(asc(t.sort), asc(t.name));
    if (!text || !types.length) throw new NotFoundException();
    return { club, text, types, areas: await areaNames(this.db, club.id), today: localDate(new Date(), club.timezone) };
  }

  @Get("membership-applications/:slug")
  async show(@Param("slug") slug: string) {
    const f = await this.form(slug);
    return { club: f.club.name, version: f.text.version, statutes: f.text.statutes, privacy: f.text.privacy, types: f.types, areas: f.areas, today: f.today };
  }

  /** Speichert den Antrag und verschickt genau eine E-Mail: an die Person, die ihn stellt. Die Grenze lässt auch einen Anmeldetag im Vereins-WLAN zu. */
  @Post("membership-applications/:slug")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 3600_000 } })
  async submit(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Parameters<typeof requestLocale>[0]) {
    const input = parse(applicationSubmitSchema, body);
    const f = await this.form(slug);
    const data = parse(applicationDataSchema(f.today), input.data);
    if (input.version !== f.text.version) throw new ConflictException("Der Verein hat die Hinweise gerade geändert. Bitte lies sie noch einmal und sende den Antrag danach ab.");
    if (data.persons.some((p) => !f.types.some((t) => t.id === p.typeId))) throw new BadRequestException("Diese Mitgliedsart steht nicht mehr zur Wahl. Bitte die Seite neu laden.");
    if (data.persons.some((p) => p.areaIds.some((id) => !f.areas.some((x) => x.id === id)))) throw new BadRequestException("Diese Abteilung steht nicht mehr zur Wahl. Bitte die Seite neu laden.");
    if (input.website) return { ok: true }; // Das versteckte Feld füllt nur ein Programm aus.
    const full = await this.db.transaction(async (tx) => {
      // Sperre je Verein, damit Zählen und Speichern zusammenpassen und der Hinweis an die Admins nur einmal am Tag hinausgeht.
      const [set] = await tx.select({ notified: ms.applicationLimitNotifiedAt }).from(ms).where(eq(ms.clubId, f.club.id)).for("update");
      // #502: Noch einmal gesendet, weil die Antwort verloren ging. Der Antrag ist gespeichert, die E-Mail unterwegs.
      if (input.id && (await tx.select({ id: a.id }).from(a).where(eq(a.id, input.id))).length) return false;
      const since = new Date(Date.now() - DAY);
      const [n] = await tx.select({ n: count() }).from(a).where(and(eq(a.clubId, f.club.id), gt(a.createdAt, since)));
      if (n!.n >= APPLICATIONS_PER_DAY) {
        if (!set?.notified || set.notified < since) {
          await tx.update(ms).set({ applicationLimitNotifiedAt: new Date() }).where(eq(ms.clubId, f.club.id));
          await enqueueSystemMail(tx, f.club.id, await clubAdminIds(tx, f.club.id), "applications_limit");
        }
        return true;
      }
      // #482: Niemand soll mit dem Formular fremde Postfächer füllen. Nach außen dieselbe Antwort, gespeichert und verschickt wird nichts.
      const people = confirmersOf(data, f.today), emails = [...new Set(people.map((p) => p.email.toLowerCase()))];
      const busy = await tx.select({ email: sql<string>`lower(${c.email})` }).from(c).innerJoin(a, eq(a.id, c.applicationId))
        .where(and(inArray(sql`lower(${c.email})`, emails), isNull(c.confirmedAt), gt(a.createdAt, since))).groupBy(sql`lower(${c.email})`).having(gte(countDistinct(a.id), UNCONFIRMED_PER_EMAIL));
      if (busy.length) return false;
      const [row] = await tx.insert(a).values({ id: input.id, clubId: f.club.id, textVersion: f.text.version, locale: requestLocale(req), data, expiresAt: new Date(Date.now() + APPLICATION_CONFIRM_DAYS * DAY) }).returning({ id: a.id });
      const saved = await tx.insert(c).values(people.map((x, position) => ({ clubId: f.club.id, applicationId: row!.id, position, ...x }))).returning({ id: c.id, position: c.position });
      await enqueueApplicationMail(tx, f.club.id, saved.filter((p) => p.position === 0).map((p) => p.id), "application_confirm");
      return false;
    });
    if (full) throw new HttpException("Gerade gehen ungewöhnlich viele Anträge ein. Bitte versuche es morgen noch einmal oder wende dich direkt an den Verein.", 429);
    return { ok: true };
  }

  private async byToken(token: string) {
    if (!isTokenFormat(token)) throw new NotFoundException(LINK_GONE);
    const [x] = await this.db.select({ c, a, club: s.clubs.name, timezone: s.clubs.timezone }).from(c).innerJoin(a, eq(a.id, c.applicationId)).innerJoin(s.clubs, eq(s.clubs.id, c.clubId)).where(eq(c.tokenHash, hashToken(token)));
    if (!x || !(await loadModules(this.db, x.a.clubId)).has("member_applications")) throw new NotFoundException(LINK_GONE);
    return x;
  }

  /** Was hinter dem Link steht. Ändert nichts: Virenscanner öffnen Links, bestätigen darf erst der Knopf. */
  @Post("membership-confirmations/preview")
  @HttpCode(200)
  async preview(@Body() body: unknown) {
    const x = await this.byToken(parse(applicationTokenSchema, body).token);
    if (x.c.confirmedAt) return { state: "done" as const, club: x.club };
    if (x.a.status !== "unconfirmed" || x.a.expiresAt <= new Date()) throw new NotFoundException(LINK_GONE);
    const data = x.a.data!, day = localDate(x.a.createdAt, x.timezone);
    const [text] = await this.db.select().from(s.applicationTexts).where(and(eq(s.applicationTexts.clubId, x.a.clubId), eq(s.applicationTexts.version, x.a.textVersion)));
    const types = await this.db.select({ id: s.membershipTypes.id, name: s.membershipTypes.name }).from(s.membershipTypes).where(eq(s.membershipTypes.clubId, x.a.clubId));
    const [others] = await this.db.select({ n: count() }).from(c).where(and(eq(c.applicationId, x.a.id), isNull(c.confirmedAt)));
    // Nur, wofür diese Person zustimmt. Anschrift, Geburtsdatum und wer noch zustimmen muss, bleiben weg: Der Link beweist nur ein Postfach.
    const mine = data.persons.filter((p) => (isMinorOn(p.birthDate, day) ? x.c.guardian : x.c.self && plainName(`${p.firstName} ${p.lastName}`) === plainName(x.c.name) && p.email === x.c.email));
    return {
      state: "ask" as const, club: x.club, name: x.c.name, guardian: x.c.guardian, first: x.c.position === 0, others: others!.n - 1, until: x.a.expiresAt, startsOn: data.startsOn,
      persons: mine.map((p) => ({ name: `${p.firstName} ${p.lastName}`, type: types.find((t) => t.id === p.typeId)?.name ?? null })), soleCustody: x.c.guardian && data.soleCustody,
      statutes: text!.statutes, privacy: text!.privacy,
    };
  }

  /** Bestätigen oder ablehnen. Erst die erste Bestätigung löst die E-Mails an die übrigen Personen aus. */
  @Post("membership-confirmations")
  @HttpCode(200)
  async answer(@Body() body: unknown) {
    const { token, agree } = parse(applicationAnswerSchema, body);
    const found = await this.byToken(token);
    return this.db.transaction(async (tx) => {
      const [app] = await tx.select().from(a).where(eq(a.id, found.a.id)).for("update");
      const [me] = app ? await tx.select().from(c).where(and(eq(c.id, found.c.id), eq(c.tokenHash, hashToken(token)))) : [];
      if (!app || !me) throw new NotFoundException(LINK_GONE);
      if (me.confirmedAt && agree) return { waiting: 0, again: true };
      if (me.confirmedAt || app.status !== "unconfirmed" || app.expiresAt <= new Date()) throw new NotFoundException(LINK_GONE);
      if (!agree) { await tx.delete(a).where(eq(a.id, app.id)); return { waiting: 0, deleted: true }; }
      await tx.update(c).set({ confirmedAt: new Date() }).where(eq(c.id, me.id));
      const all = await tx.select({ id: c.id, position: c.position, confirmedAt: c.confirmedAt }).from(c).where(eq(c.applicationId, app.id));
      const open = all.filter((x) => !x.confirmedAt);
      if (me.position === 0 && open.length) {
        await tx.update(a).set({ expiresAt: new Date(Date.now() + APPLICATION_CONFIRM_DAYS * DAY) }).where(eq(a.id, app.id));
        await enqueueApplicationMail(tx, app.clubId, open.map((x) => x.id), "application_confirm");
      }
      if (!open.length) {
        await tx.update(a).set({ status: "open", completedAt: new Date() }).where(eq(a.id, app.id));
        if (me.position !== 0) await enqueueApplicationMail(tx, app.clubId, all.filter((x) => x.position === 0).map((x) => x.id), "application_complete");
      }
      return { waiting: open.length };
    });
  }
}
