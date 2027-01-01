import { NotFoundException } from "@nestjs/common";
import { and, asc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { bundleTeamIds, can, schedulePlayerIds, visibleTeamIds, type ActorContext } from "@openhockey/shared";
import { EVENT_COLUMNS, invitedSql, schema as s, type Db, type Tx } from "@openhockey/db";

/**
 * M12: Termine, an denen eine Gruppe der Person einen Dienst hat (Module Gruppen und Helferdienste an). Gruppenmitglieder ohne Bezug zum Team
 * sehen so den Termin und die Dienste ihrer Gruppe, aber keine Zusagen, Fahrten oder den Kader.
 */
export function groupTaskEventIds(actor: ActorContext): SQL | null {
  if (!actor.modules.has("groups") || !actor.modules.has("duties") || actor.groupIds.length === 0) return null;
  return sql`select ht.event_id from helper_tasks ht where ht.group_id in (${sql.join(actor.groupIds.map((g) => sql`${g}`), sql`, `)})`;
}

/**
 * M14 (D1): Spieler und Eltern sehen nur Termine, zu denen der Spieler eingeladen ist (Teilgruppe, Nominierung).
 * Termine für das ganze Team sieht weiter, wer gerade mit „alle Termine“ im Team ist, auch vergangene vor dem Eintritt (wie bisher).
 * Bedingung über die Spalten von `events`; `null`, wenn die Person keinen Spieler-Bezug hat.
 */
export function playerPathEventCond(actor: ActorContext, now: Date): SQL | null {
  const ids = [...schedulePlayerIds(actor, now)];
  if (ids.length === 0) return null;
  return sql`exists (select 1 from unnest(array[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]) as pp(id) where
    ${invitedSql(EVENT_COLUMNS, sql`pp.id`)}
    or (${s.events.subgroupId} is null and not ${s.events.nominatedOnly} and exists (select 1 from team_memberships cm where cm.player_id = pp.id and cm.team_id = ${s.events.teamId}
      and cm.events_scope = 'all' and cm.valid_from <= ${now.toISOString()}::timestamptz and (cm.valid_to is null or cm.valid_to > ${now.toISOString()}::timestamptz))))`;
}

/** M14: Sieht die Person das Team über ein Rechtebündel (dann alle Termine des Teams)? */
function bundleSees(actor: ActorContext, teamId: string) {
  const b = bundleTeamIds(actor);
  return b === "all" || b.has(teamId);
}

/**
 * M14 (D1): Termine dieser (sichtbaren) Teams, die die Person sehen darf: Teams aus Rechtebündeln ganz,
 * Teams nur über Kind/eigenen Spieler mit der Regel „eingeladen“. Bedingung über `events`/`teams` (Join vorausgesetzt).
 */
export function teamEventsCond(actor: ActorContext, now: Date, teams: readonly string[]): SQL {
  const b = bundleTeamIds(actor);
  const viaBundle = teams.filter((t) => b === "all" || b.has(t));
  const viaPlayer = teams.filter((t) => !(b === "all" || b.has(t)));
  const pc = viaPlayer.length ? playerPathEventCond(actor, now) : null;
  return or(viaBundle.length ? inArray(s.teams.id, viaBundle) : sql`false`, pc ? and(inArray(s.teams.id, viaPlayer), pc) : sql`false`)!;
}

/**
 * Termin samt Team; 404 bei unbekannt, fremdem Verein oder fehlender Sicht (gleiche Antwort, kein Hinweis auf Existenz).
 * `groupTasks`: auch über einen Dienst einer eigenen Gruppe sichtbar (`access: "group_task"`). Nur Endpunkte, die damit
 * umgehen (Termin, Dienste), setzen es; Zusagen und Fahrten bleiben beim Teambezug.
 */
export async function loadEventFor(db: Db | Tx, id: string, actor: ActorContext, opts: { groupTasks?: boolean } = {}) {
  const [row] = await db
    .select({ event: s.events, team: s.teams })
    .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).where(eq(s.events.id, id));
  if (!row || row.team.clubId !== actor.clubId) throw new NotFoundException();
  const now = new Date();
  if (can(actor, "event:view", { type: "event", clubId: row.team.clubId, teamId: row.team.id }, now)) {
    if (bundleSees(actor, row.team.id)) return { ...row, access: "team" as const };
    // Nur über Kind oder eigenen Spieler: Termin muss ihn einladen (D1).
    const cond = playerPathEventCond(actor, now);
    if (cond) {
      const r = await db.select({ id: s.events.id }).from(s.events).where(and(eq(s.events.id, id), cond));
      if (r.length) return { ...row, access: "team" as const };
    }
  }
  const sub = opts.groupTasks ? groupTaskEventIds(actor) : null;
  if (sub) {
    const r = await db.execute(sql`select 1 from (${sub}) x where x.event_id = ${id} limit 1`);
    if (r.rows.length) return { ...row, access: "group_task" as const };
  }
  throw new NotFoundException();
}

export async function clubTimezone(db: Db | Tx, clubId: string) {
  const [c] = await db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, clubId));
  return c!.tz;
}

/** Gemeinsamer Inhalt für Hinweise zu einem Termin (Outbox-Payload). Keine Personendaten. */
export function noticeBase(event: { id: string; type: string; startsAt: Date; location: string }, team: { name: string }, timezone: string) {
  return { eventId: event.id, teamName: team.name, type: event.type, startsAt: event.startsAt.toISOString(), location: event.location, timezone };
}

/** M5: Hinweise nur zu künftigen, nicht abgesagten Terminen (bei vergangenen interessiert eine Änderung niemanden mehr). */
export const noticeWorthy = (event: { status: string; startsAt: Date }, now: Date) => event.status !== "cancelled" && event.startsAt > now;

/**
 * Termine aller Teams, die die Person gerade sehen darf (`visibleTeamIds`), und Termine mit Diensten ihrer Gruppen (M12), aufsteigend nach Beginn.
 * Einzige Stelle für diese Liste: "Meine Termine" (`/me/events`) und das Kalender-Abo (M6) nutzen sie beide.
 * `endsFrom`: Termine, die nicht vor diesem Zeitpunkt enden. `startsTo`: Termine, die spätestens dann beginnen (optional).
 */
export async function eventsForActor(db: Db, actor: ActorContext, opts: { now: Date; endsFrom: Date; startsTo?: Date; limit: number }) {
  const v = visibleTeamIds(actor, opts.now);
  const byTeam = v === "all" ? sql`true` : teamEventsCond(actor, opts.now, [...v]);
  // M12: dazu Termine mit einem Dienst einer eigenen Gruppe.
  const sub = v === "all" ? null : groupTaskEventIds(actor);
  const where = and(eq(s.teams.clubId, actor.clubId), sub ? or(byTeam, sql`${s.events.id} in (${sub})`) : byTeam);
  return db
    .select({ event: s.events, teamName: s.teams.name })
    .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(and(where, gte(s.events.endsAt, opts.endsFrom), opts.startsTo ? lte(s.events.startsAt, opts.startsTo) : undefined))
    .orderBy(asc(s.events.startsAt)).limit(opts.limit);
}
