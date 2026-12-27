import { Logger } from "@nestjs/common";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { asc, eq, inArray, lt } from "drizzle-orm";
import { Webhook } from "standardwebhooks";
import { extensionManifestSchema, type ExtensionManifest } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

const DAY = 24 * 3600_000;
const TIMEOUT_MS = 10_000;
/** Wartezeit nach dem n-ten Fehlversuch: 1, 2, 4 … Minuten, höchstens 6 Stunden. */
const retryMs = (attempts: number) => Math.min(6 * 3600_000, 60_000 * 2 ** Math.min(attempts, 10));
/** Meldungen, die sich so lange nicht zustellen lassen, fallen weg (sie nennen Kennungen von Spielern). */
export const EXTENSION_EVENT_RETENTION_DAYS = 30;
const MIN_SECRET = 32;

export interface InstalledExtension { manifest: ExtensionManifest; secret: string }

/**
 * #56: liest beim Start alle Erweiterungen aus `EXTENSIONS_DIR` (`<key>/extension.json` und `<key>/secret`). Eine fehlerhafte
 * Beschreibung hält OpenHockey nicht auf: Sie wird mit Grund gemeldet und nicht geladen. Geladen wird nur Text, nie Code.
 */
export function loadExtensions(dir: string | undefined, log: Pick<Logger, "warn" | "log"> = new Logger("Extensions")): ReadonlyMap<string, InstalledExtension> {
  const out = new Map<string, InstalledExtension>();
  if (!dir) return out;
  let names: string[];
  try { names = readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).sort(); }
  catch { log.warn(`EXTENSIONS_DIR nicht lesbar: ${dir}`); return out; }
  for (const name of names) {
    const ext = readExtension(join(dir, name), name, [...out.values()].map((e) => e.secret));
    if (typeof ext === "string") { log.warn(`${name} nicht geladen: ${ext}`); continue; }
    out.set(name, ext);
    log.log(`${name} ${ext.manifest.version} geladen (${ext.manifest.license})`);
  }
  return out;
}

/** Eine Erweiterung oder der Grund, warum sie nicht geladen wird (nur fürs Protokoll des Betreibers, ohne das Geheimnis). */
function readExtension(path: string, name: string, taken: readonly string[]): InstalledExtension | string {
  try {
    const r = extensionManifestSchema.safeParse(JSON.parse(readFileSync(join(path, "extension.json"), "utf8")));
    if (!r.success) return r.error.issues.map((i) => `${i.path.join(".") || "extension.json"}: ${i.message}`).join("; ");
    if (r.data.key !== name) return `key „${r.data.key}“ passt nicht zum Ordnernamen`;
    const secret = readFileSync(join(path, "secret"), "utf8").trim();
    if (secret.length < MIN_SECRET) return `secret hat weniger als ${MIN_SECRET} Zeichen`;
    if (taken.includes(secret)) return "secret gehört schon zu einer anderen Erweiterung";
    return { manifest: r.data, secret };
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

/** Vergleich über Hashwerte: unabhängig von Länge und Inhalt gleich lang. */
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
export function extensionOfSecret(all: ReadonlyMap<string, InstalledExtension>, secret: string): InstalledExtension | null {
  const wanted = digest(secret);
  return [...all.values()].find((e) => digest(e.secret) === wanted) ?? null;
}

/** Kennung einer Person nur für diese Erweiterung und diesen Verein: nicht zurückrechenbar und zwischen Erweiterungen nicht vergleichbar. */
export const personRef = (secret: string, clubId: string, userId: string) => createHmac("sha256", secret).update(`${clubId}:${userId}`).digest("base64url");

type EventType = "club.enabled" | "club.disabled" | "player.erased" | "person.erased";
export async function queueExtensionEvent(tx: Tx, clubId: string, key: string, type: EventType, data: Record<string, unknown> = {}): Promise<void> {
  await tx.insert(s.extensionEvents).values({ clubId, key, type, data });
}

/** Ein Spieler wurde anonymisiert: Jede eingeschaltete Erweiterung, die Spieler lesen darf, muss seine Daten auch löschen. */
export async function queuePlayerErased(tx: Tx, clubId: string, playerId: string): Promise<void> {
  for (const e of await tx.select().from(s.clubExtensions).where(eq(s.clubExtensions.clubId, clubId))) {
    if (e.scopes.includes("players:read")) await queueExtensionEvent(tx, clubId, e.key, "player.erased", { playerId });
  }
}

/** Ein Konto wurde anonymisiert. Wo die Person früher war, ist dann nicht mehr bekannt, deshalb an alle; unbekannte Kennungen sagen der Erweiterung nichts. */
export async function queuePersonErased(tx: Tx, userId: string): Promise<void> {
  for (const e of await tx.select().from(s.clubExtensions)) await queueExtensionEvent(tx, e.clubId, e.key, "person.erased", { userId });
}

/** So viele Zustellungen je Lauf, der Rest folgt beim nächsten. */
const MAX_PER_SWEEP = 500;

/** Stellt Meldungen zu, je Verein und Erweiterung in der Reihenfolge ihres Entstehens, signiert nach „Standard Webhooks“. */
export class ExtensionEvents {
  private readonly log = new Logger("Extensions");
  private running = false;
  constructor(private readonly db: Db, private readonly installed: ReadonlyMap<string, InstalledExtension>) {}

  async sweep(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const old = await this.db.delete(s.extensionEvents).where(lt(s.extensionEvents.createdAt, new Date(now.getTime() - EXTENSION_EVENT_RETENTION_DAYS * DAY))).returning({ key: s.extensionEvents.key, type: s.extensionEvents.type });
      for (const e of old) this.log.error(`${e.key}: Meldung ${e.type} nach ${EXTENSION_EVENT_RETENTION_DAYS} Tagen verworfen, nie angenommen`);
      await this.db.delete(s.extensionLaunches).where(lt(s.extensionLaunches.expiresAt, now));
      if (!this.installed.size) return 0;
      let sent = 0;
      const blocked = new Set<string>();
      const ev = s.extensionEvents;
      // Je Reihe (Verein und Erweiterung) nur die älteste Meldung holen, damit ein Rückstau die anderen nicht verdeckt.
      for (let progress = true; progress && sent < MAX_PER_SWEEP;) {
        progress = false;
        const heads = await this.db.selectDistinctOn([ev.clubId, ev.key]).from(ev).where(inArray(ev.key, [...this.installed.keys()])).orderBy(ev.clubId, ev.key, asc(ev.createdAt), asc(ev.id));
        for (const e of heads) {
          const line = `${e.clubId}|${e.key}`;
          if (blocked.has(line)) continue;
          if (e.nextTryAt > now) { blocked.add(line); continue; }
          const error = await this.deliver(this.installed.get(e.key)!, e);
          if (!error) { await this.db.delete(ev).where(eq(ev.id, e.id)); sent++; progress = true; continue; }
          blocked.add(line);
          this.log.warn(`${e.key}: Meldung ${e.type} nicht angenommen (${error})`);
          await this.db.update(ev).set({ attempts: e.attempts + 1, nextTryAt: new Date(now.getTime() + retryMs(e.attempts)) }).where(eq(ev.id, e.id));
        }
      }
      return sent;
    } finally { this.running = false; }
  }

  private async deliver(ext: InstalledExtension, e: typeof s.extensionEvents.$inferSelect): Promise<string | null> {
    // Zeit des Versands, nicht des Laufs: Ein langer Rückstau ergäbe sonst Stempel, die der Dienst als veraltet ablehnt.
    const sentAt = new Date();
    const data = e.type === "person.erased" ? { person: personRef(ext.secret, e.clubId, String(e.data.userId)) } : e.data;
    const body = JSON.stringify({ type: e.type, clubId: e.clubId, createdAt: e.createdAt, data });
    try {
      const res = await fetch(`${ext.manifest.service.replace(/\/+$/, "")}/openhockey/events`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), body,
        headers: {
          "content-type": "application/json", "webhook-id": e.id, "webhook-timestamp": String(Math.floor(sentAt.getTime() / 1000)),
          "webhook-signature": new Webhook(ext.secret, { format: "raw" }).sign(e.id, sentAt, body),
        },
      });
      await res.body?.cancel();
      return res.ok ? null : String(res.status);
    } catch (err) { return err instanceof Error ? err.name : "Error"; }
  }
}
