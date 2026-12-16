import { NotFoundException } from "@nestjs/common";
import { and, asc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { can, visibleTeamIds, type ActorContext } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

/**
 * M12: Termine, an denen eine Gruppe der Person einen Dienst hat (Modul Gruppen an). Gruppenmitglieder ohne Bezug zum Team
 * sehen so den Termin und die Dienste ihrer Gruppe, aber keine Zusagen, Fahrten oder den Kader.
 */
export function groupTaskEventIds(actor: ActorContext): SQL | null {
  if (!actor.modules.has("groups") || actor.groupIds.length === 0) return null;
  return sql`select ht.event_id from helper_tasks ht where ht.group_id in (${sql.join(actor.groupIds.map((g) => sql`${g}`), sql`, `)})`;
}

/**
 * Termin samt Team; 404 bei unbekannt, fremdem Verein oder fehlender Sicht (gleiche Antwort, kein Hinweis auf Existenz).
 * `groupTasks`: auch über einen Dienst einer eigenen Gruppe sichtbar (`access: "group_task"`). Nur Endpunkte, die damit
 * umgehen (Termin, Dienste), setzen es; Zusagen und Fahrten bleiben beim Teambezug.
 */
export async function loadEventFor(db: Db, id: string, actor: ActorContext, opts: { groupTasks?: boolean } = {}) {
  const [row] = await db
    .select({ event: s.events, team: s.teams })
    .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).where(eq(s.events.id, id));
  if (!row || row.team.clubId !== actor.clubId) throw new NotFoundException();
  if (can(actor, "event:view", { type: "event", clubId: row.team.clubId, teamId: row.team.id }, new Date())) return { ...row, access: "team" as const };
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
  const byTeam = v === "all" ? sql`true` : v.size === 0 ? sql`false` : inArray(s.teams.id, [...v]);
  // M12: dazu Termine mit einem Dienst einer eigenen Gruppe.
  const sub = v === "all" ? null : groupTaskEventIds(actor);
  const where = and(eq(s.teams.clubId, actor.clubId), sub ? or(byTeam, sql`${s.events.id} in (${sub})`) : byTeam);
  return db
    .select({ event: s.events, teamName: s.teams.name })
    .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(and(where, gte(s.events.endsAt, opts.endsFrom), opts.startsTo ? lte(s.events.startsAt, opts.startsTo) : undefined))
    .orderBy(asc(s.events.startsAt)).limit(opts.limit);
}
