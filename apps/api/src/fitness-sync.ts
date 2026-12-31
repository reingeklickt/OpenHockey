import { Logger } from "@nestjs/common";
import { and, eq, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { FITNESS_CSV_COLUMNS, fitnessPurpose, fitnessSource, WELLNESS_RETENTION_DAYS, type FitnessCloudId } from "@openhockey/shared";
import { decryptSecret, loadModules, playerTeamIdsAt, schema as s, seedMetricTemplate, type Db, type Tx } from "@openhockey/db";
import { CloudAuthError } from "./adapters/errors";
import type { FitnessCloud } from "./adapters/fitness-cloud";
import { consentStates } from "./sensitive-consent";

const HOUR = 3600_000, DAY = 24 * HOUR;
/** So oft holt der Server neue Werte je Verbindung. Der Anbieter hält sie rund vier Wochen bereit. */
export const FITNESS_SYNC_EVERY_MS = 6 * HOUR;
/** Nach einem Fehler früher erneut. */
export const RETRY_MS = HOUR;
const BATCH = 50;
/** Lässt sich eine beendete Freigabe so lange nicht beim Anbieter löschen, verschwindet der Zugang trotzdem aus der Datenbank. */
export const FITNESS_DISCONNECT_GIVE_UP_DAYS = 30;

type Connection = typeof s.fitnessConnections.$inferSelect;
export type FitnessClouds = Readonly<Record<FitnessCloudId, FitnessCloud>>;

/**
 * #171: holt die Werte aller fälligen Verbindungen und löscht beendete Freigaben beim Anbieter. Jede Verbindung wird vor dem Abruf
 * mit `next_sync_at` belegt, damit zwei Läufe sie nicht gleichzeitig holen; gespeichert wird erst nach erneuter Prüfung unter Sperre.
 */
export class FitnessSync {
  private readonly log = new Logger("FitnessSync");
  private running = false;
  constructor(private readonly db: Db, private readonly clouds: FitnessClouds, private readonly secret: string) {}

  async sweep(now = new Date()): Promise<{ synced: number; ended: number }> {
    const out = { synced: 0, ended: 0 };
    if (this.running) return out;
    this.running = true;
    try {
      await this.db.delete(s.fitnessOauthStates).where(lt(s.fitnessOauthStates.expiresAt, now));
      const due = await this.db.select({ id: s.fitnessConnections.id, ended: s.fitnessConnections.endedAt }).from(s.fitnessConnections)
        .where(lte(s.fitnessConnections.nextSyncAt, now)).orderBy(s.fitnessConnections.nextSyncAt).limit(BATCH);
      for (const c of due) {
        try {
          if (c.ended) { if (await this.end(c.id, now)) out.ended++; }
          else if ((await this.sync(c.id, now)) !== null) out.synced++;
        } catch (e) { this.log.error(`Verbindung ${c.id}: ${e instanceof Error ? e.message : "Fehler"}`); }
      }
      return out;
    } finally { this.running = false; }
  }

  /** Holt die Werte einer Verbindung. `null`: gerade nicht erlaubt (Bereich, Zugangsdaten, Team oder Einwilligung fehlt) oder schon belegt. */
  async sync(id: string, now = new Date()): Promise<number | null> {
    const [c] = await this.db.update(s.fitnessConnections).set({ nextSyncAt: new Date(now.getTime() + FITNESS_SYNC_EVERY_MS) })
      .where(and(eq(s.fitnessConnections.id, id), isNull(s.fitnessConnections.endedAt), lte(s.fitnessConnections.nextSyncAt, now))).returning();
    if (!c || !(await this.allowed(this.db, c, now))) return null;
    const adapter = c.adapter as FitnessCloudId;
    let values;
    try { values = await this.clouds[adapter].fetch(this.token(c)); }
    catch (e) {
      const auth = e instanceof CloudAuthError;
      this.log.warn(`Verbindung ${id}: ${e instanceof Error ? e.message : "Fehler"}`);
      await this.db.update(s.fitnessConnections).set({ lastError: auth ? "reauth" : "unavailable", nextSyncAt: new Date(now.getTime() + (auth ? DAY : RETRY_MS)) })
        .where(and(eq(s.fitnessConnections.id, id), isNull(s.fitnessConnections.endedAt)));
      return 0;
    }
    return this.db.transaction(async (tx) => {
      // Reihenfolge wie beim Widerruf (erst der Spieler, dann die Verbindung), sonst sperren sich beide gegenseitig.
      await tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.id, c.playerId!)).for("update");
      const [still] = await tx.select().from(s.fitnessConnections).where(and(eq(s.fitnessConnections.id, id), isNull(s.fitnessConnections.endedAt))).for("update");
      const modules = still && (await this.allowed(tx, still, now));
      if (!modules) return null;
      const n = await this.store(tx, still, values, modules, now);
      await tx.update(s.fitnessConnections).set({ lastSyncAt: now, lastError: null }).where(eq(s.fitnessConnections.id, id));
      return n;
    });
  }

  /** Nicht mehr lesbar (anderes APP_SECRET): Da hilft nur neu verbinden. */
  private token(c: Connection): string {
    try { return decryptSecret(c.accessTokenEnc, this.secret); } catch { throw new CloudAuthError("access_token"); }
  }

  /** Eingeschaltete Zielbereiche, `null` wenn für die Verbindung gerade nichts geholt werden darf. */
  private async allowed(q: Db | Tx, c: Connection, now: Date): Promise<ReadonlySet<string> | null> {
    if (!c.playerId) return null;
    const modules = await loadModules(q, c.clubId);
    const target = new Set<string>((["wellness", "load"] as const).filter((m) => modules.has(m)));
    if (!modules.has("fitness") || !target.size) return null;
    const [provider] = await q.select({ a: s.fitnessProviders.adapter }).from(s.fitnessProviders)
      .where(and(eq(s.fitnessProviders.clubId, c.clubId), eq(s.fitnessProviders.adapter, c.adapter)));
    if (!provider) return null;
    const [p] = await q.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players)
      .where(and(eq(s.players.id, c.playerId), isNull(s.players.anonymizedAt)));
    // Ohne laufendes Team (Ehemalige) gibt es keinen Zweck mehr.
    if (!p || !(await playerTeamIdsAt(q, p.id, now)).length) return null;
    return (await consentStates(q, c.clubId, [p], fitnessPurpose(c.adapter as FitnessCloudId), now)).get(p.id) === "ok" ? target : null;
  }

  private async store(tx: Tx, c: Connection, rows: Awaited<ReturnType<FitnessCloud["fetch"]>>, modules: ReadonlySet<string>, now: Date): Promise<number> {
    const keys = Object.values(FITNESS_CSV_COLUMNS).filter((x) => modules.has(x.module)).map((x) => x.key);
    await seedMetricTemplate(tx, c.clubId);
    const metrics = await tx.select({ id: s.metricDefinitions.id, key: s.metricDefinitions.templateKey }).from(s.metricDefinitions)
      .where(and(eq(s.metricDefinitions.clubId, c.clubId), inArray(s.metricDefinitions.templateKey, keys), isNull(s.metricDefinitions.archivedAt)));
    const byKey = new Map(metrics.map((m) => [m.key!, m.id]));
    const oldest = new Date(now.getTime() - WELLNESS_RETENTION_DAYS * DAY), newest = new Date(now.getTime() + 2 * DAY);
    // Doppelte Kennungen in einer Antwort: der letzte Eintrag gilt (ein Upsert darf dieselbe Zeile nur einmal treffen).
    const values = new Map<string, typeof s.measurements.$inferInsert>();
    for (const r of rows) for (const [k, v] of Object.entries(r.values)) {
      const metricId = byKey.get(k), measuredAt = new Date(`${r.day}T12:00:00Z`);
      if (!metricId || !(measuredAt > oldest && measuredAt < newest)) continue;
      values.set(`${metricId}|${r.externalId}`, { clubId: c.clubId, metricId, playerId: c.playerId!, measuredAt, value: String(v), source: fitnessSource(c.adapter as FitnessCloudId), externalId: r.externalId, recordedBy: null });
    }
    let n = 0;
    const all = [...values.values()];
    for (let i = 0; i < all.length; i += 500) {
      // Der Anbieter korrigiert Werte nachträglich (z. B. Anstrengung erst abends bewertet): Neues Ergebnis ersetzt das alte.
      n += (await tx.insert(s.measurements).values(all.slice(i, i + 500)).onConflictDoUpdate({
        target: [s.measurements.metricId, s.measurements.playerId, s.measurements.source, s.measurements.externalId], targetWhere: isNotNull(s.measurements.externalId),
        set: { value: sql`excluded.value`, measuredAt: sql`excluded.measured_at`, recordedAt: now },
        setWhere: sql`${s.measurements.value} <> excluded.value or ${s.measurements.measuredAt} <> excluded.measured_at`,
      }).returning({ id: s.measurements.id })).length;
    }
    return n;
  }

  /** Löscht eine beendete Freigabe beim Anbieter und danach den Zugang. Die Zeile bleibt gesperrt, bis beides geschehen ist. Fällig ist sie noch einmal zu prüfen: Verbindet sich gerade jemand, wartet das Abmelden. */
  private async end(id: string, now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(s.fitnessConnections).where(and(eq(s.fitnessConnections.id, id), isNotNull(s.fitnessConnections.endedAt), lte(s.fitnessConnections.nextSyncAt, now))).for("update", { skipLocked: true });
      if (!c) return false;
      try { await this.clouds[c.adapter as FitnessCloudId].disconnect(decryptSecret(c.accessTokenEnc, this.secret), c.remoteUserId); }
      catch (e) {
        this.log.warn(`Freigabe ${id} beim Anbieter nicht gelöscht: ${e instanceof Error ? e.message : "Fehler"}`);
        if (now.getTime() - c.endedAt!.getTime() < FITNESS_DISCONNECT_GIVE_UP_DAYS * DAY) {
          await tx.update(s.fitnessConnections).set({ nextSyncAt: new Date(now.getTime() + RETRY_MS) }).where(eq(s.fitnessConnections.id, id));
          return false;
        }
      }
      await tx.delete(s.fitnessConnections).where(eq(s.fitnessConnections.id, id));
      return true;
    });
  }
}
