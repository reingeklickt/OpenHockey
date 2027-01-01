import { and, eq, gt } from "drizzle-orm";
import { can } from "@openhockey/shared";
import { loadActorContext, schema as s, type Db } from "@openhockey/db";
import type { Config } from "./config";

/** Sitzung und Konto der Person, die wechselt. `null`, wenn die Sitzung beendet oder abgelaufen ist. */
export async function originOf(db: Db, sessionId: string) {
  const [row] = await db.select({ sessionId: s.sessions.id, token: s.sessions.token, userId: s.users.id, name: s.users.name, mfa: s.users.twoFactorEnabled })
    .from(s.sessions).innerJoin(s.users, eq(s.users.id, s.sessions.userId)).where(and(eq(s.sessions.id, sessionId), gt(s.sessions.expiresAt, new Date())));
  return row ?? null;
}

export async function isClubAdmin(db: Db, userId: string, clubId: string) {
  return can(await loadActorContext(db, userId, clubId), "role:manage", { type: "club", clubId }, new Date());
}

/**
 * Rollenwechsel im Testsystem: Gilt eine gewechselte Sitzung noch? Nur mit Schalter und solange die Person dahinter angemeldet und Admin im
 * gewählten Verein ist, sonst `null`. Ihr zweiter Faktor zählt auch im Testkonto (`ignoreMfa`), sonst ruhten dort Rechte.
 */
export async function checkSwitch(db: Db, cfg: Config, switchedFrom: string, clubId: string | undefined): Promise<{ ignoreMfa: boolean } | null> {
  const origin = cfg.TEST_ROLE_SWITCH ? await originOf(db, switchedFrom) : null;
  if (!origin || (clubId && !(await isClubAdmin(db, origin.userId, clubId)))) return null;
  return { ignoreMfa: !!origin.mfa };
}
