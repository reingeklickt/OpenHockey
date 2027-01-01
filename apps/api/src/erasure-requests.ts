import { sql } from "drizzle-orm";
import { schema as s, type Db, type Tx } from "@openhockey/db";

/**
 * Offene Löschanträge eines Vereins (ohne Wiederholungen), je Spieler der älteste. Anonymisierte Spieler haben keinen offenen Antrag.
 * Ein vom Admin abgelehnter Antrag (privacy:erase mit op "decline") ist erledigt; nur Anträge danach zählen.
 */
export async function openErasureRequests(q: Db | Tx, clubId: string): Promise<{ playerId: string; at: Date }[]> {
  return (await q.execute<{ player_id: string; at: Date }>(sql`
    select r.subject->>'playerId' as player_id, min(r.at) as at from ${s.auditLog} r
    join ${s.players} p on p.id::text = r.subject->>'playerId' and p.club_id = r.club_id and p.anonymized_at is null
    where r.club_id = ${clubId} and r.action = 'privacy:request' and not (r.subject ? 'repeat')
      and r.at > coalesce((select max(d.at) from ${s.auditLog} d where d.club_id = r.club_id and d.action = 'privacy:erase'
        and d.subject->>'op' = 'decline' and d.subject->>'playerId' = r.subject->>'playerId'), 'epoch')
    group by 1`)).rows.map((r) => ({ playerId: r.player_id, at: r.at }));
}
