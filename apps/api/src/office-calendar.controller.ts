import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, count, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { can, OFFICE_NAMES, OFFICE_PROVIDERS, type ActorContext, type OfficeProviderId } from "@openhockey/shared";
import { decryptSecret, encryptSecret, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { CloudAuthError, CloudUnavailableError } from "./adapters/errors";
import { CalendarGoneError, EntryRejectedError } from "./adapters/office/calendar";
import { ForeignAccountError, NoCalendarAccessError, type OfficeProviders } from "./adapters/office/oidc";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import type { Config } from "./config";
import { parse, pgCode, requireActor } from "./http";
import { RequiresModule } from "./module-key";
import { beginOffice, logOfficeProblem, officeClient, officeRedirectUri, officeSecrets, takeOfficeState, type OfficeAccount } from "./office";
import type { OfficeCalendarSync } from "./office-calendar";
import { CONFIG, DB, OFFICE_CALENDAR, OFFICE_PROVIDERS as PROVIDERS } from "./tokens";

const providerId = z.enum(OFFICE_PROVIDERS);
const completeSchema = z.object({ code: z.string().min(1).max(4000), state: z.string().max(100), iss: z.string().max(300).optional() }).strict();
const removeSchema = z.object({ keepEvents: z.boolean() }).strict();
const unreachable = () => new HttpException("Der Anbieter ist gerade nicht erreichbar. Bitte später erneut versuchen.", 424);
const NOT_SET_UP = "Bitte zuerst unter „Vereinskonto“ den Zugang beim Anbieter eintragen.";

/** M26 Teil B: Vereinskalender beim Anbieter verbinden, abgleichen und trennen (nur `club:settings`). Zugänge werden nie ausgegeben. */
@ApiTags("office")
@Controller("club/office")
@UseGuards(AuthGuard)
@RequiresModule("office_calendar")
export class OfficeCalendarController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(PROVIDERS) private readonly office: OfficeProviders, @Inject(OFFICE_CALENDAR) private readonly sync: OfficeCalendarSync) {}

  private admin(req: SignedInRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }
  private async account(clubId: string, provider: string): Promise<OfficeAccount> {
    const [a] = await this.db.select().from(s.officeAccounts).where(and(eq(s.officeAccounts.clubId, clubId), eq(s.officeAccounts.provider, provider)));
    if (!a) throw new ConflictException(NOT_SET_UP);
    return a;
  }
  private async calendar(clubId: string, provider: string) {
    const [c] = await this.db.select().from(s.officeCalendars).where(and(eq(s.officeCalendars.clubId, clubId), eq(s.officeCalendars.provider, provider)));
    return c ?? null;
  }

  @Get("calendar")
  async list(@Req() req: SignedInRequest) {
    const a = this.admin(req);
    const accounts = await this.db.select({ provider: s.officeAccounts.provider }).from(s.officeAccounts).where(eq(s.officeAccounts.clubId, a.clubId));
    const m = s.officeCalendarEvents, c = s.officeCalendars;
    const rows = await this.db.select().from(c).where(eq(c.clubId, a.clubId));
    const written = await this.db.select({ id: m.calendarId, n: count() }).from(m).innerJoin(c, eq(c.id, m.calendarId)).where(and(eq(c.clubId, a.clubId), isNotNull(m.remoteId))).groupBy(m.calendarId);
    return {
      providers: OFFICE_PROVIDERS.filter((id) => accounts.some((x) => x.provider === id)).map((id) => {
        const r = rows.find((x) => x.provider === id);
        return { id, name: OFFICE_NAMES[id], calendar: r ? { account: r.accountLabel, connectedAt: r.connectedAt, lastSyncAt: r.lastSyncAt, error: r.lastError as "reauth" | "unavailable" | "gone" | null, written: written.find((x) => x.id === r.id)?.n ?? 0, pending: r.pending } : null };
      }),
    };
  }

  @Post(":provider/calendar/connect")
  @HttpCode(200)
  async connect(@Param("provider") raw: string, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    const account = await this.account(a.clubId, parse(providerId, raw, "provider"));
    if (req.switchedFrom) throw new ForbiddenException("Im Rollenwechsel lässt sich kein Kalender verbinden.");
    const { url } = await beginOffice(this.db, this.cfg, this.office, account, "calendar", a.userId).catch((e: unknown) => { logOfficeProblem(e); throw unreachable(); });
    return { url };
  }

  /** Rückkehr vom Anbieter. Dasselbe Konto behält seinen Kalender, ein anderes bekommt einen neuen. */
  @Post("calendar/complete")
  @HttpCode(200)
  async complete(@Body() body: unknown, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    const v = parse(completeSchema, body ?? {});
    const st = await takeOfficeState(this.db, v.state, "calendar", a.userId);
    if (!st || st.clubId !== a.clubId) throw new BadRequestException("Das Verbinden ist abgelaufen oder gehört zu einem anderen Verein. Bitte in der Verwaltung neu beginnen.");
    const account = await this.account(st.clubId, st.provider);
    const provider = this.office[st.provider as OfficeProviderId], client = officeClient(account, this.cfg.APP_SECRET);
    const [club] = await this.db.select({ name: s.clubs.name, tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, a.clubId));
    const [user] = await this.db.select({ locale: s.users.locale }).from(s.users).where(eq(s.users.id, a.userId));
    try {
      const got = await provider.connectCalendar(client, officeRedirectUri(this.cfg.WEB_URL), v, officeSecrets(st, this.cfg.APP_SECRET));
      const before = await this.calendar(a.clubId, st.provider);
      const keep = before?.accountSubject === got.subject && (await provider.calendar.exists(got.accessToken, before.calendarId)) ? before : null;
      const calendarId = keep?.calendarId ?? (await provider.calendar.create(got.accessToken, `OpenHockey – ${club!.name}`.slice(0, 200), club!.tz));
      const now = new Date();
      const set = { accountSubject: got.subject, accountLabel: got.label, refreshTokenEnc: encryptSecret(got.refreshToken, this.cfg.APP_SECRET), locale: user!.locale, connectedAt: now, connectedBy: a.userId,
        nextSyncAt: now, lockedUntil: null, checkedAt: null, lastError: null, failingSince: null, notifiedAt: null };
      try {
        await writeWithAudit(this.db, a, "club:settings", { op: "office-calendar-connect", provider: st.provider }, async (tx) => {
          const t = s.officeAccounts, c = s.officeCalendars;
          // Hat der Verein den Zugang inzwischen entfernt oder geändert, gilt die Antwort nicht mehr.
          const [cur] = await tx.select({ directory: t.directory, clientId: t.clientId }).from(t).where(and(eq(t.clubId, a.clubId), eq(t.provider, st.provider))).for("update");
          if (cur?.directory !== account.directory || cur.clientId !== account.clientId) throw new ConflictException(NOT_SET_UP);
          if (keep && (await tx.update(c).set(set).where(eq(c.id, keep.id)).returning({ id: c.id })).length) return;
          await tx.delete(c).where(and(eq(c.clubId, a.clubId), eq(c.provider, st.provider)));
          await tx.insert(c).values({ clubId: a.clubId, provider: st.provider, calendarId, ...set });
        });
      } catch (e) {
        // Den gerade angelegten, leeren Kalender nicht liegen lassen.
        if (!keep) await provider.calendar.drop(got.accessToken, calendarId).catch(logOfficeProblem);
        throw pgCode(e) === "23505" ? new ConflictException("Der Kalender wurde gerade schon verbunden.") : e;
      }
      return { name: OFFICE_NAMES[st.provider as OfficeProviderId], account: got.label };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      logOfficeProblem(e);
      if (e instanceof ForeignAccountError) throw new BadRequestException("Dieses Konto gehört nicht zum Verein. Bitte mit dem Vereinskonto anmelden, nicht mit einem privaten.");
      if (e instanceof NoCalendarAccessError) throw new BadRequestException("Der Zugriff auf den Kalender wurde nicht erlaubt. Bitte neu verbinden und dort allen Freigaben zustimmen.");
      if (e instanceof CalendarGoneError || e instanceof EntryRejectedError) throw new BadRequestException("In diesem Konto lässt sich kein Kalender anlegen. Bitte ein Konto mit Kalender nehmen.");
      if (e instanceof CloudAuthError) throw new BadRequestException("Der Anbieter hat die Verbindung abgelehnt. Bitte prüfen, ob der Kalenderdienst dort freigeschaltet ist und die Zugangsdaten stimmen.");
      if (e instanceof CloudUnavailableError) throw unreachable();
      throw e;
    }
  }

  /** „Jetzt abgleichen“: schreibt die nächsten Termine sofort, den Rest übernimmt der Worker. */
  @Post(":provider/calendar/sync")
  @HttpCode(200)
  async run(@Param("provider") raw: string, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    const c = await this.calendar(a.clubId, parse(providerId, raw, "provider"));
    if (!c) throw new NotFoundException();
    if (!(await this.sync.sync(c.id, { manual: true }))) throw new ConflictException("Der Abgleich läuft gerade. Bitte in ein paar Minuten noch einmal schauen.");
    return this.list(req);
  }

  @Delete(":provider/calendar")
  @HttpCode(200)
  async remove(@Param("provider") raw: string, @Body() body: unknown, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    const provider = parse(providerId, raw, "provider");
    const { keepEvents } = parse(removeSchema, body ?? {});
    const c = await this.calendar(a.clubId, provider);
    if (!c) throw new NotFoundException();
    const office = this.office[provider];
    const account = await this.account(a.clubId, provider);
    let refreshToken: string | null = null;
    try { refreshToken = decryptSecret(c.refreshTokenEnc, this.cfg.APP_SECRET); } catch { /* anderes APP_SECRET */ }
    const client = refreshToken ? officeClient(account, this.cfg.APP_SECRET) : null;
    if (!keepEvents) {
      try {
        if (!client || !refreshToken) throw new CloudAuthError("nicht lesbar");
        const access = await office.refresh(client, refreshToken);
        refreshToken = access.refreshToken;
        await office.calendar.drop(access.accessToken, c.calendarId);
      } catch (e) {
        logOfficeProblem(e);
        // Nicht still trennen: Sonst blieben Termine stehen, die verschwinden sollten.
        throw new HttpException("Der Kalender ließ sich beim Anbieter nicht löschen. Bitte später erneut versuchen, oder trennen und den Kalender dort selbst löschen.", 424);
      }
    }
    await writeWithAudit(this.db, a, "club:settings", { op: "office-calendar-remove", provider, keepEvents }, async (tx) => { await tx.delete(s.officeCalendars).where(eq(s.officeCalendars.id, c.id)); });
    if (client && refreshToken) await office.revoke(client, refreshToken);
    return this.list(req);
  }
}
