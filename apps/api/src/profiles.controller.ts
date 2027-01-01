import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Post, Inject, NotFoundException, Param, Patch, Put, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  ADULT_AGE, ageOn, bodyBmi, bodyEntrySchema, can, contactSchema, formerReviewSchema, clubTransferSchema, loanSchema, passSchema, jerseyNumberSchema, licensesSchema, localDate, type License, playerSportSchema, profileSettingsSchema, sportFieldGroups, type ActorContext, type SelfEditField,
} from "@openhockey/shared";
import { playerTeamIdsAt, staffActiveAt, schema as s, teamPlayersAt, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { addBodyEntry, bodyHistory, clearClubBody, latestBody, removeBodyEntry } from "./body-metrics";
import { personInClub } from "./club-leave";
import { clubTimezone } from "./event-access";
import { AuthGuard } from "./auth.guard";
import { parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { findPass, holdPlayer } from "./passes";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];

/** Profil-Einstellungen eines Vereins (Standard, wenn es noch keine Zeile gibt). */
export async function profileSettings(q: Db | Tx, clubId: string): Promise<{ bodyMetricsEnabled: boolean; selfEditFields: SelfEditField[] }> {
  const [cs] = await q.select({ body: s.clubSettings.bodyMetricsEnabled, fields: s.clubSettings.selfEditFields }).from(s.clubSettings).where(eq(s.clubSettings.clubId, clubId));
  return { bodyMetricsEnabled: cs?.body ?? false, selfEditFields: (cs?.fields ?? []) as SelfEditField[] };
}

/**
 * M10 Kader und Profile: sportliche Angaben, Rückennummern, Selbstpflege.
 * Unbekannt, fremd und nicht sichtbar sehen gleich aus (404); sichtbar, aber nicht änderbar: 403.
 */
@ApiTags("profile")
@Controller()
@UseGuards(AuthGuard)
export class ProfilesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async player(a: ActorContext, id: string) {
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    return p;
  }

  /**
   * Position, Schusshand, Größe und Gewicht. Trainerstab, Admin und Kader dürfen alles (Größe/Gewicht nur bei eingeschaltetem
   * Vereinsschalter), Spieler selbst und Eltern mit Stellvertretung nur die freigegebenen Felder.
   */
  @Patch("players/:id/sport")
  async setSport(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    await this.player(a, id);
    const now = new Date();
    const res = { type: "player" as const, clubId: a.clubId, playerId: id, teamIds: await playerTeamIdsAt(this.db, id, now) };
    if (!can(a, "player:view", res, now) && !can(a, "profile:sport", res, now)) throw new NotFoundException();
    const input = parse(playerSportSchema, body);
    const settings = await profileSettings(this.db, a.clubId);
    const groups = sportFieldGroups(input);
    if (groups.includes("body") && !settings.bodyMetricsEnabled) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Größe und Gewicht sind im Verein ausgeschaltet"] });
    const action = this.sportAction(a, res, now, groups, settings.selfEditFields);
    // M16: Größe und Gewicht sind Messungen mit Datum. Eine Zahl legt den Wert für heute an (ersetzt einen Wert von heute),
    // `null` ändert den Verlauf nicht (Löschen einzelner Werte über DELETE players/:id/body/:measurementId).
    const { heightCm, weightKg, ...rest } = input;
    const today = localDate(now, await clubTimezone(this.db, a.clubId));
    return writeWithAudit(this.db, a, action, { playerId: id, fields: Object.keys(input) }, async (tx) => {
      const [p] = Object.keys(rest).length ? await tx.update(s.players).set(rest).where(eq(s.players.id, id)).returning() : await tx.select().from(s.players).where(eq(s.players.id, id));
      if (typeof heightCm === "number") await addBodyEntry(tx, a.clubId, id, "height", heightCm, today, a.userId);
      if (typeof weightKg === "number") await addBodyEntry(tx, a.clubId, id, "weight", weightKg, today, a.userId);
      const body = await latestBody(tx, a.clubId, id);
      return { position: p!.position, shoots: p!.shoots, heightCm: body.heightCm, weightKg: body.weightKg };
    });
  }

  /** Trainerstab, Admin, Kader: alles; Spieler/Eltern nur freigegebene Felder. */
  private sportAction(a: ActorContext, res: { type: "player"; clubId: string; playerId: string; teamIds: string[] }, now: Date, groups: SelfEditField[], selfEditFields: SelfEditField[]): "profile:sport" | "profile:self" {
    if (can(a, "profile:sport", res, now)) return "profile:sport";
    if (can(a, "profile:self", res, now) && groups.every((g) => selfEditFields.includes(g))) return "profile:self";
    throw new ForbiddenException("Diese Angaben pflegt der Verein");
  }

  /** Spieler, der für die Körpermaße sichtbar ist (wie das Profil), plus Ressource für die Rechteprüfung. */
  private async bodyPlayer(a: ActorContext, id: string) {
    const p = await this.player(a, id);
    const now = new Date();
    const res = { type: "player" as const, clubId: a.clubId, playerId: id, teamIds: await playerTeamIdsAt(this.db, id, now) };
    if (!can(a, "player:view", res, now) && !can(a, "profile:sport", res, now)) throw new NotFoundException();
    const settings = await profileSettings(this.db, a.clubId);
    return { p, res, now, settings };
  }

  /**
   * M16 Teil A: Verlauf von Größe und Gewicht. Sehen wie das Profil, nur mit Vereinsschalter. `canEdit`: Trainerstab, Admin,
   * Kader oder Spieler/Eltern, wenn der Verein `body` zur Selbstpflege freigegeben hat.
   */
  @Get("players/:id/body")
  async body(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const { p, res, now, settings } = await this.bodyPlayer(a, id);
    if (!settings.bodyMetricsEnabled) return { enabled: false, canEdit: false, height: [], weight: [], sittingHeight: [], bmi: null };
    const canEdit = can(a, "profile:sport", res, now) || (can(a, "profile:self", res, now) && settings.selfEditFields.includes("body"));
    const history = await bodyHistory(this.db, a.clubId, id);
    // M21 Teil B: BMI nur als Anzeige und erst ab 18; bei Kindern und Jugendlichen sagt er ohne Altersperzentile nichts.
    const bmi = ageOn(new Date(p.birthDate), now) >= ADULT_AGE ? bodyBmi(history.height[0]?.value, history.weight[0]?.value) : null;
    return { enabled: true, canEdit, ...history, bmi };
  }

  @Post("players/:id/body")
  async addBody(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const { res, now, settings } = await this.bodyPlayer(a, id);
    const input = parse(bodyEntrySchema, body);
    if (!settings.bodyMetricsEnabled) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Größe und Gewicht sind im Verein ausgeschaltet"] });
    const action = this.sportAction(a, res, now, ["body"], settings.selfEditFields);
    const today = localDate(now, await clubTimezone(this.db, a.clubId));
    const day = input.measuredOn ?? today;
    if (day > today) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Das Datum liegt in der Zukunft"] });
    return writeWithAudit(this.db, a, action, { op: "body:add", playerId: id, kind: input.kind, day }, (tx) => addBodyEntry(tx, a.clubId, id, input.kind, input.value, day, a.userId));
  }

  @Delete("players/:id/body/:measurementId")
  async removeBody(@Param("id", uuidPipe()) id: string, @Param("measurementId", uuidPipe()) measurementId: string, @Req() req: any) {
    const a = requireActor(req);
    const { res, now, settings } = await this.bodyPlayer(a, id);
    if (!settings.bodyMetricsEnabled) throw new NotFoundException();
    const action = this.sportAction(a, res, now, ["body"], settings.selfEditFields);
    return writeWithAudit(this.db, a, action, { op: "body:remove", playerId: id, measurementId }, async (tx) => {
      if (!(await removeBodyEntry(tx, a.clubId, id, measurementId))) throw new NotFoundException();
      return { ok: true };
    });
  }

  /** Rückennummer im Team setzen oder entfernen. Nur für Spieler mit laufender oder künftiger Mitgliedschaft im Team. */
  @Put("teams/:id/numbers/:playerId")
  async setNumber(@Param("id", uuidPipe()) teamId: string, @Param("playerId", uuidPipe()) playerId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team || !can(a, "rsvp:view_names", { type: "team", clubId: a.clubId, teamId }, now)) throw new NotFoundException();
    await this.player(a, playerId);
    const [m] = await this.db.select({ id: s.teamMemberships.id }).from(s.teamMemberships)
      .where(and(eq(s.teamMemberships.teamId, teamId), eq(s.teamMemberships.playerId, playerId), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
    if (!m) throw new NotFoundException();
    if (!can(a, "profile:sport", { type: "player", clubId: a.clubId, playerId, teamIds: [teamId] }, now)) throw new ForbiddenException();
    const { number } = parse(jerseyNumberSchema, body);
    try {
      return await writeWithAudit(this.db, a, "profile:sport", { playerId, teamId, number }, async (tx) => {
        if (number === null) await tx.delete(s.playerNumbers).where(and(eq(s.playerNumbers.teamId, teamId), eq(s.playerNumbers.playerId, playerId)));
        else {
          // Nummer eines Spielers, der das Team verlassen hat, wird frei (sonst bliebe sie gesperrt, ohne dass der Stab sie sieht).
          await tx.delete(s.playerNumbers).where(and(
            eq(s.playerNumbers.teamId, teamId), eq(s.playerNumbers.number, number), ne(s.playerNumbers.playerId, playerId),
            sql`not exists (select 1 from ${s.teamMemberships} m where m.team_id = ${teamId} and m.player_id = ${s.playerNumbers.playerId}
                            and (m.valid_to is null or m.valid_to > ${now}))`,
          ));
          await tx.insert(s.playerNumbers).values({ teamId, playerId, number })
            .onConflictDoUpdate({ target: [s.playerNumbers.teamId, s.playerNumbers.playerId], set: { number } });
        }
        return { teamId, playerId, number };
      });
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException(`Die Nummer ${number} ist im Team schon vergeben`);
      throw e;
    }
  }

  @Get("club/profile-settings")
  async settings(@Req() req: any) {
    const a = requireActor(req);
    return { ...(await profileSettings(this.db, a.clubId)), canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  /** Ausschalten von Größe/Gewicht löscht alle erfassten Werte des Vereins (Datensparsamkeit); die Antwort nennt, wie viele. */
  @Put("club/profile-settings")
  async setSettings(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const v = parse(profileSettingsSchema, body);
    if (!v.bodyMetricsEnabled && v.selfEditFields.includes("body")) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Größe und Gewicht erst einschalten, dann zur Selbstpflege freigeben"] });
    const before = await profileSettings(this.db, a.clubId);
    const clearing = before.bodyMetricsEnabled && !v.bodyMetricsEnabled;
    return writeWithAudit(this.db, a, "club:settings", { op: "profile-settings", ...v, clearedBodyMetrics: clearing }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      await tx.update(s.clubSettings).set({ bodyMetricsEnabled: v.bodyMetricsEnabled, selfEditFields: v.selfEditFields }).where(eq(s.clubSettings.clubId, a.clubId));
      let cleared = 0;
      // M16: Körpermaße sind Messungen; Ausschalten löscht den ganzen Verlauf (und die alten Spalten).
      if (!v.bodyMetricsEnabled) cleared = await clearClubBody(tx, a.clubId);
      return { ...v, canEdit: true, cleared };
    });
  }

  // ---------- Teil B: eigene Kontaktdaten, Lizenzen, Kontaktliste ----------

  private async contactRow(userId: string, clubId: string) {
    const [r] = await this.db.select().from(s.personProfiles).where(and(eq(s.personProfiles.userId, userId), eq(s.personProfiles.clubId, clubId)));
    return r ?? null;
  }

  /** Eigene Kontaktdaten im aktiven Verein. `isStaff`: Trainerstab oder Vereinsrolle (dann gibt es auch Lizenzen). */
  @Get("me/contact")
  async myContact(@Req() req: any) {
    const a = requireActor(req);
    const r = await this.contactRow(a.userId, a.clubId);
    return {
      phone: r?.phone ?? null, sharePhone: r?.sharePhone ?? false, shareEmail: r?.shareEmail ?? false, shareInOrg: r?.shareInOrg ?? false,
      /** M11: Schalter „im Organigramm zeigen“ nur anbieten, wer in einer Gruppe ist. */
      inGroups: a.groupIds.length > 0,
      licenses: (r?.licenses ?? []) as License[], isStaff: a.staff.length > 0 || a.clubRoles.length > 0,
    };
  }

  /** Eigene Zeile, eigene Entscheidung: kein Vereinsdatum eines anderen, darum wie `me/settings` ohne Audit. */
  @Put("me/contact")
  async setMyContact(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const v = parse(contactSchema, body);
    await this.db.insert(s.personProfiles).values({ userId: a.userId, clubId: a.clubId, ...v })
      .onConflictDoUpdate({ target: [s.personProfiles.userId, s.personProfiles.clubId], set: { ...v, updatedAt: new Date() } });
    return this.myContact(req);
  }

  /** Eigene Lizenzen (nur Trainerstab und Vereinsrollen). M11: bewusst nicht über Gruppen; Lizenzen gehören zum sportlichen Stab. */
  @Put("me/licenses")
  async setMyLicenses(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (a.staff.length === 0 && a.clubRoles.length === 0) throw new ForbiddenException("Lizenzen gibt es nur für den Trainerstab");
    const { licenses } = parse(licensesSchema, body);
    await this.saveLicenses(this.db, a.userId, a.clubId, licenses);
    return this.myContact(req);
  }

  /** Lizenzen einer Person aus dem Trainerstab lesen (Admin). */
  @Get("users/:id/licenses")
  async licenses(@Param("id", uuidPipe()) userId: string, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "team:manage", { type: "club", clubId: a.clubId }, new Date()) || !(await personInClub(this.db, userId, a.clubId))) throw new NotFoundException();
    return { licenses: ((await this.contactRow(userId, a.clubId))?.licenses ?? []) as License[] };
  }

  /** Lizenzen einer Person setzen (Admin, z. B. nach Vorlage des Nachweises). */
  @Put("users/:id/licenses")
  async setLicenses(@Param("id", uuidPipe()) userId: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "team:manage", { type: "club", clubId: a.clubId }, new Date()) || !(await personInClub(this.db, userId, a.clubId))) throw new NotFoundException();
    const { licenses } = parse(licensesSchema, body);
    await writeWithAudit(this.db, a, "team:manage", { op: "licenses", userId, count: licenses.length }, (tx) => this.saveLicenses(tx, userId, a.clubId, licenses));
    return { licenses };
  }

  private async saveLicenses(q: Db | Tx, userId: string, clubId: string, licenses: License[]) {
    await q.insert(s.personProfiles).values({ userId, clubId, licenses })
      .onConflictDoUpdate({ target: [s.personProfiles.userId, s.personProfiles.clubId], set: { licenses, updatedAt: new Date() } });
  }

  /**
   * Kontaktliste eines Teams. Trainerstab erscheint immer mit Name, Rolle und Funktion; Telefon und E-Mail nur mit Freigabe.
   * Familien und Spieler erscheinen nur, wenn mindestens eine Person etwas freigegeben hat (Freigabe = Einwilligung, in der Liste zu stehen).
   * Kinder ohne eigenes Konto haben keine eigenen Angaben; vom Kind steht nur Vorname und Anfangsbuchstabe des Nachnamens da.
   */
  @Get("teams/:id/contacts")
  @RequiresModule("contacts")
  async contacts(@Param("id", uuidPipe()) teamId: string, @Req() req: any) {
    const a = requireActor(req);
    const now = new Date();
    const [team] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, teamId), eq(s.teams.clubId, a.clubId)));
    if (!team || !can(a, "contacts:view", { type: "team", clubId: a.clubId, teamId }, now)) throw new NotFoundException();

    const staffRows = await this.db.select({ userId: s.users.id, name: s.users.name, email: s.users.email, role: s.staffAssignments.role, title: s.staffAssignments.title })
      .from(s.staffAssignments).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId)).where(and(eq(s.staffAssignments.teamId, teamId), staffActiveAt(now))).orderBy(asc(s.users.name));
    const players = (await teamPlayersAt(this.db, teamId, now)).sort((x, y) => x.lastName.localeCompare(y.lastName, "de") || x.firstName.localeCompare(y.firstName, "de"));
    const pids = players.map((p) => p.id);
    const parents = pids.length ? await this.db.select({ playerId: s.parentPlayerLinks.playerId, userId: s.users.id, name: s.users.name, email: s.users.email })
      .from(s.parentPlayerLinks).innerJoin(s.users, eq(s.users.id, s.parentPlayerLinks.parentUserId))
      .where(and(inArray(s.parentPlayerLinks.playerId, pids), lte(s.parentPlayerLinks.validFrom, now), or(isNull(s.parentPlayerLinks.validTo), gt(s.parentPlayerLinks.validTo, now))))
      .orderBy(asc(s.users.name)) : [];
    const selfIds = players.filter((p) => p.userId).map((p) => p.userId!);
    const selfUsers = selfIds.length ? await this.db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(inArray(s.users.id, selfIds)) : [];
    const uids = [...new Set([...staffRows.map((r) => r.userId), ...parents.map((r) => r.userId), ...selfIds])];
    const profiles = uids.length ? await this.db.select().from(s.personProfiles).where(and(eq(s.personProfiles.clubId, a.clubId), inArray(s.personProfiles.userId, uids))) : [];
    /** Nur Freigegebenes; `null` heißt: nichts freigegeben. */
    const shared = (userId: string, email: string) => {
      const p = profiles.find((x) => x.userId === userId);
      const phone = p?.sharePhone && p.phone ? p.phone : null;
      const mail = p?.shareEmail ? email : null;
      return phone || mail ? { phone, email: mail } : null;
    };

    const staff = [...new Set(staffRows.map((r) => r.userId))].map((uid) => {
      const rows = staffRows.filter((r) => r.userId === uid);
      const c = shared(uid, rows[0]!.email);
      return { userId: uid, name: rows[0]!.name, roles: rows.map((r) => r.role), title: rows.find((r) => r.title)?.title ?? null, phone: c?.phone ?? null, email: c?.email ?? null };
    });
    const families = players.map((p) => {
      const ps = parents.filter((x) => x.playerId === p.id).map((x) => ({ name: x.name, c: shared(x.userId, x.email) })).filter((x) => x.c);
      const su = p.userId ? selfUsers.find((u) => u.id === p.userId) : undefined;
      const self = su ? shared(su.id, su.email) : null;
      return {
        playerId: p.id, player: `${p.firstName} ${p.lastName.slice(0, 1)}.`.trim(),
        self, parents: ps.map((x) => ({ name: x.name, phone: x.c!.phone, email: x.c!.email })),
      };
    }).filter((f) => f.self || f.parents.length);
    const mine = profiles.find((x) => x.userId === a.userId);
    return {
      team: { id: team.id, name: team.name },
      staff, families,
      /** Hinweis für die eigene Freigabe (Link „Mein Konto“), nur das Eigene. */
      mine: { sharePhone: mine?.sharePhone ?? false, shareEmail: mine?.shareEmail ?? false },
    };
  }

  // ---------- Teil C: Leihe und Frist für Ehemalige ----------

  /** Leihe eintragen (Kaderverantwortliche, Admin). Überlappende Zeiträume für denselben Spieler: 409. */
  @Post("players/:id/loans")
  async addLoan(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    const v = parse(loanSchema, body);
    try {
      return await writeWithAudit(this.db, a, "player:manage", { op: "loan:add", playerId: id, direction: v.direction, startsOn: v.startsOn, endsOn: v.endsOn }, async (tx) =>
        (await tx.insert(s.playerLoans).values({ playerId: id, ...v, note: v.note ?? null, createdBy: a.userId }).returning())[0]!);
    } catch (e) {
      if (pgCode(e) === "23P01") throw new ConflictException("Für diesen Zeitraum ist schon eine Leihe eingetragen");
      throw e;
    }
  }

  @Delete("players/:id/loans/:loanId")
  async removeLoan(@Param("id", uuidPipe()) id: string, @Param("loanId", uuidPipe()) loanId: string, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    return writeWithAudit(this.db, a, "player:manage", { op: "loan:remove", playerId: id, loanId }, async (tx) => {
      const rows = await tx.delete(s.playerLoans).where(and(eq(s.playerLoans.id, loanId), eq(s.playerLoans.playerId, id))).returning({ id: s.playerLoans.id });
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true };
    });
  }

  /** Vereinswechsel eintragen (Zugang oder Abgang). Reine Notiz: den Kader beendet weiter „Aus dem Team nehmen“. */
  @Post("players/:id/club-transfers")
  async addClubTransfer(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    const v = parse(clubTransferSchema, body);
    try {
      return await writeWithAudit(this.db, a, "player:manage", { op: "club_transfer:add", playerId: id, direction: v.direction, transferredOn: v.transferredOn }, async (tx) =>
        (await tx.insert(s.playerClubTransfers).values({ playerId: id, ...v, note: v.note ?? null, createdBy: a.userId }).returning())[0]!);
    } catch (e) {
      if (pgCode(e) === "23505") throw new ConflictException("Dieser Vereinswechsel ist schon eingetragen");
      throw e;
    }
  }

  @Delete("players/:id/club-transfers/:transferId")
  async removeClubTransfer(@Param("id", uuidPipe()) id: string, @Param("transferId", uuidPipe()) transferId: string, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    return writeWithAudit(this.db, a, "player:manage", { op: "club_transfer:remove", playerId: id, transferId }, async (tx) => {
      const rows = await tx.delete(s.playerClubTransfers).where(and(eq(s.playerClubTransfers.id, transferId), eq(s.playerClubTransfers.playerId, id))).returning({ id: s.playerClubTransfers.id });
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true };
    });
  }

  // ---------- M23 Teil A: Spielerpass ----------

  /** Spielerpass eintragen (Kaderverantwortliche, Admin). Die Nummer steht nicht im Protokoll, sie bliebe dort nach dem Anonymisieren. */
  @Post("players/:id/passes")
  async addPass(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    const v = parse(passSchema, body);
    return this.savePass(a, id, v, () => writeWithAudit(this.db, a, "player:manage", { op: "pass:add", playerId: id }, async (tx) => {
      if (!(await holdPlayer(tx, id))) throw new NotFoundException();
      return (await tx.insert(s.playerPasses).values({ clubId: a.clubId, playerId: id, ...v, updatedBy: a.userId }).returning())[0]!;
    }));
  }

  /** Pass ändern, vor allem verlängern: gleiche Nummer, neue Gültigkeit in derselben Zeile. */
  @Put("players/:id/passes/:passId")
  async setPass(@Param("id", uuidPipe()) id: string, @Param("passId", uuidPipe()) passId: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    const v = parse(passSchema, body);
    return this.savePass(a, id, v, () => writeWithAudit(this.db, a, "player:manage", { op: "pass:update", playerId: id, passId }, async (tx) => {
      const [row] = await tx.update(s.playerPasses).set({ ...v, updatedBy: a.userId, updatedAt: new Date() })
        .where(and(eq(s.playerPasses.id, passId), eq(s.playerPasses.playerId, id))).returning();
      if (!row) throw new NotFoundException();
      return row;
    }));
  }

  @Delete("players/:id/passes/:passId")
  async removePass(@Param("id", uuidPipe()) id: string, @Param("passId", uuidPipe()) passId: string, @Req() req: Request) {
    const a = requireActor(req);
    if (!can(a, "player:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    await this.player(a, id);
    return writeWithAudit(this.db, a, "player:manage", { op: "pass:remove", playerId: id, passId }, async (tx) => {
      const rows = await tx.delete(s.playerPasses).where(and(eq(s.playerPasses.id, passId), eq(s.playerPasses.playerId, id))).returning({ id: s.playerPasses.id });
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true };
    });
  }

  /** Doppelte Nummer: sagt, ob sie bei diesem oder bei einem anderen Spieler steht (nur für Personen mit Kaderrecht erreichbar). */
  private async savePass<T>(a: ActorContext, playerId: string, v: { association: string; number: string }, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (e) {
      if (pgCode(e) !== "23505") throw e;
      const own = await findPass(this.db, a.clubId, v);
      throw new ConflictException(own?.playerId === playerId ? "Dieser Pass ist schon eingetragen" : "Diese Passnummer ist schon bei einem anderen Athleten eingetragen");
    }
  }

  /** Frist „zur Löschung fällig“ für Ehemalige (Monate ohne Team, null = aus). Nur ein Hinweis, nichts passiert automatisch. */
  @Get("club/former-review")
  async formerReview(@Req() req: any) {
    const a = requireActor(req);
    const [cs] = await this.db.select({ m: s.clubSettings.formerReviewMonths }).from(s.clubSettings).where(eq(s.clubSettings.clubId, a.clubId));
    return { months: cs?.m ?? null, canEdit: can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date()) };
  }

  @Put("club/former-review")
  async setFormerReview(@Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    if (!can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    const { months } = parse(formerReviewSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "former-review", months }, async (tx) => {
      await tx.insert(s.clubSettings).values({ clubId: a.clubId }).onConflictDoNothing();
      // Zeitpunkt nur bei einer Änderung neu: Erneutes Speichern derselben Frist soll keine Erinnerung verhindern.
      await tx.update(s.clubSettings).set({ formerReviewMonths: months, formerReviewSetAt: sql`case when ${s.clubSettings.formerReviewMonths} is distinct from ${months}::int then now() else ${s.clubSettings.formerReviewSetAt} end` })
        .where(eq(s.clubSettings.clubId, a.clubId));
      return { months, canEdit: true };
    });
  }
}
