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

/** Gelöschte Gruppen, Partner und Anschlüsse: Den Namen nennt noch ein Eintrag vom Anlegen, Ändern oder Löschen. Nur diese Vorgänge, `name` heißt sonst etwas anderes. */
const NAMING = {
  groupId: { action: "group:manage", ops: ["group:create", "group:update", "group:delete"] },
  partnerId: { action: "partner:manage", ops: ["create", "delete"] },
  connectionId: { action: "club:settings", ops: ["connection_create", "connection_delete"] },
} as const;
const STORED_NAME: Readonly<Record<string, readonly string[]>> = {
  "season:manage": ["create"], "team:manage": ["create", "area:create"], "venue:manage": ["create"],
  "group:manage": NAMING.groupId.ops, "partner:manage": NAMING.partnerId.ops, "member:manage": ["list:add", "list:update", "list:delete"], "club:settings": [...NAMING.connectionId.ops, "member-settings", "member-field:add", "member-field:update", "member-field:delete"],
};
/** Name des Objekts aus dem Eintrag selbst, falls der Vorgang einen speichert. */
const storedName = (action: string, x: Record<string, unknown>) => (action === "club:create" || STORED_NAME[action]?.includes(text(x.op) ?? "") ? text(x.name) : null);

/**
 * Eine Seite des Protokolls der Verwaltung, neueste zuerst. `userId`: nur Änderungen an dieser Person (nicht, was sie selbst getan hat).
 * `members`: Wer fragt, sieht das Adressbuch; nur dann stehen Namen daraus im Protokoll. Gespeichert ist dort nur die Kennung, ein gelöschter Eintrag bleibt namenlos.
 */
export async function adminAudit(db: Db, clubId: string, f: { category?: AdminAuditCategory; userId?: string; members?: boolean; cursor?: { n: string; id: string } | null; limit: number }) {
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
  // Teamwechsel: Die Entscheidung nennt nur den Antrag, die Teams stehen dort.
  const requests = ids("requestId");
  const moves = new Map((requests.length ? await db.select({ id: s.transferRequests.id, from: s.transferRequests.fromTeamId, to: s.transferRequests.toTeamId }).from(s.transferRequests)
    .where(inArray(s.transferRequests.id, requests)) : []).map((m) => [m.id, m]));
  const moveOf = (x: Record<string, unknown>) => ({ from: uuid(x.fromTeamId) ?? moves.get(text(x.requestId) ?? "")?.from ?? "", to: uuid(x.toTeamId) ?? moves.get(text(x.requestId) ?? "")?.to ?? "" });
  const teamIds = [...new Set([...ids("teamId"), ...page.flatMap(({ subject: x }) => { const m = moveOf(x); return [m.from, m.to, ...(Array.isArray(x.teamIds) ? x.teamIds.map(uuid) : [])]; })])].filter((x): x is string => !!x);
  const teams = await named(teamIds, (x) => db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(and(inArray(s.teams.id, x), eq(s.teams.clubId, clubId))));
  const groups = await named(ids("groupId"), (x) => db.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(and(inArray(s.groups.id, x), eq(s.groups.clubId, clubId))));
  const seasons = await named([...new Set([...ids("seasonId"), ...ids("targetSeasonId")])], (x) => db.select({ id: s.seasons.id, name: s.seasons.name }).from(s.seasons).where(and(inArray(s.seasons.id, x), eq(s.seasons.clubId, clubId))));
  const areas = await named(ids("areaId"), (x) => db.select({ id: s.areas.id, name: s.areas.name }).from(s.areas).where(and(inArray(s.areas.id, x), eq(s.areas.clubId, clubId))));
  const venues = await named(ids("venueId"), (x) => db.select({ id: s.venues.id, name: s.venues.name }).from(s.venues).where(and(inArray(s.venues.id, x), eq(s.venues.clubId, clubId))));
  const partners = await named(ids("partnerId"), (x) => db.select({ id: s.partners.id, name: s.partners.name }).from(s.partners).where(and(inArray(s.partners.id, x), eq(s.partners.clubId, clubId))));
  const connections = await named(ids("connectionId"), (x) => db.select({ id: s.connections.id, name: s.connections.name }).from(s.connections).where(and(inArray(s.connections.id, x), eq(s.connections.clubId, clubId))));
  const members = await named(f.members ? ids("addressEntryId") : [], (x) => db.select({ id: s.addressEntries.id, name: sql<string>`coalesce(${s.addressEntries.orgName}, ${s.players.firstName} || ' ' || ${s.players.lastName}, ${s.addressEntries.firstName} || ' ' || ${s.addressEntries.lastName})` })
    .from(s.addressEntries).leftJoin(s.players, and(eq(s.players.id, s.addressEntries.playerId), isNull(s.players.anonymizedAt))).where(and(inArray(s.addressEntries.id, x), eq(s.addressEntries.clubId, clubId))));
  for (const [key, known] of [["groupId", groups], ["partnerId", partners], ["connectionId", connections]] as const) {
    const gone = ids(key).filter((x) => !known.has(x));
    if (!gone.length) continue;
    const old = await db.select({ id: sql<string>`${s.auditLog.subject}->>${key}`, name: sql<string | null>`${s.auditLog.subject}->>'name'` }).from(s.auditLog)
      .where(and(eq(s.auditLog.clubId, clubId), eq(s.auditLog.action, NAMING[key].action), inArray(sql`${s.auditLog.subject}->>'op'`, [...NAMING[key].ops]), inArray(sql`${s.auditLog.subject}->>${key}`, gone)))
      .orderBy(s.auditLog.at);
    for (const o of old) if (o.name) known.set(o.id, o.name);
  }

  const at = (names: Map<string, string>, v: unknown) => names.get(text(v) ?? "") ?? null;
  const path = (...names: (string | null)[]) => names.filter(Boolean).join(" → ") || null;
  /** Was geändert wurde, soweit es weder Person, Spieler, Team, Gruppe noch Modul ist. */
  const objectOf = (action: string, x: Record<string, unknown>): string | null => {
    if (x.op === "data_import") return text(x.kind);
    switch (action) {
      case "season:manage": return at(seasons, x.seasonId) ?? storedName(action, x);
      case "squad:manage": return path(at(seasons, x.seasonId), at(seasons, x.targetSeasonId));
      case "team:manage": return at(areas, x.areaId) ?? storedName(action, x);
      case "venue:manage": return at(venues, x.venueId) ?? storedName(action, x);
      case "partner:manage": return at(partners, x.partnerId) ?? storedName(action, x);
      case "transfer:request": case "transfer:decide": { const m = moveOf(x); return path(at(teams, m.from), at(teams, m.to)); }
      case "member:manage": return at(members, x.addressEntryId) ?? storedName(action, x);
      case "finance:manage": case "finance:bank": return text(x.number) ?? text(x.name);
      case "club:create": return storedName(action, x);
      case "club:settings": return at(connections, x.connectionId) ?? storedName(action, x) ?? text(x.extension) ?? text(x.adapter) ?? text(x.provider);
      case "roster:export": return Array.isArray(x.teamIds) ? x.teamIds.flatMap((id) => at(teams, id) ?? []).join(", ") || null : null;
      default: return null;
    }
  };

  const entries: AdminAuditEntry[] = page.map(({ subject: x, ...r }) => {
    const invitation = isInvitation(r.action, x);
    const personId = invitation ? null : accountOf(x);
    const person = invitation ? invitedName(x) : users.get(personId ?? "");
    const list = [x.userIds, x.players, x.teamIds].find(Array.isArray) as unknown[] | undefined;
    return {
      id: r.id, at: r.at.toISOString(), actor: isDecline(r.action) ? invitedName(x) : users.get(r.actorId ?? "") ?? null, action: r.action as AdminAuditAction, op: text(x.op),
      person: person ? { id: personId, name: person } : null,
      player: players.get(text(x.playerId) ?? "") ?? null, team: teams.get(text(x.teamId) ?? "") ?? null, group: r.action === "group:manage" ? at(groups, x.groupId) ?? storedName(r.action, x) : at(groups, x.groupId), object: objectOf(r.action, x),
      module: text(x.module), enabled: typeof x.enabled === "boolean" ? x.enabled : null, role: text(x.role), count: list?.length ?? [x.count, x.rows].find((n) => typeof n === "number") ?? null,
    };
  });
  const last = page.at(-1);
  return { entries, nextCursor: rows.length > f.limit && last ? encodeCursor({ n: last.micros, id: last.id }) : null };
}
