import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { can, connectionPatchSchema, connectionSchema, connectionTeamLinksSchema, type ActorContext, type ConnectionCredentials } from "@openhockey/shared";
import { decryptSecret, encryptSecret, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { CloudAuthError, CloudUnavailableError } from "./adapters/errors";
import type { ConnectionProvider, ConnectionProviders } from "./adapters/connections/provider";
import { AuthGuard } from "./auth.guard";
import type { Config } from "./config";
import type { ConnectionSync } from "./connection-sync";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { CONFIG, CONNECTION_PROVIDERS, CONNECTION_SYNC, DB } from "./tokens";

type ActorRequest = Parameters<typeof requireActor>[0];
type Connection = typeof s.connections.$inferSelect;

/** „Jetzt abrufen“ höchstens so oft je Verbindung. */
export const MANUAL_CONNECTION_GAP_MS = 10 * 60_000;
/** 409 und 424 statt 502: Bei 5xx zeigt die Web-App nur eine allgemeine Meldung. */
const rejected = () => new ConflictException("Der Anbieter lehnt die Zugangsdaten ab. Bitte prüfen und neu eintragen.");
const unreachable = () => new HttpException("Der Anbieter ist gerade nicht erreichbar. Bitte später erneut versuchen.", 424);

/**
 * M23 Teil B: Anschlüsse einrichten (nur `club:settings`). Zugangsdaten werden verschlüsselt gespeichert und nie ausgegeben, auch nicht
 * maskiert. Abgerufen wird in `connection-sync.ts`, übernommen in `proposals.controller.ts`.
 */
@ApiTags("connections")
@Controller("club/connections")
@UseGuards(AuthGuard)
@RequiresModule("connections")
export class ConnectionsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config,
    @Inject(CONNECTION_PROVIDERS) private readonly providers: ConnectionProviders, @Inject(CONNECTION_SYNC) private readonly sync: ConnectionSync) {}

  private admin(req: ActorRequest): ActorContext {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  private async one(a: ActorContext, id: string): Promise<{ c: Connection; provider: ConnectionProvider }> {
    const [c] = await this.db.select().from(s.connections).where(and(eq(s.connections.id, id), eq(s.connections.clubId, a.clubId)));
    if (!c) throw new NotFoundException();
    const provider = this.providers.get(c.provider);
    if (!provider) throw new ConflictException("Diesen Anbieter gibt es in dieser Version nicht mehr.");
    return { c, provider };
  }

  private complete(provider: ConnectionProvider, credentials: ConnectionCredentials): string {
    if (provider.credentials.some((k) => !credentials[k])) throw invalidInput("Zugangsdaten fehlen");
    return encryptSecret(JSON.stringify(credentials), this.cfg.APP_SECRET);
  }

  private checkEnabled(provider: ConnectionProvider, enabled: boolean, approvedOn: string | null) {
    if (enabled && provider.needsApproval && !approvedOn) throw new ConflictException("Zum Einschalten bitte den Tag der schriftlichen Bestätigung eintragen.");
    // Ein Tag Spielraum für Zeitzonen: Beim Verein kann schon morgen sein.
    if (enabled && provider.needsApproval && approvedOn! > new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10)) throw new ConflictException("Der Tag der schriftlichen Bestätigung liegt in der Zukunft.");
  }

  @Get()
  async list(@Req() req: ActorRequest) {
    const a = this.admin(req);
    const rows = await this.db.select().from(s.connections).where(eq(s.connections.clubId, a.clubId)).orderBy(asc(s.connections.createdAt));
    const links = await this.db.select({ l: s.connectionTeamLinks, teamName: s.teams.name, season: s.seasons.name, archivedAt: s.teams.archivedAt }).from(s.connectionTeamLinks)
      .innerJoin(s.teams, eq(s.teams.id, s.connectionTeamLinks.teamId)).innerJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId))
      .where(eq(s.connectionTeamLinks.clubId, a.clubId)).orderBy(asc(s.teams.name), asc(s.connectionTeamLinks.label));
    const open = await this.db.select({ id: s.connectionGameLinks.connectionId, n: sql<number>`count(*)::int` }).from(s.connectionGameLinks)
      .where(and(eq(s.connectionGameLinks.clubId, a.clubId), sql`${s.connectionGameLinks.proposalKind} is not null`)).groupBy(s.connectionGameLinks.connectionId);
    const now = new Date();
    return {
      providers: [...this.providers.values()].map((p) => ({ id: p.id, name: p.name, credentials: p.credentials, needsApproval: p.needsApproval })),
      connections: rows.map((c) => ({
        id: c.id, provider: c.provider, providerName: this.providers.get(c.provider)?.name ?? null, name: c.name, credentialsAt: c.credentialsAt, approvedOn: c.approvedOn,
        enabled: c.enabled, lastSyncAt: c.lastSyncAt, error: c.lastError, nextSyncAt: c.nextSyncAt, openProposals: open.find((o) => o.id === c.id)?.n ?? 0,
        teams: links.filter((x) => x.l.connectionId === c.id).map((x) => ({
          teamId: x.l.teamId, teamName: x.teamName, season: x.season, archived: x.archivedAt !== null && x.archivedAt <= now,
          competitionId: x.l.remoteCompetitionId, remoteTeamId: x.l.remoteTeamId, label: x.l.label,
        })),
      })),
    };
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const v = parse(connectionSchema, body ?? {});
    const provider = this.providers.get(v.provider);
    if (!provider) throw invalidInput("Unbekannter Anbieter");
    this.checkEnabled(provider, v.enabled, v.approvedOn);
    const credentialsEnc = this.complete(provider, v.credentials);
    return writeWithAudit(this.db, a, "club:settings", { op: "connection_create", provider: provider.id, name: v.name, enabled: v.enabled }, async (tx) => {
      const [c] = await tx.insert(s.connections).values({ clubId: a.clubId, provider: provider.id, name: v.name, credentialsEnc, approvedOn: v.approvedOn, enabled: v.enabled, createdBy: a.userId }).returning({ id: s.connections.id });
      return { id: c!.id };
    });
  }

  @Patch(":id")
  async patch(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const v = parse(connectionPatchSchema, body ?? {});
    const { provider } = await this.one(a, id);
    const credentialsEnc = v.credentials && this.complete(provider, v.credentials);
    const audit = { op: "connection_update", connectionId: id, fields: Object.keys(v), ...(v.enabled === undefined ? {} : { enabled: v.enabled }) };
    return writeWithAudit(this.db, a, "club:settings", audit, async (tx) => {
      const [c] = await tx.select().from(s.connections).where(and(eq(s.connections.id, id), eq(s.connections.clubId, a.clubId))).for("update");
      if (!c) throw new NotFoundException();
      const enabled = v.enabled ?? c.enabled, now = new Date();
      this.checkEnabled(provider, enabled, v.approvedOn === undefined ? c.approvedOn : v.approvedOn);
      // Neue Zugangsdaten oder frisch eingeschaltet: gleich versuchen, eine alte Störung zählt nicht mehr.
      const fresh = credentialsEnc || (enabled && !c.enabled) ? { nextSyncAt: now, lastTryAt: null, lastError: null, failingSince: null, notifiedAt: null } : {};
      await tx.update(s.connections).set({ name: v.name, approvedOn: v.approvedOn, enabled, ...(credentialsEnc ? { credentialsEnc, credentialsAt: now } : {}), ...fresh }).where(eq(s.connections.id, id));
      return { id };
    });
  }

  /** Löscht Zugangsdaten, Zuordnungen und offene Vorschläge. Übernommene Spiele bleiben. */
  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const subject: Record<string, unknown> = { op: "connection_delete", connectionId: id };
    await writeWithAudit(this.db, a, "club:settings", subject, async (tx) => {
      const [gone] = await tx.delete(s.connections).where(and(eq(s.connections.id, id), eq(s.connections.clubId, a.clubId))).returning({ name: s.connections.name });
      if (!gone) throw new NotFoundException();
      subject.name = gone.name;
    });
  }

  /** Teams eines Wettbewerbs beim Anbieter, zum Zuordnen. Geht auch, solange die Verbindung aus ist, aber nie ohne nötige Bestätigung. */
  @Get(":id/teams")
  async teams(@Param("id", uuidPipe()) id: string, @Query("competition") competition: unknown, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const wanted = parse(connectionTeamLinksSchema.shape.links.element.shape.competitionId, competition, "competition");
    const { c, provider } = await this.one(a, id);
    this.checkEnabled(provider, true, c.approvedOn);
    let credentials: ConnectionCredentials;
    try { credentials = JSON.parse(decryptSecret(c.credentialsEnc, this.cfg.APP_SECRET)); } catch { throw rejected(); }
    try { return { teams: await provider.listTeams(credentials, wanted) }; }
    catch (e) {
      if (e instanceof CloudAuthError) throw rejected();
      if (e instanceof CloudUnavailableError) throw unreachable();
      throw e;
    }
  }

  /** Ersetzt alle Zuordnungen. Entfällt eine, verschwinden ihre offenen Vorschläge; übernommene Spiele bleiben verknüpft. */
  @Put(":id/team-links")
  async teamLinks(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const v = parse(connectionTeamLinksSchema, body ?? {});
    const key = (x: { teamId: string; competitionId: string; remoteTeamId: string }) => JSON.stringify([x.teamId, x.competitionId, x.remoteTeamId]);
    const wanted = new Map(v.links.map((x) => [key(x), x]));
    const t = s.connectionTeamLinks, g = s.connectionGameLinks;
    return writeWithAudit(this.db, a, "club:settings", { op: "connection_teams", connectionId: id, count: wanted.size }, async (tx) => {
      const [c] = await tx.select({ id: s.connections.id }).from(s.connections).where(and(eq(s.connections.id, id), eq(s.connections.clubId, a.clubId))).for("update");
      if (!c) throw new NotFoundException();
      const teamIds = [...new Set(v.links.map((x) => x.teamId))];
      const known = teamIds.length ? await tx.select({ id: s.teams.id }).from(s.teams).where(and(inArray(s.teams.id, teamIds), eq(s.teams.clubId, a.clubId))) : [];
      if (known.length !== teamIds.length) throw invalidInput("Team unbekannt");
      const before = await tx.select().from(t).where(eq(t.connectionId, id));
      const have = new Map(before.map((x) => [key({ teamId: x.teamId, competitionId: x.remoteCompetitionId, remoteTeamId: x.remoteTeamId }), x]));
      const gone = before.filter((x) => !wanted.has(key({ teamId: x.teamId, competitionId: x.remoteCompetitionId, remoteTeamId: x.remoteTeamId }))).map((x) => x.id);
      if (gone.length) {
        await tx.delete(g).where(and(inArray(g.teamLinkId, gone), sql`${g.gameId} is null and ${g.accepted} is null and ${g.dismissed} is null`));
        await tx.update(g).set({ proposalKind: null, proposal: null }).where(inArray(g.teamLinkId, gone));
        await tx.delete(t).where(inArray(t.id, gone));
      }
      const added = [...wanted].filter(([k]) => !have.has(k)).map(([, x]) => ({ clubId: a.clubId, connectionId: id, teamId: x.teamId, remoteCompetitionId: x.competitionId, remoteTeamId: x.remoteTeamId, label: x.label }));
      if (added.length) {
        await tx.insert(t).values(added);
        await tx.update(s.connections).set({ nextSyncAt: new Date(), lastTryAt: null }).where(eq(s.connections.id, id));
      }
      return { added: added.length, removed: gone.length };
    });
  }

  /** „Jetzt abrufen“. */
  @Post(":id/sync")
  @HttpCode(200)
  async syncNow(@Param("id", uuidPipe()) id: string, @Req() req: ActorRequest) {
    const a = this.admin(req);
    const { c } = await this.one(a, id);
    const now = new Date();
    if (c.lastTryAt && now.getTime() - c.lastTryAt.getTime() < MANUAL_CONNECTION_GAP_MS) throw new ConflictException("Eben erst abgerufen. Bitte in ein paar Minuten erneut versuchen.");
    // Nur wenn der geplante Zeitpunkt noch derselbe ist: Zwei gleichzeitige Klicks holen einmal.
    await this.db.update(s.connections).set({ nextSyncAt: now }).where(and(eq(s.connections.id, id), eq(s.connections.nextSyncAt, c.nextSyncAt)));
    if (!(await this.sync.sync(id, now))) throw new ConflictException("Gerade lässt sich nichts abrufen. Bitte prüfen, ob der Anschluss und der Bereich „Spiele und Statistik“ eingeschaltet sind.");
    const [after] = await this.db.select({ error: s.connections.lastError }).from(s.connections).where(eq(s.connections.id, id));
    if (after?.error === "reauth") throw rejected();
    if (after?.error) throw unreachable();
    const [open] = await this.db.select({ n: sql<number>`count(*)::int` }).from(s.connectionGameLinks).where(and(eq(s.connectionGameLinks.connectionId, id), sql`${s.connectionGameLinks.proposalKind} is not null`));
    return { openProposals: open?.n ?? 0 };
  }
}
