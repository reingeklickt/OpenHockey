import type { VideoStorage } from "./video-storage";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, notExists, notInArray, or, sql } from "drizzle-orm";
import { clubAdminIds, enqueueSystemMail, schema as s, type Db } from "@openhockey/db";
import { APPLICATION_DECLINED_DAYS, APPLICATION_OPEN_DAYS, APPLICATION_REMIND_DAYS, ASSESSMENT_RETENTION_DAYS, HEALTH_PURPOSE, HEALTH_RETENTION_DAYS, LOAD_RETENTION_DAYS, MEMBER_REQUEST_RETENTION_DAYS, PARTNER_RETENTION_DAYS, PASS_RETENTION_DAYS, SENSITIVE_LOG_RETENTION_DAYS, SURVEY_RETENTION_DAYS, VITAL_LOG_RETENTION_DAYS, VITAL_RETENTION_DAYS, WELLNESS_RETENTION_DAYS } from "@openhockey/shared";
import { runAddressRetention } from "./address-book";
import { runFinanceRetention, type FinanceRetention } from "./finance-retention";
import { removeFromClub } from "./club-leave";
import { recordFigures } from "./member-figures";
import { anonymizeAccount, clearErasedInvitationNames, clearErasedTransferNotes } from "./privacy.controller";
import { consentStates } from "./sensitive-consent";

/**
 * Löschfristen ohne gesetzliche Aufbewahrungspflicht (Nico 15.12.: immer die kürzeste Frist; Begründung je Frist in
 * `docs/datenschutz/Loeschkonzept.md`, dort prüft `docs-sync.test.ts` die Werte). Läuft stündlich im Benachrichtigungs-Worker.
 */
const DAY = 24 * 3600_000;
/** Audit-Log: Nachvollziehbarkeit für die laufende und die folgende Saison. */
export const AUDIT_RETENTION_DAYS = 365;
/**
 * Nachweise (erledigte Löschungen, Auskünfte, Einwilligungen und ihr Widerruf) bis zum Ende des dritten Kalenderjahres
 * nach dem Ereignis: Regelverjährung §§ 195, 199 BGB und Verfolgungsverjährung § 31 Abs. 2 Nr. 1 OWiG.
 */
export const PROOF_RETENTION_YEARS = 3;
/** Audit-Aktionen, die als Nachweis länger bleiben. */
export const PROOF_ACTIONS = ["privacy:erase", "privacy:request", "privacy:export", "account:delete", "account:deactivate", "consent:answer", "parent_access:decide"] as const;
/** Beendete Ausfallmeldungen: kein Zweck mehr nach dem Ende. */
export const AVAILABILITY_RETENTION_DAYS = 30;
/** Konto ohne Vereinsbezug: so lange archiviert, dann deaktiviert (anonymisiert wie „Konto löschen“). */
export const ACCOUNT_ARCHIVE_DAYS = 365;
/** Mitteilungen und Abstimmungen (M12, D2 Nico 16.12.): 12 Monate nach dem Senden, dann mit Lesebestätigungen und Stimmen gelöscht. */
export const ANNOUNCEMENT_RETENTION_DAYS = 365;

/** Anwesenheit mit Namen (M13, D3 Nico 16.12.): 24 Monate nach dem Termin, danach nur die Zahlen am Termin. */
export const ATTENDANCE_RETENTION_DAYS = 730;

/** Fragebögen (v0.9.0 Teil D): Durchgänge 12 Monate nach ihrem Schluss, mit Antworten und daraus entstandenen Messwerten. */
export { HEALTH_RETENTION_DAYS, LOAD_RETENTION_DAYS, PARTNER_RETENTION_DAYS, PASS_RETENTION_DAYS, SENSITIVE_LOG_RETENTION_DAYS, SURVEY_RETENTION_DAYS, VITAL_LOG_RETENTION_DAYS, VITAL_RETENTION_DAYS, WELLNESS_RETENTION_DAYS };

/** Beginn des Jahres, vor dem Nachweise gelöscht werden (UTC): Ereignis 2023 bleibt bis Ende 2026. */
export function proofCutoff(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear() - PROOF_RETENTION_YEARS, 0, 1));
}

/**
 * Konto hat Bezug zu einem Verein (gleiche Quelle wie die Anmeldung, View `club_people`) oder eine noch gültige Einladung.
 * Abgelaufene Einladungen zählen nicht (QA 16.12., ISSUE-002): sie bleiben für die Verwaltung stehen und hielten das Konto sonst für immer aus dem Archiv.
 */
const hasClub = (now: Date) => sql`(EXISTS (SELECT 1 FROM club_people cp WHERE cp.user_id = ${s.users.id})
  OR EXISTS (SELECT 1 FROM ${s.clubInvitations} i WHERE (i.user_id = ${s.users.id} OR lower(i.email) = lower(${s.users.email})) AND i.expires_at > ${now}))`;
const isDeleted = sql`${s.users.email} LIKE 'deleted+%@invalid'`;

export interface RetentionResult extends FinanceRetention { audit: number; consents: number; availability: number; announcements: number; attendance: number; surveyRounds: number; wellness: number; load: number; vital: number; vitalLog: number; sensitiveLog: number; health: number; healthLog: number; fitnessStatus: number; videos: number; measures: number; assessments: number; partners: number; passes: number; leftovers: number; transferNotes: number; invitationNames: number; partnerContacts: number; addressEntries: number; guardianLinks: number; memberRequests: number; entryConsents: number; applications: number; memberFigures: number; membersLeft: number; archived: number; unarchived: number; deactivated: number }

/** v0.9.0 Teil K: abgebrochene Uploads (Status „uploading“) gelten nach so vielen Tagen als aufgegeben. */
export const VIDEO_UPLOAD_ABANDON_DAYS = 2;

/**
 * M27 Teil C: Die Mitgliedschaft ist zu Ende und sonst verbindet das Konto nichts mit dem Verein. Der Zugang endete schon um Mitternacht (View
 * `club_people`); hier enden Dienste, Fahrten, Kalender-Abo und Profil wie beim Entfernen. Ist nur das Modul aus, bleibt alles, wie es ist.
 * Mit einer offenen Einladung wartet der Lauf, sonst ginge sie verloren.
 */
async function leaveAfterMembership(db: Db, now: Date): Promise<number> {
  const e = s.addressEntries;
  const gone = and(isNotNull(e.userId), sql`not exists (select 1 from club_people cp where cp.user_id = ${e.userId} and cp.club_id = ${e.clubId})`,
    sql`not exists (select 1 from member_relations r where r.user_id = ${e.userId} and r.club_id = ${e.clubId})`,
    sql`not exists (select 1 from club_invitations i where i.user_id = ${e.userId} and i.club_id = ${e.clubId} and i.expires_at > ${now})`);
  let n = 0;
  for (const { id } of await db.select({ id: e.id }).from(e).where(gone)) await db.transaction(async (tx) => {
    const [still] = await tx.select({ id: e.id }).from(e).where(eq(e.id, id)).for("update");
    const [row] = still ? await tx.select({ userId: e.userId, clubId: e.clubId }).from(e).where(and(eq(e.id, id), gone)) : [];
    if (!row) return;
    await removeFromClub(tx, row.userId!, row.clubId, now);
    await tx.insert(s.auditLog).values({ clubId: row.clubId, actorId: null, action: "role:manage", subject: { op: "membership-ended", userId: row.userId } });
    n++;
  });
  return n;
}

/**
 * M27 Teil D: Aufnahmeanträge. Nicht rechtzeitig bestätigt: weg mit Ablauf der Frist; abgelehnt: 90 Tage nach der Entscheidung; vergessen: 180 Tage nach
 * der letzten Bestätigung, mit Hinweis an die Admins nach 14 Tagen. Angenommene halten nur noch die Mail an die Person und gehen, sobald sie verschickt ist.
 */
async function sweepApplications(db: Db, now: Date): Promise<number> {
  const a = s.memberApplications, before = (days: number) => new Date(now.getTime() - days * DAY);
  const gone = await db.delete(a).where(or(
    and(eq(a.status, "unconfirmed"), lt(a.expiresAt, now)), and(eq(a.status, "declined"), lt(a.decidedAt, before(APPLICATION_DECLINED_DAYS))), and(eq(a.status, "open"), lt(a.completedAt, before(APPLICATION_OPEN_DAYS))),
    and(eq(a.status, "accepted"), sql`not exists (select 1 from notifications n join application_confirmations c on c.id = n.confirmation_id where c.application_id = ${a.id} and n.status = 'pending')`),
  )).returning({ id: a.id });
  await db.transaction(async (tx) => {
    const due = await tx.update(a).set({ remindedAt: now }).where(and(eq(a.status, "open"), isNull(a.remindedAt), lt(a.completedAt, before(APPLICATION_REMIND_DAYS)))).returning({ clubId: a.clubId });
    for (const clubId of new Set(due.map((x) => x.clubId))) await enqueueSystemMail(tx, clubId, await clubAdminIds(tx, clubId), "applications_waiting");
  });
  return gone.length;
}

export async function runRetention(db: Db, now = new Date(), storage?: VideoStorage): Promise<RetentionResult> {
  const auditBefore = new Date(now.getTime() - AUDIT_RETENTION_DAYS * DAY);
  const proofBefore = proofCutoff(now);
  const audit = await db.delete(s.auditLog).where(or(
    and(lt(s.auditLog.at, auditBefore), notInArray(s.auditLog.action, [...PROOF_ACTIONS])),
    and(lt(s.auditLog.at, proofBefore), inArray(s.auditLog.action, [...PROOF_ACTIONS])),
  )).returning({ id: s.auditLog.id });

  const consents = await db.delete(s.consents).where(and(isNotNull(s.consents.revokedAt), lt(s.consents.revokedAt, proofBefore)))
    .returning({ id: s.consents.id });

  // Ende einer Meldung: „aufgehoben“ oder das Datum „bis ca.“ (als Datum, Tagesgrenze UTC reicht bei 30 Tagen Puffer).
  const availBefore = new Date(now.getTime() - AVAILABILITY_RETENTION_DAYS * DAY);
  const availability = await db.delete(s.availabilityNotices).where(or(
    lt(s.availabilityNotices.clearedAt, availBefore),
    lt(s.availabilityNotices.untilDate, availBefore.toISOString().slice(0, 10)),
  )).returning({ id: s.availabilityNotices.id });

  // Ziele, Lesebestätigungen, Optionen und Stimmen hängen per ON DELETE CASCADE daran.
  const announcements = await db.delete(s.announcements)
    .where(lt(s.announcements.createdAt, new Date(now.getTime() - ANNOUNCEMENT_RETENTION_DAYS * DAY)))
    .returning({ id: s.announcements.id });

  // #93: Maßnahmen (Teilnehmer mit Antworten, Termine, Aufgaben) 24 Monate nach ihrem Ende, wie die Anwesenheit.
  const measures = await db.delete(s.measures)
    .where(lt(s.measures.endsOn, new Date(now.getTime() - ATTENDANCE_RETENTION_DAYS * DAY).toISOString().slice(0, 10)))
    .returning({ id: s.measures.id });

  // Einschätzungen mit Punkten 24 Monate nach ihrem Datum.
  const assessments = await db.delete(s.assessments)
    .where(lt(s.assessments.heldOn, new Date(now.getTime() - ASSESSMENT_RETENTION_DAYS * DAY).toISOString().slice(0, 10)))
    .returning({ id: s.assessments.id });

  // M22: Partner mit Ansprechpersonen und Absprachen 12 Monate nach dem Ende (Gruppen und Hallen bleiben ohne Verknüpfung),
  // einzelne ausgeschiedene Ansprechpersonen ebenso.
  const partnerCut = new Date(now.getTime() - PARTNER_RETENTION_DAYS * DAY).toISOString().slice(0, 10);
  const partners = await db.delete(s.partners).where(lt(s.partners.endsOn, partnerCut)).returning({ id: s.partners.id });
  const partnerContacts = await db.delete(s.partnerContacts).where(lt(s.partnerContacts.endsOn, partnerCut)).returning({ id: s.partnerContacts.id });

  // M27: Adressbuch. Einträge ohne Zweck 12 Monate nach dessen Ende, Sorgeberechtigte bis zum 18. Geburtstag.
  // Teil E: vor dem Löschen alter Einträge, sonst fehlten sie in den Zahlen.
  const memberFigures = await recordFigures(db, now);
  const addressBook = await runAddressRetention(db, now);

  // M29: Belege nach Ablauf der gesetzlichen Frist, danach Zahler ohne Beleg. Nach dem Adressbuch: Ein gerade gelöschter Eintrag gibt seinen Zahler frei.
  const finance = await runFinanceRetention(db, now);

  // M27 Teil C: entschiedene Anträge 90 Tage nach der Entscheidung, widerrufene Einwilligungen wie bei Spielern (Nachweis).
  const memberRequests = await db.delete(s.memberRequests).where(lt(s.memberRequests.decidedAt, new Date(now.getTime() - MEMBER_REQUEST_RETENTION_DAYS * DAY))).returning({ id: s.memberRequests.id });
  const entryConsents = await db.delete(s.entryConsents).where(and(isNotNull(s.entryConsents.revokedAt), lt(s.entryConsents.revokedAt, proofBefore))).returning({ id: s.entryConsents.id });
  const applications = await sweepApplications(db, now);
  const membersLeft = await leaveAfterMembership(db, now);

  // M23: Spielerpässe 12 Monate nach dem letzten gültigen Tag; unbefristete nie automatisch.
  const passes = await db.delete(s.playerPasses)
    .where(lt(s.playerPasses.validTo, new Date(now.getTime() - PASS_RETENTION_DAYS * DAY).toISOString().slice(0, 10)))
    .returning({ id: s.playerPasses.id });

  // QA 01.01.: Nach „Zurück auf die alte Version“ anonymisiert der Verein mit einem Stand, der Pässe und Karriere nicht kennt. Die Reste
  // fänden sonst niemand mehr, und die Passnummer bliebe belegt.
  let leftovers = 0;
  for (const t of [s.playerPasses, s.careerEntries, s.careerSections]) leftovers += (await db.delete(t)
    .where(inArray(t.playerId, db.select({ id: s.players.id }).from(s.players).where(isNotNull(s.players.anonymizedAt)))).returning({ id: t.id })).length;
  const transferNotes = await clearErasedTransferNotes(db);
  const invitationNames = await clearErasedInvitationNames(db);

  // M13: Zeilen je Spieler weg; `events.attendance_present/total` bleiben als anonyme Zahl.
  const attendanceBefore = new Date(now.getTime() - ATTENDANCE_RETENTION_DAYS * DAY);
  const attendance = await db.delete(s.attendance)
    .where(inArray(s.attendance.eventId, db.select({ id: s.events.id }).from(s.events).where(lt(s.events.startsAt, attendanceBefore))))
    .returning({ eventId: s.attendance.eventId });

  // v0.9.0 Teil D: Antworten und Messwerte aus Fragebögen hängen per ON DELETE CASCADE am Durchgang.
  const surveyRounds = await db.delete(s.surveyRounds)
    .where(lt(s.surveyRounds.closesAt, new Date(now.getTime() - SURVEY_RETENTION_DAYS * DAY)))
    .returning({ id: s.surveyRounds.id });

  // v0.9.0 Teil E: Wellness-Werte 12 Monate nach der Messung (jede Quelle).
  const wellness = await db.delete(s.measurements)
    .where(and(lt(s.measurements.measuredAt, new Date(now.getTime() - WELLNESS_RETENTION_DAYS * DAY)),
      inArray(s.measurements.metricId, db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(eq(s.metricDefinitions.category, "wellness")))))
    .returning({ id: s.measurements.id });
  // v0.9.0 Teil G: Belastungswerte ebenso 12 Monate nach der Messung (das Verhältnis braucht nur 28 Tage).
  const load = await db.delete(s.measurements)
    .where(and(lt(s.measurements.measuredAt, new Date(now.getTime() - LOAD_RETENTION_DAYS * DAY)),
      inArray(s.measurements.metricId, db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(eq(s.metricDefinitions.category, "load")))))
    .returning({ id: s.measurements.id });

  // v0.9.0 Teil J: abgeschlossene Einträge 12 Monate nach dem Abschluss (mit Behandlungen); offene nie automatisch.
  const healthCut = new Date(now.getTime() - HEALTH_RETENTION_DAYS * DAY).toISOString().slice(0, 10);
  // #455: Liegt der Abschluss vor dem Beginn, ist eines der Daten falsch und die Frist unbekannt. Solche Einträge bleiben, bis jemand mit
  // `health:record` sie klärt (Teamübersicht); Widerruf und fehlende Einwilligung löschen sie weiterhin. Ohne laufendes Team kann das
  // niemand mehr, dann zählen die 12 Monate ab der letzten Änderung: später kann der Abschluss nicht eingetragen worden sein.
  const healthUnclear = and(lt(s.healthRecords.updatedAt, new Date(now.getTime() - HEALTH_RETENTION_DAYS * DAY)),
    notExists(db.select({ one: sql`1` }).from(s.teamMemberships).where(and(eq(s.teamMemberships.playerId, s.healthRecords.playerId), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))))));
  let health = (await db.delete(s.healthRecords).where(and(isNotNull(s.healthRecords.closedOn), lt(s.healthRecords.closedOn, healthCut), or(gte(s.healthRecords.closedOn, s.healthRecords.occurredOn), healthUnclear)))
    .returning({ id: s.healthRecords.id })).length;
  // Einträge ohne gültige Einwilligung sieht die Physio nicht mehr und kann sie nicht abschließen (Nico 25.12.): Ab dem ersten Lauf
  // ohne Einwilligung zählen 12 Monate, dann werden auch offene Einträge gelöscht. Gilt sie wieder, beginnt die Frist neu.
  const withRecords = await db.selectDistinct({ id: s.players.id, clubId: s.players.clubId, birthDate: s.players.birthDate, userId: s.players.userId })
    .from(s.healthRecords).innerJoin(s.players, eq(s.players.id, s.healthRecords.playerId));
  for (const clubId of new Set(withRecords.map((p) => p.clubId))) {
    const ps = withRecords.filter((p) => p.clubId === clubId);
    const st = await consentStates(db, clubId, ps, HEALTH_PURPOSE, now, true);
    const ok = ps.filter((p) => st.get(p.id) === "ok").map((p) => p.id), lapsed = ps.filter((p) => st.get(p.id) !== "ok").map((p) => p.id);
    if (ok.length) await db.update(s.healthRecords).set({ consentLapsedAt: null }).where(and(inArray(s.healthRecords.playerId, ok), isNotNull(s.healthRecords.consentLapsedAt)));
    if (!lapsed.length) continue;
    await db.update(s.healthRecords).set({ consentLapsedAt: now }).where(and(inArray(s.healthRecords.playerId, lapsed), isNull(s.healthRecords.consentLapsedAt)));
    const expired = lt(s.healthRecords.consentLapsedAt, new Date(now.getTime() - HEALTH_RETENTION_DAYS * DAY));
    const due = await db.selectDistinct({ id: s.healthRecords.playerId }).from(s.healthRecords).where(and(inArray(s.healthRecords.playerId, lapsed), expired));
    // Je Spieler gesperrt und erneut geprüft: Eine gerade erteilte Zustimmung darf die Einträge nicht mehr verlieren.
    for (const { id } of due) health += await db.transaction(async (tx) => {
      const [p] = await tx.select({ id: s.players.id, birthDate: s.players.birthDate, userId: s.players.userId }).from(s.players).where(eq(s.players.id, id)).for("update");
      if (!p || (await consentStates(tx, clubId, [p], HEALTH_PURPOSE, now, true)).get(id) === "ok") return 0;
      return (await tx.delete(s.healthRecords).where(and(eq(s.healthRecords.playerId, id), expired)).returning({ id: s.healthRecords.id })).length;
    });
  }
  // Rechtsprüfung 21.12.: Die Spielfähigkeit ist ein Gesundheitsdatum und bleibt nur, solange die Einwilligung (Zweck health) gilt.
  // Gleiche Regel wie in der Anzeige (`consentStates` = „ok“): Eine Zeile in `consents` reicht nicht, wenn z. B. der Spieler
  // inzwischen 18 ist und selbst nicht zugestimmt hat oder die Eltern-Verknüpfung endete.
  const withStatus = await db.select({ id: s.players.id, clubId: s.players.clubId, birthDate: s.players.birthDate, userId: s.players.userId })
    .from(s.playerFitnessStatus).innerJoin(s.players, eq(s.players.id, s.playerFitnessStatus.playerId));
  const noConsent: string[] = [];
  for (const clubId of new Set(withStatus.map((p) => p.clubId))) {
    const ps = withStatus.filter((p) => p.clubId === clubId);
    const st = await consentStates(db, clubId, ps, HEALTH_PURPOSE, now, true);
    noConsent.push(...ps.filter((p) => st.get(p.id) !== "ok").map((p) => p.id));
  }
  const fitnessStatus = noConsent.length ? await db.delete(s.playerFitnessStatus).where(inArray(s.playerFitnessStatus.playerId, noConsent))
    .returning({ id: s.playerFitnessStatus.playerId }) : [];
  // Protokoll 12 Monate nach dem Zugriff, solange der gelesene Eintrag nicht mehr existiert (Zeilen zu bestehenden Einträgen bleiben).
  const healthLog = await db.delete(s.healthAccessLog).where(and(lt(s.healthAccessLog.at, new Date(now.getTime() - HEALTH_RETENTION_DAYS * DAY)),
    or(isNull(s.healthAccessLog.recordId), notInArray(s.healthAccessLog.recordId, db.select({ id: s.healthRecords.id }).from(s.healthRecords)))))
    .returning({ id: s.healthAccessLog.id });

  // M21 Teil B: Vitalwerte zwei Jahre nach der Messung, und sofort, wenn die Einwilligung (Zweck vital) nicht mehr gilt. Maßgeblich
  // ist der Stand wie beim Speichern (`consentStates` = ok), nicht nur eine nicht widerrufene Zeile: z. B. fehlt nach einem eigenen
  // Spielerkonto die Zustimmung des Jugendlichen selbst (Lehre aus der Spielfähigkeit, PR #179).
  const vitalIds = db.select({ id: s.metricDefinitions.id }).from(s.metricDefinitions).where(eq(s.metricDefinitions.category, "vital"));
  let vital = (await db.delete(s.measurements).where(and(inArray(s.measurements.metricId, vitalIds),
    lt(s.measurements.measuredAt, new Date(now.getTime() - VITAL_RETENTION_DAYS * DAY)))).returning({ id: s.measurements.id })).length;
  const withVitals = await db.selectDistinct({ id: s.players.id, clubId: s.players.clubId, birthDate: s.players.birthDate, userId: s.players.userId })
    .from(s.measurements).innerJoin(s.players, eq(s.players.id, s.measurements.playerId)).where(inArray(s.measurements.metricId, vitalIds));
  for (const clubId of new Set(withVitals.map((p) => p.clubId))) {
    const players = withVitals.filter((p) => p.clubId === clubId);
    const states = await consentStates(db, clubId, players, "vital", now);
    const gone = players.filter((p) => states.get(p.id) !== "ok").map((p) => p.id);
    if (gone.length) vital += (await db.delete(s.measurements).where(and(inArray(s.measurements.metricId, vitalIds), inArray(s.measurements.playerId, gone)))
      .returning({ id: s.measurements.id })).length;
  }
  const vitalLog = await db.delete(s.vitalAccessLog).where(lt(s.vitalAccessLog.at, new Date(now.getTime() - VITAL_LOG_RETENTION_DAYS * DAY)))
    .returning({ id: s.vitalAccessLog.id });
  const sensitiveLog = await db.delete(s.sensitiveAccessLog).where(lt(s.sensitiveAccessLog.at, new Date(now.getTime() - SENSITIVE_LOG_RETENTION_DAYS * DAY)))
    .returning({ id: s.sensitiveAccessLog.id });

  // v0.9.0 Teil K: Videos nach ihrer Löschfrist (je Verein, Standard 12 Monate) und aufgegebene Uploads; Marker, Clips,
  // Kommentare und Freigaben fallen per ON DELETE CASCADE mit, Freigaben einzelner Clips ausdrücklich.
  // Erst die Dateien, dann die Zeile: Ist der Speicher gerade nicht erreichbar, bleibt die Zeile (gesperrt für alle, `video.controller.ts`) und der nächste Lauf versucht es
  // erneut. Umgekehrt blieben die Aufnahmen für immer im Speicher, weil niemand mehr die Video-Id kennt (/review PR 224).
  // Jede Zeile wird gesperrt und erneut geprüft: Ein Upload kann inzwischen fertig geworden sein.
  const isDue = or(
    lt(s.videos.deleteAfter, now.toISOString().slice(0, 10)),
    and(eq(s.videos.status, "uploading"), lt(s.videos.createdAt, new Date(now.getTime() - VIDEO_UPLOAD_ABANDON_DAYS * DAY))),
  );
  const videoRows: { id: string }[] = [];
  for (const { id } of await db.select({ id: s.videos.id }).from(s.videos).where(isDue)) {
    try {
      await db.transaction(async (tx) => {
        const [v] = await tx.select({ id: s.videos.id }).from(s.videos).where(and(eq(s.videos.id, id), isDue)).for("update");
        if (!v) return;
        await storage?.remove(id);
        await tx.delete(s.videos).where(eq(s.videos.id, id));
        videoRows.push(v);
      });
    } catch (e) { console.error(`Löschfristen: Video ${id} nicht gelöscht, nächster Versuch beim nächsten Lauf: ${String(e)}`); }
  }
  await db.delete(s.videoShares).where(and(eq(s.videoShares.objectType, "clip"), notInArray(s.videoShares.objectId, db.select({ id: s.videoClips.id }).from(s.videoClips))));

  const unarchived = await db.update(s.users).set({ archivedAt: null })
    .where(and(isNotNull(s.users.archivedAt), hasClub(now))).returning({ id: s.users.id });
  const archived = await db.update(s.users).set({ archivedAt: now })
    .where(and(isNull(s.users.archivedAt), sql`NOT ${hasClub(now)}`, sql`NOT ${isDeleted}`)).returning({ id: s.users.id });

  const archiveBefore = new Date(now.getTime() - ACCOUNT_ARCHIVE_DAYS * DAY);
  const due = await db.select({ id: s.users.id }).from(s.users)
    .where(and(lt(s.users.archivedAt, archiveBefore), sql`NOT ${hasClub(now)}`, sql`NOT ${isDeleted}`));
  let deactivated = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      // Erneut prüfen unter Sperre: zwischen Auswahl und Transaktion kann eine Einladung oder Rolle dazugekommen sein.
      const [still] = await tx.select({ id: s.users.id }).from(s.users)
        .where(and(eq(s.users.id, id), lt(s.users.archivedAt, archiveBefore), sql`NOT ${hasClub(now)}`)).for("update");
      if (!still) return;
      deactivated++;
      // Nachweis in jedem Verein, in dem das Konto Spuren hat (eigene Aktionen, Einladungen, beendete Eltern-Verknüpfungen).
      const clubs = await tx.execute<{ club_id: string }>(sql`
        SELECT DISTINCT club_id FROM ${s.auditLog} WHERE actor_id = ${id} OR subject->>'userId' = ${id}
        UNION SELECT p.club_id FROM ${s.parentPlayerLinks} l JOIN ${s.players} p ON p.id = l.player_id WHERE l.parent_user_id = ${id}`);
      await anonymizeAccount(tx, id, now);
      for (const r of clubs.rows) await tx.insert(s.auditLog).values({ clubId: r.club_id, actorId: null, action: "account:deactivate", subject: { userId: id } });
    });
  }
  return { audit: audit.length, consents: consents.length, availability: availability.length, announcements: announcements.length, attendance: attendance.length, surveyRounds: surveyRounds.length, wellness: wellness.length, load: load.length, vital, vitalLog: vitalLog.length, sensitiveLog: sensitiveLog.length, health, healthLog: healthLog.length, fitnessStatus: fitnessStatus.length, videos: videoRows.length, measures: measures.length, assessments: assessments.length, partners: partners.length, passes: passes.length, leftovers, transferNotes, invitationNames, partnerContacts: partnerContacts.length, ...addressBook, ...finance, memberRequests: memberRequests.length, entryConsents: entryConsents.length, applications, memberFigures, membersLeft, archived: archived.length, unarchived: unarchived.length, deactivated };
}
