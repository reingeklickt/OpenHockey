import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Inject, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { can, rolloverSchema, type ActorContext, type RolloverInput } from "@openhockey/shared";
import { addStaffEntry, releasePlayersFromTeam, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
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
    try {
      return await writeWithAudit(this.db, a, "squad:manage", { op: "rollover", seasonId: id, targetSeasonId: input.targetSeasonId }, (tx) => this.run(tx, a, id, input));
    } catch (e) { this.mapError(e); }
  }

  private mapError(e: unknown): never {
    if (pgCode(e) === "23505") throw new ConflictException("Der Saisonwechsel für diese Teams ist schon erfolgt");
    if (pgCode(e) === "23P01") throw new ConflictException("Ein Spieler ist im neuen Team schon eingetragen");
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
      if (!ms.some((x) => x.playerId === m.playerId && x.teamId === m.fromTeamId)) throw bad("Abweichung für einen Spieler, der zum Saisonstart nicht in diesem Team ist");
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
      for (const x of staff) {
        // Geplantes bleibt geplant, ein festes Ende geht mit (kein offenes Amt aus einer befristeten Funktion).
        const validFrom = x.validFrom > start ? x.validFrom : start;
        await addStaffEntry(tx, { userId: x.userId, teamId: newTeams.get(x.teamId)!.id, role: x.role, title: x.title, validFrom, validTo: x.validTo });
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

    return {
      effectiveAt: effective,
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
      const [ng] = await tx.insert(s.groups).values({ clubId, teamId: toTeamId, name: g.name, description: g.description, visibility: g.visibility, sort: g.sort }).returning();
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
