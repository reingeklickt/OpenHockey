import { and, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { openRoundsAt, type SensitivePurpose, type SurveyPlan } from "@openhockey/shared";
import { enqueueUserNotices, eventRecipients, loadModules, schema as s, teamPlayersAt, type Db, type Tx } from "@openhockey/db";
import { consentedIds } from "./sensitive-consent";

/** Höchstens so viele Fragebögen bzw. Durchgänge je Lauf und Schritt, der Rest folgt im nächsten (wie Abstimmungen). */
const BATCH = 100;
type Q = Db | Tx;
type Survey = typeof s.surveys.$inferSelect;
type Round = typeof s.surveyRounds.$inferSelect;

export const planOf = (sv: Survey): SurveyPlan => ({
  schedule: sv.schedule as SurveyPlan["schedule"], weekdays: sv.weekdays, timeLocal: sv.timeLocal, openHours: sv.openHours, startsOn: sv.startsOn, endsOn: sv.endsOn,
});

/**
 * v0.9.0 Teil D: Wer in einem Durchgang gefragt ist. Nach Zeitplan: die Spieler des Teams zur Öffnung (bei einer Teilgruppe nur
 * ihre Mitglieder). Nach einem Termin: wer da war (bestätigte Anwesenheit, wenn erfasst, sonst Zusage „ja“). Anonymisierte nie.
 * Teil E (Wellness) und G (Belastung) grenzen hier zusätzlich nach Einwilligung ein.
 */
/** Fragebögen eigener Art: Modul und Einwilligung (Gesundheitsdaten). `null` = gewöhnlicher Fragebogen. */
export const SENSITIVE_KIND: Record<string, { module: "wellness" | "load"; purpose: SensitivePurpose } | null> = {
  survey: null, wellness: { module: "wellness", purpose: "wellness" }, session_load: { module: "load", purpose: "load" },
};
export const sensitiveOf = (kind: string) => SENSITIVE_KIND[kind] ?? null;

export async function askedPlayers(q: Q, sv: Pick<Survey, "teamId" | "subgroupId" | "kind" | "clubId">, round: Pick<Round, "opensAt" | "eventId">, now = new Date()) {
  const sens = sensitiveOf(sv.kind);
  // Teil E: Wellness nur bei eingeschaltetem Modul und nur Spieler mit gültiger Einwilligung (Stand jetzt, nicht zur Öffnung).
  if (sens && !(await loadModules(q, sv.clubId)).has(sens.module)) return [];
  let players = await teamPlayersAt(q, sv.teamId, round.opensAt);
  if (round.eventId) {
    const att = await q.select({ playerId: s.attendance.playerId, status: s.attendance.status }).from(s.attendance).where(eq(s.attendance.eventId, round.eventId));
    const there = att.length
      ? new Set(att.filter((x) => x.status === "present").map((x) => x.playerId))
      : new Set((await q.select({ playerId: s.rsvps.playerId }).from(s.rsvps).where(and(eq(s.rsvps.eventId, round.eventId), eq(s.rsvps.status, "yes")))).map((x) => x.playerId));
    players = players.filter((p) => there.has(p.id));
    // Gäste aus anderen Teams mit bestätigter Anwesenheit sind nicht gefragt (Fragebogen gehört dem Team).
  }
  if (sv.subgroupId) {
    const members = new Set((await q.select({ id: s.teamSubgroupMembers.playerId }).from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, sv.subgroupId))).map((m) => m.id));
    players = players.filter((p) => members.has(p.id));
  }
  if (sens) {
    const ok = await consentedIds(q, sv.clubId, players, sens.purpose, now);
    players = players.filter((p) => ok.has(p.id));
  }
  return players;
}

/** Benachrichtigt die Konten (Eltern, Spielerkonto) der gefragten Spieler ohne Antwort. Läuft in der Transaktion des Aufrufers. */
async function notifyRound(tx: Tx, sv: Survey, round: Round, kind: "survey_open" | "survey_reminder", now: Date, opts: { pushEnabled: boolean }) {
  const asked = await askedPlayers(tx, sv, round);
  if (!asked.length) return 0;
  const done = new Set((await tx.select({ id: s.surveyResponses.playerId }).from(s.surveyResponses).where(eq(s.surveyResponses.roundId, round.id))).map((r) => r.id));
  const open = new Set(asked.filter((p) => !done.has(p.id)).map((p) => p.id));
  if (!open.size) return 0;
  const [team] = await tx.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, sv.teamId));
  const [club] = await tx.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, sv.clubId));
  const recipients = await eventRecipients(tx, sv.teamId, sv.clubId, round.opensAt, now);
  // Eltern ohne Zusagerecht dürfen nicht antworten (mayAnswerForPlayer), also auch keine Aufforderung.
  const noRsvp = new Set((await tx.select({ u: s.parentPlayerLinks.parentUserId, p: s.parentPlayerLinks.playerId }).from(s.parentPlayerLinks)
    .where(and(inArray(s.parentPlayerLinks.playerId, [...open]), eq(s.parentPlayerLinks.canRsvp, false)))).map((x) => `${x.u}:${x.p}`));
  const items: { userId: string; payload: Record<string, unknown> }[] = [];
  for (const r of recipients) {
    const idx = r.playerIds.map((id, i) => (open.has(id) && (r.selfPlayerId === id || !noRsvp.has(`${r.userId}:${id}`)) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    const selfName = r.selfPlayerId && open.has(r.selfPlayerId) ? r.children[r.playerIds.indexOf(r.selfPlayerId)] : undefined;
    items.push({ userId: r.userId, payload: {
      surveyRoundId: round.id, title: sv.title, closesAt: round.closesAt.toISOString(), children: idx.map((i) => r.children[i]!), selfName,
      teamName: team?.name ?? "", timezone: club?.tz ?? "Europe/Berlin", type: "training", startsAt: round.opensAt.toISOString(), location: "",
    } });
  }
  return enqueueUserNotices(tx, sv.clubId, kind, items, opts);
}

/**
 * v0.9.0 Teil D: legt fällige Durchgänge an (genau einmal, auch bei zwei Instanzen: eindeutige Indizes), benachrichtigt die
 * Gefragten und erinnert einmal zur Hälfte der offenen Zeit alle ohne Antwort. Nach Zeitplan in der Vereinszeitzone; nach einem
 * Termin ab Terminende, nie bei abgesagten Terminen. Verschobene oder abgesagte Termine: Durchgang ohne Antwort zieht mit bzw. entfällt.
 */
export async function sweepSurveyRounds(db: Db, opts: { pushEnabled: boolean }, now = new Date()): Promise<{ rounds: number; reminders: number; queued: number }> {
  let rounds = 0, reminders = 0, queued = 0;
  const modulesOn = new Map<string, boolean>();
  const on = async (clubId: string) => {
    if (!modulesOn.has(clubId)) modulesOn.set(clubId, (await loadModules(db, clubId)).has("surveys"));
    return modulesOn.get(clubId)!;
  };
  const tzOf = new Map<string, string>();

  // 1. Nach Zeitplan (einmalig, täglich, wöchentlich). Kalendertag grob in UTC vorfiltern, genau rechnet openRoundsAt.
  const soon = now.toISOString().slice(0, 10);
  const timed = await db.select().from(s.surveys).where(and(isNull(s.surveys.archivedAt), ne(s.surveys.schedule, "after_event"),
    lte(s.surveys.startsOn, sql`(${soon}::date + 1)`), or(isNull(s.surveys.endsOn), sql`${s.surveys.endsOn} >= (${soon}::date - 9)`),
    sql`not exists (select 1 from ${s.teams} t where t.id = ${s.surveys.teamId} and t.archived_at is not null and t.archived_at <= ${now.toISOString()}::timestamptz)`))
    .limit(10 * BATCH);
  for (const sv of timed) {
    if (!(await on(sv.clubId))) continue;
    if (!tzOf.has(sv.clubId)) tzOf.set(sv.clubId, (await db.select({ tz: s.clubs.timezone }).from(s.clubs).where(eq(s.clubs.id, sv.clubId)))[0]!.tz);
    const r = await openTimedRounds(db, sv, tzOf.get(sv.clubId)!, now, opts);
    rounds += r.rounds; queued += r.queued;
  }

  // 2. Nach Training und Spiel: Termine des Teams, die geendet haben und deren offene Zeit noch läuft.
  const afterEvent = await db.select({ sv: s.surveys, ev: { id: s.events.id, endsAt: s.events.endsAt, subgroupId: s.events.subgroupId } })
    .from(s.surveys).innerJoin(s.events, eq(s.events.teamId, s.surveys.teamId))
    .where(and(isNull(s.surveys.archivedAt), eq(s.surveys.schedule, "after_event"), eq(s.events.status, "planned"),
      lte(s.events.endsAt, now), gt(s.events.endsAt, sql`${now.toISOString()}::timestamptz - make_interval(hours => ${s.surveys.openHours})`),
      sql`${s.events.type}::text = any(${s.surveys.eventTypes})`,
      // Kalendertag des Termins in der Vereinszeitzone im Zeitraum des Fragebogens; vor dem Anlegen beendete Termine zählen nicht.
      sql`(${s.events.startsAt} at time zone (select timezone from clubs c where c.id = ${s.surveys.clubId}))::date >= ${s.surveys.startsOn}`,
      sql`(${s.surveys.endsOn} is null or (${s.events.startsAt} at time zone (select timezone from clubs c where c.id = ${s.surveys.clubId}))::date <= ${s.surveys.endsOn})`,
      gt(s.events.endsAt, s.surveys.createdAt),
      sql`not exists (select 1 from ${s.surveyRounds} r where r.survey_id = ${s.surveys.id} and r.event_id = ${s.events.id})`))
    .limit(BATCH);
  for (const { sv, ev } of afterEvent) {
    if (!(await on(sv.clubId))) continue;
    const w = { opensAt: ev.endsAt, closesAt: new Date(ev.endsAt.getTime() + sv.openHours * 3600_000) };
    const n = await db.transaction(async (tx) => {
      const [r] = await tx.insert(s.surveyRounds).values({ surveyId: sv.id, clubId: sv.clubId, eventId: ev.id, ...w,
        remindedAt: now.getTime() >= halfway(w) ? now : null }).onConflictDoNothing().returning();
      return r ? notifyRound(tx, sv, r, "survey_open", now, opts) : null;
    });
    if (n !== null) { rounds++; queued += n; }
  }

  // 3. Termin nach dem Öffnen verschoben oder abgesagt: Durchgang ohne Antworten zieht mit bzw. entfällt.
  await db.execute(sql`update survey_rounds r set opens_at = e.ends_at, closes_at = e.ends_at + make_interval(hours => sv.open_hours)
    from events e, surveys sv where r.event_id = e.id and sv.id = r.survey_id and r.closes_at > ${now.toISOString()}::timestamptz
    and e.status = 'planned' and e.ends_at <> r.opens_at and not exists (select 1 from survey_responses x where x.round_id = r.id)`);
  await db.execute(sql`delete from survey_rounds r using events e where r.event_id = e.id and r.closes_at > ${now.toISOString()}::timestamptz
    and e.status = 'cancelled' and not exists (select 1 from survey_responses x where x.round_id = r.id)`);

  // 4. Erinnerung genau einmal: bedingtes Update „reminded_at ist leer“ entscheidet bei zwei Instanzen.
  const due = await db.select({ round: s.surveyRounds, sv: s.surveys }).from(s.surveyRounds).innerJoin(s.surveys, eq(s.surveys.id, s.surveyRounds.surveyId))
    .where(and(isNull(s.surveyRounds.remindedAt), gt(s.surveyRounds.closesAt, now), lte(s.surveyRounds.opensAt, now),
      sql`${s.surveyRounds.opensAt} + (${s.surveyRounds.closesAt} - ${s.surveyRounds.opensAt}) / 2 <= ${now.toISOString()}::timestamptz`, isNull(s.surveys.archivedAt)))
    .limit(BATCH);
  for (const { round, sv } of due) {
    const n = await db.transaction(async (tx) => {
      const [r] = await tx.update(s.surveyRounds).set({ remindedAt: now }).where(and(eq(s.surveyRounds.id, round.id), isNull(s.surveyRounds.remindedAt))).returning();
      if (!r || !(await on(sv.clubId))) return null;
      return notifyRound(tx, sv, r, "survey_reminder", now, opts);
    });
    if (n !== null) { reminders++; queued += n; }
  }
  return { rounds, reminders, queued };
}

/** Durchgänge eines Fragebogens nach Zeitplan anlegen, die jetzt offen sind (Worker und direkt nach dem Anlegen). */
export async function openTimedRounds(db: Db, sv: Survey, tz: string, now: Date, opts: { pushEnabled: boolean }): Promise<{ rounds: number; queued: number }> {
  let rounds = 0, queued = 0;
  for (const w of openRoundsAt(planOf(sv), now, tz)) {
    const n = await db.transaction(async (tx) => {
      const [r] = await tx.insert(s.surveyRounds).values({ surveyId: sv.id, clubId: sv.clubId, opensAt: w.opensAt, closesAt: w.closesAt,
        // Erst nach der Hälfte angelegt (Worker war aus): keine eigene Erinnerung mehr, die Öffnung ist frisch.
        remindedAt: now.getTime() >= halfway(w) ? now : null }).onConflictDoNothing().returning();
      return r ? notifyRound(tx, sv, r, "survey_open", now, opts) : null;
    });
    if (n !== null) { rounds++; queued += n; }
  }
  return { rounds, queued };
}

const halfway = (w: { opensAt: Date; closesAt: Date }) => w.opensAt.getTime() + (w.closesAt.getTime() - w.opensAt.getTime()) / 2;

/** Ist der Spieler in diesem Durchgang gefragt? (Antworten, Anzeige „offen für“.) */
export async function isAsked(q: Q, sv: Pick<Survey, "teamId" | "subgroupId" | "kind" | "clubId">, round: Pick<Round, "opensAt" | "eventId">, playerId: string): Promise<boolean> {
  return (await askedPlayers(q, sv, round)).some((p) => p.id === playerId);
}

/** Offene Durchgänge in Teams, in denen diese Spieler gerade sind (für „Meine Fragebögen“). */
export async function openRoundsForPlayers(q: Q, clubId: string, playerIds: string[], now: Date) {
  if (!playerIds.length) return [];
  const inTeamAtOpening = sql`exists (select 1 from team_memberships m where m.team_id = ${s.surveys.teamId}
    and m.player_id in (${sql.join(playerIds.map((p) => sql`${p}::uuid`), sql`, `)})
    and m.valid_from <= ${s.surveyRounds.opensAt} and (m.valid_to is null or m.valid_to > ${s.surveyRounds.opensAt}))`;
  return q.select({ round: s.surveyRounds, sv: s.surveys }).from(s.surveyRounds).innerJoin(s.surveys, eq(s.surveys.id, s.surveyRounds.surveyId))
    .where(and(eq(s.surveyRounds.clubId, clubId), lte(s.surveyRounds.opensAt, now), gt(s.surveyRounds.closesAt, now), isNull(s.surveys.archivedAt), inTeamAtOpening))
    .orderBy(s.surveyRounds.closesAt);
}
