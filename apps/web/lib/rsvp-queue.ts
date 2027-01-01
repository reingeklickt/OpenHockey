"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type Me } from "./api";
import { discard, enqueue, flush, list, type OutboxEntry } from "./outbox";

/**
 * Zusagen ohne Netz (Plan-Design-Review D5) in der gemeinsamen Warteschlange. Der Bereich gehört zu Konto und Verein:
 * Am Familien-Tablet darf die Antwort des einen Elternteils nicht unter dem Konto des anderen landen, und der
 * Vereins-Umschalter bestimmt, an welchen Verein `api()` sendet.
 */
export const rsvpScope = (me: Me | null): string | null => (me?.activeClubId ? `rsvp:${me.user.id}:${me.activeClubId}` : null);
export const rsvpKey = (eventId: string, playerId: string) => `${eventId}:${playerId}`;

/** Diese Seiten zeigen wartende Zusagen selbst an und senden sie über `useRsvpQueue`. */
export const showsRsvpQueue = (path: string) => path === "/me" || /^\/events\/[^/]+\/?$/.test(path);

/** Sendet auf allen übrigen Seiten. Abgelehntes bleibt stehen und wird auf „Termine“ oder am Termin gemeldet. */
export function syncRsvps(scope: string): () => void {
  const go = () => { void flush(scope).catch(() => {}); };
  go();
  window.addEventListener("online", go);
  return () => window.removeEventListener("online", go);
}

export interface RsvpResult { eventId: string; playerId: string; status: string; duties?: string[]; superseded?: boolean }
/** Was ein Sendelauf erledigt hat: angekommene Antworten und der Grund der letzten Ablehnung. */
export type RsvpSettled = (sent: RsvpResult[], rejected: string | null) => void;

/**
 * Wartende Zusagen einer Seite: Beim Öffnen, sobald wieder Netz da ist und alle 20 s wird gesendet.
 * Mit `eventId` meldet die Seite nur Antworten zu diesem Termin; abgelehnte zu anderen Terminen bleiben für „Termine“ stehen.
 */
export function useRsvpQueue(me: Me | null, onSettled: RsvpSettled, eventId?: string) {
  const scope = rsvpScope(me);
  /** Je Termin und Spieler (`rsvpKey`) die wartende Antwort. Der Stand des Servers bleibt bei der Seite, damit nach einer Ablehnung wieder der echte dasteht. */
  const [queued, setQueued] = useState<Map<string, string>>(new Map());
  const settled = useRef(onSettled);
  settled.current = onSettled;

  const send = useCallback(async () => {
    if (!scope) return;
    const mine = (key: string) => !eventId || key.startsWith(`${eventId}:`);
    const r = await flush(scope).catch(() => null);
    let left: OutboxEntry[] = await list(scope).catch(() => []);
    // Nur die gelesene Ablehnung entfernen und melden. Hat ein anderes Fenster inzwischen neu geantwortet, gilt dessen Antwort (#432).
    const rejected = left.filter((x) => x.failed && mine(x.id)), failed: OutboxEntry[] = [];
    for (const e of rejected) if (await discard(scope, e.id, e).catch(() => true)) failed.push(e);
    if (failed.length < rejected.length) left = await list(scope).catch(() => left);
    setQueued(new Map(left.filter((x) => !x.failed).map((x) => [x.id, (x.request.body as { status: string }).status])));
    const sent = (r?.sent ?? []).filter((x) => mine(x.id)).map((x) => x.response as RsvpResult);
    if (sent.length || failed.length) settled.current(sent, failed.at(-1)?.failed?.message ?? null);
  }, [scope, eventId]);
  useEffect(() => {
    void send();
    const again = () => { void send(); };
    window.addEventListener("online", again);
    const timer = window.setInterval(again, 20_000);
    return () => { window.removeEventListener("online", again); window.clearInterval(timer); };
  }, [send]);

  /** Vor jeder neueren Antwort aufrufen: Sonst überschreibt die ältere, noch wartende sie beim nächsten Senden. */
  async function drop(event: string, playerId: string): Promise<void> {
    const key = rsvpKey(event, playerId);
    setQueued((q) => { const n = new Map(q); n.delete(key); return n; });
    if (scope) await discard(scope, key).catch(() => {});
  }

  /**
   * Nimmt eine Antwort auf, die ohne Netz (Status 0) nicht ankam (PUT je Termin und Spieler ist idempotent).
   * false: kein Netzproblem, oder es lässt sich nichts speichern (z. B. IndexedDB gesperrt); dann gilt die Antwort als nicht gegeben.
   */
  async function keep(err: unknown, event: string, playerId: string, status: string, since: number): Promise<boolean> {
    if (!scope || !(err instanceof ApiError) || err.status !== 0) return false;
    const key = rsvpKey(event, playerId);
    const path = `/events/${event}/rsvp?player=${playerId}`;
    if (!await enqueue(scope, key, { method: "PUT", path, body: { status }, since }).then(() => true, () => false)) return false;
    setQueued((q) => new Map(q).set(key, status));
    return true;
  }

  return { queued, drop, keep };
}
