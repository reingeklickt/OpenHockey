import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { can, rolloverPlanQuerySchema, rolloverSchema, type ActorContext, type RolloverInput } from "@openhockey/shared";
import { addStaffEntry, personInClub, releasePlayersFromTeam, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { seasonStartUtc } from "./clubdata.controller";
import { clubTimezone } from "./event-access";
import { parse, pgCode, requireActor, uuidPipe } from "./http";
import { DB } from "./tokens";

/** Zum Zurückrollen der Vorschau: gleiche Logik wie der echte Lauf, aber nichts bleibt in der Datenbank. */
class PreviewDone<T> extends Error { constructor(public readonly result: T) { super("preview"); } }

const bad = (msg: string) => new BadRequestException({ message: "Bitte Eingaben prüfen.", details: [msg] });

/**
 * Saisonwechsel als eine Transaktion: neue Teams in der Zielsaison, Kader übernehmen (Aufrücken, Austritte),
 * Trainerstab optional mitnehmen, alte Teams ab Saisonstart archivieren, offene Wechselanträge erledigen.
 * Termine werden nicht kopiert. Die Vorschau führt dieselbe Logik aus und rollt sie zurück.
 */
@ApiTags("stammdaten")
@Controller()
@UseGuards(AuthGuard)
export class RolloverController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private actor(req: any): ActorContext {
    const a = requireActor(req);
    if (!can(a, "squad:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  @Post("seasons/:id/rollover/preview")
  async preview(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.actor(req);
    const input = parse(rolloverSchema, body);
    // Die Vorschau schreibt nichts: auch Kaderverantwortliche sehen einen Entwurf mit neuen Trainern, den der Admin geplant hat.
    try {
      await this.db.transaction(async (tx) => { throw new PreviewDone(await this.run(tx, a, id, input)); });
    } catch (e) {
      if (e instanceof PreviewDone) return e.result;
      this.mapError(e);
    }
  }

  @Post("seasons/:id/rollover")
  async commit(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.actor(req);
    const input = parse(rolloverSchema, body);
    this.assertStaffPlan(a, input);
    try {
      return await writeWithAudit(this.db, a, "squad:manage", { op: "rollover", seasonId: id, targetSeasonId: input.targetSeasonId }, async (tx) => {
        const result = await this.run(tx, a, id, input);
        // #94: ein gespeicherter Entwurf für dieses Saisonpaar ist damit umgesetzt.
        await tx.update(s.squadPlans).set({ appliedAt: new Date() })
          .where(and(eq(s.squadPlans.clubId, a.clubId), eq(s.squadPlans.sourceSeasonId, id), eq(s.squadPlans.targetSeasonId, input.targetSeasonId)));
        return result;
      });
    } catch (e) { this.mapError(e); }
  }

  /** #94: neue Personen in den Trainerstab setzen darf nur, wer Teams pflegt (wie beim Trainerstab in den Stammdaten). */
  private assertStaffPlan(a: ActorContext, input: RolloverInput) {
    if (input.staffAdd.length && !can(a, "team:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException("Neue Personen im Trainerstab plant der Admin");
  }

  private async seasonPair(id: string, targetSeasonId: string, a: ActorContext) {
    const rows = await this.db.select().from(s.seasons).where(and(eq(s.seasons.clubId, a.clubId), inArray(s.seasons.id, [id, targetSeasonId])));
    if (rows.length !== 2) throw new NotFoundException();
    return rows;
  }

  /**
   * #94 Kaderplanung: gespeicherten Entwurf laden. Was nicht mehr passt (Team archiviert oder weg, Spieler nicht mehr im Team,
   * Person nicht mehr im Verein), wird beim Laden aussortiert und gezählt, damit niemand mit veralteten Angaben ausführt.
   */
  @Get("seasons/:id/rollover/plan")
  async plan(@Param("id", uuidPipe()) id: string, @Query() query: unknown, @Req() req: any) {
    const a = this.actor(req);
    const { targetSeasonId } = parse(rolloverPlanQuerySchema, query);
    await this.seasonPair(id, targetSeasonId, a);
    const [row] = await this.db.select({ p: s.squadPlans, name: s.users.name }).from(s.squadPlans).leftJoin(s.users, eq(s.users.id, s.squadPlans.updatedBy))
      .where(and(eq(s.squadPlans.clubId, a.clubId), eq(s.squadPlans.sourceSeasonId, id), eq(s.squadPlans.targetSeasonId, targetSeasonId)));
    if (!row) return { plan: null };
    const data = rolloverSchema.safeParse(row.p.data);
    if (!data.success) return { plan: null };
    const now = new Date();
    const teams = await this.db.select({ id: s.teams.id }).from(s.teams).where(and(eq(s.teams.seasonId, id), eq(s.teams.clubId, a.clubId), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, now))));
    const open = new Set(teams.map((t) => t.id));
    const ms = open.size ? await this.db.select({ playerId: s.teamMemberships.playerId, teamId: s.teamMemberships.teamId }).from(s.teamMemberships)
      .innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(inArray(s.teamMemberships.teamId, [...open]), isNull(s.players.anonymizedAt), or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now)))) : [];
    const inTeam = new Set(ms.map((m) => `${m.playerId}|${m.teamId}`));
    const d = data.data;
    const people = [...new Set([...d.staffAdd, ...d.staffDrop].map((x) => x.userId))];
    const known = new Set<string>();
    for (const u of people) if (await personInClub(this.db, u, a.clubId)) known.add(u);
    const clean = {
      ...d,
      teams: d.teams.filter((x) => open.has(x.fromTeamId)),
      moves: d.moves.filter((m) => inTeam.has(`${m.playerId}|${m.fromTeamId}`) && (m.toFromTeamId === null || open.has(m.toFromTeamId))),
      staffAdd: d.staffAdd.filter((x) => open.has(x.fromTeamId) && known.has(x.userId)),
      staffDrop: d.staffDrop.filter((x) => open.has(x.fromTeamId) && known.has(x.userId)),
    };
    const named = clean.staffAdd.length ? await this.db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, clean.staffAdd.map((x) => x.userId))) : [];
    return {
      plan: {
        data: clean, updatedAt: row.p.updatedAt, updatedByName: row.name, appliedAt: row.p.appliedAt,
        /** Namen der neu eingeplanten Personen (der Entwurf speichert nur Kennungen). */
        names: Object.fromEntries(named.map((u) => [u.id, u.name])),
        dropped: { teams: d.teams.length - clean.teams.length, moves: d.moves.length - clean.moves.length, staff: d.staffAdd.length + d.staffDrop.length - clean.staffAdd.length - clean.staffDrop.length },
      },
    };
  }

  @Put("seasons/:id/rollover/plan")
  async savePlan(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.actor(req);
    const input = parse(rolloverSchema, body);
    this.assertStaffPlan(a, input);
    const [source, target] = (await this.seasonPair(id, input.targetSeasonId, a)).sort((x, y) => (x.id === id ? -1 : y.id === id ? 1 : 0));
    if (target!.startDate <= source!.startDate) throw bad("Die Zielsaison muss nach der laufenden Saison beginnen");
    const now = new Date();
    await writeWithAudit(this.db, a, "squad:manage", { op: "plan:save", seasonId: id, targetSeasonId: input.targetSeasonId, teams: input.teams.length, moves: input.moves.length }, (tx) =>
      tx.insert(s.squadPlans).values({ clubId: a.clubId, sourceSeasonId: id, targetSeasonId: input.targetSeasonId, data: input, updatedBy: a.userId, updatedAt: now })
        .onConflictDoUpdate({ target: [s.squadPlans.sourceSeasonId, s.squadPlans.targetSeasonId], set: { data: input, updatedBy: a.userId, updatedAt: now, appliedAt: null } }));
    return { updatedAt: now };
  }

  @Delete("seasons/:id/rollover/plan")
  async deletePlan(@Param("id", uuidPipe()) id: string, @Query() query: unknown, @Req() req: any) {
    const a = this.actor(req);
    const { targetSeasonId } = parse(rolloverPlanQuerySchema, query);
    await this.seasonPair(id, targetSeasonId, a);
    await writeWithAudit(this.db, a, "squad:manage", { op: "plan:delete", seasonId: id, targetSeasonId }, (tx) =>
      tx.delete(s.squadPlans).where(and(eq(s.squadPlans.clubId, a.clubId), eq(s.squadPlans.sourceSeasonId, id), eq(s.squadPlans.targetSeasonId, targetSeasonId))));
    return { ok: true };
  }

  private mapError(e: unknown): never {
    if (pgCode(e) === "23505") throw new ConflictException("Der Saisonwechsel für diese Teams ist schon erfolgt");
    if (pgCode(e) === "23P01") throw new ConflictException("Ein Athlet ist im neuen Team schon eingetragen");
    throw e;
  }

  private async run(tx: Tx, a: ActorContext, sourceId: string, input: RolloverInput) {
    const now = new Date();
    const [source] = await tx.select().from(s.seasons).where(and(eq(s.seasons.id, sourceId), eq(s.seasons.clubId, a.clubId)));
    const [target] = await tx.select().from(s.seasons).where(and(eq(s.seasons.id, input.targetSeasonId), eq(s.seasons.clubId, a.clubId)));
    if (!source || !target) throw new NotFoundException();
    if (target.startDate <= source.startDate) throw bad("Die Zielsaison muss nach der laufenden Saison beginnen");
    const tz = await clubTimezone(tx, a.clubId);
    // Saisonstart in der Vereinszeitzone; wird der Wechsel erst danach gemacht, gilt er ab jetzt (Vergangenes bleibt unverändert).
    const start = seasonStartUtc(target.startDate, tz);
    const effective = start > now ? start : now;

    const sourceTeams = await tx.select().from(s.teams).where(and(eq(s.teams.seasonId, sourceId), eq(s.teams.clubId, a.clubId))).for("update");
    const byId = new Map(sourceTeams.map((t) => [t.id, t]));
    const plans = new Map<string, RolloverInput["teams"][number]>();
    for (const t of input.teams) {
      if (!byId.has(t.fromTeamId)) throw bad("Team gehört nicht zur laufenden Saison");
      if (plans.has(t.fromTeamId)) throw bad("Team doppelt angegeben");
      plans.set(t.fromTeamId, t);
    }
    const continued = (teamId: string) => { const p = plans.get(teamId); return !!p && !p.skip; };

    // Kader zum Wirkungszeitpunkt (ohne anonymisierte Spieler).
    const ms = sourceTeams.length ? await tx.select({ playerId: s.teamMemberships.playerId, teamId: s.teamMemberships.teamId, roleInTeam: s.teamMemberships.roleInTeam,
      kind: s.teamMemberships.kind, eventsScope: s.teamMemberships.eventsScope, position: s.teamMemberships.position, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.teamMemberships).innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(inArray(s.teamMemberships.teamId, sourceTeams.map((t) => t.id)), lt(s.teamMemberships.validFrom, effective),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, effective)), isNull(s.players.anonymizedAt))) : [];
    const moveOf = new Map(input.moves.map((m) => [`${m.playerId}|${m.fromTeamId}`, m.toFromTeamId]));
    for (const m of input.moves) {
      if (!ms.some((x) => x.playerId === m.playerId && x.teamId === m.fromTeamId)) throw bad("Abweichung für einen Athleten, der zum Saisonstart nicht in diesem Team ist");
      if (m.toFromTeamId !== null && !continued(m.toFromTeamId)) throw bad("Zielteam wird nicht fortgeführt");
    }

    // Neue Teams (Unique Saison + Vorgänger: ein zweiter Lauf scheitert mit 409).
    const newTeams = new Map<string, typeof s.teams.$inferSelect>();
    const toCreate = [...plans.values()].filter((p) => !p.skip);
    if (toCreate.length) {
      const rows = await tx.insert(s.teams).values(toCreate.map((p) => ({ clubId: a.clubId, seasonId: target.id, name: p.name, ageGroup: p.ageGroup, previousTeamId: p.fromTeamId,
        // M14: Bereich geht mit (Bereichsrechte gelten so ohne Nacharbeit auch für die Nachfolger).
        areaId: byId.get(p.fromTeamId)?.areaId ?? null }))).returning();
      for (const r of rows) newTeams.set(r.previousTeamId!, r);
      // M14: nur laufender (oder zum Saisonstart noch laufender) Trainerstab; Titel geht mit. Beginn wie bisher sofort (höchstens
      // Saisonstart), damit der Stab die neue Saison vorbereiten kann (Termine, Kader), bevor sie beginnt.
      const staff = await tx.select().from(s.staffAssignments).where(and(inArray(s.staffAssignments.teamId, toCreate.filter((p) => p.copyStaff).map((p) => p.fromTeamId).concat(["00000000-0000-0000-0000-000000000000"])),
        or(isNull(s.staffAssignments.validTo), gt(s.staffAssignments.validTo, effective))));
      const start = effective < new Date() ? effective : new Date();
      // #94: wer laut Kaderplanung nicht mitgeht, bleibt im alten Team stehen (Historie), kommt aber nicht ins neue.
      const drop = new Set(input.staffDrop.map((x) => `${x.fromTeamId}|${x.userId}|${x.role}`));
      for (const x of staff) {
        if (drop.has(`${x.teamId}|${x.userId}|${x.role}`)) continue;
        // Geplantes bleibt geplant, ein festes Ende geht mit (kein offenes Amt aus einer befristeten Funktion).
        const validFrom = x.validFrom > start ? x.validFrom : start;
        await addStaffEntry(tx, { userId: x.userId, teamId: newTeams.get(x.teamId)!.id, role: x.role, title: x.title, validFrom, validTo: x.validTo });
      }
      // #94: neue Personen im Trainerstab (nur Personen, die der Verein kennt; doppelte Einträge bleiben still ein Eintrag).
      for (const x of input.staffAdd) {
        if (!continued(x.fromTeamId)) throw bad("Trainerstab für ein Team, das nicht fortgeführt wird");
        if (!(await personInClub(tx, x.userId, a.clubId))) throw bad("Eine geplante Person im Trainerstab gehört nicht mehr zum Verein");
        await addStaffEntry(tx, { userId: x.userId, teamId: newTeams.get(x.fromTeamId)!.id, role: x.role, title: x.title ?? null, validFrom: start, validTo: null });
      }
      // M11: Teamgruppen (z. B. Betreuer) wandern mit demselben Haken wie der Trainerstab: Gruppe, Funktionen, Rechte, laufende Mitglieder.
      await copyTeamGroups(tx, a.clubId, toCreate.filter((p) => p.copyStaff).map((p) => [p.fromTeamId, newTeams.get(p.fromTeamId)!.id] as const), effective);
    }

    // Zuordnung je Mitgliedschaft: Abweichung, sonst Nachfolger des eigenen Teams, sonst Austritt.
    const assignments = ms.map((m) => {
      const key = `${m.playerId}|${m.teamId}`;
      const dest = moveOf.has(key) ? moveOf.get(key)! : continued(m.teamId) ? m.teamId : null;
      return { ...m, toTeam: dest ? newTeams.get(dest)! : null };
    });
    let rsvps = 0, helpers = 0, rides = 0;
    for (const t of sourceTeams) {
      const ids = assignments.filter((x) => x.teamId === t.id).map((x) => x.playerId);
      const f = await releasePlayersFromTeam(tx, t.id, ids, effective);
      rsvps += f.rsvps; helpers += f.helpers; rides += f.rides;
    }
    const seen = new Set<string>();
    const inserts = assignments.filter((x) => x.toTeam).filter((x) => { const k = `${x.playerId}|${x.toTeam!.id}`; if (seen.has(k)) return false; seen.add(k); return true; })
      // M14: Art, Termine und Position gehen mit. Wechselt ein Spieler per Abweichung in ein Team, in dem er schon als
      // Zweitteam ist, zählt die Zugehörigkeit, die zuerst kommt (Stammteam vor Zweitteam); doppelte Stammteams werden Zweitteam.
      .sort((x, y) => (x.kind === "primary" ? 0 : 1) - (y.kind === "primary" ? 0 : 1));
    const primaries = new Set<string>();
    const rows = inserts.map((x) => {
      const kind = x.kind === "primary" && primaries.has(x.playerId) ? "secondary" as const : x.kind;
      if (kind === "primary") primaries.add(x.playerId);
      return { playerId: x.playerId, teamId: x.toTeam!.id, roleInTeam: x.roleInTeam, validFrom: effective, kind, eventsScope: kind === x.kind ? x.eventsScope : "all" as const, position: x.position };
    });
    if (rows.length) await tx.insert(s.teamMemberships).values(rows);
    const subgroups = await copySubgroups(tx, a.clubId, toCreate.filter((p) => p.copySubgroups).map((p) => [p.fromTeamId, newTeams.get(p.fromTeamId)!.id] as const), rows);

    // Alte Teams ab dem Wirkungszeitpunkt archivieren (früheres Archivdatum bleibt).
    if (sourceTeams.length) {
      await tx.update(s.teams).set({ archivedAt: effective })
        .where(and(inArray(s.teams.id, sourceTeams.map((t) => t.id)), or(isNull(s.teams.archivedAt), gt(s.teams.archivedAt, effective))));
    }
    // Offene Wechselanträge zwischen alten Teams sind nach dem Archivieren nicht mehr entscheidbar.
    const closed = sourceTeams.length ? await tx.update(s.transferRequests)
      .set({ status: "rejected", decidedBy: a.userId, decidedAt: now, note: sql`coalesce(${s.transferRequests.note} || ' · ', '') || 'Durch Saisonwechsel erledigt'` })
      .where(and(eq(s.transferRequests.status, "requested"), or(inArray(s.transferRequests.fromTeamId, sourceTeams.map((t) => t.id)), inArray(s.transferRequests.toTeamId, sourceTeams.map((t) => t.id)))))
      .returning({ id: s.transferRequests.id }) : [];

    // #94: Trainerstab der neuen Teams für die Vorschau (laufend und geplant).
    const staffRows = newTeams.size ? await tx.select({ teamId: s.staffAssignments.teamId, userId: s.staffAssignments.userId, name: s.users.name, role: s.staffAssignments.role })
      .from(s.staffAssignments).innerJoin(s.users, eq(s.users.id, s.staffAssignments.userId))
      .where(inArray(s.staffAssignments.teamId, [...newTeams.values()].map((x) => x.id))) : [];
    const fromOf = new Map([...newTeams].map(([from, team]) => [team.id, from]));
    return {
      effectiveAt: effective,
      staff: staffRows.map((x) => ({ fromTeamId: fromOf.get(x.teamId)!, userId: x.userId, name: x.name, role: x.role })),
      teams: [...plans.values()].map((p) => ({ fromTeamId: p.fromTeamId, fromName: byId.get(p.fromTeamId)!.name, newTeamId: newTeams.get(p.fromTeamId)?.id ?? null, name: p.skip ? null : p.name })),
      players: assignments.map((x) => ({ playerId: x.playerId, firstName: x.firstName, lastName: x.lastName, fromTeamId: x.teamId, fromName: byId.get(x.teamId)!.name, toName: x.toTeam?.name ?? null })),
      moved: inserts.length,
      left: assignments.filter((x) => !x.toTeam).length,
      freed: { rsvps, helpers, rides },
      closedRequests: closed.length,
      subgroups,
    };
  }
}

/**
 * M11: Teamgruppen in die neue Saison übernehmen. Amtszeiten, die zum Wirkungszeitpunkt laufen, beginnen im neuen Team dort;
 * im alten (archivierten) Team bleiben sie als Historie stehen.
 */
async function copyTeamGroups(tx: Tx, clubId: string, pairs: (readonly [string, string])[], effective: Date) {
  for (const [fromTeamId, toTeamId] of pairs) {
    const groups = await tx.select().from(s.groups).where(and(eq(s.groups.clubId, clubId), eq(s.groups.teamId, fromTeamId)));
    for (const g of groups) {
      const [ng] = await tx.insert(s.groups).values({ clubId, teamId: toTeamId, name: g.name, description: g.description, visibility: g.visibility, sort: g.sort, partnerId: g.partnerId }).returning();
      const fns = await tx.select().from(s.groupFunctions).where(eq(s.groupFunctions.groupId, g.id));
      const fnMap = new Map<string, string>();
      for (const f of fns) {
        const [nf] = await tx.insert(s.groupFunctions).values({ groupId: ng!.id, name: f.name, sort: f.sort }).returning();
        fnMap.set(f.id, nf!.id);
      }
      const grants = await tx.select().from(s.groupGrants).where(eq(s.groupGrants.groupId, g.id));
      if (grants.length) await tx.insert(s.groupGrants).values(grants.map((x) => ({ groupId: ng!.id, functionId: x.functionId ? fnMap.get(x.functionId)! : null, action: x.action })));
      const members = await tx.select().from(s.groupMembers).where(and(eq(s.groupMembers.groupId, g.id), lte(s.groupMembers.validFrom, effective),
        or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, effective))));
      if (members.length) await tx.insert(s.groupMembers).values(members.map((m) => ({
        groupId: ng!.id, userId: m.userId, functionId: m.functionId ? fnMap.get(m.functionId)! : null, validFrom: effective, validTo: m.validTo,
      })));
    }
  }
}

/**
 * Teilgruppen in die neue Saison übernehmen (Name, Reihenfolge). Mitglied bleibt nur, wer ins Nachfolgeteam wechselt;
 * wer austritt oder per Abweichung in ein anderes Team geht, fällt heraus. Die alten Teilgruppen bleiben am archivierten Team.
 */
async function copySubgroups(tx: Tx, clubId: string, pairs: (readonly [string, string])[], memberships: { playerId: string; teamId: string }[]): Promise<number> {
  let n = 0;
  for (const [fromTeamId, toTeamId] of pairs) {
    const inNew = new Set(memberships.filter((m) => m.teamId === toTeamId).map((m) => m.playerId));
    const subs = await tx.select().from(s.teamSubgroups).where(and(eq(s.teamSubgroups.clubId, clubId), eq(s.teamSubgroups.teamId, fromTeamId)));
    for (const g of subs) {
      const [ng] = await tx.insert(s.teamSubgroups).values({ clubId, teamId: toTeamId, name: g.name, sort: g.sort }).returning();
      const members = (await tx.select({ playerId: s.teamSubgroupMembers.playerId }).from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, g.id)))
        .filter((m) => inNew.has(m.playerId));
      if (members.length) await tx.insert(s.teamSubgroupMembers).values(members.map((m) => ({ subgroupId: ng!.id, playerId: m.playerId })));
      n++;
    }
  }
  return n;
}
