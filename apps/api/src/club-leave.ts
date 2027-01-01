import { ConflictException } from "@nestjs/common";
import { and, asc, eq, gt, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { enqueueSystemMail, staffOrAdminIds, schema as s, type Tx } from "@openhockey/db";

/** Ist das Konto im Verein bekannt (Rolle, Trainerstab, Elternteil, eigener Spieler oder laufende Gruppe)? Quelle: View club_people. */
export { personInClub } from "@openhockey/db";


/**
 * Kein Verein darf ohne Admin bleiben. Sperrt die Admin-Zeilen der Vereine (sortiert, gegen Verklemmungen), damit zwei
 * letzte Admins, die gleichzeitig gehen oder sich gegenseitig entfernen, nicht beide durchkommen. Wirft 409, wenn `userId`
 * in einem der Vereine die einzige Admin-Person ist.
 */
export async function assertNotLastAdmin(tx: Tx, userId: string, clubs: { clubId: string; name: string }[], self = true) {
  for (const c of [...clubs].sort((x, y) => x.clubId.localeCompare(y.clubId))) {
    const admins = await tx.select({ id: s.clubRoles.userId }).from(s.clubRoles)
      .where(and(eq(s.clubRoles.clubId, c.clubId), eq(s.clubRoles.role, "admin"))).orderBy(asc(s.clubRoles.userId)).for("update");
    if (admins.some((x) => x.id === userId) && !admins.some((x) => x.id !== userId)) {
      throw new ConflictException(self
        ? `Du bist die einzige Admin-Person von ${c.name}. Bitte zuerst eine andere Person zum Admin machen.`
        : `Das ist die einzige Admin-Person von ${c.name}. Bitte zuerst eine andere Person zum Admin machen.`);
    }
  }
}

/**
 * Gibt künftige Helferdienste der Person frei und streicht ihre künftigen Fahrten, mit denselben Mails wie beim
 * Konto-Löschen: der Trainerstab (sonst die Admins) erfährt vom freien Dienst, die Eltern der Mitfahrer von der
 * entfallenen Fahrt. `clubId` begrenzt auf einen Verein (Person entfernen), ohne gilt es für alle Vereine (Konto löschen).
 * `onlyForPlayerId`: nur Dienste, die die Person für dieses Kind übernommen hat; Fahrten bleiben dann (Eltern-Verknüpfung beenden,
 * die Person gehört über andere Kinder weiter zum Verein).
 */
export async function releaseFutureDuties(tx: Tx, uid: string, now: Date, clubId?: string, onlyForPlayerId?: string) {
  const futureEvents = tx.select({ id: s.events.id }).from(s.events).innerJoin(s.teams, eq(s.teams.id, s.events.teamId))
    .where(and(gte(s.events.startsAt, now), clubId ? eq(s.teams.clubId, clubId) : undefined));
  const freed = await tx.select({ taskId: s.helperTasks.id, kind: s.helperTasks.kind, teamId: s.teams.id, clubId: s.teams.clubId, teamName: s.teams.name,
    startsAt: s.events.startsAt, timezone: s.clubs.timezone })
    .from(s.helperSignups).innerJoin(s.helperTasks, eq(s.helperTasks.id, s.helperSignups.taskId)).innerJoin(s.events, eq(s.events.id, s.helperTasks.eventId))
    .innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).innerJoin(s.clubs, eq(s.clubs.id, s.teams.clubId))
    .where(and(eq(s.helperSignups.userId, uid), inArray(s.helperTasks.eventId, futureEvents), ne(s.events.status, "cancelled"),
      onlyForPlayerId ? eq(s.helperSignups.forPlayerId, onlyForPlayerId) : undefined));
  for (const f of new Map(freed.map((x) => [x.taskId, x])).values()) {
    // Team ohne (weiteren) Trainerstab, der Dienste verwaltet: dann erfahren es die Admins, damit der Dienst nicht unbemerkt offen bleibt.
    const to = await staffOrAdminIds(tx, f.teamId, f.clubId, uid);
    await enqueueSystemMail(tx, f.clubId, to, "helper_freed",
      { kind: f.kind, teamName: f.teamName, startsAt: f.startsAt.toISOString(), timezone: f.timezone });
  }
  await tx.delete(s.helperSignups).where(and(eq(s.helperSignups.userId, uid), onlyForPlayerId ? eq(s.helperSignups.forPlayerId, onlyForPlayerId) : undefined,
    inArray(s.helperSignups.taskId, tx.select({ id: s.helperTasks.id }).from(s.helperTasks).where(inArray(s.helperTasks.eventId, futureEvents)))));
  if (onlyForPlayerId) return;
  // Die Eltern der Mitfahrer erfahren per Mail, dass die Fahrt entfällt (der Fahrer selbst darf eine Fahrt
  // mit Mitfahrern gar nicht löschen, genau damit niemand ohne Fahrt dasteht).
  const riders = await tx.select({ playerId: s.carpoolRiders.playerId, firstName: s.players.firstName, playerUserId: s.players.userId,
    clubId: s.teams.clubId, teamName: s.teams.name, startsAt: s.events.startsAt, departurePlace: s.carpools.departurePlace, departsAt: s.carpools.departsAt, timezone: s.clubs.timezone })
    .from(s.carpoolRiders).innerJoin(s.carpools, eq(s.carpools.id, s.carpoolRiders.carpoolId)).innerJoin(s.events, eq(s.events.id, s.carpools.eventId))
    .innerJoin(s.teams, eq(s.teams.id, s.events.teamId)).innerJoin(s.clubs, eq(s.clubs.id, s.teams.clubId)).innerJoin(s.players, eq(s.players.id, s.carpoolRiders.playerId))
    .where(and(eq(s.carpools.driverUserId, uid), inArray(s.carpools.eventId, futureEvents), ne(s.events.status, "cancelled")));
  for (const r of riders) {
    const parents = await tx.select({ id: s.parentPlayerLinks.parentUserId }).from(s.parentPlayerLinks).where(and(eq(s.parentPlayerLinks.playerId, r.playerId),
      lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
    const to = [...parents.map((x) => x.id), ...(r.playerUserId ? [r.playerUserId] : [])].filter((id) => id !== uid);
    await enqueueSystemMail(tx, r.clubId, to, "carpool_cancelled", { playerName: r.firstName, teamName: r.teamName, startsAt: r.startsAt.toISOString(),
      departurePlace: r.departurePlace, departsAt: r.departsAt.toISOString(), timezone: r.timezone });
  }
  await tx.delete(s.carpools).where(and(eq(s.carpools.driverUserId, uid), inArray(s.carpools.eventId, futureEvents)));
}

/**
 * Person aus einem Verein entfernen. Das Konto bleibt (es kann in anderen Vereinen gelten), nur der Bezug zu diesem
 * Verein endet: Rollen, Trainerstab, Eltern-Verknüpfungen (beendet, nicht gelöscht: die Datenauskunft zeigt den
 * Verlauf), Spielerkonto (Opt-ins zurück), offene Einladung, Kalender-Abo; künftige Dienste und Fahrten frei.
 */
export async function removeFromClub(tx: Tx, uid: string, clubId: string, now: Date, opts: { keepInvitations?: boolean } = {}) {
  await releaseFutureDuties(tx, uid, now, clubId);
  await tx.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, uid), eq(s.clubRoles.clubId, clubId)));
  // M14: laufender Trainerstab endet jetzt (Historie bleibt), geplanter fällt weg.
  const clubTeams = tx.select({ id: s.teams.id }).from(s.teams).where(eq(s.teams.clubId, clubId));
  await tx.delete(s.staffAssignments).where(and(eq(s.staffAssignments.userId, uid), inArray(s.staffAssignments.teamId, clubTeams), gt(s.staffAssignments.validFrom, now)));
  await tx.update(s.staffAssignments).set({ validTo: now }).where(and(eq(s.staffAssignments.userId, uid), inArray(s.staffAssignments.teamId, clubTeams),
    or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, now))));
  const clubPlayers = tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.clubId, clubId));
  await tx.update(s.parentPlayerLinks).set({ validTo: now }).where(and(eq(s.parentPlayerLinks.parentUserId, uid),
    inArray(s.parentPlayerLinks.playerId, clubPlayers), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
  const own = await tx.update(s.players).set({ userId: null }).where(and(eq(s.players.userId, uid), eq(s.players.clubId, clubId))).returning({ id: s.players.id });
  // Opt-ins hat die Person gegeben, deren Spielerkonto gerade getrennt wird (wie beim Trennen des Spielerkontos).
  if (own.length) await tx.update(s.parentPlayerLinks).set({ playerOptIn: false }).where(inArray(s.parentPlayerLinks.playerId, own.map((p) => p.id)));
  if (!opts.keepInvitations) await tx.delete(s.clubInvitations).where(and(eq(s.clubInvitations.userId, uid), eq(s.clubInvitations.clubId, clubId)));
  await tx.delete(s.calendarFeeds).where(and(eq(s.calendarFeeds.userId, uid), eq(s.calendarFeeds.clubId, clubId)));
  // M26: Verknüpfung mit dem Vereinskonto; Sitzungen darüber enden mit ihr.
  await tx.delete(s.officeIdentities).where(and(eq(s.officeIdentities.userId, uid), eq(s.officeIdentities.clubId, clubId)));
  // M10: Kontaktdaten, Freigaben und Lizenzen gehören zum Verein und enden mit ihm.
  await tx.delete(s.personProfiles).where(and(eq(s.personProfiles.userId, uid), eq(s.personProfiles.clubId, clubId)));
  // M11: laufende Amtszeiten im Verein enden jetzt (Historie bleibt als Vereinsgeschichte, Rechte enden sofort).
  // Noch nicht begonnene Amtszeiten werden gelöscht (sonst wäre valid_to vor valid_from).
  const clubGroups = tx.select({ id: s.groups.id }).from(s.groups).where(eq(s.groups.clubId, clubId));
  await tx.delete(s.groupMembers).where(and(eq(s.groupMembers.userId, uid), inArray(s.groupMembers.groupId, clubGroups), gt(s.groupMembers.validFrom, now)));
  await tx.update(s.groupMembers).set({ validTo: now }).where(and(eq(s.groupMembers.userId, uid), inArray(s.groupMembers.groupId, clubGroups),
    or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now))));
  // M22: Ansprechpersonen eines Partners bleiben als Kontakt, aber ohne Konto.
  await tx.update(s.partnerContacts).set({ userId: null }).where(and(eq(s.partnerContacts.userId, uid), eq(s.partnerContacts.clubId, clubId)));
  // M27 Teil C (F4): Die Mitgliedschaft im Adressbuch bleibt, gibt aber keinen Zugang mehr. Zurück geht es nur mit einer neuen Einladung.
  await tx.update(s.addressEntries).set({ userId: null }).where(and(eq(s.addressEntries.userId, uid), eq(s.addressEntries.clubId, clubId)));
  // M12: Lesebestätigungen im Verein haben keinen Zweck mehr. Stimmen bleiben bis zur Löschfrist der Mitteilung (Ergebnis).
  await tx.delete(s.announcementReads).where(and(eq(s.announcementReads.userId, uid),
    inArray(s.announcementReads.announcementId, tx.select({ id: s.announcements.id }).from(s.announcements).where(eq(s.announcements.clubId, clubId)))));
  // #93: Teilnahme an künftigen Maßnahmen des Vereins entfällt, Aufgaben sind wieder offen ohne Verantwortliche.
  const clubMeasures = tx.select({ id: s.measures.id }).from(s.measures).where(eq(s.measures.clubId, clubId));
  await tx.delete(s.measureParticipants).where(and(eq(s.measureParticipants.userId, uid), inArray(s.measureParticipants.measureId,
    tx.select({ id: s.measures.id }).from(s.measures).where(and(eq(s.measures.clubId, clubId), gte(s.measures.endsOn, now.toISOString().slice(0, 10)))))));
  await tx.update(s.measureTasks).set({ assigneeUserId: null }).where(and(eq(s.measureTasks.assigneeUserId, uid), inArray(s.measureTasks.measureId, clubMeasures)));
}
