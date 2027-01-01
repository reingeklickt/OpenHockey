import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { UserListQuery } from "@openhockey/shared";
import { MEMBER_AREA_ON, type Db, type Tx } from "@openhockey/db";

/**
 * Alle Bezüge von Personen zu einem Verein als eine Abfrage (gleiche Regeln wie personInClub):
 * Vereinsrolle, Trainerstab, aktive Eltern-Verknüpfung, eigenes Spielerkonto. Anonymisierte Spieler zählen nicht.
 * M27 Teil C: dazu laufende Mitgliedschaft (eigener Eintrag oder Kind unter 18), solange der Mitgliederbereich an ist.
 * `team_id`: Team der Rolle bzw. aktuelles Team des Kindes / Spielers (für den Team-Filter).
 */
function members(clubId: string): SQL {
  return sql`
    select cr.user_id, cr.role::text as kind, null::uuid as team_id from club_roles cr where cr.club_id = ${clubId}
    union all
    select sa.user_id, 'staff', sa.team_id from staff_assignments sa join teams t on t.id = sa.team_id where t.club_id = ${clubId} and (sa.valid_to is null or sa.valid_to > now())
    union all
    select l.parent_user_id, 'parent', tm.team_id from parent_player_links l
      join players p on p.id = l.player_id
      left join team_memberships tm on tm.player_id = p.id and tm.valid_from <= now() and (tm.valid_to is null or tm.valid_to > now())
      where p.club_id = ${clubId} and p.anonymized_at is null and (l.valid_to is null or l.valid_to > now())
    union all
    select p.user_id, 'player', tm.team_id from players p
      left join team_memberships tm on tm.player_id = p.id and tm.valid_from <= now() and (tm.valid_to is null or tm.valid_to > now())
      where p.club_id = ${clubId} and p.user_id is not null and p.anonymized_at is null
    union all
    select mr.user_id, 'member', null::uuid from member_relations mr where mr.club_id = ${clubId} and ${MEMBER_AREA_ON(sql`mr.club_id`)}`;
}

/** Suchtext für LIKE: Platzhalterzeichen der Eingabe gelten wörtlich. */
export function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Name passt, wenn jedes Wort der Suche darin vorkommt: „Brunner Robin“ und „Brunner, Robin“ finden Robin Brunner (QA 25.12.). */
export function nameMatches(name: SQL | AnyColumn, q: string): SQL {
  const words = q.split(/[\s,]+/).filter(Boolean);
  return sql`(${sql.join((words.length ? words : [q]).map((w) => sql`lower(${name}) like ${likePattern(w)} escape '\\'`), sql` and `)})`;
}

interface Cursor { n: string; id: string }

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString("base64url");
}

/** Ungültiger Cursor = null (führt zu 400). Ein Cursor aus einem anderen Verein ist harmlos: er legt nur die Startposition fest. */
export function decodeCursor(raw: string): Cursor | null {
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof c?.n === "string" && typeof c?.id === "string" && /^[0-9a-f-]{36}$/i.test(c.id)) return { n: c.n, id: c.id };
  } catch { /* fällt durch */ }
  return null;
}

const hasPassword = sql`exists (select 1 from accounts a where a.user_id = u.id and a.password is not null)`;

/** Eine Seite Personen-IDs nach Name sortiert (Name + ID als Cursor, keine Doppelten zwischen Seiten). */
export async function memberPage(q: Db | Tx, clubId: string, f: UserListQuery & { cursorValue?: Cursor | null }, limit: number | null) {
  const conds: SQL[] = [];
  if (f.role) conds.push(sql`m.kind = ${f.role}`);
  if (f.teamId) conds.push(sql`m.team_id = ${f.teamId}`);
  const memberFilter = conds.length ? sql`where ${sql.join(conds, sql` and `)}` : sql``;
  const where: SQL[] = [sql`u.id in (select m.user_id from (${members(clubId)}) m ${memberFilter})`];
  if (f.q) {
    const p = likePattern(f.q);
    where.push(sql`(${nameMatches(sql`u.name`, f.q)} or lower(u.email) like ${p} escape '\\')`);
  }
  if (f.status === "active") where.push(hasPassword);
  if (f.status === "invited") where.push(sql`not ${hasPassword}`);
  if (f.cursorValue) where.push(sql`(lower(u.name), u.id) > (${f.cursorValue.n}, ${f.cursorValue.id}::uuid)`);
  const rows = (await q.execute(sql`
    select u.id, lower(u.name) as n from users u
    where ${sql.join(where, sql` and `)}
    order by lower(u.name), u.id
    ${limit === null ? sql`` : sql`limit ${limit + 1}`}`)).rows as { id: string; n: string }[];
  const more = limit !== null && rows.length > limit;
  const page = more ? rows.slice(0, limit!) : rows;
  const last = page[page.length - 1];
  return { ids: page.map((r) => r.id), nextCursor: more && last ? encodeCursor({ n: last.n, id: last.id }) : null };
}

type SummaryRow = Record<"total" | "active" | "admin" | "squad_manager" | "staff" | "parent" | "player" | "member" | "open_invitations", number>;

/** Zähler für die Kopfzeile: Personen gesamt, nach Status und nach Art des Bezugs. */
export async function memberSummary(q: Db | Tx, clubId: string) {
  const [row] = (await q.execute(sql`
    with m as (${members(clubId)}), ids as (select distinct user_id from m)
    select
      (select count(*) from ids)::int as total,
      (select count(*) from ids join users u on u.id = ids.user_id where ${hasPassword})::int as active,
      (select count(distinct user_id) from m where kind = 'admin')::int as admin,
      (select count(distinct user_id) from m where kind = 'squad_manager')::int as squad_manager,
      (select count(distinct user_id) from m where kind = 'staff')::int as staff,
      (select count(distinct user_id) from m where kind = 'parent')::int as parent,
      (select count(distinct user_id) from m where kind = 'player')::int as player,
      (select count(distinct user_id) from m where kind = 'member')::int as member,
      (select count(*) from club_invitations i where i.club_id = ${clubId} and i.expires_at > now())::int as open_invitations`)).rows as SummaryRow[];
  const r = row!;
  return {
    total: r.total, active: r.active, invited: r.total - r.active,
    byRole: { admin: r.admin, squad_manager: r.squad_manager, staff: r.staff, parent: r.parent, player: r.player, member: r.member },
    openInvitations: r.open_invitations,
  };
}
