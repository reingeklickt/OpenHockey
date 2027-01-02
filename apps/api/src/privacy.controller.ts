import { healthRecordsOf, logHealthAccess } from "./player-health.controller";
import { CostlyRoute, DOWNLOAD_LIMIT } from "./costly";
import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Put, Req, Res, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { accountDeleteSchema, anonymizeSchema, bulkAnonymizeSchema, can, consentTextSchema, SENSITIVE_ACTIONS, SENSITIVE_METRIC_CATEGORIES, type Action, type ActorContext } from "@openhockey/shared";
import {
  clubAdminIds, enqueueSystemMail, playerTeamIdsAt, releasePlayersFromTeam, schema as s, writeWithAudit, type Db, type Tx,
} from "@openhockey/db";
import type { Auth } from "./auth";
import { addressEntryExport, releaseEntryOfPlayer } from "./address-book";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import { assertNotLastAdmin, releaseFutureDuties } from "./club-leave";
import { parse, requireActor, uuidPipe } from "./http";
import { AccountRoute } from "./module-key";
import { lineupsOfPlayer } from "./games.controller";
import { assessmentScoresOf } from "./assessments.controller";
import { careerEntriesOf, careerSectionsOf } from "./career";
import { deleteTestAndBodyMeasurements } from "./body-metrics";
import { gameEventsOfPlayer, measurementsOfPlayer } from "./game-events.controller";
import { formerSince } from "./former";
import { resetTwoFactor } from "./two-factor";
import { clubTimezone } from "./event-access";
import { queuePersonErased, queuePlayerErased } from "./extensions";
import { endConnections, revokeOnlyChildren } from "./sensitive-consent";
import { accessLogOf, actsForPlayer, logServerExport } from "./sensitive-log";
import { AUTH, DB } from "./tokens";
import { noticeVideoReviews, openVideoReviews, type OpenedReviews } from "./video-reviews";
import { removeNameFromStaffTexts, removeNameFromVideoTexts, videoTextsOfPlayer } from "./video-text";

/** Obergrenze je Liste im Export (Schutz vor riesigen Antworten). */
const EXPORT_LIMIT = 10_000;
const CONSENT_PURPOSE = "teamorga";
/** Innerhalb dieser Frist gilt ein weiterer Löschantrag für denselben Spieler als derselbe Antrag (keine neue Mail an die Admins). */
export const ERASURE_REQUEST_DEDUP_MS = 7 * 24 * 3600_000;

/** JSON als Datei: nicht zwischenspeichern, nicht im Browser anzeigen. */
export function sendFile(res: Response, name: string, data: unknown) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(JSON.stringify(data, null, 2));
}

/** Zeitpunkt, zu dem ein Admin den letzten Löschantrag für den Spieler abgelehnt hat (Epoch, wenn nie). */
export async function lastErasureDecline(q: Db | Tx, clubId: string, playerId: string): Promise<Date> {
  const [r] = await q.select({ at: sql<string | null>`max(${s.auditLog.at})` }).from(s.auditLog)
    .where(and(eq(s.auditLog.clubId, clubId), eq(s.auditLog.action, "privacy:erase"), sql`${s.auditLog.subject}->>'playerId' = ${playerId}`, sql`${s.auditLog.subject}->>'op' = 'decline'`));
  return r?.at ? new Date(r.at) : new Date(0);
}

/**
 * Anonymisiert ein Konto (Konto löschen, Deaktivieren nach dem Archiv). Fremdschlüssel (Audit, Zusagen, Dienste) verbieten
 * ein echtes DELETE: Name und E-Mail weg, keine Anmeldung mehr möglich, alle Verknüpfungen und Geräte entfernt,
 * E-Mail im Audit geschwärzt. Läuft in der Transaktion des Aufrufers; die Prüfung „letzter Admin“ macht der Aufrufer.
 */
export async function anonymizeAccount(tx: Tx, uid: string, now: Date) {
  const [u] = await tx.select().from(s.users).where(eq(s.users.id, uid)).for("update");
  // Eigene künftige Helferdienste werden frei, künftige Fahrten entfallen (Mails an Trainerstab bzw. Eltern der Mitfahrer).
  await releaseFutureDuties(tx, uid, now);
  await tx.delete(s.clubRoles).where(eq(s.clubRoles.userId, uid));
  await tx.delete(s.staffAssignments).where(eq(s.staffAssignments.userId, uid));
  await tx.delete(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.parentUserId, uid));
  await tx.update(s.players).set({ userId: null }).where(eq(s.players.userId, uid));
  await tx.delete(s.clubInvitations).where(eq(s.clubInvitations.userId, uid));
  await tx.delete(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, uid));
  // Die Kontozeile bleibt (anonymisiert), deshalb greift ON DELETE CASCADE hier nicht.
  await tx.delete(s.calendarFeeds).where(eq(s.calendarFeeds.userId, uid));
  await tx.delete(s.personProfiles).where(eq(s.personProfiles.userId, uid));
  await tx.delete(s.officeIdentities).where(eq(s.officeIdentities.userId, uid)); // M26
  await tx.delete(s.officeStates).where(eq(s.officeStates.userId, uid));
  await tx.update(s.officeAccounts).set({ updatedBy: null }).where(eq(s.officeAccounts.updatedBy, uid));
  await tx.update(s.officeCalendars).set({ connectedBy: null }).where(eq(s.officeCalendars.connectedBy, uid));
  await tx.update(s.fitnessConnections).set({ connectedBy: null }).where(eq(s.fitnessConnections.connectedBy, uid));
  await tx.update(s.clubExtensions).set({ enabledBy: null }).where(eq(s.clubExtensions.enabledBy, uid));
  await tx.delete(s.extensionLaunches).where(eq(s.extensionLaunches.userId, uid));
  await queuePersonErased(tx, uid);
  // M11: Amtszeiten zu einem anonymisierten Konto haben keinen Zweck mehr (auch beendete).
  await tx.delete(s.groupMembers).where(eq(s.groupMembers.userId, uid));
  // M12: Lesebestätigungen und eigene Stimmen. Anonyme Stimmen sind nur noch Zähler ohne Bezug und bleiben im Ergebnis.
  await tx.delete(s.announcementReads).where(eq(s.announcementReads.userId, uid));
  await tx.delete(s.pollVotes).where(eq(s.pollVotes.voterKey, `u:${uid}`));
  await tx.delete(s.pollBallots).where(eq(s.pollBallots.voterKey, `u:${uid}`));
  await tx.update(s.pollBallots).set({ answeredByUserId: null }).where(eq(s.pollBallots.answeredByUserId, uid));
  // v0.9.0 Teil D: die Antwort gehört dem Spieler; wer sie abgegeben hat, entfällt mit dem Konto.
  await tx.update(s.surveyResponses).set({ answeredByUserId: null }).where(eq(s.surveyResponses.answeredByUserId, uid));
  // #93: Teilnahme an Maßnahmen als Person entfällt; Aufgaben und Antworten für Spieler verlieren nur den Namen.
  await tx.delete(s.measureParticipants).where(eq(s.measureParticipants.userId, uid));
  await tx.update(s.measureParticipants).set({ answeredByUserId: null }).where(eq(s.measureParticipants.answeredByUserId, uid));
  await tx.update(s.measureTasks).set({ assigneeUserId: null }).where(eq(s.measureTasks.assigneeUserId, uid));
  // M22: Die Ansprechperson gehört dem Verein (eigene Frist, retention.ts), nur die Verknüpfung entfällt.
  await tx.update(s.partnerContacts).set({ userId: null }).where(eq(s.partnerContacts.userId, uid));
  // M27: Der Adresseintrag gehört dem Verein und hat eine eigene Frist.
  await tx.update(s.addressEntries).set({ userId: null }).where(eq(s.addressEntries.userId, uid));
  await tx.delete(s.notifications).where(and(eq(s.notifications.userId, uid), eq(s.notifications.status, "pending")));
  await resetTwoFactor(tx, uid); // #324, beendet auch alle Sitzungen
  await tx.delete(s.verifications).where(eq(s.verifications.value, uid));
  await tx.delete(s.accounts).where(eq(s.accounts.userId, uid));
  // E-Mail steht im Audit der Einladung (und in Einladungen anderer Vereine an diese Adresse).
  const email = u!.email.toLowerCase();
  await tx.update(s.auditLog).set({ subject: sql`jsonb_build_object('redacted', true)` }).where(sql`lower(${s.auditLog.subject}->>'email') = ${email}`);
  await tx.delete(s.clubInvitations).where(sql`lower(${s.clubInvitations.email}) = ${email}`);
  await tx.update(s.users).set({ name: "Gelöschtes Konto", email: `deleted+${uid}@invalid`, emailVerified: false, image: null, notifyEmail: false, notifyPush: false, archivedAt: null, updatedAt: now })
    .where(eq(s.users.id, uid));
}

/**
 * M12: Abstimmungen, an denen `voterKey` teilgenommen hat. Offene mit gewählten Optionen, anonyme nur mit „teilgenommen“:
 * die Stimme selbst ist dort nicht mehr der Person zuzuordnen (D1).
 */
async function pollAnswersOf(q: Db | Tx, voterKey: string, answeredBy?: string) {
  const ballots = await q.select({ id: s.announcements.id, key: s.pollBallots.voterKey, question: s.announcements.pollQuestion, anonymous: s.announcements.pollAnonymous, answeredAt: s.pollBallots.answeredAt })
    .from(s.pollBallots).innerJoin(s.announcements, eq(s.announcements.id, s.pollBallots.announcementId))
    .where(answeredBy ? or(eq(s.pollBallots.voterKey, voterKey), eq(s.pollBallots.answeredByUserId, answeredBy)) : eq(s.pollBallots.voterKey, voterKey));
  const keys = [...new Set(ballots.map((b) => b.key))];
  const votes = keys.length ? await q.select({ announcementId: s.pollOptions.announcementId, key: s.pollVotes.voterKey, label: s.pollOptions.label })
    .from(s.pollVotes).innerJoin(s.pollOptions, eq(s.pollOptions.id, s.pollVotes.optionId)).where(inArray(s.pollVotes.voterKey, keys)) : [];
  return ballots.map((b) => ({
    question: b.question, anonymous: b.anonymous, answeredAt: b.answeredAt,
    /** Eigene Stimme oder stellvertretend für einen Spieler (Team-Abstimmung). */
    forPlayer: b.key.startsWith("p:"),
    choices: b.anonymous ? null : votes.filter((v) => v.announcementId === b.id && v.key === b.key).map((v) => v.label),
  }));
}

/** v0.9.0 Teil D: beantwortete Fragebögen eines Spielers (Auskunft). Werte mit Messwert stehen zusätzlich unter `measurements`. */
/** `sensitive` false: ohne Fragebögen zu Wellness und Belastung (#325). */
async function surveyAnswersOf(q: Db | Tx, playerId: string, sensitive: boolean) {
  const rows = await q.select({ roundId: s.surveyResponses.roundId, answeredAt: s.surveyResponses.answeredAt, title: s.surveys.title, anonymous: s.surveys.anonymous })
    .from(s.surveyResponses).innerJoin(s.surveyRounds, eq(s.surveyRounds.id, s.surveyResponses.roundId)).innerJoin(s.surveys, eq(s.surveys.id, s.surveyRounds.surveyId))
    .where(and(eq(s.surveyResponses.playerId, playerId), sensitive ? undefined : eq(s.surveys.kind, "survey"))).orderBy(asc(s.surveyResponses.answeredAt)).limit(EXPORT_LIMIT);
  const answers = await q.select({ roundId: s.surveyAnswers.roundId, question: s.surveyQuestions.label, num: s.surveyAnswers.valueNum, text: s.surveyAnswers.valueText })
    .from(s.surveyAnswers).innerJoin(s.surveyQuestions, eq(s.surveyQuestions.id, s.surveyAnswers.questionId)).where(eq(s.surveyAnswers.responsePlayerId, playerId));
  const metric = await q.select({ roundId: s.measurements.surveyRoundId, question: s.surveyQuestions.label, num: s.measurements.value })
    .from(s.measurements).innerJoin(s.surveyRounds, eq(s.surveyRounds.id, s.measurements.surveyRoundId))
    .innerJoin(s.surveyQuestions, and(eq(s.surveyQuestions.surveyId, s.surveyRounds.surveyId), eq(s.surveyQuestions.metricId, s.measurements.metricId)))
    .where(and(eq(s.measurements.playerId, playerId), isNotNull(s.measurements.surveyRoundId)));
  return rows.map((r) => ({
    title: r.title, anonymous: r.anonymous, answeredAt: r.answeredAt,
    answers: r.anonymous ? null : [...answers, ...metric.map((m) => ({ ...m, text: null }))].filter((x) => x.roundId === r.roundId)
      .map((x) => ({ question: x.question, value: x.text ?? (x.num === null ? null : Number(x.num)) })),
  }));
}

/** Audit-Einträge, die einen Spieler betreffen (Spieler-ID im Subject oder in der Liste `players`). */
const playerAudit = (playerId: string) => or(sql`${s.auditLog.subject}->>'playerId' = ${playerId}`, sql`${s.auditLog.subject}->'players' ? ${playerId}`);

/** Steht an Anträgen auf Teamwechsel, die beim Anonymisieren noch offen waren. Der einzige Text, der dort bleiben darf. */
const ERASED_NOTE = "Durch Löschung erledigt";

/**
 * #446: Ältere Versionen ließen beim Anonymisieren die Notiz an schon entschiedenen Anträgen auf Teamwechsel stehen. Löscht sie nach, wiederholbar;
 * Stand, Teams und Zeitpunkte bleiben. Läuft mit den Löschfristen (auch gleich nach einem Update) und nach dem Einspielen einer Sicherung.
 * Unabhängig vom Modul: Ausgeschaltet bleiben die Daten gespeichert. Ergebnis: nur die Zahl.
 */
export async function clearErasedTransferNotes(db: Db | Tx): Promise<number> {
  return (await db.update(s.transferRequests).set({ note: null }).where(and(ne(s.transferRequests.note, ERASED_NOTE),
    inArray(s.transferRequests.playerId, db.select({ id: s.players.id }).from(s.players).where(isNotNull(s.players.anonymizedAt))))).returning({ id: s.transferRequests.id })).length;
}

/** Name und E-Mail aus Einladungen zum eigenen Athletenkonto im Protokoll nehmen; Vorgang, Zeitpunkt und Kennungen bleiben. Ergebnis: nur die Zahl. */
async function clearInvitationNames(db: Db | Tx, player: SQL): Promise<number> {
  return (await db.update(s.auditLog).set({ subject: sql`${s.auditLog.subject} - 'name' - 'email'` })
    .where(and(inArray(s.auditLog.action, ["user:invite", "invitation:decline"]), sql`${s.auditLog.subject} ?| array['name', 'email']`,
      sql`exists (select 1 from ${s.players} where ${s.players.clubId} = ${s.auditLog.clubId} and ${s.players.id}::text = ${s.auditLog.subject}->>'playerSelfId' and ${player})`))
    .returning({ id: s.auditLog.id })).length;
}

/** #456: Dasselbe für Athleten, die eine ältere Version anonymisiert hat. Wiederholbar, läuft an denselben Stellen wie `clearErasedTransferNotes`. */
export const clearErasedInvitationNames = (db: Db | Tx) => clearInvitationNames(db, isNotNull(s.players.anonymizedAt));

/**
 * Anonymisiert einen Spieler (DSGVO-Löschung). Vergangene Zusagen und Mitgliedschaften bleiben als anonyme Teamstatistik.
 * Läuft in der Transaktion des Aufrufers. `keepEntry`: M27, bleibt der verknüpfte Adresseintrag (nur sportliche Daten) oder geht er mit (Standard)?
 * Ergebnis: was mit dem Eintrag geschah, für den Nachweis.
 */
export async function anonymizePlayer(tx: Tx, playerId: string, actorId: string | null, now = new Date(), /** Gesammelt: Der Aufrufer schickt am Ende einen Hinweis für alle. */ reviews?: OpenedReviews, keepEntry: (entryId: string) => boolean = () => false) {
  const [p] = await tx.select().from(s.players).where(eq(s.players.id, playerId)).for("update");
  if (!p || p.anonymizedAt) return null;
  // Je Verein nacheinander: Unten sperren zwei Läufe sonst gegenseitig ihre Texte (Deadlock). Erst nach der Spielerzeile, wie beim gesammelten Anonymisieren.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`anonymize:${p.clubId}`}))`);
  // #49: Ohne Person auch keine Einwilligung. Solange Geburtsdatum und Team noch bekannt sind, prüfen lassen, wo das Kind unter 14 im Bild sein kann.
  const opened = await openVideoReviews(tx, p.clubId, playerId, now);
  if (reviews) for (const [team, videos] of opened) reviews.set(team, new Set([...reviews.get(team) ?? [], ...videos]));
  else await noticeVideoReviews(tx, p.clubId, opened, null, now, { pushEnabled: false });
  // Laufende Mitgliedschaften enden jetzt (gibt künftige Zusagen, Dienste, Mitfahrten frei), künftige entfallen.
  const active = await tx.select().from(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, playerId), lte(s.teamMemberships.validFrom, now),
    or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
  for (const m of active) {
    if (m.validFrom.getTime() === now.getTime()) await tx.delete(s.teamMemberships).where(eq(s.teamMemberships.id, m.id));
    else await releasePlayersFromTeam(tx, m.teamId, [playerId], now);
  }
  await tx.delete(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, playerId), gt(s.teamMemberships.validFrom, now)));
  // Übrige künftige Einträge (z. B. Teams ohne laufende Mitgliedschaft).
  const futureEvents = tx.select({ id: s.events.id }).from(s.events).where(gte(s.events.startsAt, now));
  await tx.delete(s.rsvps).where(and(eq(s.rsvps.playerId, playerId), inArray(s.rsvps.eventId, futureEvents)));
  await tx.delete(s.helperSignups).where(and(eq(s.helperSignups.forPlayerId, playerId),
    inArray(s.helperSignups.taskId, tx.select({ id: s.helperTasks.id }).from(s.helperTasks).where(inArray(s.helperTasks.eventId, futureEvents)))));
  await tx.delete(s.carpoolRiders).where(and(eq(s.carpoolRiders.playerId, playerId),
    inArray(s.carpoolRiders.carpoolId, tx.select({ id: s.carpools.id }).from(s.carpools).where(inArray(s.carpools.eventId, futureEvents)))));
  await tx.delete(s.availabilityNotices).where(eq(s.availabilityNotices.playerId, playerId));
  await tx.delete(s.consents).where(eq(s.consents.playerId, playerId));
  // #171: Verbindung zum Fitness-Anbieter; die Freigabe dort löscht der nächste Lauf (`fitness-sync.ts`).
  await endConnections(tx, eq(s.fitnessConnections.playerId, playerId), now);
  await tx.delete(s.fitnessOauthStates).where(eq(s.fitnessOauthStates.playerId, playerId));
  // #56: Erweiterungen, die Spieler lesen dürfen, löschen ihre Kopie ebenfalls.
  await queuePlayerErased(tx, p.clubId, playerId);
  await tx.update(s.parentPlayerLinks).set({ validTo: now }).where(and(eq(s.parentPlayerLinks.playerId, playerId), lte(s.parentPlayerLinks.validFrom, now),
    or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  await tx.delete(s.parentPlayerLinks).where(and(eq(s.parentPlayerLinks.playerId, playerId), gt(s.parentPlayerLinks.validFrom, now)));
  // Freitext entschiedener Anträge kann den Namen enthalten; der Antrag selbst bleibt ohne Namen.
  await tx.update(s.transferRequests).set({ note: null }).where(eq(s.transferRequests.playerId, playerId));
  await tx.update(s.transferRequests).set({ status: "rejected", decidedBy: actorId, decidedAt: now, note: ERASED_NOTE })
    .where(and(eq(s.transferRequests.playerId, playerId), eq(s.transferRequests.status, "requested")));
  await tx.delete(s.playerNumbers).where(eq(s.playerNumbers.playerId, playerId));
  await tx.delete(s.playerLoans).where(eq(s.playerLoans.playerId, playerId));
  await tx.delete(s.playerPasses).where(eq(s.playerPasses.playerId, playerId));
  await tx.delete(s.playerClubTransfers).where(eq(s.playerClubTransfers.playerId, playerId));
  // M24: Stationen bei anderen Vereinen und Erfolge.
  await tx.delete(s.careerEntries).where(eq(s.careerEntries.playerId, playerId));
  await tx.delete(s.careerSections).where(eq(s.careerSections.playerId, playerId));
  // Einladung zum eigenen Spielerkonto: Name und E-Mail stehen im Protokoll.
  await clearInvitationNames(tx, eq(s.players.id, playerId));
  // M12: Stimmen für den Spieler (Team-Abstimmungen). Anonyme bleiben als Zähler ohne Bezug.
  await tx.delete(s.pollVotes).where(eq(s.pollVotes.voterKey, `p:${playerId}`));
  await tx.delete(s.pollBallots).where(eq(s.pollBallots.voterKey, `p:${playerId}`));
  // M13: Anwesenheit mit Namen und Zuordnung zu Trainingsplänen. Die Zahlen am Termin (`events.attendance_*`) bleiben anonym.
  await tx.delete(s.attendance).where(eq(s.attendance.playerId, playerId));
  await tx.delete(s.trainingPlanPlayers).where(eq(s.trainingPlanPlayers.playerId, playerId));
  // #93: Teilnahme an Maßnahmen mit Namen.
  await tx.delete(s.measureParticipants).where(eq(s.measureParticipants.playerId, playerId));
  // Einschätzungen samt Punkten (ON DELETE CASCADE): ohne Person kein Zweck.
  await tx.delete(s.assessments).where(eq(s.assessments.playerId, playerId));
  // M14: Teilgruppen und Nominierungen mit Namen.
  await tx.delete(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.playerId, playerId));
  await tx.delete(s.eventNominations).where(eq(s.eventNominations.playerId, playerId));
  // M15 (D3): Aufstellungen vergangener Spiele bleiben am anonymisierten Spieler (Teamzahlen stimmen weiter), künftige entfallen.
  await tx.delete(s.gameLineups).where(and(eq(s.gameLineups.playerId, playerId),
    inArray(s.gameLineups.gameId, tx.select({ id: s.games.id }).from(s.games).where(inArray(s.games.eventId, futureEvents)))));
  // M16: Testergebnisse und Körpermaße werden gelöscht (kein Teamergebnis hängt daran, kürzeste Frist).
  await deleteTestAndBodyMeasurements(tx, playerId);
  // v0.9.0 Teil D: Antworten mit Namen und daraus entstandene Messwerte. Anonyme Antworten haben keinen Bezug und bleiben im Ergebnis.
  await tx.delete(s.surveyAnswers).where(eq(s.surveyAnswers.responsePlayerId, playerId));
  await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId), isNotNull(s.measurements.surveyRoundId)));
  await tx.delete(s.surveyResponses).where(eq(s.surveyResponses.playerId, playerId));
  // v0.9.0 Teil E: alle Wellness-Werte (Gesundheitsdaten), auch von Hand erfasste. Die Einwilligungen bleiben als Nachweis.
  await tx.delete(s.measurements).where(and(eq(s.measurements.playerId, playerId),
    inArray(s.measurements.metricId, tx.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(inArray(s.metricDefinitions.category, ["wellness", "load"])))));
  // v0.9.0 Teil J: Gesundheit vollständig (Einträge mit Behandlungen, Spielfähigkeit, Protokoll): ohne Person kein Zweck.
  await tx.delete(s.healthRecords).where(eq(s.healthRecords.playerId, playerId));
  await tx.delete(s.playerFitnessStatus).where(eq(s.playerFitnessStatus.playerId, playerId));
  await tx.delete(s.healthAccessLog).where(eq(s.healthAccessLog.playerId, playerId));
  // M21 Teil B: Vitalwerte gehen mit `deleteTestAndBodyMeasurements`, hier das Protokoll der Lesezugriffe.
  await tx.delete(s.vitalAccessLog).where(eq(s.vitalAccessLog.playerId, playerId));
  await tx.delete(s.sensitiveAccessLog).where(eq(s.sensitiveAccessLog.playerId, playerId));
  // v0.9.0 Teil K–M: Markierungen weg, persönliche Freigaben gelöscht (ohne Person kein Ziel); Teamvideos bleiben bis zu ihrer Frist (Prüfung siehe oben).
  await tx.delete(s.videoMarkerPlayers).where(eq(s.videoMarkerPlayers.playerId, playerId));
  await tx.delete(s.videoShares).where(and(eq(s.videoShares.targetType, "player"), eq(s.videoShares.targetId, playerId)));
  // Sein Name in Titeln, Notizen, Kommentaren und Zeichnungen (solange er hier noch bekannt ist).
  await removeNameFromVideoTexts(tx, p);
  // Ebenso in Einschätzungen anderer Spieler und in Spielvorbereitungen.
  await removeNameFromStaffTexts(tx, p);
  const entry = await releaseEntryOfPlayer(tx, p, keepEntry);
  // Name weg, Geburtsdatum nur noch als Jahrgang (Altersklasse bleibt grob erkennbar), keine Verbindung zu einem Konto, keine Profilangaben (M10).
  await tx.update(s.players).set({
    firstName: "Gelöscht", lastName: "", birthDate: `${p.birthDate.slice(0, 4)}-01-01`, userId: null, anonymizedAt: now,
    position: null, shoots: null, heightCm: null, weightKg: null, careerRemindedAt: null,
  })
    .where(eq(s.players.id, playerId));
  return entry;
}

/** Teile der Auskunft, die auch ein Admin bekommt. Positivliste: Ein neuer Bereich ist damit zuerst nur für die betroffene Person sichtbar. */
const ADMIN_EXPORT_PARTS = [
  "exportedAt", "club", "player", "jerseyNumbers", "loans", "clubTransfers", "transferRequests", "passes", "careerEntries", "careerSections", "memberships", "rsvps", "availability", "helperDuties", "rides", "consents",
  "parentLinks", "auditEvents", "pollAnswers", "attendance", "trainingPlans", "subgroups", "nominations", "lineups", "gameEvents", "measurements", "testRatings",
  "surveyAnswers", "videoMarkers", "videoTexts", "videoShares", "videoReviews", "measures", "assessments", "addressBook",
] as const;
const ADMIN_METRIC_CATEGORIES: readonly string[] = ["game", "test", "body"];
const SENSITIVE_AUDIT: ReadonlySet<string> = new Set(Object.keys(SENSITIVE_ACTIONS));
/** Was in der Auskunft für Admins fehlt und wie die Familie es bekommt (#325). Steht so in der Datei. */
const OMITTED = {
  parts: ["Gesundheitseinträge", "Spielfähigkeit", "Körper- und Vitalwerte", "Wellness", "Belastung", "Fitnessdaten", "Antworten auf Fragebögen zu Wellness und Belastung", "Protokoll der Zugriffe darauf"],
  note: "Diese Daten bekommt nur die betroffene Person: Athleten oder Eltern laden die vollständige Auskunft unter „Mein Konto“, „Meine Daten“ selbst herunter. Ohne Konto erstellt sie der Betreiber auf dem Server (pnpm player:export).",
};

/**
 * Auskunft zu einem Spieler (Art. 15 DSGVO). `full`: für die betroffene Seite (Spieler, Eltern) oder über den Server, sonst ohne sensible
 * Daten (#325). `userId` null: über den Server, dann stehen auch die gelesenen Werte im Protokoll. In der Transaktion des Aufrufers.
 */
export async function playerExport(tx: Tx, p: typeof s.players.$inferSelect, by: { full: boolean; userId: string | null }, now: Date) {
  const id = p.id;
  const [club] = await tx.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, p.clubId));
  const memberships = await tx.select({ team: s.teams.name, season: s.seasons.name, from: s.teamMemberships.validFrom, to: s.teamMemberships.validTo,
    kind: s.teamMemberships.kind, eventsScope: s.teamMemberships.eventsScope, position: s.teamMemberships.position })
    .from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId)).innerJoin(s.seasons, eq(s.seasons.id, s.teams.seasonId))
    .where(eq(s.teamMemberships.playerId, id)).orderBy(asc(s.teamMemberships.validFrom)).limit(EXPORT_LIMIT);
  const rsvps = await tx.select({ date: s.events.startsAt, type: s.events.type, team: s.teams.name, status: s.rsvps.status, answeredAt: s.rsvps.answeredAt })
    .from(s.rsvps).innerJoin(s.events, eq(s.events.id, s.rsvps.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(eq(s.rsvps.playerId, id)).orderBy(asc(s.events.startsAt)).limit(EXPORT_LIMIT);
  const availability = await tx.select({ until: s.availabilityNotices.untilDate, createdAt: s.availabilityNotices.createdAt, clearedAt: s.availabilityNotices.clearedAt })
    .from(s.availabilityNotices).where(eq(s.availabilityNotices.playerId, id)).limit(EXPORT_LIMIT);
  const helperDuties = await tx.select({ date: s.events.startsAt, team: s.teams.name, task: s.helperTasks.kind })
    .from(s.helperSignups).innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId)).innerJoin(s.events, eq(s.events.id, s.helperTasks.eventId))
    .innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).where(eq(s.helperSignups.forPlayerId, id)).limit(EXPORT_LIMIT);
  // Mitfahrten ohne Fahrer und ohne andere Kinder (deren Daten gehören nicht in diese Auskunft).
  const rides = await tx.select({ date: s.events.startsAt, departurePlace: s.carpools.departurePlace, departsAt: s.carpools.departsAt })
    .from(s.carpoolRiders).innerJoin(s.carpools, eq(s.carpools.id, s.carpoolRiders.carpoolId)).innerJoin(s.events, eq(s.events.id, s.carpools.eventId))
    .where(eq(s.carpoolRiders.playerId, id)).limit(EXPORT_LIMIT);
  const consents = await tx.select({ purpose: s.consents.purpose, textVersion: s.consents.textVersion, grantedAt: s.consents.grantedAt, revokedAt: s.consents.revokedAt })
    .from(s.consents).where(eq(s.consents.playerId, id)).limit(EXPORT_LIMIT);
  const links = await tx.select({ parentUserId: s.parentPlayerLinks.parentUserId, from: s.parentPlayerLinks.validFrom, to: s.parentPlayerLinks.validTo })
    .from(s.parentPlayerLinks).where(eq(s.parentPlayerLinks.playerId, id));
  const auditRows = await tx.select({ action: s.auditLog.action, at: s.auditLog.at }).from(s.auditLog)
    .where(and(eq(s.auditLog.clubId, p.clubId), playerAudit(id))).orderBy(asc(s.auditLog.at)).limit(EXPORT_LIMIT);
  const audit = by.full ? auditRows : auditRows.filter((x) => !SENSITIVE_AUDIT.has(x.action));
  const loans = await tx.select({ direction: s.playerLoans.direction, otherClub: s.playerLoans.otherClub, startsOn: s.playerLoans.startsOn, endsOn: s.playerLoans.endsOn, note: s.playerLoans.note })
    .from(s.playerLoans).where(eq(s.playerLoans.playerId, id));
  const clubTransfers = await tx.select({ direction: s.playerClubTransfers.direction, otherClub: s.playerClubTransfers.otherClub, transferredOn: s.playerClubTransfers.transferredOn, note: s.playerClubTransfers.note })
    .from(s.playerClubTransfers).where(eq(s.playerClubTransfers.playerId, id));
  // Anträge auf Teamwechsel, auch abgelehnte, ohne die Namen der Personen, die beantragt oder entschieden haben.
  const fromTeam = alias(s.teams, "from_team");
  const toTeam = alias(s.teams, "to_team");
  const transferRequests = await tx.select({ fromTeam: fromTeam.name, toTeam: toTeam.name, status: s.transferRequests.status, requestedAt: s.transferRequests.createdAt,
    decidedAt: s.transferRequests.decidedAt, effectiveAt: s.transferRequests.effectiveAt, note: s.transferRequests.note })
    .from(s.transferRequests).innerJoin(fromTeam, eq(fromTeam.id, s.transferRequests.fromTeamId)).innerJoin(toTeam, eq(toTeam.id, s.transferRequests.toTeamId))
    .where(eq(s.transferRequests.playerId, id)).orderBy(asc(s.transferRequests.createdAt)).limit(EXPORT_LIMIT);
  const careerEntries = (await careerEntriesOf(tx, id)).map(({ id: _id, ...e }) => e);
  const careerSections = (await careerSectionsOf(tx, id)).map(({ content, importedAt }) => ({ importedAt, ...content }));
  const passes = await tx.select({ association: s.playerPasses.association, number: s.playerPasses.number, validFrom: s.playerPasses.validFrom, validTo: s.playerPasses.validTo })
    .from(s.playerPasses).where(eq(s.playerPasses.playerId, id));
  const numbers = await tx.select({ team: s.teams.name, number: s.playerNumbers.number }).from(s.playerNumbers)
    .innerJoin(s.teams, eq(s.teams.id, s.playerNumbers.teamId)).where(eq(s.playerNumbers.playerId, id));
  const pollAnswers = await pollAnswersOf(tx, `p:${id}`);
  // M13: bestätigte Anwesenheit und Trainingspläne für diesen Spieler (Teilgruppe oder Einzelplan).
  const attendance = await tx.select({ date: s.events.startsAt, type: s.events.type, team: s.teams.name, status: s.attendance.status, guest: s.attendance.guest, recordedAt: s.attendance.recordedAt })
    .from(s.attendance).innerJoin(s.events, eq(s.events.id, s.attendance.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(eq(s.attendance.playerId, id)).orderBy(asc(s.events.startsAt)).limit(EXPORT_LIMIT);
  const trainingPlans = await tx.select({ title: s.trainingPlans.title, team: s.teams.name, date: s.events.startsAt })
    .from(s.trainingPlanPlayers).innerJoin(s.trainingPlans, eq(s.trainingPlans.id, s.trainingPlanPlayers.planId))
    .innerJoin(s.teams, eq(s.teams.id, s.trainingPlans.teamId)).leftJoin(s.events, eq(s.events.id, s.trainingPlans.eventId))
    .where(eq(s.trainingPlanPlayers.playerId, id)).limit(EXPORT_LIMIT);
  // #93: Maßnahmen (Lehrgang, Turnier, Fahrt), an denen der Spieler teilnimmt, mit seiner Antwort.
  const measures = await tx.select({ title: s.measures.title, kind: s.measures.kind, startsOn: s.measures.startsOn, endsOn: s.measures.endsOn, status: s.measureParticipants.status, answeredAt: s.measureParticipants.answeredAt })
    .from(s.measureParticipants).innerJoin(s.measures, eq(s.measures.id, s.measureParticipants.measureId))
    .where(eq(s.measureParticipants.playerId, id)).orderBy(asc(s.measures.startsOn)).limit(EXPORT_LIMIT);
  // Einschätzungen des Trainerstabs, auch nicht freigegebene und die Notiz (Art. 15 DSGVO), ohne Namen des Verfassers.
  const assessmentRows = await tx.select({ id: s.assessments.id, heldOn: s.assessments.heldOn, team: s.teams.name, strengths: s.assessments.strengths, goals: s.assessments.goals, staffNote: s.assessments.staffNote, sharedAt: s.assessments.sharedAt })
    .from(s.assessments).innerJoin(s.teams, eq(s.teams.id, s.assessments.teamId)).where(eq(s.assessments.playerId, id)).orderBy(asc(s.assessments.heldOn)).limit(EXPORT_LIMIT);
  const assessmentScores = await assessmentScoresOf(tx, assessmentRows.map((r) => r.id));
  const assessments = assessmentRows.map(({ id: aid, ...r }) => ({ ...r, scores: assessmentScores.filter((x) => x.assessmentId === aid).map((x) => ({ criterion: x.name, value: x.value, scaleMax: x.scaleMax })) }));
  // M14: Teilgruppen und Nominierungen.
  const subgroups = await tx.select({ team: s.teams.name, name: s.teamSubgroups.name })
    .from(s.teamSubgroupMembers).innerJoin(s.teamSubgroups, eq(s.teamSubgroups.id, s.teamSubgroupMembers.subgroupId))
    .innerJoin(s.teams, eq(s.teams.id, s.teamSubgroups.teamId)).where(eq(s.teamSubgroupMembers.playerId, id)).limit(EXPORT_LIMIT);
  const nominations = await tx.select({ date: s.events.startsAt, type: s.events.type, team: s.teams.name, nominatedAt: s.eventNominations.createdAt })
    .from(s.eventNominations).innerJoin(s.events, eq(s.events.id, s.eventNominations.eventId)).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(eq(s.eventNominations.playerId, id)).orderBy(asc(s.events.startsAt)).limit(EXPORT_LIMIT);
  // M15: Spiele, in deren Aufstellung der Spieler stand (ohne andere Namen).
  const lineups = (await lineupsOfPlayer(tx, id)).slice(0, EXPORT_LIMIT);
  // M15 Teil B: Spielereignisse mit Beteiligung des Spielers (Rolle, ohne andere Namen) und Messwerte.
  const gameEvents = (await gameEventsOfPlayer(tx, id)).slice(0, EXPORT_LIMIT);
  const measurements = (await measurementsOfPlayer(tx, id)).filter((m) => by.full || ADMIN_METRIC_CATEGORIES.includes(m.category)).slice(0, EXPORT_LIMIT);
  // #321: Maßstab, nach dem die Testwerte bewertet sind, mit jeder Version.
  const r = s.testRatings;
  const testRatings = await tx.select({
    testDay: s.testDays.name, heldOn: s.testDays.heldOn, test: s.metricDefinitions.name, version: r.version, age: r.age, ageBasis: r.ageBasis, position: r.position, area: r.areaName,
    target: r.targetValue, minimum: r.targetMin, label: r.targetLabel, recordedAt: r.recordedAt, corrected: r.corrected, reason: r.reason,
  }).from(r).innerJoin(s.testDays, eq(s.testDays.id, r.testDayId)).innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, r.metricId))
    .where(eq(r.playerId, id)).orderBy(asc(s.testDays.heldOn), asc(s.metricDefinitions.sort), asc(r.version)).limit(EXPORT_LIMIT);
  // v0.9.0 Teil D: Fragebögen. Anonyme nur mit „teilgenommen“ (die Antworten haben keinen Bezug mehr zur Person).
  const surveyAnswers = await surveyAnswersOf(tx, id, by.full);
  const sensitive = by.full ? await sensitiveExportParts(tx, p, by.userId, now) : {};
  // v0.9.0 Teil K–M: Markierungen in Videos (Video, Stelle, Knopf) und persönliche Freigaben (ohne Inhalt der Videos).
  const videoMarkers = await tx.select({ video: s.videos.title, atMs: s.videoMarkers.atMs, button: s.videoButtons.label, note: s.videoMarkers.note })
    .from(s.videoMarkerPlayers).innerJoin(s.videoMarkers, eq(s.videoMarkers.id, s.videoMarkerPlayers.markerId)).innerJoin(s.videos, eq(s.videos.id, s.videoMarkers.videoId))
    .innerJoin(s.videoButtons, eq(s.videoButtons.id, s.videoMarkers.buttonId)).where(eq(s.videoMarkerPlayers.playerId, id)).orderBy(asc(s.videoMarkers.createdAt)).limit(EXPORT_LIMIT);
  // Freitexte, die den Spieler nennen (Titel, Notizen, Kommentare, Zeichnungen); Namen anderer Spieler geschwärzt.
  const videoTexts = await videoTextsOfPlayer(tx, p);
  const videoReviews = await tx.select({ video: s.videos.title, openedAt: s.videoReviews.createdAt, dueAt: s.videoReviews.dueAt, decidedAt: s.videoReviews.decidedAt }).from(s.videoReviews)
    .innerJoin(s.videos, eq(s.videos.id, s.videoReviews.videoId)).where(eq(s.videoReviews.playerId, id)).orderBy(asc(s.videoReviews.createdAt)).limit(EXPORT_LIMIT);
  const videoShares = await tx.select({ objectType: s.videoShares.objectType, sharedAt: s.videoShares.sharedAt, revokedAt: s.videoShares.revokedAt }).from(s.videoShares)
    .where(and(eq(s.videoShares.targetType, "player"), eq(s.videoShares.targetId, id))).orderBy(asc(s.videoShares.sharedAt)).limit(EXPORT_LIMIT);
  // M27: Eintrag im Adressbuch mit Mitgliedschaften.
  const addressBook = await addressEntryExport(tx, eq(s.addressEntries.playerId, id), by.full && by.userId !== p.userId ? by.userId : null);
  const parts = {
    exportedAt: new Date(), club: club!.name,
    player: {
      firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, hasOwnLogin: !!p.userId,
      position: p.position, shoots: p.shoots, heightCm: p.heightCm, weightKg: p.weightKg,
    },
    jerseyNumbers: numbers, loans, clubTransfers, transferRequests: transferRequests.map((r) => ({ ...r, note: r.note && videoTexts.redactOthers(r.note) })), passes, careerEntries, careerSections,
    memberships, rsvps, availability, helperDuties, rides, consents,
    // Keine Namen anderer Eltern: nur Zeitraum und ob es die anfragende Person ist.
    parentLinks: links.map((l) => ({ from: l.from, to: l.to, you: l.parentUserId === by.userId })),
    auditEvents: audit, pollAnswers, attendance, trainingPlans, subgroups, nominations, lineups, gameEvents, measurements, surveyAnswers,
    testRatings: testRatings.map((x) => ({ ...x, reason: x.reason && videoTexts.redactOthers(x.reason) })),
    ...sensitive,
    videoMarkers: videoMarkers.map((m) => ({ ...m, video: videoTexts.redactOthers(m.video), button: videoTexts.redactOthers(m.button), note: videoTexts.redactOthers(m.note) })),
    addressBook,
    videoTexts: videoTexts.entries.slice(0, EXPORT_LIMIT), videoShares, videoReviews: videoReviews.map((r) => ({ ...r, video: videoTexts.redactOthers(r.video) })), measures,
    // Der Trainerstab nennt im Freitext auch Mitspieler; die Familie lädt die Auskunft selbst herunter.
    assessments: assessments.map((x) => ({ ...x, strengths: videoTexts.redactOthers(x.strengths), goals: videoTexts.redactOthers(x.goals), staffNote: videoTexts.redactOthers(x.staffNote) })),
  };
  if (by.full) return parts;
  return { ...Object.fromEntries(ADMIN_EXPORT_PARTS.map((k) => [k, parts[k]])), omitted: OMITTED };
}

/** Sensible Teile der vollständigen Auskunft samt Protokollen; über den Server werden sie selbst als Zugriff festgehalten. */
async function sensitiveExportParts(tx: Tx, p: typeof s.players.$inferSelect, userId: string | null, now: Date) {
  const id = p.id;
  // #171: Verbindung mit dem Konto beim Fitness-Anbieter, ohne Zugangsschlüssel.
  const fitnessConnections = await tx.select({ provider: s.fitnessConnections.adapter, accountId: s.fitnessConnections.remoteUserId, connectedAt: s.fitnessConnections.connectedAt, lastSyncAt: s.fitnessConnections.lastSyncAt })
    .from(s.fitnessConnections).where(eq(s.fitnessConnections.playerId, id));
  // v0.9.0 Teil J: Gesundheit mit Protokoll; die Auskunft selbst wird als Lesezugriff protokolliert.
  const health = await healthRecordsOf(tx, [id]);
  const [fitnessStatus] = await tx.select({ status: s.playerFitnessStatus.status, until: s.playerFitnessStatus.untilDate, updatedAt: s.playerFitnessStatus.updatedAt })
    .from(s.playerFitnessStatus).where(eq(s.playerFitnessStatus.playerId, id));
  if (health.length) await logHealthAccess(tx, p.clubId, userId, [id], "export");
  if (userId === null) {
    const has = await tx.selectDistinct({ category: s.metricDefinitions.category, source: s.measurements.source }).from(s.measurements)
      .innerJoin(s.metricDefinitions, eq(s.metricDefinitions.id, s.measurements.metricId)).where(and(eq(s.measurements.playerId, id), inArray(s.metricDefinitions.category, [...SENSITIVE_METRIC_CATEGORIES])));
    for (const area of ["wellness", "load"] as const) if (has.some((x) => x.category === area)) await logServerExport(tx, p.clubId, area, id, now);
    if (has.some((x) => x.source.startsWith("adapter:"))) await logServerExport(tx, p.clubId, "fitness:csv", id, now);
    if (has.some((x) => x.category === "vital")) await tx.insert(s.vitalAccessLog).values({ clubId: p.clubId, playerId: id, actorUserId: null, action: "view" });
  }
  const healthAccess = await tx.select({ at: s.healthAccessLog.at, action: s.healthAccessLog.action }).from(s.healthAccessLog)
    .where(eq(s.healthAccessLog.playerId, id)).orderBy(asc(s.healthAccessLog.at)).limit(EXPORT_LIMIT);
  // M21 Teil B: Lesezugriffe auf Vitalwerte (die Werte selbst stehen in `measurements`).
  const vitalAccess = await tx.select({ at: s.vitalAccessLog.at, action: s.vitalAccessLog.action }).from(s.vitalAccessLog)
    .where(eq(s.vitalAccessLog.playerId, id)).orderBy(asc(s.vitalAccessLog.at)).limit(EXPORT_LIMIT);
  // #325: Lesezugriffe auf Wellness, Belastung und Fitnessdaten, je Tag zusammengefasst.
  const sensitiveAccess = await tx.select({ day: s.sensitiveAccessLog.day, lastAt: s.sensitiveAccessLog.at, purpose: s.sensitiveAccessLog.purpose, view: s.sensitiveAccessLog.view, count: s.sensitiveAccessLog.count })
    .from(s.sensitiveAccessLog).where(eq(s.sensitiveAccessLog.playerId, id)).orderBy(asc(s.sensitiveAccessLog.at)).limit(EXPORT_LIMIT);
  return { fitnessConnections, health: health.map(({ playerId: _p, ...r }) => r), fitnessStatus: fitnessStatus ?? null, healthAccess, vitalAccess, sensitiveAccess };
}

@ApiTags("datenschutz")
@Controller()
@UseGuards(AuthGuard)
export class PrivacyController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(AUTH) private readonly auth: Auth) {}

  /** Spieler im Verein + Rechteprüfung. Ohne Recht 404 (kein Hinweis auf Existenz). */
  private async playerFor(a: ActorContext, id: string, action: Action) {
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const teamIds = await playerTeamIdsAt(this.db, id, new Date());
    if (!can(a, action, { type: "player", clubId: a.clubId, playerId: id, teamIds }, new Date())) throw new NotFoundException();
    return p;
  }

  // ---------- Auskunft ----------

  @Get("players/:id/export")
  @CostlyRoute(DOWNLOAD_LIMIT)
  async exportPlayer(@Param("id", uuidPipe()) id: string, @Req() req: any, @Res() res: Response) {
    const a = requireActor(req);
    const p = await this.playerFor(a, id, "privacy:export");
    const now = new Date();
    const full = actsForPlayer(a, id, now);
    const data = await writeWithAudit(this.db, a, "privacy:export", { playerId: id }, (tx) => playerExport(tx, p, { full, userId: a.userId }, now));
    sendFile(res, `openhockey-auskunft-${id.slice(0, 8)}.json`, data);
  }

  /** #325: Wer im Verein sensible Daten von mir oder meinen Kindern gelesen hat. Unabhängig davon, ob der Bereich noch an ist. */
  @Get("me/access-log")
  async accessLog(@Req() req: SignedInRequest) {
    const a = requireActor(req);
    const now = new Date();
    const ids = [...(a.ownPlayer ? [a.ownPlayer.playerId] : []), ...a.children.map((c) => c.playerId)].filter((id) => actsForPlayer(a, id, now));
    const players = ids.length ? await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players)
      .where(and(inArray(s.players.id, ids), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt))).orderBy(asc(s.players.firstName)) : [];
    return { players: await Promise.all(players.map(async (p) => ({ playerId: p.id, firstName: p.firstName, entries: await accessLogOf(this.db, p.id) }))) };
  }

  /** Auskunft zum eigenen Konto (über alle Vereine). Braucht keinen Vereinskontext. */
  @Get("me/export")
  @CostlyRoute(DOWNLOAD_LIMIT)
  @AccountRoute()
  async exportMe(@Req() req: any, @Res() res: Response) {
    const uid: string = req.user.id;
    const [u] = await this.db.select().from(s.users).where(eq(s.users.id, uid));
    const roles = await this.db.select({ club: s.clubs.name, role: s.clubRoles.role }).from(s.clubRoles).innerJoin(s.clubs, eq(s.clubs.id, s.clubRoles.clubId)).where(eq(s.clubRoles.userId, uid));
    const staff = await this.db.select({ team: s.teams.name, role: s.staffAssignments.role, title: s.staffAssignments.title, validFrom: s.staffAssignments.validFrom, validTo: s.staffAssignments.validTo }).from(s.staffAssignments).innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId)).where(eq(s.staffAssignments.userId, uid));
    const children = await this.db.select({ firstName: s.players.firstName, lastName: s.players.lastName, from: s.parentPlayerLinks.validFrom, to: s.parentPlayerLinks.validTo })
      .from(s.parentPlayerLinks).innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId)).where(eq(s.parentPlayerLinks.parentUserId, uid));
    const helperSignups = await this.db.select({ date: s.events.startsAt, task: s.helperTasks.kind, createdAt: s.helperSignups.createdAt })
      .from(s.helperSignups).innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId)).innerJoin(s.events, eq(s.events.id, s.helperTasks.eventId))
      .where(eq(s.helperSignups.userId, uid)).limit(EXPORT_LIMIT);
    const carpoolsOffered = await this.db.select({ date: s.events.startsAt, departurePlace: s.carpools.departurePlace, departsAt: s.carpools.departsAt, seats: s.carpools.seats })
      .from(s.carpools).innerJoin(s.events, eq(s.events.id, s.carpools.eventId)).where(eq(s.carpools.driverUserId, uid)).limit(EXPORT_LIMIT);
    const rsvpsAnswered = await this.db.select({ date: s.events.startsAt, status: s.rsvps.status, forFirstName: s.players.firstName, answeredAt: s.rsvps.answeredAt })
      .from(s.rsvps).innerJoin(s.events, eq(s.events.id, s.rsvps.eventId)).innerJoin(s.players, eq(s.players.id, s.rsvps.playerId))
      .where(eq(s.rsvps.answeredByUserId, uid)).limit(EXPORT_LIMIT);
    const pushDevices = await this.db.select({ deviceLabel: s.pushSubscriptions.deviceLabel, createdAt: s.pushSubscriptions.createdAt }).from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, uid));
    // Nie der Token (liegt nur als Hash vor und wäre ohnehin wertlos).
    const calendarFeeds = await this.db.select({ club: s.clubs.name, createdAt: s.calendarFeeds.createdAt, lastFetchedAt: s.calendarFeeds.lastFetchedAt })
      .from(s.calendarFeeds).innerJoin(s.clubs, eq(s.clubs.id, s.calendarFeeds.clubId)).where(eq(s.calendarFeeds.userId, uid));
    // M26: Verknüpfungen mit dem Vereinskonto, samt der Kennung beim Anbieter.
    const officeAccounts = await this.db.select({ club: s.clubs.name, provider: s.officeIdentities.provider, account: s.officeIdentities.label, providerUserId: s.officeIdentities.subject, linkedAt: s.officeIdentities.linkedAt, lastUsedAt: s.officeIdentities.lastUsedAt })
      .from(s.officeIdentities).innerJoin(s.clubs, eq(s.clubs.id, s.officeIdentities.clubId)).where(eq(s.officeIdentities.userId, uid));
    const officeCalendars = await this.db.select({ club: s.clubs.name, provider: s.officeCalendars.provider, account: s.officeCalendars.accountLabel, connectedAt: s.officeCalendars.connectedAt })
      .from(s.officeCalendars).innerJoin(s.clubs, eq(s.clubs.id, s.officeCalendars.clubId)).where(eq(s.officeCalendars.connectedBy, uid));
    const consentsGiven = await this.db.select({ forFirstName: s.players.firstName, purpose: s.consents.purpose, textVersion: s.consents.textVersion, grantedAt: s.consents.grantedAt, revokedAt: s.consents.revokedAt })
      .from(s.consents).innerJoin(s.players, eq(s.players.id, s.consents.playerId)).where(eq(s.consents.guardianUserId, uid));
    const auditEvents = await this.db.select({ action: s.auditLog.action, at: s.auditLog.at }).from(s.auditLog).where(eq(s.auditLog.actorId, uid)).orderBy(desc(s.auditLog.at)).limit(EXPORT_LIMIT);
    // M7: eigenes Spielerkonto und die erteilten Zustimmungen für den Eltern-Zugriff (Name des Elternteils, an/aus).
    const ownPlayers = await this.db.select({ id: s.players.id, club: s.clubs.name, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.players).innerJoin(s.clubs, eq(s.clubs.id, s.players.clubId)).where(eq(s.players.userId, uid));
    const parentAccess = ownPlayers.length ? await this.db.select({ parent: s.users.name, optIn: s.parentPlayerLinks.playerOptIn })
      .from(s.parentPlayerLinks).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId))
      .where(inArray(s.parentPlayerLinks.playerId, ownPlayers.map((p) => p.id))) : [];
    const contacts = await this.db.select({ club: s.clubs.name, phone: s.personProfiles.phone, sharePhone: s.personProfiles.sharePhone, shareEmail: s.personProfiles.shareEmail, shareInOrg: s.personProfiles.shareInOrg, licenses: s.personProfiles.licenses })
      .from(s.personProfiles).innerJoin(s.clubs, eq(s.clubs.id, s.personProfiles.clubId)).where(eq(s.personProfiles.userId, uid));
    // M11: Gruppen und Ämter mit Amtszeit.
    const groups = await this.db.select({ club: s.clubs.name, group: s.groups.name, function: s.groupFunctions.name, validFrom: s.groupMembers.validFrom, validTo: s.groupMembers.validTo })
      .from(s.groupMembers).innerJoin(s.groups, eq(s.groups.id, s.groupMembers.groupId)).innerJoin(s.clubs, eq(s.clubs.id, s.groups.clubId))
      .leftJoin(s.groupFunctions, eq(s.groupFunctions.id, s.groupMembers.functionId)).where(eq(s.groupMembers.userId, uid));
    // M22: Einträge als Ansprechperson eines Partners, die mit diesem Konto verknüpft sind.
    const partnerContacts = await this.db.select({ club: s.clubs.name, partner: s.partners.name, name: s.partnerContacts.name, role: s.partnerContacts.role, phone: s.partnerContacts.phone, email: s.partnerContacts.email, note: s.partnerContacts.note, endsOn: s.partnerContacts.endsOn })
      .from(s.partnerContacts).innerJoin(s.partners, eq(s.partners.id, s.partnerContacts.partnerId)).innerJoin(s.clubs, eq(s.clubs.id, s.partnerContacts.clubId)).where(eq(s.partnerContacts.userId, uid));
    const addressBook = await addressEntryExport(this.db, eq(s.addressEntries.userId, uid));
    // M12: gesendete Mitteilungen, geöffnete Mitteilungen, eigene Stimmen (bei anonymen nur „teilgenommen“).
    const announcementsSent = await this.db.select({ club: s.clubs.name, title: s.announcements.title, body: s.announcements.body, createdAt: s.announcements.createdAt, pollQuestion: s.announcements.pollQuestion })
      .from(s.announcements).innerJoin(s.clubs, eq(s.clubs.id, s.announcements.clubId)).where(eq(s.announcements.authorUserId, uid));
    const announcementsRead = await this.db.select({ title: s.announcements.title, readAt: s.announcementReads.readAt })
      .from(s.announcementReads).innerJoin(s.announcements, eq(s.announcements.id, s.announcementReads.announcementId)).where(eq(s.announcementReads.userId, uid));
    const pollAnswers = await pollAnswersOf(this.db, `u:${uid}`, uid);
    // M13: angelegte Übungen (Titel, Sichtbarkeit) und wie oft die Person Anwesenheit bestätigt hat.
    const exercisesAuthored = await this.db.select({ club: s.clubs.name, title: s.exercises.title, visibility: s.exercises.visibility, createdAt: s.exercises.createdAt })
      .from(s.exercises).innerJoin(s.clubs, eq(s.clubs.id, s.exercises.clubId)).where(eq(s.exercises.authorUserId, uid)).limit(EXPORT_LIMIT);
    const [{ n: attendanceRecorded }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(s.attendance).where(eq(s.attendance.recordedByUserId, uid)) as [{ n: number }];
    // M29: Was die Person in den Finanzen getan hat; das Protokoll nennt sie zehn Jahre mit Namen.
    const financeEvents = await this.db.select({ club: s.clubs.name, op: s.financeLog.op, at: s.financeLog.at }).from(s.financeLog).innerJoin(s.clubs, eq(s.clubs.id, s.financeLog.clubId)).where(eq(s.financeLog.userId, uid)).orderBy(asc(s.financeLog.at)).limit(EXPORT_LIMIT);
    sendFile(res, "openhockey-auskunft-konto.json", {
      playerAccount: ownPlayers.map(({ club, firstName, lastName }) => ({ club, firstName, lastName })), parentAccess,
      exportedAt: new Date(),
      account: { name: u!.name, email: u!.email, createdAt: u!.createdAt, notifyEmail: u!.notifyEmail, notifyPush: u!.notifyPush, twoFactorEnabled: u!.twoFactorEnabled },
      clubRoles: roles, staff, groups, children, contacts, partnerContacts, addressBook, helperSignups, carpoolsOffered, rsvpsAnswered, pushDevices, calendarFeeds, officeAccounts, officeCalendars, consentsGiven, auditEvents, financeEvents,
      announcementsSent, announcementsRead, pollAnswers, exercisesAuthored, attendanceRecorded,
    });
  }

  // ---------- Löschung ----------

  /** Eltern oder der Spieler selbst beantragen die Löschung; entscheiden muss der Verein (Mitgliedschaft liegt außerhalb von OpenHockey). */
  @Post("players/:id/erasure-request")
  async requestErasure(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const p = await this.playerFor(a, id, "privacy:request");
    // Ein offener Antrag je Spieler, egal welches Elternteil ihn stellt: sonst bekommt jeder Admin bei jedem Klick eine Mail.
    // Wiederholungen landen mit `repeat: true` im Audit und zählen nicht als neuer Antrag (das Fenster verlängert sich also nicht).
    // Die Sperre auf die Spielerzeile verhindert, dass zwei gleichzeitige Klicks beide als neu durchgehen.
    const subject: Record<string, unknown> = { playerId: id };
    const isNew = await writeWithAudit(this.db, a, "privacy:request", subject, async (tx) => {
      await tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.id, id)).for("update");
      // Nach einer Ablehnung gilt ein neuer Antrag wieder als neu.
      const declined = await lastErasureDecline(tx, a.clubId, id);
      const since = new Date(Math.max(Date.now() - ERASURE_REQUEST_DEDUP_MS, declined.getTime()));
      const open = await tx.select({ id: s.auditLog.id }).from(s.auditLog)
        .where(and(eq(s.auditLog.clubId, a.clubId), eq(s.auditLog.action, "privacy:request"), sql`${s.auditLog.subject}->>'playerId' = ${id}`,
          sql`not (${s.auditLog.subject} ? 'repeat')`, gt(s.auditLog.at, since))).limit(1);
      if (open.length) { subject.repeat = true; return false; }
      await enqueueSystemMail(tx, a.clubId, await clubAdminIds(tx, a.clubId), "erasure_request", { playerName: `${p.firstName} ${p.lastName}` });
      return true;
    });
    return { ok: true, alreadyRequested: !isNew };
  }

  /** Admin lehnt einen offenen Löschantrag ab (z. B. laufende Mitgliedschaft). Der Antrag verschwindet aus den Stammdaten; die Familie informiert der Verein selbst. */
  @Post("players/:id/erasure-request/decline")
  async declineErasure(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "privacy:erase", { type: "player", clubId: a.clubId, playerId: id, teamIds: [] }, new Date())) throw new ForbiddenException();
    const [p] = await this.db.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    await writeWithAudit(this.db, a, "privacy:erase", { playerId: id, op: "decline" }, async (tx) => {
      await tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.id, id)).for("update");
      const declined = await lastErasureDecline(tx, a.clubId, id);
      const open = await tx.select({ id: s.auditLog.id }).from(s.auditLog).where(and(eq(s.auditLog.clubId, a.clubId), eq(s.auditLog.action, "privacy:request"),
        sql`${s.auditLog.subject}->>'playerId' = ${id}`, gt(s.auditLog.at, declined))).limit(1);
      if (!open.length) throw new NotFoundException("Kein offener Löschantrag");
    });
    return { ok: true };
  }

  /**
   * M10: Ehemalige gesammelt anonymisieren (Admin). Nur Spieler ohne laufendes oder künftiges Team; sonst 409 und nichts passiert.
   * Alles in einer Transaktion mit einem Audit-Eintrag (Liste `players`, damit die Auskunft ihn findet).
   */
  @Post("players/anonymize-bulk")
  async anonymizeBulk(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "privacy:erase", { type: "player", clubId: a.clubId, playerId: "", teamIds: [] }, now)) throw new ForbiddenException();
    const ids = [...new Set(parse(bulkAnonymizeSchema, body).playerIds)];
    const found = await this.db.select({ id: s.players.id }).from(s.players).where(and(inArray(s.players.id, ids), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (found.length !== ids.length) throw new NotFoundException();
    const tz = await clubTimezone(this.db, a.clubId);
    const keptEntryIds: string[] = [];
    await writeWithAudit(this.db, a, "privacy:erase", { op: "bulk", players: ids, keptEntryIds }, async (tx) => {
      // In der Transaktion prüfen: ein gleichzeitig wieder aufgenommener Spieler wird nicht mit anonymisiert.
      await tx.select({ id: s.players.id }).from(s.players).where(inArray(s.players.id, ids)).orderBy(asc(s.players.id)).for("update");
      const former = await formerSince(tx, ids, now, tz);
      if (ids.some((id) => !former.has(id))) throw new ConflictException("Nur Ehemalige ohne laufendes oder künftiges Team können gesammelt anonymisiert werden");
      const reviews: OpenedReviews = new Map();
      // M27: Ehemalige im Kader können noch Mitglied sein. Ihr Eintrag bleibt und folgt der Frist des Adressbuchs.
      for (const id of ids) {
        const entry = await anonymizePlayer(tx, id, a.userId, now, reviews, () => true);
        if (entry && "keptEntryId" in entry) keptEntryIds.push(entry.keptEntryId);
      }
      await noticeVideoReviews(tx, a.clubId, reviews, null, now, { pushEnabled: false });
    });
    return { anonymized: ids.length };
  }

  /** Mit Eintrag im Adressbuch ist es eine ausdrückliche Wahl (F9): ganze Person (Standard, Art. 17) oder mit `keepEntry` nur die sportlichen Daten. */
  @Post("players/:id/anonymize")
  async anonymize(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "privacy:erase", { type: "player", clubId: a.clubId, playerId: id, teamIds: [] }, new Date())) throw new ForbiddenException();
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const { keepEntry } = parse(anonymizeSchema, body ?? {});
    const subject: Record<string, unknown> = { playerId: id };
    await writeWithAudit(this.db, a, "privacy:erase", subject, async (tx) => { Object.assign(subject, await anonymizePlayer(tx, id, a.userId, new Date(), undefined, () => keepEntry)); });
    return { ok: true };
  }

  /**
   * Eigenes Konto löschen. Fremdschlüssel (Audit, Zusagen, Dienste) verbieten ein echtes DELETE, darum Anonymisierung:
   * Name und E-Mail weg, keine Anmeldung mehr möglich, alle Verknüpfungen und Geräte entfernt, E-Mail im Audit geschwärzt.
   */
  @Post("me/delete")
  @AccountRoute()
  @UseGuards(ThrottlerGuard) // begrenzt das Raten des Passworts mit einer fremden, angemeldeten Sitzung (Grenzen in app.module.ts)
  async deleteMe(@Body() body: unknown, @Req() req: any) {
    const { password } = parse(accountDeleteSchema, body);
    const uid: string = req.user.id;
    try {
      await this.auth.api.verifyPassword({ body: { password }, headers: fromNodeHeaders(req.headers) });
    } catch { throw new ForbiddenException("Passwort stimmt nicht"); } // kein 401: die Sitzung ist gültig, nur das Passwort nicht
    await this.db.transaction(async (tx) => {
      const now = new Date();
      // Kein Verein darf ohne Admin bleiben (mit Sperre auf die Admin-Zeilen, siehe assertNotLastAdmin).
      const adminOf = await tx.select({ clubId: s.clubRoles.clubId, name: s.clubs.name }).from(s.clubRoles).innerJoin(s.clubs, eq(s.clubs.id, s.clubRoles.clubId))
        .where(and(eq(s.clubRoles.userId, uid), eq(s.clubRoles.role, "admin")));
      await assertNotLastAdmin(tx, uid, adminOf);
      const clubs = [...new Set((req.clubs as string[] | undefined) ?? [])];
      await anonymizeAccount(tx, uid, now);
      for (const clubId of clubs) await tx.insert(s.auditLog).values({ clubId, actorId: uid, action: "account:delete", subject: { userId: uid } });
    });
    return { ok: true };
  }

  // ---------- Einwilligung ----------

  @Get("club/consent-text")
  async consentText(@Req() req: any) {
    const a = requireActor(req);
    const [cs] = await this.db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    return { text: cs?.consentText ?? null, version: cs?.consentVersion ?? 0 };
  }

  /** Neuer Text: Version steigt, bisherige Einwilligungen gelten als "fehlt" für die neue Version. */
  @Put("club/consent-text")
  async setConsentText(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const { text } = parse(consentTextSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "consent-text", set: text !== null }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      // QA 18.12. ISSUE-003: unveränderter Text erhöht die Version nicht (sonst fallen alle Einwilligungen weg).
      const [cs] = await tx.update(s.clubSettings).set({
        consentText: text,
        consentVersion: sql`case when ${s.clubSettings.consentText} is not distinct from ${text}::text then ${s.clubSettings.consentVersion} else ${s.clubSettings.consentVersion} + 1 end`,
      }).where(eq(s.clubSettings.clubId, a.clubId)).returning();
      return { text: cs!.consentText, version: cs!.consentVersion };
    });
  }

  /** Für wen die angemeldete Person einwilligen kann und ob sie es für die aktuelle Textversion getan hat. */
  @Get("me/consents")
  async myConsents(@Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [cs] = await this.db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    if (!cs?.consentText) return { text: null, version: 0, players: [] };
    const ids = [...a.children.map((c) => c.playerId), ...(a.ownPlayer ? [a.ownPlayer.playerId] : [])]
      .filter((pid) => can(a, "consent:answer", { type: "player", clubId: a.clubId, playerId: pid, teamIds: [] }, now));
    // Ab der Altersgrenze: eine früher gegebene Einwilligung bleibt widerrufbar, sonst nichts.
    const only = (await revokeOnlyChildren(this.db, a, now)).filter((c) => c.given.some((g) => g.purpose === CONSENT_PURPOSE && g.textVersion === cs.consentVersion))
      .map((c) => ({ playerId: c.id, firstName: c.firstName, self: false, consented: true, revokeOnly: true }));
    if (ids.length === 0) return { text: cs.consentText, version: cs.consentVersion, players: only };
    const players = await this.db.select({ id: s.players.id, firstName: s.players.firstName }).from(s.players).where(and(inArray(s.players.id, ids), isNull(s.players.anonymizedAt)));
    const given = await this.db.select({ playerId: s.consents.playerId }).from(s.consents)
      .where(and(inArray(s.consents.playerId, ids), eq(s.consents.purpose, CONSENT_PURPOSE), eq(s.consents.textVersion, cs.consentVersion), isNull(s.consents.revokedAt)));
    return { text: cs.consentText, version: cs.consentVersion, players: players.map((p) => ({ playerId: p.id, firstName: p.firstName, self: a.ownPlayer?.playerId === p.id, consented: given.some((g) => g.playerId === p.id) })).concat(only) };
  }

  @Post("me/consents/:playerId")
  async grant(@Param("playerId", uuidPipe()) playerId: string, @Req() req: any) {
    const a = requireActor(req);
    await this.playerFor(a, playerId, "consent:answer");
    const [cs] = await this.db.select().from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    if (!cs?.consentText) throw new ConflictException("Der Verein fragt keine Einwilligung ab");
    await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "grant", version: cs.consentVersion }, async (tx) => {
      const has = await tx.select({ id: s.consents.id }).from(s.consents).where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, CONSENT_PURPOSE),
        eq(s.consents.textVersion, cs.consentVersion), isNull(s.consents.revokedAt)));
      if (has.length === 0) await tx.insert(s.consents).values({ playerId, guardianUserId: a.userId, purpose: CONSENT_PURPOSE, textVersion: cs.consentVersion, grantedAt: new Date() });
    });
    return { ok: true };
  }

  @Delete("me/consents/:playerId")
  async revoke(@Param("playerId", uuidPipe()) playerId: string, @Req() req: any) {
    const a = requireActor(req);
    // Ab der Altersgrenze endet nur die eigene Zustimmung, nicht die des Kindes.
    const only = (await revokeOnlyChildren(this.db, a, new Date())).find((c) => c.id === playerId && c.given.some((g) => g.purpose === CONSENT_PURPOSE));
    const p = only ?? await this.playerFor(a, playerId, "consent:answer");
    await writeWithAudit(this.db, a, "consent:answer", { playerId, op: "revoke" }, async (tx) => {
      const gone = await tx.update(s.consents).set({ revokedAt: new Date() })
        .where(and(eq(s.consents.playerId, playerId), eq(s.consents.purpose, CONSENT_PURPOSE), isNull(s.consents.revokedAt), only ? eq(s.consents.guardianUserId, a.userId) : undefined)).returning({ id: s.consents.id });
      if (gone.length) await enqueueSystemMail(tx, a.clubId, await clubAdminIds(tx, a.clubId), "consent_revoked", { playerName: `${p.firstName} ${p.lastName}` });
    });
    return { ok: true };
  }
}
