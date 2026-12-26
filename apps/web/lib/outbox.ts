"use client";
import { createStore, del, entries, get, promisifyRequest, set, type UseStore } from "idb-keyval";
import { RSVP_MAX_AGE_MS } from "@openhockey/shared";
import { api, ApiError } from "./api";

/**
 * Warteschlange für Schreibvorgänge ohne Netz (M15 Teil B, Live-Erfassung; Plan D2).
 * Ein Eintrag je Ziel (`scope` + `id`): eine spätere Änderung desselben Ziels ersetzt die frühere, die Reihenfolge bleibt die der ersten Aufnahme.
 * Gesendet wird über `api()`; die Ziele müssen idempotent sein (PUT/DELETE mit ID vom Gerät), denn eine Antwort kann verloren gehen.
 * Bewusst klein: IndexedDB über idb-keyval (Apache-2.0), kein Service Worker, keine Hintergrund-Synchronisation.
 */
export interface OutboxRequest { method: "PUT" | "DELETE"; path: string; body?: unknown;
  /** Zeitpunkt der Eingabe (Geräteuhr). Gesetzt = beim Senden kommt `ageMs` in den Body, damit der Server eine neuere Eingabe von anderswo behält. */
  since?: number }
export interface OutboxEntry {
  scope: string; id: string; request: OutboxRequest; order: number;
  /** Gesetzt, wenn der Server den Eintrag abgelehnt hat (kein Netzproblem): bleibt stehen, bis jemand ihn verwirft. */
  failed?: { status: number; message: string; code?: string };
}

let store: UseStore | null = null;
const db = () => (store ??= createStore("openhockey-outbox", "requests"));
const keyOf = (scope: string, id: string) => `${scope}|${id}`;

export async function enqueue(scope: string, id: string, request: OutboxRequest): Promise<void> {
  const key = keyOf(scope, id);
  const old = await get<OutboxEntry>(key, db());
  await set(key, { scope, id, request, order: old && !old.failed ? old.order : Date.now() + Math.random() } satisfies OutboxEntry, db());
}

export async function list(scope: string): Promise<OutboxEntry[]> {
  const all = await entries<string, OutboxEntry>(db());
  return all.map(([, v]) => v).filter((v) => v.scope === scope).sort((x, y) => x.order - y.order);
}

export async function discard(scope: string, id: string): Promise<void> {
  await del(keyOf(scope, id), db());
}

/**
 * Schließt einen gesendeten Eintrag ab: löschen oder als abgelehnt markieren. Hat ihn jemand während des Sendens ersetzt oder
 * verworfen, bleibt es dabei (#278). Vergleich und Änderung laufen in einer Transaktion, damit keine Eingabe dazwischengerät.
 */
async function settle(e: OutboxEntry, failed?: OutboxEntry["failed"]): Promise<void> {
  const key = keyOf(e.scope, e.id);
  await db()("readwrite", (st) => {
    const read = st.get(key);
    read.onsuccess = () => {
      const now = read.result as OutboxEntry | undefined;
      if (!now || JSON.stringify(now.request) !== JSON.stringify(e.request)) return;
      if (failed) st.put({ ...now, failed } satisfies OutboxEntry, key); else st.delete(key);
    };
    return promisifyRequest(st.transaction);
  });
}

/**
 * Stand, auf den sich ein Eintrag bezieht: `baseRevision` (Testtag) oder `revision` (Live) im Body, bei DELETE `?revision=` in der Adresse.
 * Fehlt er, ersetzt der Server nur die eigene unveränderte Zeile.
 */
function baseOf(r: OutboxRequest): number | undefined {
  if (r.method === "DELETE") { const m = /[?&]revision=(\d+)/.exec(r.path); return m ? Number(m[1]) : undefined; }
  const b = r.body as { baseRevision?: unknown; revision?: unknown } | undefined;
  const v = b?.baseRevision ?? b?.revision;
  return typeof v === "number" ? v : undefined;
}

function withBase(r: OutboxRequest, rev: number): OutboxRequest {
  if (r.method === "DELETE") {
    const path = /[?&]revision=\d+/.test(r.path) ? r.path.replace(/([?&]revision=)\d+/, `$1${rev}`) : `${r.path}${r.path.includes("?") ? "&" : "?"}revision=${rev}`;
    return { ...r, path };
  }
  // Ohne Stand im Body bleibt er weg: Der Feldname hängt vom Ziel ab, und die eigene erste Zeile ersetzt der Server ohnehin.
  const b = r.body as Record<string, unknown> | undefined;
  if (b && "baseRevision" in b) return { ...r, body: { ...b, baseRevision: rev } };
  if (b && "revision" in b) return { ...r, body: { ...b, revision: rev } };
  return r;
}

/** Ein Senden zur Zeit je Scope (Online-Ereignis und Zeitgeber können gleichzeitig auslösen). */
const running = new Map<string, Promise<FlushResult>>();
export interface FlushResult { sent: { id: string; response: unknown }[]; offline: boolean }

/**
 * Sendet offene Einträge der Reihe nach. Ohne Netz (Status 0) wird abgebrochen und später erneut versucht;
 * auch bei abgelaufener Anmeldung (401) bleibt alles offen, bis die Person wieder angemeldet ist;
 * lehnt der Server ab (übrige 4xx), bleibt der Eintrag als „failed“ stehen und blockiert die übrigen nicht.
 */
export function flush(scope: string): Promise<FlushResult> {
  const busy = running.get(scope);
  if (busy) return busy;
  const run = (async () => {
    const result: FlushResult = { sent: [], offline: false };
    // Was während des Sendens dazukommt, geht im selben Lauf mit, statt bis zum nächsten Zeitgeber zu warten
    // (QA M16 ISSUE-004: „2 Werte warten auf das Senden“ bis zu 10 s lang, obwohl das Netz da war).
    const tried = new Set<string>();
    const next = async () => (await list(scope)).filter((e) => !e.failed && !tried.has(`${e.id}\n${JSON.stringify(e.request)}`));
    // Eigene Schreibvorgänge dieses Laufs: Eine Korrektur, die noch auf demselben Stand aufbaut wie ein gerade
    // gesendeter Eintrag, bezieht sich auf dessen Ergebnis. Sonst meldete der Server einen Konflikt gegen die
    // eigene Änderung („Inzwischen hat jemand …“), wenn jemand schnell zweimal korrigiert (/review PR 152).
    const written = new Map<string, { base: number | undefined; revision: number }>();
    let stop = false;
    for (let batch = await next(); batch.length && !stop; batch = await next()) for (const e of batch) {
      tried.add(`${e.id}\n${JSON.stringify(e.request)}`);
      const own = written.get(e.id);
      const request = own && baseOf(e.request) === own.base ? withBase(e.request, own.revision) : e.request;
      try {
        const body = request.since === undefined ? request.body
          : { ...(request.body as object), ageMs: Math.min(RSVP_MAX_AGE_MS, Math.max(0, Date.now() - request.since)) };
        const response = await api(request.path, { method: request.method, body });
        const revision = (response as { revision?: unknown } | undefined)?.revision;
        if (typeof revision === "number") written.set(e.id, { base: baseOf(e.request), revision });
        await settle(e);
        result.sent.push({ id: e.id, response });
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        if (status === 0 || status === 401 || status === 429 || status >= 500) { result.offline = status === 0; stop = true; break; }
        // Löschen eines Ereignisses, das der Server nie bekam: erledigt.
        if (status === 404 && e.request.method === "DELETE") { await settle(e); continue; }
        await settle(e, { status, message: (err as Error).message, code: (err as ApiError).body?.code });
      }
    }
    return result;
  })().finally(() => running.delete(scope));
  running.set(scope, run);
  return run;
}
