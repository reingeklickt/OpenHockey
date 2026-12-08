import { WRITE_ACTIONS, type Action, type ActorContext } from "@openhockey/shared";
import type { Db } from "./client";
import { auditLog } from "./schema";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Einziger Schreibweg der API: Transaktion + Audit-Eintrag in derselben Transaktion.
 * Die Rechteprüfung (`can()`) macht der Aufrufer vorher; hier wird nur erzwungen,
 * dass die Aktion als Schreibaktion bekannt ist und nie ohne Spur bleibt.
 */
export async function writeWithAudit<T>(
  db: Db,
  actor: Pick<ActorContext, "userId" | "clubId">,
  action: Action,
  subject: Record<string, unknown>,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!WRITE_ACTIONS.has(action)) throw new Error(`Keine Schreibaktion: ${action}`);
  return db.transaction(async (tx) => {
    const result = await fn(tx);
    await tx.insert(auditLog).values({ clubId: actor.clubId, actorId: actor.userId, action, subject });
    return result;
  });
}
