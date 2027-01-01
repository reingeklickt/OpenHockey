import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "./client";
import type { Tx } from "./write";
import * as s from "./schema";

type Q = Db | Tx;

/**
 * M11: Wer gehört zu welchem Verein: eine Quelle, der View `club_people` (Migration 0017). Zählt Vereinsrolle, Trainerstab,
 * laufende Elternverknüpfung, eigenen Spieler, laufende Gruppenmitgliedschaft und (Modul `member_area`, Migration 0070) laufende Mitgliedschaft. AuthGuard und „Person im Verein?“ lesen nur hieraus.
 */
export async function clubsOf(q: Q, userId: string): Promise<string[]> {
  const r = await q.execute(sql`select distinct club_id from club_people where user_id = ${userId}`);
  return (r.rows as { club_id: string }[]).map((x) => x.club_id);
}

export async function personInClub(q: Q, userId: string, clubId: string): Promise<boolean> {
  const r = await q.execute(sql`select 1 from club_people where user_id = ${userId} and club_id = ${clubId} limit 1`);
  return r.rows.length > 0;
}

/**
 * M11 Teil D: Konten der laufenden Mitglieder einer Gruppe zum Zeitpunkt `at` (optional nur einer Funktion).
 * Schnittstelle für spätere Module (Ankündigungen und Dienste an Gruppen, M12). `clubId` sichert die Mandantentrennung.
 */
export async function groupMemberIds(q: Q, groupId: string, clubId: string, at = new Date(), functionId?: string): Promise<string[]> {
  const rows = await q.selectDistinct({ id: s.groupMembers.userId }).from(s.groupMembers)
    .innerJoin(s.groups, eq(s.groups.id, s.groupMembers.groupId))
    .where(and(
      eq(s.groupMembers.groupId, groupId), eq(s.groups.clubId, clubId),
      lte(s.groupMembers.validFrom, at), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, at)),
      functionId ? eq(s.groupMembers.functionId, functionId) : undefined,
    ));
  return rows.map((r) => r.id);
}

/** M12: Alle Konten mit Bezug zum Verein (Empfänger einer Vereinsmitteilung). Gleiche Quelle wie `personInClub`. */
export async function clubPeopleIds(q: Q, clubId: string): Promise<string[]> {
  const r = await q.execute(sql`select distinct user_id from club_people where club_id = ${clubId}`);
  return (r.rows as { user_id: string }[]).map((x) => x.user_id);
}
