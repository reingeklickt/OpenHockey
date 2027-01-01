import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { ADMIN_AUDIT, ADMIN_AUDIT_CATEGORIES, type AdminAuditAction, type AdminAuditCategory, type AdminAuditEntry } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import { decodeCursor, encodeCursor } from "./person-list";

const ALL: readonly AdminAuditAction[] = ADMIN_AUDIT_CATEGORIES.flatMap((c) => [...ADMIN_AUDIT[c]]);
/** Zeitpunkt in ganzen Mikrosekunden: JavaScript kennt nur Millisekunden, damit gingen beim Blättern Zeilen verloren. */
const MICROS = sql<string>`(extract(epoch from ${s.auditLog.at}) * 1000000)::bigint::text`;

const text = (v: unknown) => (typeof v === "string" ? v : null);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);

/** Zeiger aus der Anfrage; `null`: ungültig (führt zu 400). */
export function auditCursor(raw: string) {
  const c = decodeCursor(raw);
  return c && UUID.test(c.id) && /^\d{1,16}$/.test(c.n) ? c : null;
}

/**
 * Einladungen nennen den eingetragenen Namen, nicht das Konto (gleich für neue und bekannte E-Mails). Ältere Einträge ohne Namen
 * zeigen die eingetragene E-Mail.
 */
const isInvitation = (action: string, x: Record<string, unknown>) => action === "user:invite" && !x.op;
const isDecline = (action: string) => action === "invitation:decline";
const invitedName = (x: Record<string, unknown>) => text(x.name) ?? text(x.email);
/** Konto zum Eintrag; `null` bei Einladungen des Betreibers an ein bestehendes Konto. */
const accountOf = (x: Record<string, unknown>) => uuid(x.userId) ?? (x.newAccount === false || x.mail === "invite_existing" ? null : uuid(x.adminUserId));

/** Eine Seite des Protokolls der Verwaltung, neueste zuerst. `userId`: nur Änderungen an dieser Person (nicht, was sie selbst getan hat). */
export async function adminAudit(db: Db, clubId: string, f: { category?: AdminAuditCategory; userId?: string; cursor?: { n: string; id: string } | null; limit: number }) {
  const where: SQL[] = [eq(s.auditLog.clubId, clubId), inArray(s.auditLog.action, [...(f.category ? ADMIN_AUDIT[f.category] : ALL)]),
    // Wiederholte Klicks auf „Löschung beantragen“ sind kein eigener Vorgang.
    sql`not (${s.auditLog.subject} ? 'repeat')`];
  if (f.userId) where.push(sql`(${s.auditLog.subject}->>'userId' = ${f.userId} or ${s.auditLog.subject}->'userIds' ? ${f.userId})`);
  if (f.cursor) where.push(sql`(${s.auditLog.at}, ${s.auditLog.id}) < ('epoch'::timestamptz + ${f.cursor.n}::bigint * interval '1 microsecond', ${f.cursor.id}::uuid)`);
  const rows = await db.select({ id: s.auditLog.id, at: s.auditLog.at, micros: MICROS, actorId: s.auditLog.actorId, action: s.auditLog.action, subject: s.auditLog.subject })
    .from(s.auditLog).where(and(...where)).orderBy(sql`${s.auditLog.at} desc`, sql`${s.auditLog.id} desc`).limit(f.limit + 1);
  const page = rows.slice(0, f.limit).map((r) => ({ ...r, subject: r.subject as Record<string, unknown> }));
  const ids = (key: string) => [...new Set(page.flatMap((r) => uuid(r.subject[key]) ?? []))];
  const named = async (wanted: string[], load: (x: string[]) => Promise<{ id: string; name: string }[]>) => new Map(wanted.length ? (await load(wanted)).map((x) => [x.id, x.name]) : []);

  const users = await named([...new Set(page.flatMap((r) => [...(isInvitation(r.action, r.subject) ? [] : [accountOf(r.subject)]), ...(isDecline(r.action) ? [] : [r.actorId])]).filter((x) => x !== null))], (x) => db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, x)));
  // Anonymisierte Spieler bleiben namenlos.
  const players = await named(ids("playerId"), (x) => db.select({ id: s.players.id, name: sql<string>`${s.players.firstName} || ' ' || ${s.players.lastName}` }).from(s.players)
    .where(and(inArray(s.players.id, x), eq(s.players.clubId, clubId), isNull(s.players.anonymizedAt))));
  const teams = await named(ids("teamId"), (x) => db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(inArray(s.teams.id, x), eq(s.teams.clubId, clubId))));
  const groups = await named(ids("groupId"), (x) => db.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(and(inArray(s.groups.id, x), eq(s.groups.clubId, clubId))));

  const entries: AdminAuditEntry[] = page.map(({ subject: x, ...r }) => {
    const invitation = isInvitation(r.action, x);
    const personId = invitation ? null : accountOf(x);
    const person = invitation ? invitedName(x) : users.get(personId ?? "");
    const list = [x.userIds, x.players, x.teamIds].find(Array.isArray) as unknown[] | undefined;
    return {
      id: r.id, at: r.at.toISOString(), actor: isDecline(r.action) ? invitedName(x) : users.get(r.actorId ?? "") ?? null, action: r.action as AdminAuditAction, op: text(x.op),
      person: person ? { id: personId, name: person } : null,
      player: players.get(text(x.playerId) ?? "") ?? null, team: teams.get(text(x.teamId) ?? "") ?? null, group: groups.get(text(x.groupId) ?? "") ?? null,
      module: text(x.module), enabled: typeof x.enabled === "boolean" ? x.enabled : null, role: text(x.role), count: list?.length ?? null,
    };
  });
  const last = page.at(-1);
  return { entries, nextCursor: rows.length > f.limit && last ? encodeCursor({ n: last.micros, id: last.id }) : null };
}
