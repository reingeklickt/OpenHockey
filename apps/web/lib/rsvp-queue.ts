import type { Me } from "./api";
import { discard, flush } from "./outbox";

/**
 * Zusagen ohne Netz (Plan-Design-Review D5) in der gemeinsamen Warteschlange. Der Bereich gehört zu Konto und Verein:
 * Am Familien-Tablet darf die Antwort des einen Elternteils nicht unter dem Konto des anderen landen, und der
 * Vereins-Umschalter bestimmt, an welchen Verein `api()` sendet.
 */
export const rsvpScope = (me: Me | null): string | null => (me?.activeClubId ? `rsvp:${me.user.id}:${me.activeClubId}` : null);
export const rsvpKey = (eventId: string, playerId: string) => `${eventId}:${playerId}`;

/** Vor jeder neueren Antwort aufrufen: Sonst überschreibt die ältere, noch wartende sie beim nächsten Senden. */
export async function dropQueuedRsvp(me: Me | null, eventId: string, playerId: string): Promise<void> {
  const scope = rsvpScope(me);
  if (scope) await discard(scope, rsvpKey(eventId, playerId)).catch(() => {});
}

export const RSVP_SENT = "openhockey:rsvp-sent";
/** Sendet auf allen Seiten außer „Termine“ (dort zeigt die Liste den Stand selbst an). Abgelehntes bleibt stehen und wird dort gemeldet. */
export function syncRsvps(scope: string): () => void {
  const go = () => { void flush(scope).then((r) => { if (r.sent.length) window.dispatchEvent(new Event(RSVP_SENT)); }).catch(() => {}); };
  go();
  window.addEventListener("online", go);
  return () => window.removeEventListener("online", go);
}
