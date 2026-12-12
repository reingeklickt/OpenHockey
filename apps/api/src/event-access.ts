import { NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { can, type ActorContext } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";

/** Termin samt Team; 404 bei unbekannt, fremdem Verein oder fehlender Sicht (gleiche Antwort, kein Hinweis auf Existenz). */
export async function loadEventFor(db: Db, id: string, actor: ActorContext) {
  const [row] = await db
    .select({ event: s.events, team: s.teams })
    .from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).where(eq(s.events.id, id));
  if (!row || !can(actor, "event:view", { type: "event", clubId: row.team.clubId, teamId: row.team.id }, new Date())) {
    throw new NotFoundException();
  }
  return row;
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
