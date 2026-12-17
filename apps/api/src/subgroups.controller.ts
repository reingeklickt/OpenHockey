import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import { can, subgroupSchema, subgroupsSeen, subgroupUpdateSchema, teamBundleSees, type ActorContext } from "@openhockey/shared";
import { enqueueEventNotifications, invitedPairs, playerRecipients, releaseUninvited, schema as s, writeWithAudit, type Db, type Recipient, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { mapDbError } from "./clubdata.controller";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { pushEnabled, type Config } from "./config";
import { clubTimezone } from "./event-access";
import { CONFIG, DB } from "./tokens";

/**
 * M14: Teilgruppen im Team (z. B. Torhüter, Gruppe A). Ziel für Termine und Mitteilungen.
 * Pflege mit `training:plan` oder `event:create` im Team. Mitglieder nur aus dem laufenden oder geplanten Kader.
 * Trainerstab und wer das Team über Rechte sieht: alle Teilgruppen mit Mitgliedern. Spieler und Eltern: nur die eigenen, ohne fremde Namen.
 */
@ApiTags("subgroups")
@Controller()
@UseGuards(AuthGuard)
export class SubgroupsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private mayManage(a: ActorContext, teamId: string, now = new Date()) {
    const r = { type: "team" as const, clubId: a.clubId, teamId };
    return can(a, "training:plan", r, now) || can(a, "event:create", r, now);
  }

  private async team(id: string, a: ActorContext) {
    const [t] = await this.db.select().from(s.teams).where(eq(s.teams.id, id));
    if (!t || t.clubId !== a.clubId) throw new NotFoundException();
    return t;
  }

  private async subgroup(q: Db | Tx, id: string, a: ActorContext) {
    const [g] = await q.select().from(s.teamSubgroups).where(and(eq(s.teamSubgroups.id, id), eq(s.teamSubgroups.clubId, a.clubId)));
    if (!g) throw new NotFoundException();
    return g;
  }

  /** Spieler, die zur Teilgruppe gehören dürfen: Zugehörigkeit zum Team läuft noch oder beginnt später. */
  private async assertSquad(q: Db | Tx, teamId: string, playerIds: string[]) {
    if (playerIds.length === 0) return;
    const now = new Date();
    const rows = await q.selectDistinct({ id: s.teamMemberships.playerId }).from(s.teamMemberships)
      .innerJoin(s.players, eq(s.players.id, s.teamMemberships.playerId))
      .where(and(eq(s.teamMemberships.teamId, teamId), inArray(s.teamMemberships.playerId, playerIds), isNull(s.players.anonymizedAt),
        or(isNull(s.teamMemberships.validTo), gt(s.teamMemberships.validTo, now))));
    if (rows.length !== new Set(playerIds).size) throw invalidInput("Spieler gehört nicht zum Kader des Teams");
  }

  @Get("teams/:id/subgroups")
  async list(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(id, a);
    const now = new Date();
    if (!can(a, "team:view", { type: "team", clubId: a.clubId, teamId: team.id }, now)) throw new NotFoundException();
    const all = await this.db.select().from(s.teamSubgroups).where(eq(s.teamSubgroups.teamId, id)).orderBy(asc(s.teamSubgroups.sort), asc(s.teamSubgroups.name));
    const full = teamBundleSees(a, id);
    const seen = subgroupsSeen(a, now);
    const groups = full ? all : all.filter((g) => seen.has(g.id));
    const members = groups.length ? await this.db.select({ subgroupId: s.teamSubgroupMembers.subgroupId, playerId: s.teamSubgroupMembers.playerId, firstName: s.players.firstName, lastName: s.players.lastName })
      .from(s.teamSubgroupMembers).innerJoin(s.players, eq(s.players.id, s.teamSubgroupMembers.playerId))
      .where(and(inArray(s.teamSubgroupMembers.subgroupId, groups.map((g) => g.id)), isNull(s.players.anonymizedAt)))
      .orderBy(asc(s.players.lastName), asc(s.players.firstName)) : [];
    return {
      canManage: this.mayManage(a, id, now),
      subgroups: groups.map((g) => ({
        id: g.id, name: g.name, sort: g.sort,
        // Ohne Rechte im Team: nur die Anzahl, keine fremden Namen.
        memberCount: members.filter((m) => m.subgroupId === g.id).length,
        members: full ? members.filter((m) => m.subgroupId === g.id).map((m) => ({ playerId: m.playerId, firstName: m.firstName, lastName: m.lastName })) : undefined,
      })),
    };
  }

  @Post("teams/:id/subgroups")
  async create(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const team = await this.team(id, a);
    if (!this.mayManage(a, team.id)) throw new ForbiddenException();
    const input = parse(subgroupSchema, body);
    const playerIds = [...new Set(input.playerIds)];
    try {
      return await writeWithAudit(this.db, a, "training:plan", { op: "create", teamId: id, name: input.name, players: playerIds.length }, async (tx) => {
        await this.assertSquad(tx, id, playerIds);
        const [g] = await tx.insert(s.teamSubgroups).values({ teamId: id, clubId: a.clubId, name: input.name }).returning();
        if (playerIds.length) await tx.insert(s.teamSubgroupMembers).values(playerIds.map((p) => ({ subgroupId: g!.id, playerId: p })));
        return g!;
      });
    } catch (e) { this.dbError(e); }
  }

  @Patch("subgroups/:id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = requireActor(req);
    const g = await this.subgroup(this.db, id, a);
    if (!this.mayManage(a, g.teamId)) throw new ForbiddenException();
    const input = parse(subgroupUpdateSchema, body);
    const playerIds = input.playerIds ? [...new Set(input.playerIds)] : undefined;
    try {
      return await writeWithAudit(this.db, a, "training:plan", { op: "update", subgroupId: id, name: input.name, players: playerIds?.length }, async (tx) => {
        const set: Partial<typeof s.teamSubgroups.$inferInsert> = {};
        if (input.name !== undefined) set.name = input.name;
        if (input.sort !== undefined) set.sort = input.sort;
        const [row] = Object.keys(set).length ? await tx.update(s.teamSubgroups).set(set).where(eq(s.teamSubgroups.id, id)).returning() : [g];
        if (playerIds) {
          // Bestehende Mitglieder dürfen bleiben, auch wenn sie das Team inzwischen verlassen haben; neue nur aus dem Kader.
          const before = new Set((await tx.select({ p: s.teamSubgroupMembers.playerId }).from(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, id))).map((r) => r.p));
          await this.assertSquad(tx, g.teamId, playerIds.filter((p) => !before.has(p)));
          await tx.delete(s.teamSubgroupMembers).where(eq(s.teamSubgroupMembers.subgroupId, id));
          if (playerIds.length) await tx.insert(s.teamSubgroupMembers).values(playerIds.map((p) => ({ subgroupId: id, playerId: p })));
          await this.syncUpcoming(tx, a, g, [...before].filter((p) => !playerIds.includes(p)), playerIds.filter((p) => !before.has(p)));
        }
        return row!;
      });
    } catch (e) { this.dbError(e); }
  }

  /** Löschen nur, wenn kein künftiger Termin die Teilgruppe nutzt (sonst wären plötzlich alle eingeladen). */
  @Delete("subgroups/:id")
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = requireActor(req);
    const g = await this.subgroup(this.db, id, a);
    if (!this.mayManage(a, g.teamId)) throw new ForbiddenException();
    return writeWithAudit(this.db, a, "training:plan", { op: "delete", subgroupId: id, name: g.name }, async (tx) => {
      const [used] = await tx.select({ id: s.events.id }).from(s.events)
        .where(and(eq(s.events.subgroupId, id), gt(s.events.endsAt, new Date()), ne(s.events.status, "cancelled"))).limit(1);
      if (used) throw new ConflictException("Ein kommender Termin ist für diese Teilgruppe. Bitte den Termin zuerst ändern.");
      await tx.delete(s.teamSubgroups).where(eq(s.teamSubgroups.id, id));
      return { deleted: true };
    });
  }

  /**
   * Kommende Termine der Teilgruppe nach geänderten Mitgliedern: Wer herausfällt und nicht mehr eingeladen ist, verliert Zusage
   * und Mitfahrt (wie beim Ändern der Teilgruppe am Termin). Wer neu dazukommt, bekommt wie bei einem neuen Termin Bescheid:
   * eine Nachricht pro Konto zum ersten Termin mit Anzahl (wie bei einer Serie), Geschwister zusammengefasst.
   */
  private async syncUpcoming(tx: Tx, a: ActorContext, g: typeof s.teamSubgroups.$inferSelect, removed: string[], added: string[]) {
    const now = new Date();
    if (removed.length) await releaseUninvited(tx, g.teamId, removed, now, g.id);
    if (added.length === 0) return;
    const events = await tx.select().from(s.events).where(and(eq(s.events.subgroupId, g.id), eq(s.events.status, "planned"), gt(s.events.startsAt, now)))
      .orderBy(asc(s.events.startsAt)).limit(50);
    if (events.length === 0) return;
    const invited = await invitedPairs(tx, events.map((e) => e.id), added);
    // Pro Konto: erster Termin, Anzahl und Kinder; Kinder mit anderem ersten Termin bzw. anderer Anzahl getrennt.
    const groups = new Map<string, { first: typeof events[number]; count: number; recipient: Recipient }>();
    for (const p of added) {
      const mine = events.filter((e) => invited.has(`${e.id}:${p}`));
      if (mine.length === 0) continue;
      for (const r of await playerRecipients(tx, p, a.clubId, now)) {
        if (r.userId === a.userId) continue;
        const key = `${r.userId}:${mine[0]!.id}:${mine.length}`;
        const have = groups.get(key);
        if (!have) { groups.set(key, { first: mine[0]!, count: mine.length, recipient: { ...r } }); continue; }
        have.recipient = { ...have.recipient, children: [...have.recipient.children, ...r.children], playerIds: [...have.recipient.playerIds, ...r.playerIds],
          selfPlayerId: have.recipient.selfPlayerId ?? r.selfPlayerId };
      }
    }
    if (groups.size === 0) return;
    const [team] = await tx.select({ name: s.teams.name }).from(s.teams).where(eq(s.teams.id, g.teamId));
    const tz = await clubTimezone(tx, a.clubId);
    for (const { first: e, count, recipient } of groups.values()) {
      await enqueueEventNotifications(tx, a.clubId, "event_created", [recipient], {
        eventId: e.id, teamName: team!.name, type: e.type, startsAt: e.startsAt.toISOString(), location: e.location, note: e.note, timezone: tz, count,
      }, { pushEnabled: pushEnabled(this.cfg) });
    }
  }

  private dbError(e: unknown): never {
    if (pgCode(e) === "23505") throw new ConflictException("Eine Teilgruppe mit diesem Namen gibt es in diesem Team schon.");
    mapDbError(e);
  }
}
