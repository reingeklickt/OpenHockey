import { BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, ForbiddenException, Get, HttpCode, Inject, Injectable, NotFoundException, Param, Post, Put, Query, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, count, eq, gt, gte, isNull, lt, lte, or } from "drizzle-orm";
import { z } from "zod";
import { can, EXTENSION_SCOPES, mayOpenExtension, toLocale, type ActorContext, type ExtensionScope } from "@openhockey/shared";
import { clubsOf, loadActorContext, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { extensionOfSecret, personRef, queueExtensionEvent, type InstalledExtension } from "./extensions";
import { parse, requireActor } from "./http";
import { hashToken, isTokenFormat, newToken } from "./secret-token";
import { DB, EXTENSIONS } from "./tokens";

type ActorRequest = Parameters<typeof requireActor>[0];
type Installed = ReadonlyMap<string, InstalledExtension>;
/** So lange gilt der Schlüssel zum Öffnen einer Seite. */
const LAUNCH_VALID_MS = 60_000;
const DAY = 24 * 3600_000;
/** Termine höchstens für diesen Zeitraum je Abruf. */
const MAX_EVENT_DAYS = 400;

const switchSchema = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(true), scopes: z.array(z.enum(EXTENSION_SCOPES)) }).strict(),
  z.object({ enabled: z.literal(false) }).strict(),
]);

/** Erweiterungen, die die Person im Verein öffnen darf (für `/me` und die Seite „Erweiterungen“). */
export async function openableExtensions(db: Db, installed: Installed, a: ActorContext) {
  if (!installed.size) return [];
  const on = await db.select({ key: s.clubExtensions.key }).from(s.clubExtensions).where(eq(s.clubExtensions.clubId, a.clubId)).orderBy(asc(s.clubExtensions.key));
  return on.flatMap(({ key }) => {
    const m = installed.get(key)?.manifest;
    return m?.page && mayOpenExtension(a, m.page.audience) ? [{ key, name: m.name, description: m.description }] : [];
  });
}

/** #56: Erweiterungen im Verein (docs/Erweiterungen.md): Admin schaltet ein und aus, alle anderen öffnen nur, was für sie gedacht ist. */
@ApiTags("extensions")
@Controller()
@UseGuards(AuthGuard)
export class ExtensionsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(EXTENSIONS) private readonly installed: Installed) {}

  @Get("club/extensions")
  async list(@Req() req: ActorRequest) {
    const a = this.admin(req);
    const on = await this.db.select().from(s.clubExtensions).where(eq(s.clubExtensions.clubId, a.clubId));
    const waiting = await this.db.select({ key: s.extensionEvents.key, n: count() }).from(s.extensionEvents)
      .where(and(eq(s.extensionEvents.clubId, a.clubId), gt(s.extensionEvents.attempts, 0))).groupBy(s.extensionEvents.key);
    const rows = [...this.installed.values()].map(({ manifest: m }) => {
      const c = on.find((x) => x.key === m.key);
      return {
        key: m.key, installed: true, version: m.version, name: m.name, description: m.description, license: m.license, source: m.source, audience: m.page?.audience ?? null, scopes: m.scopes, privacy: m.privacy,
        enabledAt: c?.enabledAt ?? null,
        /** Eine neue Version will mehr lesen, als bestätigt ist: Bis der Admin zustimmt, bekommt sie es nicht. */
        newScopes: c ? m.scopes.filter((x) => !c.scopes.includes(x)) : [],
        undelivered: waiting.find((w) => w.key === m.key)?.n ?? 0,
      };
    });
    // Eingeschaltet, aber vom Betreiber entfernt: sichtbar lassen, damit der Verein sie ausschalten kann.
    return { extensions: [...rows, ...on.filter((c) => !this.installed.has(c.key)).map((c) => ({ key: c.key, installed: false as const, enabledAt: c.enabledAt }))] };
  }

  @Put("club/extensions/:key")
  async set(@Param("key") key: string, @Body() body: unknown, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const v = parse(switchSchema, body);
    const m = this.installed.get(key)?.manifest;
    if (v.enabled) {
      if (!m) throw new NotFoundException();
      // Bestätigt wird genau, was die Beschreibung jetzt verlangt (nicht, was beim Laden der Seite darin stand).
      if ([...v.scopes].sort().join() !== [...m.scopes].sort().join()) throw new ConflictException("Die Erweiterung wurde inzwischen geändert. Bitte neu laden.");
    }
    await writeWithAudit(this.db, a, "club:settings", { op: v.enabled ? "extension-on" : "extension-off", extension: key, ...(v.enabled ? { version: m!.version, scopes: v.scopes } : {}) }, async (tx) => {
      if (v.enabled) {
        await tx.insert(s.clubExtensions).values({ clubId: a.clubId, key, scopes: v.scopes, enabledBy: a.userId })
          .onConflictDoUpdate({ target: [s.clubExtensions.clubId, s.clubExtensions.key], set: { scopes: v.scopes, enabledBy: a.userId } });
        await queueExtensionEvent(tx, a.clubId, key, "club.enabled", { scopes: v.scopes });
        return;
      }
      const gone = await tx.delete(s.clubExtensions).where(and(eq(s.clubExtensions.clubId, a.clubId), eq(s.clubExtensions.key, key))).returning({ key: s.clubExtensions.key });
      if (!gone.length) throw new NotFoundException();
      await tx.delete(s.extensionLaunches).where(and(eq(s.extensionLaunches.clubId, a.clubId), eq(s.extensionLaunches.key, key)));
      await queueExtensionEvent(tx, a.clubId, key, "club.disabled");
    });
    return this.list(req);
  }

  @Get("extensions")
  async mine(@Req() req: ActorRequest) { return { extensions: await openableExtensions(this.db, this.installed, requireActor(req)) }; }

  /** Seite öffnen: Adresse mit einem Schlüssel, den die Erweiterung einmal gegen Angaben zur Person tauscht. */
  @Post("extensions/:key/open")
  @HttpCode(200)
  async open(@Param("key") key: string, @Req() req: ActorRequest) {
    const a = requireActor(req);
    if (!(await openableExtensions(this.db, this.installed, a)).some((e) => e.key === key)) throw new NotFoundException();
    const token = newToken();
    await this.db.insert(s.extensionLaunches).values({ tokenHash: hashToken(token), clubId: a.clubId, key, userId: a.userId, expiresAt: new Date(Date.now() + LAUNCH_VALID_MS) });
    const url = new URL(this.installed.get(key)!.manifest.page!.url);
    url.searchParams.set("token", token);
    return { url: url.toString() };
  }

  private admin(req: ActorRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }
}

interface ExtensionRequest { headers: Record<string, string | string[] | undefined>; extension?: InstalledExtension }

/** Anmeldung einer Erweiterung mit ihrem Geheimnis. Sitzungen von Personen gelten hier nicht. */
@Injectable()
export class ExtensionGuard implements CanActivate {
  constructor(@Inject(EXTENSIONS) private readonly installed: Installed) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<ExtensionRequest>();
    const m = /^Bearer (\S+)$/.exec(String(req.headers.authorization ?? ""));
    const ext = m ? extensionOfSecret(this.installed, m[1]!) : null;
    if (!ext) throw new UnauthorizedException();
    req.extension = ext;
    return true;
  }
}

const eventsQuery = z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }).strict();
const sessionSchema = z.object({ token: z.string().refine(isTokenFormat, "Ungültig") }).strict();

/** Schnittstelle für Erweiterungen, Fassung 1: nur lesen, nur eingeschaltete Vereine, nur bestätigte Daten. */
@ApiTags("extensions")
@Controller("ext/v1")
@UseGuards(ExtensionGuard)
export class ExtensionApiController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Der Verein aus `X-Club-Id`, wenn die Erweiterung dort an ist und `scope` bestätigt ist (und die Beschreibung ihn noch nennt). */
  private async club(req: ExtensionRequest, scope?: ExtensionScope): Promise<string> {
    const id = z.uuid().safeParse(req.headers["x-club-id"]);
    if (!id.success) throw new BadRequestException("Header X-Club-Id fehlt oder ist ungültig");
    const m = req.extension!.manifest;
    const [c] = await this.db.select().from(s.clubExtensions).where(and(eq(s.clubExtensions.clubId, id.data), eq(s.clubExtensions.key, m.key)));
    if (!c) throw new NotFoundException();
    if (scope && !(c.scopes.includes(scope) && m.scopes.includes(scope))) throw new ForbiddenException("Der Verein hat diese Daten nicht freigegeben.");
    return id.data;
  }

  @Get("clubs")
  async clubs(@Req() req: ExtensionRequest) {
    return { clubs: await this.db.select({ id: s.clubs.id, name: s.clubs.name, timezone: s.clubs.timezone, scopes: s.clubExtensions.scopes }).from(s.clubExtensions)
      .innerJoin(s.clubs, eq(s.clubs.id, s.clubExtensions.clubId)).where(eq(s.clubExtensions.key, req.extension!.manifest.key)).orderBy(asc(s.clubs.id)) };
  }

  @Get("teams")
  async teams(@Req() req: ExtensionRequest) {
    const clubId = await this.club(req, "teams:read");
    return { teams: await this.db.select({ id: s.teams.id, name: s.teams.name, ageGroup: s.teams.ageGroup, season: s.seasons.name }).from(s.teams)
      .innerJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId)).where(and(eq(s.teams.clubId, clubId), this.active(new Date()))).orderBy(asc(s.teams.name), asc(s.teams.id)) };
  }

  /** Termine ohne Notizen, Zusagen und Namen. */
  @Get("events")
  async events(@Query() query: unknown, @Req() req: ExtensionRequest) {
    const clubId = await this.club(req, "events:read");
    const q = parse(eventsQuery, query);
    const from = new Date(q.from), to = new Date(q.to);
    if (!(to > from) || to.getTime() - from.getTime() > MAX_EVENT_DAYS * DAY) throw new BadRequestException("Zeitraum ungültig oder zu lang");
    return { events: await this.db.select({ id: s.events.id, teamId: s.events.teamId, type: s.events.type, status: s.events.status, startsAt: s.events.startsAt, endsAt: s.events.endsAt, location: s.events.location })
      .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
      .where(and(eq(s.teams.clubId, clubId), gte(s.events.startsAt, from), lt(s.events.startsAt, to))).orderBy(asc(s.events.startsAt), asc(s.events.id)).limit(5000) };
  }

  /** Spieler mit laufendem Team: Name, Position, Rückennummer. Keine Geburtsdaten, Kontakte, Zusagen oder Gesundheitsdaten. */
  @Get("players")
  async players(@Req() req: ExtensionRequest) {
    const clubId = await this.club(req, "players:read");
    const now = new Date();
    const rows = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, position: s.players.position, teamId: s.teams.id, number: s.playerNumbers.number })
      .from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId)).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId))
      .leftJoin(s.playerNumbers, and(eq(s.playerNumbers.playerId, s.players.id), eq(s.playerNumbers.teamId, s.teams.id)))
      .where(and(eq(s.players.clubId, clubId), eq(s.teams.clubId, clubId), isNull(s.players.anonymizedAt), this.active(now),
        lte(s.teamMemberships.validFrom, now), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)))).orderBy(asc(s.players.id), asc(s.teams.id));
    const out = new Map<string, { id: string; firstName: string; lastName: string; position: string | null; teams: { id: string; number: number | null }[] }>();
    for (const { teamId, number, ...p } of rows) {
      const e = out.get(p.id) ?? { ...p, teams: [] };
      e.teams.push({ id: teamId, number });
      out.set(p.id, e);
    }
    return { players: [...out.values()] };
  }

  /** Tauscht den Schlüssel aus der Adresse einmal gegen Angaben zur Person: Kennung nur für diese Erweiterung, Rolle, Teams, Sprache. */
  @Post("session")
  @HttpCode(200)
  async session(@Body() body: unknown, @Req() req: ExtensionRequest) {
    const { token } = parse(sessionSchema, body);
    const { manifest: m, secret } = req.extension!;
    const [l] = await this.db.delete(s.extensionLaunches).where(and(eq(s.extensionLaunches.tokenHash, hashToken(token)), eq(s.extensionLaunches.key, m.key), gt(s.extensionLaunches.expiresAt, new Date()))).returning();
    // Zwischen Öffnen und Tausch kann der Zugang weggefallen sein.
    if (!l || !(await clubsOf(this.db, l.userId)).includes(l.clubId)) throw new NotFoundException();
    const [on] = await this.db.select({ key: s.clubExtensions.key }).from(s.clubExtensions).where(and(eq(s.clubExtensions.clubId, l.clubId), eq(s.clubExtensions.key, m.key)));
    const a = await loadActorContext(this.db, l.userId, l.clubId);
    if (!on || !m.page || !mayOpenExtension(a, m.page.audience)) throw new NotFoundException();
    const [u] = await this.db.select({ locale: s.users.locale }).from(s.users).where(eq(s.users.id, l.userId));
    return {
      clubId: l.clubId, person: personRef(secret, l.clubId, l.userId),
      role: a.clubRoles.includes("admin") && !a.mfaMissing ? "admin" : mayOpenExtension(a, "staff") ? "staff" : "member",
      staffTeamIds: [...new Set(a.staff.map((x) => x.teamId))], locale: toLocale(u?.locale),
    };
  }

  private active(now: Date) { return or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now)); }
}
