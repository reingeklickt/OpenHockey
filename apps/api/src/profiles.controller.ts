import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Post, Inject, NotFoundException, Param, Patch, Put, Req, UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  can, contactSchema, formerReviewSchema, loanSchema, jerseyNumberSchema, licensesSchema, type License, playerSportSchema, profileSettingsSchema, sportFieldGroups, type ActorContext, type SelfEditField,
} from "@openhockey/shared";
import { playerTeamIdsAt, staffActiveAt, schema as s, teamPlayersAt, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { personInClub } from "./club-leave";
import { AuthGuard } from "./auth.guard";
import { parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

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
    let action: "profile:sport" | "profile:self";
    if (can(a, "profile:sport", res, now)) action = "profile:sport";
    else if (can(a, "profile:self", res, now) && groups.every((g) => settings.selfEditFields.includes(g))) action = "profile:self";
    else throw new ForbiddenException("Diese Angaben pflegt der Verein");
    return writeWithAudit(this.db, a, action, { playerId: id, fields: Object.keys(input) }, async (tx) => {
      const [p] = await tx.update(s.players).set(input).where(eq(s.players.id, id)).returning();
      return { position: p!.position, shoots: p!.shoots, heightCm: p!.heightCm, weightKg: p!.weightKg };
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
      if (!v.bodyMetricsEnabled) {
        const rows = await tx.update(s.players).set({ heightCm: null, weightKg: null })
          .where(and(eq(s.players.clubId, a.clubId), or(isNotNull(s.players.heightCm), isNotNull(s.players.weightKg)))).returning({ id: s.players.id });
        cleared = rows.length;
      }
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
      await tx.update(s.clubSettings).set({ formerReviewMonths: months }).where(eq(s.clubSettings.clubId, a.clubId));
      return { months, canEdit: true };
    });
  }
}
