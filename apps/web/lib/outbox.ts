"use client";
import { createStore, entries, get, promisifyRequest, type UseStore } from "idb-keyval";
import { RSVP_MAX_AGE_MS } from "@openhockey/shared";
import { api, ApiError } from "./api";
import { appLocale } from "./locale";

/**
 * Warteschlange für Schreibvorgänge ohne Netz (M15 Teil B, Live-Erfassung; Plan D2).
 * Ein Eintrag je Ziel (`scope` + `id`): eine spätere Änderung desselben Ziels ersetzt die frühere, die Reihenfolge bleibt die der ersten Aufnahme.
 * Gesendet wird über `api()`; die Ziele müssen idempotent sein (PUT/DELETE mit ID vom Gerät), denn eine Antwort kann verloren gehen.
 * Bewusst klein: IndexedDB über idb-keyval (Apache-2.0), kein Service Worker, keine Hintergrund-Synchronisation.
 */
export interface OutboxRequest { method: "PUT" | "DELETE"; path: string; body?: unknown;
  /** Zeitpunkt der Eingabe (Geräteuhr). Gesetzt = beim Senden kommt `ageMs` in den Body, damit der Server eine neuere Eingabe von anderswo behält. */
  since?: number;
  /**
   * Werte, die im Feld standen, als die Eingabe entstand, und die der Server vielleicht schon hat (#431). Steht dort einer davon, baut sie
   * darauf auf, auch wenn die Antwort noch aussteht oder verloren ging. Steht dort etwas anderes, ist es ein Konflikt.
   * `null`: Das Feld war leer, zum Beispiel nach einem eigenen Leeren (#454).
   */
  over?: (number | null)[] }
export interface OutboxEntry {
  scope: string; id: string; request: OutboxRequest; order: number;
  /** Kennung dieser Fassung, bei jeder Eingabe neu (#383). Fehlt bei Einträgen aus älteren Versionen. */
  version?: string;
  /** Gesetzt, wenn der Server den Eintrag abgelehnt hat (kein Netzproblem): bleibt stehen, bis jemand ihn verwirft. */
  failed?: { status: number; message: string; code?: string;
    /** Bei einem Konflikt: was beim Server steht (`null`: nichts mehr) und mit welchem Stand. */
    now?: { value: number | null; revision: number } };
}

let store: UseStore | null = null;
const db = () => (store ??= createStore("openhockey-outbox", "requests"));
const keyOf = (scope: string, id: string) => `${scope}|${id}`;
/** Ohne `crypto.randomUUID`: Das gibt es nur über https, Zusagen gehen auch im Heimnetz über http. */
const newVersion = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const same = (a: OutboxEntry, b: OutboxEntry) => a.version === b.version && JSON.stringify(a.request) === JSON.stringify(b.request);

/** Zeit der Aufnahme als Reihenfolge; auch zwei Eingaben in derselben Millisekunde bleiben in ihrer Folge. */
let lastOrder = 0;
const nextOrder = () => (lastOrder = Math.max(Date.now(), lastOrder + 0.001));

/** Liest und ändert einen Eintrag in einer Transaktion, damit keine Eingabe (auch aus einem anderen Tab) dazwischengerät. */
async function change(key: string, fn: (now: OutboxEntry | undefined, st: IDBObjectStore) => void): Promise<void> {
  await db()("readwrite", (st) => {
    const read = st.get(key);
    read.onsuccess = () => fn(read.result as OutboxEntry | undefined, st);
    return promisifyRequest(st.transaction);
  });
}

/** Nimmt eine Eingabe auf. Wirft, wenn das Gerät sie nicht speichern kann (voll, gesperrt); dann gilt sie als nicht gespeichert (#328). */
export async function enqueue(scope: string, id: string, request: OutboxRequest): Promise<void> {
  const key = keyOf(scope, id);
  await change(key, (old, st) => {
    st.put({ scope, id, request, version: newVersion(), order: old && !old.failed ? old.order : nextOrder() } satisfies OutboxEntry, key);
  });
}

/**
 * Vom Server beantwortet, aber lokal noch nicht abgeschlossen, weil der Speicher des Geräts streikte (#328): nicht noch einmal senden,
 * nur das Abschließen wiederholen. Lebt bis zum Neuladen; danach fängt der Server ein zweites Senden über den Stand ab.
 */
const answered = new Map<string, { entry: OutboxEntry; failed?: OutboxEntry["failed"] }>();

export async function list(scope: string): Promise<OutboxEntry[]> {
  const all = await entries<string, OutboxEntry>(db());
  return all.map(([, v]) => v).filter((v) => v.scope === scope).flatMap((v) => {
    const a = answered.get(keyOf(v.scope, v.id));
    if (!a || !same(a.entry, v)) return [v];
    return a.failed ? [{ ...v, failed: a.failed }] : [];
  }).sort((x, y) => x.order - y.order);
}

/**
 * Verwirft einen Eintrag. Mit `shown` nur genau die angezeigte Fassung: Hat ein anderer Tab sie inzwischen ersetzt, bleibt die neue
 * stehen und das Ergebnis ist `false` (#383).
 */
export async function discard(scope: string, id: string, shown?: OutboxEntry): Promise<boolean> {
  const key = keyOf(scope, id);
  let done = true;
  await change(key, (now, st) => {
    if (now && shown && !same(now, shown)) { done = false; return; }
    st.delete(key);
  });
  return done;
}

/**
 * Schließt einen gesendeten Eintrag ab: löschen oder als abgelehnt markieren. Hat ihn jemand während des Sendens ersetzt oder
 * verworfen, bleibt es dabei (#278). `false`: Der Speicher des Geräts hat es nicht angenommen, der nächste Lauf versucht es wieder.
 */
async function settle(e: OutboxEntry, failed?: OutboxEntry["failed"]): Promise<boolean> {
  const key = keyOf(e.scope, e.id);
  try {
    await change(key, (now, st) => {
      if (!now || !same(now, e)) return;
      if (failed) st.put({ ...now, failed } satisfies OutboxEntry, key); else st.delete(key);
    });
    if (answered.get(key)?.entry.version === e.version) answered.delete(key);
    return true;
  } catch {
    answered.set(key, { entry: e, failed });
    return false;
  }
}

/**
 * Stand, auf den sich ein Eintrag bezieht: `baseRevision` (Testtag) oder `revision` (Live) im Body, bei DELETE `?revision=` in der Adresse.
 * Fehlt er, ersetzt der Server nur die eigene unveränderte Zeile.
 */
export function baseOf(r: OutboxRequest): number | undefined {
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

/** Übernimmt eine abgelehnte Eingabe bewusst auf den Stand, den die Ablehnung nennt (#454). `false`: Ein anderer Tab hat sie inzwischen ersetzt. */
export async function takeOver(shown: OutboxEntry): Promise<OutboxRequest | false> {
  const key = keyOf(shown.scope, shown.id), now = shown.failed?.now;
  let request: OutboxRequest | false = false;
  if (now) await change(key, (e, st) => {
    if (!e || !same(e, shown)) return;
    request = { ...withBase(e.request, now.revision), over: [now.value] };
    st.put({ scope: e.scope, id: e.id, request, version: newVersion(), order: nextOrder() } satisfies OutboxEntry, key);
  });
  return request;
}

/** Stand des Servers aus einer Ablehnung, falls sie einen Wert nennt. */
const conflictOf = (err: unknown): { value: number | null; revision: number; own: boolean } | undefined => {
  const b = err instanceof ApiError && err.status === 409 && err.body?.code === "changed" ? err.body : null;
  return b && typeof b.revision === "number" && (typeof b.value === "number" || b.value === null) ? { value: b.value, revision: b.revision, own: !!b.own } : undefined;
};

const saw = (r: OutboxRequest, value: unknown) => typeof value === "number" && !!r.over?.some((x) => x !== null && Math.abs(x - value) < 1e-9);
/** Genau das Leeren, das diese Eingabe schon kannte: Es zählt den Stand, auf dem sie aufbaut, um eins weiter. Jedes spätere Leeren ist ein Konflikt. */
const sawCleared = (r: OutboxRequest) => !!r.over?.includes(null);

/** Ohne Zeitangabe des Servers (429, 5xx) wartet der nächste Versuch 10 s, dann doppelt so lange, höchstens 5 Minuten (#384). */
const BACKOFF_MS = 10_000, BACKOFF_MAX_MS = 5 * 60_000;
/** Eine genannte Wartezeit gilt höchstens eine Stunde, damit eine falsche Angabe das Senden nicht dauerhaft anhält. */
const RETRY_AFTER_MAX_MS = 60 * 60_000;
/**
 * Die Wartezeit liegt im `localStorage`, damit sie auch in anderen Fenstern und nach dem Neuladen gilt (#428). `count` zählt Störungen in
 * Folge; eine Stunde nach Ablauf beginnt er von vorn. Ohne nutzbaren Speicher gilt sie nur in diesem Fenster.
 */
interface Pause { until: number; count: number }
const PAUSE_KEY = "openhockey-pause|";
const unsavedPause = new Map<string, Pause>();

/** Letzte Wartezeit, auch eine abgelaufene. Unlesbares und Zeiten weiter voraus als erlaubt (verstellte Uhr) zählen nicht. */
function lastPause(scope: string): Pause | null {
  let p = unsavedPause.get(scope) ?? null;
  if (!p) try { p = JSON.parse(localStorage.getItem(PAUSE_KEY + scope) ?? "null") as Pause | null; } catch { return null; }
  if (typeof p?.until !== "number" || typeof p.count !== "number") return null;
  return Math.abs(p.until - Date.now()) <= RETRY_AFTER_MAX_MS ? p : null;
}
/** Zeitpunkt, bis zu dem dieser Bereich wartet; sonst `undefined`. */
function pausedUntil(scope: string): number | undefined {
  const p = lastPause(scope);
  return p && Date.now() < p.until ? p.until : undefined;
}

function pause(scope: string, retryAfterMs: number | undefined): number {
  const last = lastPause(scope), active = pausedUntil(scope);
  // Hat ein anderes Fenster während der Anfrage schon pausiert, ist es dieselbe Störung: nicht weiter hochzählen und nicht verkürzen.
  const count = active ? last!.count : (last?.count ?? 0) + 1;
  const wait = retryAfterMs ? Math.min(retryAfterMs, RETRY_AFTER_MAX_MS) : Math.min(BACKOFF_MS * 2 ** (count - 1), BACKOFF_MAX_MS);
  const next: Pause = { until: Math.max(active ?? 0, Date.now() + wait), count };
  try { localStorage.setItem(PAUSE_KEY + scope, JSON.stringify(next)); unsavedPause.delete(scope); } catch { unsavedPause.set(scope, next); }
  return next.until;
}

/** Der Server nimmt wieder an. Eine noch laufende Wartezeit stammt aus einem anderen Fenster und bleibt. */
function resume(scope: string) {
  if (pausedUntil(scope)) return;
  unsavedPause.delete(scope);
  try { localStorage.removeItem(PAUSE_KEY + scope); } catch { /* dann gilt sie ohnehin nur hier */ }
}

/** Andere Fenster desselben Geräts erfahren, dass hier etwas beim Server angekommen ist (#431). Ältere Browser ohne `BroadcastChannel`: kein Hinweis. */
let shared: BroadcastChannel | null = null;
const channel = () => (typeof BroadcastChannel === "undefined" ? null : (shared ??= new BroadcastChannel("openhockey-outbox")));
/** Ruft `fn`, wenn ein anderes Fenster Einträge dieses Scopes gesendet hat. Gibt das Abmelden zurück. */
export function onSentElsewhere(scope: string, fn: () => void): () => void {
  const c = channel();
  const on = (e: MessageEvent) => { if (e.data === scope) fn(); };
  c?.addEventListener("message", on);
  return () => c?.removeEventListener("message", on);
}

/** Ein Senden zur Zeit je Scope (Online-Ereignis und Zeitgeber können gleichzeitig auslösen). */
const running = new Map<string, Promise<FlushResult>>();
export interface FlushResult {
  sent: { id: string; request: OutboxRequest; response: unknown }[];
  offline: boolean;
  /** Es ging wirklich eine Anfrage raus. Nur dann sagt `offline` etwas über das Netz (#392). */
  attempted: boolean;
  /** Der Server hat um eine Pause gebeten oder ist gestört: frühester nächster Versuch (Zeitstempel). */
  waitUntil?: number;
  /** Der Speicher des Geräts war nicht lesbar, oder ein beantworteter Eintrag ließ sich nicht abschließen. */
  storageError?: boolean;
}

/**
 * Sendet offene Einträge der Reihe nach. Ohne Netz (Status 0) wird abgebrochen und später erneut versucht;
 * auch bei abgelaufener Anmeldung (401) bleibt alles offen, bis die Person wieder angemeldet ist;
 * bei 429 und 5xx wartet jeder Auslöser (Zeitgeber, neue Eingabe, Netz zurück, Neuladen, anderes Fenster) bis `waitUntil`;
 * lehnt der Server ab (übrige 4xx), bleibt der Eintrag als „failed“ stehen und blockiert die übrigen nicht.
 */
export function flush(scope: string): Promise<FlushResult> {
  const busy = running.get(scope);
  if (busy) return busy;
  const run = send(scope).then((r) => { if (r.sent.length) channel()?.postMessage(scope); return r; }).finally(() => running.delete(scope));
  running.set(scope, run);
  return run;
}

async function send(scope: string): Promise<FlushResult> {
  const result: FlushResult = { sent: [], offline: false, attempted: false };
  for (const a of [...answered.values()]) if (a.entry.scope === scope && !(await settle(a.entry, a.failed))) result.storageError = true;
  const wait = pausedUntil(scope);
  if (wait) return { ...result, waitUntil: wait };
  // Was während des Sendens dazukommt, geht im selben Lauf mit, statt bis zum nächsten Zeitgeber zu warten
  // (QA M16 ISSUE-004: „2 Werte warten auf das Senden“ bis zu 10 s lang, obwohl das Netz da war).
  const tried = new Set<string>();
  const mark = (e: OutboxEntry) => `${e.id}\n${e.version ?? ""}\n${JSON.stringify(e.request)}`;
  const next = async () => {
    try { return (await list(scope)).filter((e) => !e.failed && !tried.has(mark(e))); } catch { result.storageError = true; return []; }
  };
  // Eigene Schreibvorgänge dieses Laufs: Eine Korrektur, die noch auf demselben Stand aufbaut wie ein gerade
  // gesendeter Eintrag, bezieht sich auf dessen Ergebnis. Sonst meldete der Server einen Konflikt gegen die
  // eigene Änderung („Inzwischen hat jemand …“), wenn jemand schnell zweimal korrigiert (/review PR 152). Mit `over` nur,
  // wenn die Person den gesendeten Wert gesehen hat, sonst stammt die Korrektur aus einem anderen Fenster (#431).
  const written = new Map<string, { base: number | undefined; revision: number; value: unknown }>();
  for (let batch = await next(); batch.length; batch = await next()) for (const e of batch) {
    const wait = pausedUntil(scope); // ein anderes Fenster kann inzwischen pausiert haben
    if (wait) return { ...result, waitUntil: wait };
    tried.add(mark(e));
    const own = written.get(e.id);
    const onTop = own && (e.request.over ? saw(e.request, own.value) || (own.value === null && sawCleared(e.request) && baseOf(e.request) === own.base) : baseOf(e.request) === own.base);
    const request = onTop ? withBase(e.request, own.revision) : e.request;
    const body = request.since === undefined ? request.body
      : { ...(request.body as object), ageMs: Math.min(RSVP_MAX_AGE_MS, Math.max(0, Date.now() - request.since)) };
    result.attempted = true;
    let response: unknown;
    try {
      response = await api(request.path, { method: request.method, body }).catch(async (err: unknown) => {
        const now = conflictOf(err), base = baseOf(request);
        if (!now || !(now.value === null ? sawCleared(request) && base !== undefined && now.revision === base + 1 : now.own && saw(request, now.value))) throw err;
        // Hat ein anderes Fenster schon eine neuere Eingabe gesendet, ist diese hier überholt und darf sie nicht ersetzen.
        const waiting = await get<OutboxEntry>(keyOf(e.scope, e.id), db()).catch(() => undefined);
        if (!waiting || waiting.failed || !same(waiting, e)) throw err;
        const again = withBase(request, now.revision);
        return api(again.path, { method: again.method, body: again.body });
      });
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 0) return { ...result, offline: true };
      if (status === 401) return result;
      if (status === 429 || status >= 500) return { ...result, waitUntil: pause(scope, (err as ApiError).retryAfterMs) };
      resume(scope);
      // Löschen von etwas, das der Server nicht (mehr) hat: erledigt. Auch das melden, sonst zeigte die Seite den alten Wert weiter,
      // wenn ein anderes Fenster es gesendet hat und vor der Antwort zuging.
      const gone = status === 404 && e.request.method === "DELETE";
      if (gone) result.sent.push({ id: e.id, request: e.request, response: (err as ApiError).body }); // nennt den Stand des leeren Feldes
      const now = conflictOf(err);
      if (!(await settle(e, gone ? undefined : { status, message: (err as Error).message, code: (err as ApiError).body?.code, ...(now && { now: { value: now.value, revision: now.revision } }) }))) result.storageError = true;
      continue;
    }
    // Ab hier hat der Server die Änderung. Scheitert nur das Aufräumen auf dem Gerät, ist das kein Netzproblem (#328).
    resume(scope);
    const revision = (response as { revision?: unknown } | undefined)?.revision;
    if (typeof revision === "number") written.set(e.id, { base: baseOf(e.request), revision, value: e.request.method === "DELETE" ? null : (e.request.body as { value?: unknown } | undefined)?.value });
    result.sent.push({ id: e.id, request: e.request, response });
    if (!(await settle(e))) result.storageError = true;
  }
  return result;
}

/** Uhrzeit des nächsten Versuchs für die Statuszeile, z. B. „14:32:10“. */
export const waitLabel = (until: number) => new Date(until).toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
