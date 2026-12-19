"use client";
import { createStore, del, entries, get, set, type UseStore } from "idb-keyval";
import { api, ApiError } from "./api";

/**
 * Warteschlange für Schreibvorgänge ohne Netz (M15 Teil B, Live-Erfassung; Plan D2).
 * Ein Eintrag je Ziel (`scope` + `id`): eine spätere Änderung desselben Ziels ersetzt die frühere, die Reihenfolge bleibt die der ersten Aufnahme.
 * Gesendet wird über `api()`; die Ziele müssen idempotent sein (PUT/DELETE mit ID vom Gerät), denn eine Antwort kann verloren gehen.
 * Bewusst klein: IndexedDB über idb-keyval (Apache-2.0), kein Service Worker, keine Hintergrund-Synchronisation.
 */
export interface OutboxRequest { method: "PUT" | "DELETE"; path: string; body?: unknown }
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

/** Ein Senden zur Zeit je Scope (Online-Ereignis und Zeitgeber können gleichzeitig auslösen). */
const running = new Map<string, Promise<FlushResult>>();
export interface FlushResult { sent: { id: string; response: unknown }[]; offline: boolean }

/**
 * Sendet offene Einträge der Reihe nach. Ohne Netz (Status 0) wird abgebrochen und später erneut versucht;
 * lehnt der Server ab (4xx), bleibt der Eintrag als „failed“ stehen und blockiert die übrigen nicht.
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
    let stop = false;
    for (let batch = await next(); batch.length && !stop; batch = await next()) for (const e of batch) {
      tried.add(`${e.id}\n${JSON.stringify(e.request)}`);
      try {
        const response = await api(e.request.path, { method: e.request.method, body: e.request.body });
        const now = await get<OutboxEntry>(keyOf(scope, e.id), db());
        // Wurde der Eintrag während des Sendens ersetzt, bleibt die neuere Fassung stehen.
        if (now && JSON.stringify(now.request) === JSON.stringify(e.request)) await del(keyOf(scope, e.id), db());
        result.sent.push({ id: e.id, response });
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        if (status === 0 || status === 429 || status >= 500) { result.offline = status === 0; stop = true; break; }
        // Löschen eines Ereignisses, das der Server nie bekam: erledigt.
        if (status === 404 && e.request.method === "DELETE") { await del(keyOf(scope, e.id), db()); continue; }
        await set(keyOf(scope, e.id), { ...e, failed: { status, message: (err as Error).message, code: (err as ApiError).body?.code } } satisfies OutboxEntry, db());
      }
    }
    return result;
  })().finally(() => running.delete(scope));
  running.set(scope, run);
  return run;
}
