import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { fromNodeHeaders } from "better-auth/node";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { can, OFFICE_NAMES, OFFICE_PROVIDERS, officeDirectory, type ActorContext, type OfficeProviderId } from "@openhockey/shared";
import { encryptSecret, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { CloudAuthError, CloudUnavailableError } from "./adapters/errors";
import { ForeignAccountError, type OfficePerson, type OfficeProviders } from "./adapters/office/oidc";
import type { Auth } from "./auth";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import type { Config } from "./config";
import { invalidInput, isUuid, parse, pgCode, requireActor } from "./http";
import { AccountRoute, RequiresModule } from "./module-key";
import { activeOfficeAccount, beginOffice, identifyOffice, logOfficeProblem, officeRedirectUri, recordOfficeChange, takeOfficeState } from "./office";
import { AUTH, CONFIG, DB, OFFICE_PROVIDERS as PROVIDERS } from "./tokens";

const providerId = z.enum(OFFICE_PROVIDERS);
const credential = z.string().trim().min(1, "Pflichtfeld").max(300).regex(/^[\x21-\x7e]+$/, "Nur Buchstaben, Ziffern und Zeichen ohne Leerzeichen");
const accountSchema = z.object({
  directory: z.string().trim().min(1, "Pflichtfeld").max(253),
  clientId: credential,
  /** Leer: Das gespeicherte Geheimnis bleibt. */
  clientSecret: credential.optional(),
  secretExpiresOn: z.iso.date().nullish(),
  contractOn: z.iso.date(),
}).strict();
const linkSchema = z.object({ password: z.string().min(1).max(200) }).strict();
const completeSchema = z.object({ code: z.string().min(1).max(4000), state: z.string().max(100), iss: z.string().max(300).optional() }).strict();

/** 424 statt 502: Bei 5xx zeigt die Web-App nur eine allgemeine Meldung. */
const unreachable = () => new HttpException("Der Anbieter ist gerade nicht erreichbar. Bitte später erneut versuchen.", 424);
const NOT_SET_UP = "Der Verein bietet diese Anmeldung nicht an.";

/** M26: Anmeldeknöpfe der Startseite, ohne Anmeldung. Nennt nur die Anbieter, nie Domain, Verzeichnis oder Vereinsnamen. */
@ApiTags("office")
@Controller()
export class OfficeSignInController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get("office/providers")
  async providers(@Query("club") club?: string): Promise<{ clubId: string | null; providers: OfficeProviderId[] }> {
    const none = { clubId: null, providers: [] };
    if (club !== undefined && (typeof club !== "string" || !isUuid(club))) return none;
    const rows = await this.db.select({ clubId: s.officeAccounts.clubId, provider: s.officeAccounts.provider }).from(s.officeAccounts).where(club ? eq(s.officeAccounts.clubId, club) : undefined);
    const active: typeof rows = [];
    for (const r of rows) if (await activeOfficeAccount(this.db, r.clubId, r.provider)) active.push(r);
    // Ohne Angabe nur, wenn es eindeutig ist: Welche Vereine es hier sonst gibt, geht niemanden etwas an.
    const clubId = new Set(active.map((r) => r.clubId)).size === 1 ? active[0]!.clubId : null;
    return clubId ? { clubId, providers: OFFICE_PROVIDERS.filter((p) => active.some((r) => r.provider === p)) } : none;
  }
}

/** M26: Zugangsdaten des Vereins beim Anbieter. Das Geheimnis wird nie ausgegeben. */
@ApiTags("office")
@Controller("club/office")
@UseGuards(AuthGuard)
@RequiresModule("office")
export class OfficeSettingsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private admin(req: SignedInRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  @Get()
  async list(@Req() req: SignedInRequest) {
    const a = this.admin(req);
    const rows = await this.db.select().from(s.officeAccounts).where(eq(s.officeAccounts.clubId, a.clubId));
    const links = await this.db.select({ provider: s.officeIdentities.provider, n: count() }).from(s.officeIdentities).where(eq(s.officeIdentities.clubId, a.clubId)).groupBy(s.officeIdentities.provider);
    const calendars = await this.db.select({ provider: s.officeCalendars.provider }).from(s.officeCalendars).where(eq(s.officeCalendars.clubId, a.clubId));
    return {
      redirectUri: officeRedirectUri(this.cfg.WEB_URL),
      signInUrl: `${this.cfg.WEB_URL.replace(/\/+$/, "")}/?verein=${a.clubId}`,
      providers: OFFICE_PROVIDERS.map((id) => {
        const r = rows.find((x) => x.provider === id);
        return { id, name: OFFICE_NAMES[id], account: r ? { directory: r.directory, clientId: r.clientId, secretExpiresOn: r.secretExpiresOn, contractOn: r.contractOn, updatedAt: r.updatedAt } : null, linked: links.find((x) => x.provider === id)?.n ?? 0, calendar: calendars.some((x) => x.provider === id) };
      }),
    };
  }

  @Put(":provider")
  async save(@Param("provider") raw: string, @Body() body: unknown, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    const provider = parse(providerId, raw, "provider");
    const v = parse(accountSchema, body ?? {});
    const directory = officeDirectory(provider, v.directory);
    if (!directory) throw invalidInput(provider === "google" ? "Bitte die Domain des Vereins eintragen, zum Beispiel verein.example." : "Bitte die Verzeichnis-ID eintragen (32 Ziffern und Buchstaben mit Bindestrichen).");
    if (v.contractOn > new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10)) throw invalidInput("Der Vertrag zur Auftragsverarbeitung muss schon geschlossen sein.");
    const t = s.officeAccounts;
    const here = and(eq(t.clubId, a.clubId), eq(t.provider, provider));
    await writeWithAudit(this.db, a, "club:settings", { op: "office", provider, directory, contractOn: v.contractOn }, async (tx) => {
      const [old] = await tx.select().from(t).where(here).for("update");
      if (!old && !v.clientSecret) throw invalidInput("Bitte das Client-Geheimnis eintragen.");
      // Andere Domain oder anderes Verzeichnis: Die alten Kennungen gehören nicht mehr zum Verein. Verknüpfungen und ihre Sitzungen enden, der Vereinskalender wird getrennt.
      if (old && old.directory !== directory) {
        await tx.delete(s.officeIdentities).where(and(eq(s.officeIdentities.clubId, a.clubId), eq(s.officeIdentities.provider, provider)));
        await tx.delete(s.officeCalendars).where(and(eq(s.officeCalendars.clubId, a.clubId), eq(s.officeCalendars.provider, provider)));
      }
      await tx.delete(s.officeStates).where(and(eq(s.officeStates.clubId, a.clubId), eq(s.officeStates.provider, provider)));
      const set = { directory, clientId: v.clientId, secretExpiresOn: v.secretExpiresOn ?? null, contractOn: v.contractOn, updatedAt: new Date(), updatedBy: a.userId,
        ...(v.clientSecret ? { clientSecretEnc: encryptSecret(v.clientSecret, this.cfg.APP_SECRET) } : {}),
        ...(old && old.secretExpiresOn !== (v.secretExpiresOn ?? null) ? { expiryNotifiedAt: null } : {}) };
      if (old) await tx.update(t).set(set).where(here);
      else await tx.insert(t).values({ clubId: a.clubId, provider, ...set, clientSecretEnc: set.clientSecretEnc! });
    });
    return this.list(req);
  }

  /** Alle Verknüpfungen mit diesem Anbieter und die Sitzungen darüber enden. Konten und Passwörter bleiben. */
  @Delete(":provider")
  @HttpCode(200)
  async remove(@Param("provider") raw: string, @Req() req: SignedInRequest) {
    const a = this.admin(req);
    const provider = parse(providerId, raw, "provider");
    await writeWithAudit(this.db, a, "club:settings", { op: "office-remove", provider }, async (tx) => {
      const gone = await tx.delete(s.officeAccounts).where(and(eq(s.officeAccounts.clubId, a.clubId), eq(s.officeAccounts.provider, provider))).returning({ p: s.officeAccounts.provider });
      if (!gone.length) throw new NotFoundException();
    });
    // Wer selbst darüber angemeldet war, ist jetzt abgemeldet; die Antwort stimmt trotzdem.
    return this.list(req);
  }
}

/** M26: eigenes Konto mit dem Vereinskonto verknüpfen. Nur in einer Sitzung mit Passwort, und das Verknüpfen fragt noch einmal danach. */
@ApiTags("office")
@Controller("me/office")
@UseGuards(AuthGuard)
@AccountRoute()
export class MyOfficeController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(AUTH) private readonly auth: Auth, @Inject(PROVIDERS) private readonly office: OfficeProviders) {}

  @Get()
  async list(@Req() req: SignedInRequest) {
    const a = requireActor(req);
    const i = s.officeIdentities;
    const links = await this.db.select().from(i).where(and(eq(i.userId, a.userId), eq(i.clubId, a.clubId)));
    const out = [];
    for (const id of OFFICE_PROVIDERS) {
      const link = links.find((l) => l.provider === id);
      const offered = !!(await activeOfficeAccount(this.db, a.clubId, id));
      if (offered || link) out.push({ id, name: OFFICE_NAMES[id], offered, link: link ? { label: link.label, linkedAt: link.linkedAt, lastUsedAt: link.lastUsedAt } : null });
    }
    return { providers: out };
  }

  @Post(":provider/link")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  async link(@Param("provider") raw: string, @Body() body: unknown, @Req() req: SignedInRequest) {
    const a = requireActor(req);
    const provider = parse(providerId, raw, "provider");
    const { password } = parse(linkSchema, body ?? {});
    if (req.switchedFrom) throw new ForbiddenException("Im Rollenwechsel lässt sich kein Vereinskonto verknüpfen.");
    const account = await activeOfficeAccount(this.db, a.clubId, provider);
    if (!account) throw new ConflictException(NOT_SET_UP);
    try { await this.auth.api.verifyPassword({ body: { password }, headers: fromNodeHeaders(req.headers) }); }
    catch { throw new ForbiddenException("Passwort stimmt nicht"); }
    const { url } = await beginOffice(this.db, this.cfg, this.office, account, "link", a.userId).catch((e: unknown) => { logOfficeProblem(e); throw unreachable(); });
    return { url };
  }

  /** Rückkehr vom Anbieter. Der Verein steht in der begonnenen Verknüpfung, nicht in der Anfrage. */
  @Post("complete")
  @HttpCode(200)
  async complete(@Body() body: unknown, @Req() req: SignedInRequest) {
    const v = parse(completeSchema, body ?? {});
    const userId = req.user.id;
    const st = await takeOfficeState(this.db, v.state, "link", userId);
    if (!st || !req.clubs.includes(st.clubId)) throw new BadRequestException("Das Verknüpfen ist abgelaufen oder gehört zu einem anderen Konto. Bitte unter „Mein Konto“ neu beginnen.");
    const account = await activeOfficeAccount(this.db, st.clubId, st.provider);
    if (!account) throw new ConflictException(NOT_SET_UP);
    let who: OfficePerson;
    try { who = await identifyOffice(this.cfg, this.office, account, st, v); }
    catch (e) {
      if (e instanceof ForeignAccountError) throw new BadRequestException("Dieses Konto gehört nicht zum Verein. Bitte mit dem Vereinskonto anmelden, nicht mit einem privaten.");
      logOfficeProblem(e);
      if (e instanceof CloudAuthError) throw new BadRequestException("Der Anbieter hat die Anmeldung abgelehnt. Bitte noch einmal versuchen. Hilft das nicht, soll der Verein seine Zugangsdaten prüfen.");
      if (e instanceof CloudUnavailableError) throw unreachable();
      throw e;
    }
    const i = s.officeIdentities;
    await this.db.transaction(async (tx) => {
      // Sperrt den Zugang: Hat der Verein ihn inzwischen entfernt oder ein anderes Verzeichnis eingetragen, gilt die Antwort nicht mehr.
      const [now] = await tx.select({ directory: s.officeAccounts.directory }).from(s.officeAccounts).where(and(eq(s.officeAccounts.clubId, st.clubId), eq(s.officeAccounts.provider, st.provider))).for("share");
      if (now?.directory !== account.directory) throw new ConflictException(NOT_SET_UP);
      await tx.delete(i).where(and(eq(i.userId, userId), eq(i.clubId, st.clubId), eq(i.provider, st.provider)));
      await tx.insert(i).values({ userId, clubId: st.clubId, provider: st.provider, subject: who.subject, label: who.label });
      await recordOfficeChange(tx, st.clubId, userId, st.provider, "linked");
    }).catch((e: unknown) => { throw pgCode(e) === "23505" ? new ConflictException("Dieses Vereinskonto ist schon mit einem anderen Konto verknüpft.") : e; });
    return { name: OFFICE_NAMES[st.provider as OfficeProviderId], label: who.label };
  }

  @Delete(":provider")
  @HttpCode(200)
  async unlink(@Param("provider") raw: string, @Req() req: SignedInRequest) {
    const a = requireActor(req);
    const provider = parse(providerId, raw, "provider");
    const i = s.officeIdentities;
    await this.db.transaction(async (tx) => {
      const gone = await tx.delete(i).where(and(eq(i.userId, a.userId), eq(i.clubId, a.clubId), eq(i.provider, provider))).returning({ id: i.id });
      if (!gone.length) throw new NotFoundException();
      await recordOfficeChange(tx, a.clubId, a.userId, provider, "unlinked");
    });
    return { ok: true };
  }
}
