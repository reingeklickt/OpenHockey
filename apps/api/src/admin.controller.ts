import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpException, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { randomBytes } from "node:crypto";
import { and, count, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { ageOn, bulkUserActionSchema, can, clubRoleChangeSchema, inviteUserSchema, licensesSchema, userListQuerySchema, permissionOverview, PLAYER_ACCOUNT_MIN_AGE, toLocale, type ActorContext, type InviteUserInput, type License } from "@openhockey/shared";
import { addStaffEntry, clubsOf, enqueueSystemMail, loadModules, staffNotEndedAt, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import type { Auth } from "./auth";
import { withGrantNotice } from "./sensitive-grants";
import { AuthGuard, type SignedInRequest } from "./auth.guard";
import type { Config } from "./config";
import { assertNotLastAdmin, personInClub, releaseFutureDuties, removeFromClub } from "./club-leave";
import { hasOtherGrants, linkEntryAccount } from "./member-access";
import { decodeCursor, memberPage, memberSummary } from "./person-list";
import { parse, pgCode, requireActor, uuidPipe } from "./http";
import { AccountRoute } from "./module-key";
import type { SendMail } from "./mailer";
import { hashToken } from "./secret-token";
import { recordTwoFactorChange, resetTwoFactor } from "./two-factor";
import { AUTH, CONFIG, DB, MAILER } from "./tokens";

export const INVITE_VALID_MS = 7 * 24 * 3600 * 1000;
/** M8: Zeitraum für den Hinweis "Mails konnten nicht zugestellt werden" in der Verwaltung. */
export const FAILED_MAIL_WINDOW_MS = 7 * 24 * 3600_000;

/** `groups` fehlt in Einladungen von vor M11 (JSON in club_invitations): immer über `groupsOf` lesen. */
export type Grants = Pick<InviteUserInput, "clubRole" | "parentOfPlayerIds" | "playerSelfId"> & {
  /** Zeitraum und freie Funktion gibt nur der Datenimport mit, sonst gilt die Aufgabe ab der Bestätigung ohne Ende. */
  staff: (InviteUserInput["staff"][number] & { title?: string | null; validFrom?: string; validTo?: string | null })[];
  /** M22: `validTo` nur bei Gruppen eines Partners, dessen Ende schon feststeht. */
  groups?: (InviteUserInput["groups"][number] & { validTo?: string | null })[];
  /** Nur aus dem Datenimport. */
  licenses?: License[];
  /** M22: Ansprechpersonen eines Partners, die dieses Konto bekommen. */
  partnerContactIds?: string[];
  /** M27 Teil C: Eintrag im Adressbuch, an dem das Konto hängen wird. Gibt keine Rolle. */
  addressEntryId?: string;
};
/** Ergänzt Lizenzen; dieselbe Lizenz bekommt das neue Ablaufdatum. `null`: nichts Neues. */
export function mergeLicenses(old: License[], add: License[]): License[] | null {
  const same = (a: License, b: License) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  if (add.every((l) => old.some((o) => same(o, l) && (o.validUntil ?? null) === (l.validUntil ?? null)))) return null;
  return [...old.filter((o) => !add.some((l) => same(l, o))), ...add.map((l) => (l.validUntil ? l : { name: l.name }))];
}
/** Speichert Lizenzen einer Person im Verein, vorhandene bleiben. `false`: war alles schon da. */
export async function addLicenses(tx: Tx, userId: string, clubId: string, add: License[]): Promise<boolean> {
  if (!add.length) return false;
  const [profile] = await tx.select({ l: s.personProfiles.licenses }).from(s.personProfiles).where(and(eq(s.personProfiles.userId, userId), eq(s.personProfiles.clubId, clubId)));
  const merged = mergeLicenses((profile?.l ?? []) as License[], add);
  if (!merged) return false;
  const { licenses } = parse(licensesSchema, { licenses: merged });
  await tx.insert(s.personProfiles).values({ userId, clubId, licenses }).onConflictDoUpdate({ target: [s.personProfiles.userId, s.personProfiles.clubId], set: { licenses, updatedAt: new Date() } });
  return true;
}
const groupsOf = (g: Grants) => g.groups ?? [];

/** Prüft, dass alle Teams und Spieler zum Verein gehören. Wirft 400 sonst. */
export async function assertGrantsInClub(db: Db | Tx, clubId: string, g: Grants) {
  const teamIds = [...new Set(g.staff.map((x) => x.teamId))];
  const playerIds = [...new Set([...g.parentOfPlayerIds, ...(g.playerSelfId ? [g.playerSelfId] : [])])];
  const okTeams = teamIds.length ? await db.select({ id: s.teams.id }).from(s.teams).where(and(inArray(s.teams.id, teamIds), eq(s.teams.clubId, clubId))) : [];
  const okPlayers = playerIds.length ? await db.select({ id: s.players.id }).from(s.players).where(and(inArray(s.players.id, playerIds), eq(s.players.clubId, clubId))) : [];
  if (okTeams.length !== teamIds.length || okPlayers.length !== playerIds.length) throw new BadRequestException("Ungültige Auswahl von Teams oder Athleten");
  // M11: Gruppen des Vereins, Funktion (falls angegeben) aus derselben Gruppe.
  for (const x of groupsOf(g)) {
    const [grp] = await db.select({ id: s.groups.id }).from(s.groups).where(and(eq(s.groups.id, x.groupId), eq(s.groups.clubId, clubId)));
    const fnOk = !x.functionId || (await db.select({ id: s.groupFunctions.id }).from(s.groupFunctions).where(and(eq(s.groupFunctions.id, x.functionId), eq(s.groupFunctions.groupId, x.groupId)))).length > 0;
    if (!grp || !fnOk) throw new BadRequestException("Ungültige Auswahl von Gruppen");
  }
  // Anonymisierte Spieler gibt es fachlich nicht mehr: weder als eigenes Konto noch als Kind eines Elternteils.
  const gone = playerIds.length ? await db.select({ id: s.players.id }).from(s.players).where(and(inArray(s.players.id, playerIds), isNotNull(s.players.anonymizedAt))) : [];
  if (gone.length) throw new BadRequestException("Ungültige Auswahl von Teams oder Athleten");
  if (g.playerSelfId) {
    const [p] = await db.select().from(s.players).where(eq(s.players.id, g.playerSelfId));
    // D1 (Nico 12.12.): eigene Konten erst ab 14.
    if (ageOn(new Date(p!.birthDate), new Date()) < PLAYER_ACCOUNT_MIN_AGE) throw new BadRequestException(`Ein eigenes Athletenkonto gibt es erst ab ${PLAYER_ACCOUNT_MIN_AGE} Jahren.`);
  }
}

/**
 * M7: Darf dieses Konto das eigene Spielerkonto werden? Sperre gegen Elternkonten: sonst würde ein Elternteil über `ownPlayer`
 * zum Spieler selbst und das Opt-in ab der Altersgrenze wäre umgangen. `true`: ist schon genau dieses Spielerkonto.
 */
export async function assertPlayerLinkable(q: Db | Tx, clubId: string, userId: string, playerId: string): Promise<boolean> {
  const parent = await q.select({ id: s.parentPlayerLinks.id }).from(s.parentPlayerLinks)
    .where(and(eq(s.parentPlayerLinks.parentUserId, userId), eq(s.parentPlayerLinks.playerId, playerId), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, new Date()))));
  if (parent.length) throw new BadRequestException("Diese E-Mail gehört einem Elternteil des Athleten. Der Athlet braucht eine eigene E-Mail.");
  const [other] = await q.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.clubId, clubId), eq(s.players.userId, userId)));
  if (other && other.id !== playerId) throw new ConflictException("Dieses Konto ist schon das Athletenkonto eines anderen Athleten.");
  if (other) return true;
  const [p] = await q.select({ userId: s.players.userId }).from(s.players).where(eq(s.players.id, playerId));
  if (p?.userId) throw new ConflictException("Der Athlet hat schon ein Konto.");
  return false;
}

/** M7: Verknüpft atomar (nur, solange der Spieler kein Konto hat; dazu Unique-Index `players_club_user_uq`). */
export async function linkPlayerAccount(tx: Tx, clubId: string, userId: string, playerId: string) {
  if (await assertPlayerLinkable(tx, clubId, userId, playerId)) return; // idempotent
  const done = await tx.update(s.players).set({ userId })
    .where(and(eq(s.players.id, playerId), eq(s.players.clubId, clubId), isNull(s.players.userId), isNull(s.players.anonymizedAt))).returning({ id: s.players.id })
    .catch((e) => { if (pgCode(e) === "23505") throw new ConflictException("Dieses Konto ist schon das Athletenkonto eines anderen Athleten."); throw e; });
  if (done.length === 0) throw new ConflictException("Der Athlet hat schon ein Konto.");
}

/** M11: Amtszeit ab jetzt, nur wenn die Person diese Funktion in der Gruppe nicht schon hat (idempotent). */
async function joinGroups(tx: Tx, userId: string, g: Grants) {
  for (const x of groupsOf(g)) {
    const now = new Date();
    const validTo = x.validTo ? new Date(x.validTo) : null;
    if (validTo && validTo <= now) continue;
    const running = await tx.select({ id: s.groupMembers.id }).from(s.groupMembers).where(and(eq(s.groupMembers.groupId, x.groupId), eq(s.groupMembers.userId, userId),
      x.functionId ? eq(s.groupMembers.functionId, x.functionId) : isNull(s.groupMembers.functionId), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now))));
    if (running.length === 0) await tx.insert(s.groupMembers).values({ groupId: x.groupId, userId, functionId: x.functionId, validFrom: now, validTo });
  }
}

/** Überträgt Rollen, Teams und Kinder auf ein Konto. Idempotent. */
export async function applyGrants(tx: Tx, userId: string, clubId: string, g: Grants) {
  if (g.clubRole) await tx.insert(s.clubRoles).values({ userId, clubId, role: g.clubRole }).onConflictDoNothing();
  for (const x of g.staff) {
    await addStaffEntry(tx, { userId, teamId: x.teamId, role: x.role, title: x.title, validFrom: x.validFrom ? new Date(x.validFrom) : undefined, validTo: x.validTo ? new Date(x.validTo) : null });
  }
  await addLicenses(tx, userId, clubId, g.licenses ?? []);
  if (g.playerSelfId) await linkPlayerAccount(tx, clubId, userId, g.playerSelfId);
  if (groupsOf(g).length) await withGrantNotice(tx, clubId, () => joinGroups(tx, userId, g));
  if (g.partnerContactIds?.length) {
    await tx.update(s.partnerContacts).set({ userId }).where(and(inArray(s.partnerContacts.id, g.partnerContactIds), eq(s.partnerContacts.clubId, clubId)));
  }
  if (g.addressEntryId) await linkEntryAccount(tx, clubId, userId, g.addressEntryId);
  for (const playerId of new Set(g.parentOfPlayerIds)) {
    // Umgekehrte Sperre: das eigene Spielerkonto ist kein Elternteil des eigenen Spielers.
    const [own] = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, playerId), eq(s.players.userId, userId)));
    if (own) throw new BadRequestException("Ein Athlet kann nicht sein eigener Elternteil sein.");
    // Nur eine *aktive* Verknüpfung zählt. Eine beendete (z. B. vom Admin entfernt) bleibt als Verlauf, eine neue Zeile gibt den Zugriff zurück.
    const now = new Date();
    const has = await tx.select({ id: s.parentPlayerLinks.id }).from(s.parentPlayerLinks)
      .where(and(eq(s.parentPlayerLinks.parentUserId, userId), eq(s.parentPlayerLinks.playerId, playerId), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))));
    if (has.length === 0) await tx.insert(s.parentPlayerLinks).values({ parentUserId: userId, playerId, validFrom: now });
  }
}

/**
 * Lädt eine Person per E-Mail ein (in der Transaktion des Aufrufers). Gleiches Verhalten für neue und bekannte E-Mails nach außen:
 * - Neue E-Mail: Konto ohne Passwort samt Rollen, die Mail mit dem Link zum Passwort-Setzen geht über die Outbox.
 * - Bestehendes Konto: nur eine offene Einladung. Rollen und Kinder gelten erst nach angemeldeter Bestätigung.
 * - Konto dieses Vereins ohne Passwort (schon eingeladen): Rollen sofort, neuer Link statt zweiter Einladung.
 * Gemeinsamer Weg für Einzel-Einladung, CSV-Import und `club:create` (dort `invitedBy: null`). Kein Token in der Datenbank außer als Hash.
 */
export async function invitePerson(tx: Tx, clubId: string, invitedBy: string | null, input: Grants & { email: string; name: string }) {
  const find = async () => (await tx.select().from(s.users).where(sql`lower(${s.users.email}) = ${input.email}`))[0];
  let user = await find();
  let created = false;
  if (!user) {
    // Mehrsprachigkeit: neues Konto startet in der Sprache der einladenden Person (änderbar in „Mein Konto“); ohne sie Deutsch.
    const locale = invitedBy ? (await tx.select({ l: s.users.locale }).from(s.users).where(eq(s.users.id, invitedBy)))[0]?.l : undefined;
    const [row] = await tx.insert(s.users).values({ email: input.email, name: input.name, ...(locale && { locale: toLocale(locale) }) }).onConflictDoNothing().returning();
    if (row) { user = row; created = true; } else user = await find(); // anderer Aufruf war schneller
  }
  // M7: Die Mail nennt den Spieler, damit eine falsch eingegebene E-Mail beim Empfänger auffällt.
  const playerName = input.playerSelfId
    ? (await tx.select({ n: s.players.firstName }).from(s.players).where(eq(s.players.id, input.playerSelfId)))[0]?.n : undefined;
  if (created) {
    await applyGrants(tx, user!.id, clubId, input);
    await enqueueSystemMail(tx, clubId, [user!.id], "invite_new", playerName ? { playerName } : {});
    return { userId: user!.id, created };
  }
  // Konto ohne Passwort, das schon zu diesem Verein gehört (eingeladen, Passwort noch nicht gesetzt): keine zweite, offene
  // Einladung, sondern die bestehende erneuern. Rollen wirken sofort wie beim ersten Einladen; es gibt nur einen neuen Link
  // (eine noch wartende Mail "Passwort setzen" reicht, z. B. zwei Kinder derselben Person im CSV-Import).
  if (!(await hasPassword(tx, user!.id)) && (await personInClub(tx, user!.id, clubId))) {
    await applyGrants(tx, user!.id, clubId, input);
    // Eine früher (vor diesem Fix) entstandene doppelte Einladung wird hinfällig.
    await tx.delete(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, clubId), eq(s.clubInvitations.userId, user!.id)));
    const waiting = await tx.select({ id: s.notifications.id }).from(s.notifications).where(and(eq(s.notifications.clubId, clubId),
      eq(s.notifications.userId, user!.id), eq(s.notifications.kind, "invite_new"), eq(s.notifications.status, "pending")));
    if (waiting.length === 0) await enqueueSystemMail(tx, clubId, [user!.id], "invite_new", playerName ? { playerName } : {});
    return { userId: user!.id, created };
  }
  if (input.playerSelfId) {
    // Gleich beim Einladen prüfen (beim Bestätigen noch einmal, weil sich bis dahin etwas ändern kann).
    await assertPlayerLinkable(tx, clubId, user!.id, input.playerSelfId);
  }
  const prev = (await tx.select().from(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, clubId), eq(s.clubInvitations.userId, user!.id))))[0];
  const g = prev ? mergeGrants(prev.grants as Grants, input)
    : { clubRole: input.clubRole, staff: input.staff, parentOfPlayerIds: input.parentOfPlayerIds, playerSelfId: input.playerSelfId, groups: groupsOf(input), licenses: input.licenses, partnerContactIds: input.partnerContactIds, addressEntryId: input.addressEntryId };
  if (g.playerSelfId && g.parentOfPlayerIds.includes(g.playerSelfId)) throw new BadRequestException("Ein Athlet kann nicht sein eigener Elternteil sein.");
  await tx.delete(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, clubId), eq(s.clubInvitations.userId, user!.id)));
  const [inv] = await tx.insert(s.clubInvitations).values({
    clubId, userId: user!.id, invitedBy, email: input.email, name: input.name, grants: g,
    // Platzhalter-Hash (zufällig, nicht ableitbar). Der echte Link entsteht erst beim Versand.
    tokenHash: hashToken(randomBytes(24).toString("base64url")), expiresAt: new Date(Date.now() + INVITE_VALID_MS),
  }).returning();
  await enqueueSystemMail(tx, clubId, [user!.id], "invite_existing", { invitationId: inv!.id, ...(g.playerSelfId && playerName ? { playerName } : {}) });
  return { userId: user!.id, created };
}

async function hasPassword(tx: Tx, userId: string) {
  return (await tx.select({ id: s.accounts.id }).from(s.accounts).where(and(eq(s.accounts.userId, userId), isNotNull(s.accounts.password)))).length > 0;
}

/** Offene Einladung um weitere Kinder/Teams ergänzen (z. B. zwei Kinder im CSV-Import). */
function mergeGrants(a: Grants, b: Grants): Grants {
  return {
    clubRole: b.clubRole ?? a.clubRole,
    staff: [...a.staff, ...b.staff.filter((x) => !a.staff.some((y) => y.teamId === x.teamId && y.role === x.role && y.validFrom === x.validFrom))],
    parentOfPlayerIds: [...new Set([...a.parentOfPlayerIds, ...b.parentOfPlayerIds])],
    playerSelfId: b.playerSelfId ?? a.playerSelfId,
    // Bei derselben Gruppe und Funktion zählt die neue Einladung: Ihr Ende (M22) kann inzwischen aufgehoben oder verschoben sein.
    groups: [...groupsOf(a).filter((x) => !groupsOf(b).some((y) => y.groupId === x.groupId && y.functionId === x.functionId)), ...groupsOf(b)],
    licenses: mergeLicenses(a.licenses ?? [], b.licenses ?? []) ?? a.licenses,
    partnerContactIds: [...new Set([...(a.partnerContactIds ?? []), ...(b.partnerContactIds ?? [])])],
    addressEntryId: b.addressEntryId ?? a.addressEntryId,
  };
}

/** Rollen, Trainerstab, Kinder, Spielerkonto und Kontostatus für die angegebenen Personen (Reihenfolge bleibt). */
export async function describePeople(db: Db, club: string, ids: string[]) {
  if (ids.length === 0) return [];
  const roles = await db.select().from(s.clubRoles).where(and(eq(s.clubRoles.clubId, club), inArray(s.clubRoles.userId, ids)));
  const staff = await db.select({ userId: s.staffAssignments.userId, teamId: s.staffAssignments.teamId, role: s.staffAssignments.role })
    .from(s.staffAssignments).innerJoin(s.teams, eq(s.teams.id, s.staffAssignments.teamId))
    .where(and(eq(s.teams.clubId, club), inArray(s.staffAssignments.userId, ids), staffNotEndedAt()));
  const links = await db.select({ userId: s.parentPlayerLinks.parentUserId, playerId: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName })
    .from(s.parentPlayerLinks).innerJoin(s.players, eq(s.players.id, s.parentPlayerLinks.playerId))
    // Beendete Verknüpfungen (z. B. nach dem Anonymisieren) gehören nicht mehr zur Person.
    .where(and(eq(s.players.clubId, club), isNull(s.players.anonymizedAt), inArray(s.parentPlayerLinks.parentUserId, ids),
      or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, new Date()))));
  // M7: Spielerkonten gehören auch zu den Personen des Vereins.
  const own = await db.select({ userId: s.players.userId, playerId: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName })
    .from(s.players).where(and(eq(s.players.clubId, club), inArray(s.players.userId, ids), isNull(s.players.anonymizedAt)));
  // M27 Teil C: Zugang über eine Mitgliedschaft (Modul aus: keine).
  const members = new Set((await loadModules(db, club)).has("member_area") ? (await db.select({ id: s.memberRelations.userId }).from(s.memberRelations)
    .where(and(eq(s.memberRelations.clubId, club), inArray(s.memberRelations.userId, ids)))).map((r) => r.id) : []);
  const users = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, twoFactor: s.users.twoFactorEnabled }).from(s.users).where(inArray(s.users.id, ids));
  const withPw = new Set((await db.select({ id: s.accounts.userId }).from(s.accounts)
    .where(and(inArray(s.accounts.userId, ids), isNotNull(s.accounts.password)))).map((r) => r.id));
  const byId = new Map(users.map((u) => [u.id, u]));
  return ids.flatMap((id) => {
    const u = byId.get(id);
    if (!u) return [];
    return [{
      ...u,
      status: withPw.has(u.id) ? "active" as const : "invited" as const,
      clubRoles: roles.filter((r) => r.userId === u.id).map((r) => r.role),
      staff: staff.filter((r) => r.userId === u.id).map(({ teamId, role }) => ({ teamId, role })),
      children: links.filter((r) => r.userId === u.id).map(({ playerId, firstName, lastName }) => ({ playerId, firstName, lastName })),
      player: own.filter((r) => r.userId === u.id).map(({ playerId, firstName, lastName }) => ({ playerId, firstName, lastName }))[0] ?? null,
      member: members.has(u.id),
    }];
  });
}

/** Konten legt nur der Admin an. Es gibt keine offene Registrierung. */
@ApiTags("admin")
@Controller("admin")
@UseGuards(AuthGuard)
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(CONFIG) private readonly cfg: Config,
    @Inject(MAILER) private readonly sendMail: SendMail,
  ) {}

  private admin(req: any): ActorContext {
    const a = requireActor(req);
    if (!can(a, "user:invite", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  /**
   * Personen des Vereins mit Rollen, Kindern und Kontostatus.
   * Ohne Parameter wie bisher alle; mit Parametern gesucht, gefiltert und seitenweise (`nextCursor`).
   */
  @Get("users")
  async users(@Req() req: any, @Query() query: Record<string, unknown> = {}) {
    const a = this.admin(req);
    const f = parse(userListQuerySchema, query ?? {});
    const paged = Object.keys(f).length > 0;
    const cursorValue = f.cursor ? decodeCursor(f.cursor) : null;
    if (f.cursor && !cursorValue) throw new BadRequestException("Ungültiger Cursor");
    const { ids, nextCursor } = await memberPage(this.db, a.clubId, { ...f, cursorValue }, paged ? (f.limit ?? 50) : null);
    const invitations = (await this.db.select().from(s.clubInvitations).where(eq(s.clubInvitations.clubId, a.clubId)))
      .map((i) => ({ id: i.id, email: i.email, name: i.name, expiresAt: i.expiresAt, expired: i.expiresAt < new Date(), grants: i.grants as Grants }));
    // M8: Nur Mails der letzten 7 Tage, damit der Hinweis nach einer Korrektur am Mailserver von selbst verschwindet.
    const [failed] = await this.db.select({ n: count() }).from(s.notifications)
      .where(and(eq(s.notifications.clubId, a.clubId), eq(s.notifications.channel, "email"), eq(s.notifications.status, "failed"),
        gt(s.notifications.createdAt, new Date(Date.now() - FAILED_MAIL_WINDOW_MS))));
    return { failedNotifications: failed?.n ?? 0, invitations, users: await describePeople(this.db, a.clubId, ids), nextCursor };
  }

  /** Zähler für die Kopfzeile der Verwaltung. */
  @Get("users/summary")
  async summary(@Req() req: any) {
    const a = this.admin(req);
    return memberSummary(this.db, a.clubId);
  }

  @Get("overview")
  async overview(@Req() req: any) {
    const a = this.admin(req);
    // Archivierte Teams (vergangene Saisons) stehen nicht mehr zur Auswahl.
    const teams = await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams)
      .where(and(eq(s.teams.clubId, a.clubId), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, new Date()))));
    // QA 20.12.: Bei 240 Spielern brauchte die Kinder-Auswahl beim Einladen eine Ordnung und ein Unterscheidungsmerkmal
    // (gleiche Namen kommen vor): sortiert nach Nachname, dazu Jahrgang und heutige Teams.
    const players = await this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate })
      .from(s.players).where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    // Sortierung hier statt in SQL: unabhängig von der Sortierfolge der Datenbank (Umlaute).
    const byName = new Intl.Collator("de");
    players.sort((x, y) => byName.compare(x.lastName, y.lastName) || byName.compare(x.firstName, y.firstName) || String(x.birthDate).localeCompare(String(y.birthDate)));
    const now = new Date();
    const memberships = players.length
      ? await this.db.select({ playerId: s.teamMemberships.playerId, teamName: s.teams.name, kind: s.teamMemberships.kind })
        .from(s.teamMemberships).innerJoin(s.teams, eq(s.teams.id, s.teamMemberships.teamId))
        // Wie bei der Teamliste oben: archivierte Teams nicht nennen (der Saisonwechsel lässt die alten Kaderzeilen offen).
        .where(and(eq(s.teams.clubId, a.clubId), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now)),
          sql`${s.teamMemberships.validFrom} <= ${now}`, or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))))
      : [];
    const teamsOf = new Map<string, string[]>();
    // Stammteam zuerst, dann Zweitteams.
    for (const m of [...memberships].sort((x, y) => (x.kind === "primary" ? 0 : 1) - (y.kind === "primary" ? 0 : 1))) {
      teamsOf.set(m.playerId, [...(teamsOf.get(m.playerId) ?? []), m.teamName]);
    }
    return {
      teams,
      players: players.map(({ birthDate, ...p }) => ({ ...p, birthYear: birthDate ? Number(String(birthDate).slice(0, 4)) : null, teamNames: teamsOf.get(p.id) ?? [] })),
    };
  }

  /**
   * Lädt eine Person per E-Mail ein. Die Antwort ist immer dieselbe, egal ob die E-Mail schon ein Konto hat.
   * - Neue E-Mail: Konto ohne Passwort samt Rollen, dazu ein Link zum Passwort-Setzen.
   * - Bestehendes Konto: nur eine offene Einladung. Rollen und Kinder gelten erst, wenn die Person
   *   sie angemeldet bestätigt (siehe InvitationsController). Der Admin sieht keine Kontodaten.
   */
  @Post("users")
  async invite(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const input = parse(inviteUserSchema, body);
    await assertGrantsInClub(this.db, a.clubId, input);
    const subject: Record<string, unknown> = { email: input.email, name: input.name, clubRole: input.clubRole ?? null, teams: input.staff.map((x) => x.teamId), players: input.parentOfPlayerIds, playerSelfId: input.playerSelfId ?? null, groups: input.groups };
    await writeWithAudit(this.db, a, "user:invite", subject, async (tx) => {
      const r = await invitePerson(tx, a.clubId, a.userId, input);
      subject.userId = r.userId;
      subject.pendingConfirmation = !r.created;
    });
    return { ok: true };
  }

  /** Einladung erneut senden (z. B. Link abgelaufen). Nur für Personen des eigenen Vereins. */
  @Post("users/reinvite")
  async reinvite(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), body);
    if (!(await personInClub(this.db, userId, a.clubId))) throw new NotFoundException();
    const [target] = await describePeople(this.db, a.clubId, [userId]);
    if (!target) throw new NotFoundException();
    // Konto ohne Passwort: neuer Link zum Passwort-Setzen. Konto mit Passwort: es gibt nichts zu bestätigen, nur ein Hinweis.
    await enqueueSystemMail(this.db, a.clubId, [userId], target.status === "invited" ? "invite_new" : "invite_notice",
      target.player ? { playerName: target.player.firstName } : {}); // M7: auch der neue Link nennt den Spieler
    return { ok: true };
  }

  /** Offene Einladung erneut senden: neuer Token, neue Frist. */
  @Post("invitations/reinvite")
  async reinviteInvitation(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const { invitationId } = parse(z.object({ invitationId: z.string().uuid() }), body);
    // Neue Frist jetzt, neuer Link beim Versand (der alte Link wird dabei ungültig).
    const [inv] = await this.db.update(s.clubInvitations)
      .set({ expiresAt: new Date(Date.now() + INVITE_VALID_MS) })
      .where(and(eq(s.clubInvitations.id, invitationId), eq(s.clubInvitations.clubId, a.clubId))).returning();
    if (!inv) throw new NotFoundException();
    await enqueueSystemMail(this.db, a.clubId, [inv.userId], "invite_existing", { invitationId: inv.id });
    return { ok: true };
  }

  // ---------- Rollen ändern, Kind entfernen, Person entfernen (role:manage, nur Admin) ----------

  private manager(req: any): ActorContext {
    const a = requireActor(req);
    if (!can(a, "role:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  /** Nur Personen, die der Verein schon kennt. Fremde Konten bleiben verborgen (404) und kommen nur per Einladung mit Bestätigung dazu. */
  private async known(userId: string, clubId: string) {
    if (!(await personInClub(this.db, userId, clubId))) throw new NotFoundException("Person nicht gefunden. Neue Personen bitte einladen.");
  }

  private async clubName(clubId: string) {
    return (await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, clubId)))[0]?.name ?? "diesem Verein";
  }

  /** Vereinsrolle direkt geben (wie beim Trainerstab: nur an Personen des Vereins, gilt sofort). */
  @Put("users/:id/club-roles")
  async addClubRole(@Param("id", uuidPipe()) userId: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const { role } = parse(clubRoleChangeSchema, body);
    await this.known(userId, a.clubId);
    await writeWithAudit(this.db, a, "role:manage", { op: "club-role:add", userId, role }, (tx) =>
      tx.insert(s.clubRoles).values({ userId, clubId: a.clubId, role }).onConflictDoNothing());
    return { ok: true };
  }

  /** Vereinsrolle entziehen. Die letzte Admin-Rolle des Vereins bleibt (409), auch wenn man sie sich selbst nehmen will. */
  @Delete("users/:id/club-roles")
  async removeClubRole(@Param("id", uuidPipe()) userId: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const { role } = parse(clubRoleChangeSchema, body);
    const name = await this.clubName(a.clubId);
    await writeWithAudit(this.db, a, "role:manage", { op: "club-role:remove", userId, role }, async (tx) => {
      if (role === "admin") await assertNotLastAdmin(tx, userId, [{ clubId: a.clubId, name }], userId === a.userId);
      const gone = await tx.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, userId), eq(s.clubRoles.clubId, a.clubId), eq(s.clubRoles.role, role))).returning();
      if (gone.length === 0) throw new NotFoundException(); // ohne Treffer auch kein Audit-Eintrag
      // War das der letzte Bezug zum Verein, endet alles Übrige wie beim Entfernen (Dienste, Fahrten, Kalender-Abo).
      if (!(await personInClub(tx, userId, a.clubId))) await removeFromClub(tx, userId, a.clubId, new Date());
    });
    return { ok: true };
  }

  /** Eltern-Verknüpfung beenden (z. B. falsch zugeordnet). Bleibt als Verlauf für die Datenauskunft; erneutes Einladen stellt sie wieder her. */
  @Post("users/:id/children/:playerId/end")
  async endChild(@Param("id", uuidPipe()) userId: string, @Param("playerId", uuidPipe()) playerId: string, @Req() req: any) {
    const a = this.manager(req);
    await writeWithAudit(this.db, a, "role:manage", { op: "parent-link:end", userId, playerId }, async (tx) => {
      const now = new Date();
      const done = await tx.update(s.parentPlayerLinks).set({ validTo: now })
        .where(and(eq(s.parentPlayerLinks.parentUserId, userId), eq(s.parentPlayerLinks.playerId, playerId),
          inArray(s.parentPlayerLinks.playerId, tx.select({ id: s.players.id }).from(s.players).where(eq(s.players.clubId, a.clubId))),
          or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now)))).returning({ id: s.parentPlayerLinks.id });
      if (done.length === 0) throw new NotFoundException();
      // Die Person sieht die Termine des Kindes nicht mehr, also darf sie dort auch keine Dienste mehr halten (sonst gelten sie
      // still als besetzt). Ohne weiteren Bezug zum Verein enden auch Fahrten, Kalender-Abo und offene Einladung.
      if (await personInClub(tx, userId, a.clubId)) await releaseFutureDuties(tx, userId, now, a.clubId, playerId);
      else await removeFromClub(tx, userId, a.clubId, now);
    });
    return { ok: true };
  }

  /**
   * Person aus dem Verein entfernen (z. B. nach dem Austritt). Das Konto bleibt bestehen, nur der Bezug zu diesem Verein endet,
   * siehe removeFromClub. Nicht für sich selbst (dafür "Konto löschen") und nicht für die letzte Admin-Person.
   */
  @Post("users/:id/remove")
  async removePerson(@Param("id", uuidPipe()) userId: string, @Req() req: any) {
    const a = this.manager(req);
    if (userId === a.userId) throw new BadRequestException("Dich selbst kannst du nicht entfernen. Dafür gibt es unter „Meine Daten“ „Konto löschen“.");
    await this.known(userId, a.clubId);
    const name = await this.clubName(a.clubId);
    await writeWithAudit(this.db, a, "role:manage", { op: "remove", userId }, async (tx) => {
      await assertNotLastAdmin(tx, userId, [{ clubId: a.clubId, name }], false);
      await removeFromClub(tx, userId, a.clubId, new Date());
    });
    return { ok: true };
  }

  /**
   * #324: Zweiten Faktor einer Person zurücksetzen (Handy verloren). Nur für Konten, die allein zu diesem Verein gehören: Sonst
   * schwächte ein Verein den Schutz von Daten eines anderen. Dafür und für die einzige Admin-Person gibt es `pnpm mfa:reset`.
   */
  @Post("users/:id/two-factor/reset")
  async resetSecondFactor(@Param("id", uuidPipe()) userId: string, @Req() req: SignedInRequest) {
    const a = this.manager(req);
    if (userId === a.userId) throw new BadRequestException("Deinen eigenen zweiten Faktor änderst du unter „Mein Konto“.");
    await this.known(userId, a.clubId);
    await writeWithAudit(this.db, a, "role:manage", { op: "mfa:reset", userId }, async (tx) => {
      if ((await clubsOf(tx, userId)).some((c) => c !== a.clubId)) throw new ConflictException("Dieses Konto gehört auch zu einem anderen Verein. Den zweiten Faktor setzt nur der Betreiber des Servers zurück.");
      if (!(await resetTwoFactor(tx, userId))) throw new ConflictException("Diese Person hat keinen zweiten Faktor.");
      await recordTwoFactorChange(tx, userId, "reset", { actorId: a.userId, auditClubs: [] });
    });
    return { ok: true };
  }

  /**
   * Massenaktion auf ausgewählte Personen (höchstens 200). Alles in einer Transaktion mit denselben Regeln wie die
   * Einzelaktionen: gehört eine Person nicht zum Verein (404) oder wäre danach niemand mehr Admin (409), ändert sich nichts.
   */
  @Post("users/bulk")
  async bulk(@Body() body: unknown, @Req() req: any) {
    const input = parse(bulkUserActionSchema, body);
    const a = input.op === "reinvite" ? this.admin(req) : this.manager(req);
    const ids = [...new Set(input.userIds)];
    if (input.op === "remove" && ids.includes(a.userId)) throw new BadRequestException("Dich selbst kannst du nicht entfernen. Bitte dich aus der Auswahl nehmen.");
    const name = await this.clubName(a.clubId);
    const role = "role" in input ? input.role : undefined;
    const subject = { op: `bulk:${input.op}`, ...(role ? { role } : {}), userIds: ids };
    const results = await writeWithAudit(this.db, a, input.op === "reinvite" ? "user:invite" : "role:manage", subject, async (tx) => {
      for (const id of ids) {
        if (!(await personInClub(tx, id, a.clubId))) throw new NotFoundException("Mindestens eine Person gehört nicht (mehr) zum Verein. Es wurde nichts geändert.");
      }
      const now = new Date();
      const out: { userId: string; changed: boolean }[] = [];
      if (input.op === "reinvite") {
        for (const u of await describePeople(this.db, a.clubId, ids)) {
          await enqueueSystemMail(tx, a.clubId, [u.id], u.status === "invited" ? "invite_new" : "invite_notice", u.player ? { playerName: u.player.firstName } : {});
        }
        return ids.map((userId) => ({ userId, changed: true }));
      }
      for (const userId of ids) {
        if (input.op === "club-role:add") {
          const added = await tx.insert(s.clubRoles).values({ userId, clubId: a.clubId, role: input.role }).onConflictDoNothing().returning();
          out.push({ userId, changed: added.length > 0 });
        } else if (input.op === "club-role:remove") {
          if (input.role === "admin") await assertNotLastAdmin(tx, userId, [{ clubId: a.clubId, name }], userId === a.userId);
          const gone = await tx.delete(s.clubRoles).where(and(eq(s.clubRoles.userId, userId), eq(s.clubRoles.clubId, a.clubId), eq(s.clubRoles.role, input.role))).returning();
          if (gone.length > 0 && !(await personInClub(tx, userId, a.clubId))) await removeFromClub(tx, userId, a.clubId, now);
          out.push({ userId, changed: gone.length > 0 });
        } else {
          await assertNotLastAdmin(tx, userId, [{ clubId: a.clubId, name }], false);
          await removeFromClub(tx, userId, a.clubId, now);
          out.push({ userId, changed: true });
        }
      }
      return out;
    });
    return { changed: results.filter((r) => r.changed).length, results };
  }

  /** Rechte-Übersicht „Wer darf was“, erzeugt aus demselben Katalog wie die Prüfung. */
  @Get("permissions")
  permissions(@Req() req: any) {
    const a = this.admin(req);
    return permissionOverview(a.parentProxyAgeLimit);
  }

  @Post("invitations/revoke")
  async revoke(@Body() body: unknown, @Req() req: any) {
    const a = this.admin(req);
    const { invitationId } = parse(z.object({ invitationId: z.string().uuid() }), body);
    const gone = await this.db.delete(s.clubInvitations).where(and(eq(s.clubInvitations.id, invitationId), eq(s.clubInvitations.clubId, a.clubId))).returning({ id: s.clubInvitations.id });
    if (gone.length === 0) throw new NotFoundException();
    return { ok: true };
  }

}

/** Bestätigung einer Einladung durch die eingeladene Person selbst. Braucht Anmeldung, aber keinen Vereinskontext. */
@ApiTags("invitations")
@Controller("invitations")
@UseGuards(AuthGuard)
@AccountRoute()
export class InvitationsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Nur der Besitzer des Kontos findet die Einladung; für alle anderen gilt sie als nicht vorhanden. */
  private async find(req: any, body: unknown) {
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), body);
    const [inv] = await this.db.select().from(s.clubInvitations)
      .where(and(eq(s.clubInvitations.tokenHash, hashToken(token)), eq(s.clubInvitations.userId, req.user.id), gt(s.clubInvitations.expiresAt, new Date())));
    if (!inv) throw new NotFoundException("Einladung nicht gefunden oder abgelaufen");
    return inv;
  }

  private async groupNames(list: { groupId: string; functionId: string | null }[]) {
    if (!list.length) return [];
    const gs = await this.db.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(inArray(s.groups.id, list.map((x) => x.groupId)));
    const fIds = list.flatMap((x) => (x.functionId ? [x.functionId] : []));
    const fs = fIds.length ? await this.db.select({ id: s.groupFunctions.id, name: s.groupFunctions.name }).from(s.groupFunctions).where(inArray(s.groupFunctions.id, fIds)) : [];
    return list.map((x) => ({ group: gs.find((g) => g.id === x.groupId)?.name ?? "", function: fs.find((f) => f.id === x.functionId)?.name ?? null }));
  }

  @Post("preview")
  async preview(@Body() body: unknown, @Req() req: any) {
    const inv = await this.find(req, body);
    const g = inv.grants as Grants;
    const [club] = await this.db.select({ name: s.clubs.name }).from(s.clubs).where(eq(s.clubs.id, inv.clubId));
    const teamIds = g.staff.map((x) => x.teamId);
    const teams = teamIds.length ? await this.db.select({ id: s.teams.id, name: s.teams.name }).from(s.teams).where(inArray(s.teams.id, teamIds)) : [];
    const kids = g.parentOfPlayerIds.length ? await this.db.select({ firstName: s.players.firstName, lastName: s.players.lastName }).from(s.players).where(inArray(s.players.id, g.parentOfPlayerIds)) : [];
    const [self] = g.playerSelfId ? await this.db.select({ firstName: s.players.firstName, lastName: s.players.lastName }).from(s.players).where(eq(s.players.id, g.playerSelfId)) : [];
    return {
      club: club!.name, clubRole: g.clubRole ?? null,
      staff: g.staff.map((x) => ({ role: x.role, team: teams.find((t) => t.id === x.teamId)?.name ?? "" })),
      children: kids.map((k) => `${k.firstName} ${k.lastName}`),
      /** M7: Das Konto wird das eigene Spielerkonto dieses Spielers. */
      player: self ? `${self.firstName} ${self.lastName}` : null,
      /** M11: Gruppen (mit Funktion), in die die Person aufgenommen wird. */
      groups: await this.groupNames(groupsOf(g)),
      licenses: (g.licenses ?? []).map((l) => l.name),
      /** M27 Teil C: Name am Eintrag im Adressbuch, den das Konto danach sieht. */
      membership: g.addressEntryId ? (await this.db.select({ name: s.addressEntryPeople.name }).from(s.addressEntryPeople)
        .where(and(eq(s.addressEntryPeople.id, g.addressEntryId), eq(s.addressEntryPeople.clubId, inv.clubId))))[0]?.name ?? null : null,
    };
  }

  @Post("accept")
  async accept(@Body() body: unknown, @Req() req: any) {
    const inv = await this.find(req, body);
    return this.db.transaction(async (tx) => {
      const [gone] = await tx.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv.id)).returning({ grants: s.clubInvitations.grants });
      if (!gone) throw new NotFoundException(); // gleichzeitig schon bestätigt
      // Stand beim Löschen: Das Ende eines Partners (M22) kann Gruppen seit dem Lesen gestrichen haben.
      const g = gone.grants as Grants;
      const { licenses: _, ...logged } = g; // Lizenzen gehören nicht ins Protokoll
      await assertGrantsInClub(tx, inv.clubId, g);
      // M27 Teil C: Geht es inzwischen nicht mehr (Mitgliedschaft zu Ende, Modul aus), fällt nur der Eintrag weg, nicht die Rolle daneben.
      const entryId = g.addressEntryId && hasOtherGrants(g) ? g.addressEntryId : null;
      await applyGrants(tx, req.user.id, inv.clubId, entryId ? { ...g, addressEntryId: undefined } : g);
      if (entryId) await tx.transaction((sp) => linkEntryAccount(sp, inv.clubId, req.user.id, entryId)).catch((err) => {
        if (!(err instanceof HttpException)) throw err;
        delete logged.addressEntryId;
      });
      await tx.insert(s.auditLog).values({ clubId: inv.clubId, actorId: req.user.id, action: "invitation:accept", subject: { invitationId: inv.id, ...logged } });
      return { ok: true, ...(entryId && !logged.addressEntryId ? { membershipSkipped: true } : {}) };
    });
  }

  @Post("decline")
  async decline(@Body() body: unknown, @Req() req: any) {
    const inv = await this.find(req, body);
    await this.db.transaction(async (tx) => {
      const [gone] = await tx.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv.id)).returning();
      if (!gone) throw new NotFoundException(); // gleichzeitig schon beantwortet oder Konto gelöscht
      // Einladungen des Betreibers (ohne `invitedBy`): nur die E-Mail.
      await tx.insert(s.auditLog).values({ clubId: inv.clubId, actorId: req.user.id, action: "invitation:decline",
        subject: { invitationId: inv.id, email: gone.email, ...(gone.invitedBy && { name: gone.name }), playerSelfId: (gone.grants as Grants).playerSelfId ?? null, addressEntryId: (gone.grants as Grants).addressEntryId } });
    });
    return { ok: true };
  }
}
