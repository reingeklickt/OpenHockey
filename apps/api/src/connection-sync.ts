import { Logger } from "@nestjs/common";
import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { decideProposal, type ConnectionCredentials, type RemoteGame } from "@openhockey/shared";
import { clubAdminIds, decryptSecret, enqueueSystemMail, loadModules, schema as s, type Db, type Tx } from "@openhockey/db";
import { CloudAuthError, CloudUnavailableError } from "./adapters/errors";
import type { ConnectionProvider, ConnectionProviders } from "./adapters/connections/provider";
import { loadOwnGames } from "./connection-proposals";

const HOUR = 3600_000, DAY = 24 * HOUR;
/** So oft holt der Server neue Spiele je Verbindung. */
export const CONNECTION_SYNC_EVERY_MS = 6 * HOUR;
/** Nach einer Störung früher erneut, außer der Anbieter bittet um mehr Geduld (`Retry-After`). */
const RETRY_MS = HOUR;
/** Ist der Anbieter so lange nicht erreichbar, erfahren es die Admins. Abgelehnte Zugangsdaten sofort. */
export const CONNECTION_NOTIFY_AFTER_MS = 3 * DAY;
const BATCH = 20;

type Connection = typeof s.connections.$inferSelect;
type TeamLink = typeof s.connectionTeamLinks.$inferSelect;
type GameLink = typeof s.connectionGameLinks.$inferSelect;
type Failure = { error: "reauth" | "unavailable"; retryAfterMs: number | null };

/**
 * M23 Teil B: ruft Spiele aus fremden Systemen ab und vergleicht sie mit dem eigenen Stand. Geschrieben wird nur in den Eingang
 * (`connection_game_links`), nie in Termine oder Spiele; das macht erst eine Person (`connection-proposals.ts`). Jede Verbindung wird
 * vor dem Abruf mit `next_sync_at` belegt, damit zwei Läufe sie nicht gleichzeitig holen.
 */
export class ConnectionSync {
  private readonly log = new Logger("ConnectionSync");
  private running = false;
  constructor(private readonly db: Db, private readonly providers: ConnectionProviders, private readonly secret: string) {}

  async sweep(now = new Date()): Promise<number> {
    if (this.running || !this.providers.size) return 0;
    this.running = true;
    let synced = 0;
    try {
      const c = s.connections;
      const due = await this.db.select({ id: c.id }).from(c).where(and(eq(c.enabled, true), lte(c.nextSyncAt, now))).orderBy(c.nextSyncAt).limit(BATCH);
      for (const { id } of due) {
        try {
          if (await this.sync(id, now)) synced++;
          // Gerade nicht erlaubt (Bereich aus, Bestätigung fehlt): nicht bei jedem Lauf erneut prüfen.
          else await this.db.update(c).set({ nextSyncAt: new Date(now.getTime() + CONNECTION_SYNC_EVERY_MS) }).where(and(eq(c.id, id), lte(c.nextSyncAt, now)));
        } catch (e) { this.log.error(`Verbindung ${id}: ${e instanceof Error ? e.name : "Fehler"}`); }
      }
      return synced;
    } finally { this.running = false; }
  }

  /** Holt die Spiele einer Verbindung. `false`: gerade nicht erlaubt oder schon belegt. Störungen stehen danach in `last_error`. */
  async sync(id: string, now = new Date()): Promise<boolean> {
    const c = s.connections;
    const [before] = await this.db.select().from(c).where(eq(c.id, id));
    if (!before || !(await this.allowed(this.db, before))) return false;
    const [conn] = await this.db.update(c).set({ nextSyncAt: new Date(now.getTime() + CONNECTION_SYNC_EVERY_MS), lastTryAt: now })
      .where(and(eq(c.id, id), eq(c.enabled, true), lte(c.nextSyncAt, now))).returning();
    const provider = conn && this.providers.get(conn.provider);
    if (!conn || !provider) return false;
    // Teams früherer Saisons rufen nichts mehr ab.
    const links = (await this.db.select({ l: s.connectionTeamLinks }).from(s.connectionTeamLinks).innerJoin(s.teams, eq(s.teams.id, s.connectionTeamLinks.teamId))
      .where(and(eq(s.connectionTeamLinks.connectionId, id), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now)))).orderBy(s.connectionTeamLinks.id)).map((x) => x.l);
    const [club] = await this.db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, conn.clubId));
    const tz = club!.tz;
    const fetched = await this.fetch(conn, provider, links, tz);
    await this.db.transaction(async (tx) => {
      const [still] = await tx.select().from(c).where(eq(c.id, id)).for("update");
      if (!still || !(await this.allowed(tx, still))) return;
      // Inzwischen neue Zugangsdaten: Diese Antwort gehört zu den alten. Der nächste Lauf ist schon fällig.
      if (still.credentialsEnc !== conn.credentialsEnc) return;
      const emptied = await this.store(tx, still, fetched.answers, tz, now);
      const failure: Failure | null = fetched.failure ?? (emptied ? { error: "unavailable", retryAfterMs: null } : null);
      if (failure) await this.failed(tx, still, failure, now);
      else await tx.update(c).set({ lastSyncAt: now, lastError: null, failingSince: null, notifiedAt: null }).where(eq(c.id, id));
    });
    return true;
  }

  private async allowed(q: Db | Tx, c: Connection): Promise<boolean> {
    const provider = this.providers.get(c.provider);
    if (!provider?.read.games || !c.enabled || (provider.needsApproval && !c.approvedOn)) return false;
    const modules = await loadModules(q, c.clubId);
    return modules.has("connections") && modules.has("games");
  }

  /** Fragt je Zuordnung einzeln nacheinander. Eine gestörte hält die anderen nicht auf; bei abgelehnten Zugangsdaten oder „zu viele Anfragen“ ist Schluss. */
  private async fetch(c: Connection, provider: ConnectionProvider, links: TeamLink[], tz: string): Promise<{ answers: { link: TeamLink; games: RemoteGame[] }[]; failure: Failure | null }> {
    const answers: { link: TeamLink; games: RemoteGame[] }[] = [];
    let failure: Failure | null = null;
    let credentials: ConnectionCredentials;
    // Nicht mehr lesbar (anderes APP_SECRET): Da hilft nur neu eintragen.
    try { credentials = JSON.parse(decryptSecret(c.credentialsEnc, this.secret)); } catch { return { answers, failure: { error: "reauth", retryAfterMs: null } }; }
    for (const link of links) {
      try { answers.push({ link, games: await provider.read.games!(credentials, { competitionId: link.remoteCompetitionId, teamId: link.remoteTeamId }, tz) }); }
      catch (e) {
        const known = e instanceof CloudAuthError || e instanceof CloudUnavailableError;
        // Bei unbekannten Fehlern nur die Art: Die Meldung könnte Zugangsdaten enthalten.
        this.log.warn(`Verbindung ${c.id}: ${known ? e.message : e instanceof Error ? e.name : "Fehler"}`);
        failure = { error: e instanceof CloudAuthError ? "reauth" : "unavailable", retryAfterMs: e instanceof CloudUnavailableError ? e.retryAfterMs : null };
        if (failure.error === "reauth" || failure.retryAfterMs !== null) break;
      }
    }
    return { answers, failure };
  }

  /** Vergleicht und schreibt Vorschläge. `true`: Eine Antwort war leer, obwohl Spiele bekannt sind. Das gilt als Störung, nicht als „alle Spiele weg“. */
  private async store(tx: Tx, c: Connection, answers: { link: TeamLink; games: RemoteGame[] }[], tz: string, now: Date): Promise<boolean> {
    const g = s.connectionGameLinks;
    // Zuordnungen, die während des Abrufs entfernt wurden, zählen nicht mehr.
    const current = new Set(answers.length ? (await tx.select({ id: s.connectionTeamLinks.id }).from(s.connectionTeamLinks).where(eq(s.connectionTeamLinks.connectionId, c.id))).map((x) => x.id) : []);
    const valid = answers.filter((a) => current.has(a.link.id));
    if (!valid.length) return false;
    const teamIds = [...new Set(valid.map((a) => a.link.teamId))];
    const rows = await tx.select().from(g).where(and(eq(g.connectionId, c.id), inArray(g.teamId, teamIds))).orderBy(g.id).for("update");
    const own = await loadOwnGames(tx, c.clubId, { gameIds: rows.flatMap((r) => (r.gameId ? [r.gameId] : [])) });
    const key = (teamId: string, remoteId: string) => `${teamId}|${remoteId}`;
    const byKey = new Map(rows.map((r) => [key(r.teamId, r.remoteGameId), r]));
    const seen = new Set(valid.flatMap((a) => a.games.map((x) => key(a.link.teamId, x.id))));
    const decide = (row: GameLink | undefined, remote: RemoteGame | null) => {
      // Hier gelöscht, während eine Änderung offen war: Was schon vorlag, bringt das Spiel nicht zurück.
      const dismissed = row && !row.gameId && row.proposalKind && row.proposalKind !== "new" ? row.proposal ?? row.accepted : row?.dismissed ?? null;
      return { dismissed, ...decideProposal({ own: (row?.gameId && own.get(row.gameId)) || null, accepted: row?.accepted ?? null, dismissedKind: row?.dismissedKind ?? null, dismissed }, remote, tz, now) };
    };
    const inserts: (typeof g.$inferInsert)[] = [];
    let emptied = false;
    for (const { link, games } of valid) {
      const mine = rows.filter((r) => r.teamLinkId === link.id);
      if (!games.length) { emptied ||= mine.some((r) => r.gameId || r.proposalKind); continue; }
      // Doppelte Kennungen in einer Antwort: Der letzte Eintrag gilt.
      for (const remote of new Map(games.map((x) => [x.id, x])).values()) {
        const row = byKey.get(key(link.teamId, remote.id));
        const d = decide(row, remote);
        if (!row) {
          if (d.kind) inserts.push({ clubId: c.clubId, connectionId: c.id, remoteGameId: remote.id, teamId: link.teamId, teamLinkId: link.id, proposalKind: d.kind, proposal: remote, seenAt: now });
          continue;
        }
        // Gilt der neue Stand als übernommen, ist eine ältere Ablehnung überholt; sonst käme ein hier gelöschtes Spiel als neu zurück.
        const back = d.settled || row.dismissedKind === "missing" || (row.dismissedKind === "cancelled" && remote.status !== "cancelled");
        await tx.update(g).set({
          teamLinkId: link.id, seenAt: now, proposalKind: d.kind, proposal: d.kind ? remote : null, ...(d.settled ? { accepted: remote } : {}),
          dismissedKind: back ? null : row.dismissedKind, dismissed: back ? null : d.dismissed,
        }).where(eq(g.id, row.id));
      }
      for (const row of mine) {
        if (seen.has(key(row.teamId, row.remoteGameId))) continue;
        // Nie übernommen und nicht abgelehnt: Der Vorschlag verschwindet mit dem Spiel.
        if (!row.gameId && !row.accepted && !row.dismissed) { await tx.delete(g).where(eq(g.id, row.id)); continue; }
        const d = decide(row, null);
        await tx.update(g).set({ proposalKind: d.kind, proposal: null, dismissed: d.dismissed }).where(eq(g.id, row.id));
      }
    }
    // Zwei Zuordnungen desselben Teams können dasselbe Spiel liefern.
    for (let i = 0; i < inserts.length; i += 500) await tx.insert(g).values(inserts.slice(i, i + 500)).onConflictDoNothing();
    return emptied;
  }

  private async failed(tx: Tx, c: Connection, f: Failure, now: Date) {
    const since = c.failingSince ?? now;
    const wait = f.error === "reauth" ? DAY : Math.max(RETRY_MS, Math.min(f.retryAfterMs ?? 0, DAY));
    const notify = !c.notifiedAt && (f.error === "reauth" || now.getTime() - since.getTime() >= CONNECTION_NOTIFY_AFTER_MS);
    if (notify) await enqueueSystemMail(tx, c.clubId, await clubAdminIds(tx, c.clubId), "connection_failed", { name: c.name, error: f.error });
    await tx.update(s.connections).set({ lastError: f.error, failingSince: since, nextSyncAt: new Date(now.getTime() + wait), ...(notify ? { notifiedAt: now } : {}) }).where(eq(s.connections.id, c.id));
  }
}
