import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import {
  ACTION_LABELS, can, GRANTABLE_ACTIONS, GROUP_TEMPLATES, groupCreateSchema, groupFunctionSchema, groupGrantsSchema,
  groupMemberEndSchema, groupMemberSchema, groupUpdateSchema, type ActorContext,
} from "@openhockey/shared";
import { personInClub, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { assertPartnerLink } from "./partners.controller";
import { withGrantNotice } from "./sensitive-grants";
import { DB } from "./tokens";

/** Datum JJJJ-MM-TT als Tagesbeginn UTC (Amtszeiten sind tagesgenau genug; die Uhrzeit zählt nicht). */
const day = (d: string) => new Date(`${d}T00:00:00Z`);
/** Sortierwert eigener Gruppen (ohne Vorlage): hinter allen Vorlagen. */
const CUSTOM_GROUP_SORT = 100;

/**
 * M11: Gruppen, Funktionen, Amtszeiten und Rechtebündel. Pflege nur mit `group:manage` (Admin, nie an Gruppen vergebbar).
 * Rechte nur aus GRANTABLE_ACTIONS (Schema prüft beim Schreiben, der Lader beim Lesen noch einmal).
 */
@ApiTags("groups")
@Controller("groups")
@UseGuards(AuthGuard)
@RequiresModule("groups")
export class GroupsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private manager(req: any): ActorContext {
    const a = requireActor(req);
    if (!can(a, "group:manage", { type: "club", clubId: a.clubId }, new Date())) throw new ForbiddenException();
    return a;
  }

  private async group(q: Db | Tx, a: ActorContext, id: string) {
    const [g] = await q.select().from(s.groups).where(and(eq(s.groups.id, id), eq(s.groups.clubId, a.clubId)));
    if (!g) throw new NotFoundException();
    return g;
  }

  private async fn(q: Db | Tx, groupId: string, functionId: string) {
    const [f] = await q.select().from(s.groupFunctions).where(and(eq(s.groupFunctions.id, functionId), eq(s.groupFunctions.groupId, groupId)));
    if (!f) throw invalidInput("Funktion gehört nicht zu dieser Gruppe");
    return f;
  }

  private duplicate(e: unknown): never {
    if (pgCode(e) === "23505") throw new ConflictException("Diesen Namen gibt es hier schon.");
    if (pgCode(e) === "23P01") throw new ConflictException("Die Person hat diese Funktion in diesem Zeitraum schon.");
    if (pgCode(e) === "23514") throw invalidInput("Ende muss nach dem Beginn liegen");
    throw e;
  }

  /** Alles für die Verwaltung: Gruppen mit Funktionen, Bündeln und Mitgliedern (laufend und beendet), dazu Rechte-Katalog und Vorlagen. */
  @Get()
  async list(@Req() req: any) {
    const a = this.manager(req);
    const groups = await this.db.select({ g: s.groups, teamName: s.teams.name, teamArchivedAt: s.teams.archivedAt, areaName: s.areas.name })
      .from(s.groups).leftJoin(s.teams, eq(s.teams.id, s.groups.teamId)).leftJoin(s.areas, eq(s.areas.id, s.groups.areaId))
      .where(eq(s.groups.clubId, a.clubId)).orderBy(asc(s.groups.sort), asc(s.groups.name));
    const ids = groups.map((x) => x.g.id);
    const [fns, grants, members] = ids.length ? await Promise.all([
      this.db.select().from(s.groupFunctions).where(inArray(s.groupFunctions.groupId, ids)).orderBy(asc(s.groupFunctions.sort), asc(s.groupFunctions.name)),
      this.db.select().from(s.groupGrants).where(inArray(s.groupGrants.groupId, ids)),
      this.db.select({ m: s.groupMembers, name: s.users.name }).from(s.groupMembers).innerJoin(s.users, eq(s.users.id, s.groupMembers.userId))
        .where(inArray(s.groupMembers.groupId, ids)).orderBy(asc(s.users.name)),
    ]) : [[], [], []];
    const now = new Date();
    return {
      groups: groups.map(({ g, teamName, teamArchivedAt, areaName }) => ({
        ...g, partnerId: a.modules.has("partners") ? g.partnerId : null, teamName, areaName, teamArchived: !!teamArchivedAt && teamArchivedAt <= now,
        functions: fns.filter((f) => f.groupId === g.id).map((f) => ({ id: f.id, name: f.name, sort: f.sort })),
        grants: [null, ...fns.filter((f) => f.groupId === g.id).map((f) => f.id)].map((functionId) => ({
          functionId, actions: grants.filter((x) => x.groupId === g.id && x.functionId === functionId).map((x) => x.action),
        })).filter((x) => x.actions.length > 0),
        members: members.filter((x) => x.m.groupId === g.id).map(({ m, name }) => ({
          id: m.id, userId: m.userId, name, functionId: m.functionId, validFrom: m.validFrom, validTo: m.validTo,
          active: m.validFrom <= now && (m.validTo === null || m.validTo > now),
        })),
      })),
      grantable: GRANTABLE_ACTIONS.map((x) => ({ action: x, label: ACTION_LABELS[x] })),
      templates: GROUP_TEMPLATES,
    };
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const input = parse(groupCreateSchema, body);
    const tpl = input.template ? GROUP_TEMPLATES.find((t) => t.id === input.template) : undefined;
    if (input.template && !tpl) throw invalidInput("Unbekannte Vorlage");
    if (tpl && (tpl.scope === "team") !== (input.teamId !== null)) throw invalidInput(tpl.scope === "team" ? "Diese Vorlage braucht ein Team" : "Diese Vorlage gilt für den ganzen Verein");
    if (input.teamId) {
      const [t] = await this.db.select().from(s.teams).where(and(eq(s.teams.id, input.teamId), eq(s.teams.clubId, a.clubId)));
      if (!t) throw invalidInput("Team unbekannt");
    }
    if (input.areaId) {
      const [ar] = await this.db.select().from(s.areas).where(and(eq(s.areas.id, input.areaId), eq(s.areas.clubId, a.clubId)));
      if (!ar) throw invalidInput("Abteilung unbekannt");
      if (ar.archivedAt) throw invalidInput("Die Abteilung ist archiviert");
    }
    await assertPartnerLink(this.db, a, input.partnerId);
    const subject: Record<string, unknown> = { op: "group:create", name: input.name, teamId: input.teamId, areaId: input.areaId, partnerId: input.partnerId ?? null, template: tpl?.id ?? null };
    return writeWithAudit(this.db, a, "group:manage", subject, async (tx) => {
      const [g] = await tx.insert(s.groups).values({
        clubId: a.clubId, teamId: input.teamId, areaId: input.areaId, partnerId: input.partnerId ?? null, name: input.name, description: input.description ?? tpl?.description ?? null, visibility: input.visibility,
        // Reihenfolge in „Gruppen“ und „Wer ist wer“: Vorlagen in ihrer Katalog-Reihenfolge (Vorstand zuerst), eigene Gruppen danach.
        sort: tpl ? GROUP_TEMPLATES.indexOf(tpl) : CUSTOM_GROUP_SORT,
      }).returning().catch((e) => this.duplicate(e));
      subject.groupId = g!.id;
      if (tpl) {
        if (tpl.functions.length) await tx.insert(s.groupFunctions).values(tpl.functions.map((name, i) => ({ groupId: g!.id, name, sort: i })));
        if (tpl.actions.length) await tx.insert(s.groupGrants).values(tpl.actions.map((action) => ({ groupId: g!.id, functionId: null, action })));
      }
      return g!;
    });
  }

  @Patch(":id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const input = parse(groupUpdateSchema, body);
    const g = await this.group(this.db, a, id);
    if (input.visibility === "team" && !g.teamId) throw invalidInput("„Team“ als Sichtbarkeit gibt es nur bei Gruppen eines Teams");
    await assertPartnerLink(this.db, a, input.partnerId);
    return writeWithAudit(this.db, a, "group:manage", { op: "group:update", groupId: id, ...input }, async (tx) => {
      const [row] = await tx.update(s.groups).set(input).where(eq(s.groups.id, id)).returning().catch((e) => this.duplicate(e));
      return row!;
    });
  }

  /** Löscht die Gruppe samt Funktionen, Amtszeiten (auch beendete) und Rechten. Die Oberfläche fragt vorher nach. */
  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: any) {
    const a = this.manager(req);
    const g = await this.group(this.db, a, id);
    await writeWithAudit(this.db, a, "group:manage", { op: "group:delete", groupId: id, name: g.name }, (tx) => tx.delete(s.groups).where(eq(s.groups.id, id)));
  }

  @Post(":id/functions")
  async addFunction(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const input = parse(groupFunctionSchema, body);
    await this.group(this.db, a, id);
    return writeWithAudit(this.db, a, "group:manage", { op: "function:add", groupId: id, name: input.name }, async (tx) => {
      const [f] = await tx.insert(s.groupFunctions).values({ groupId: id, name: input.name, sort: input.sort ?? 0 }).returning().catch((e) => this.duplicate(e));
      return f!;
    });
  }

  @Patch(":id/functions/:fid")
  async updateFunction(@Param("id", uuidPipe()) id: string, @Param("fid", uuidPipe()) fid: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const input = parse(groupFunctionSchema.partial(), body);
    await this.group(this.db, a, id);
    await this.fn(this.db, id, fid);
    return writeWithAudit(this.db, a, "group:manage", { op: "function:update", groupId: id, functionId: fid, ...input }, async (tx) => {
      const [f] = await tx.update(s.groupFunctions).set(input).where(eq(s.groupFunctions.id, fid)).returning().catch((e) => this.duplicate(e));
      return f!;
    });
  }

  /** Löscht die Funktion. Mitglieder bleiben in der Gruppe (ohne Funktion), Rechte der Funktion entfallen. */
  @Delete(":id/functions/:fid")
  @HttpCode(204)
  async removeFunction(@Param("id", uuidPipe()) id: string, @Param("fid", uuidPipe()) fid: string, @Req() req: any) {
    const a = this.manager(req);
    await this.group(this.db, a, id);
    const f = await this.fn(this.db, id, fid);
    await writeWithAudit(this.db, a, "group:manage", { op: "function:delete", groupId: id, functionId: fid, name: f.name }, async (tx) => {
      // Ohne Funktion könnten zwei laufende Amtszeiten derselben Person kollidieren (Ausschlusszwang): dann lieber klar ablehnen.
      await tx.delete(s.groupFunctions).where(eq(s.groupFunctions.id, fid)).catch((e) => {
        if (pgCode(e) === "23P01") throw new ConflictException("Die Person hat in dieser Gruppe schon eine Amtszeit ohne Funktion. Erst eine davon beenden.");
        throw e;
      });
    });
  }

  /** Ersetzt das ganze Rechtebündel der Gruppe (je Eintrag die Gruppe selbst oder eine Funktion). */
  @Put(":id/grants")
  async setGrants(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const { grants } = parse(groupGrantsSchema, body);
    await this.group(this.db, a, id);
    for (const g of grants) if (g.functionId) await this.fn(this.db, id, g.functionId);
    const rows = [...new Map(grants.flatMap((g) => g.actions.map((action) => [`${g.functionId}|${action}`, { groupId: id, functionId: g.functionId, action }]))).values()];
    return writeWithAudit(this.db, a, "group:manage", { op: "grants:set", groupId: id, grants }, (tx) => withGrantNotice(tx, a.clubId, async () => {
      await tx.delete(s.groupGrants).where(eq(s.groupGrants.groupId, id));
      if (rows.length) await tx.insert(s.groupGrants).values(rows);
      return { grants };
    }));
  }

  /** Person in die Gruppe aufnehmen (Amtszeit ab heute oder ab Datum). Nur Personen, die schon zum Verein gehören; neue Personen über die Einladung. */
  @Post(":id/members")
  async addMember(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const input = parse(groupMemberSchema, body);
    await this.group(this.db, a, id);
    if (input.functionId) await this.fn(this.db, id, input.functionId);
    // Mandantentrennung: kein fremdes Konto per ID in den Verein holen.
    if (!(await personInClub(this.db, input.userId, a.clubId))) throw invalidInput("Person gehört nicht zum Verein. Neue Personen bitte einladen.");
    const validFrom = input.validFrom ? day(input.validFrom) : new Date();
    return writeWithAudit(this.db, a, "group:manage", { op: "member:add", groupId: id, userId: input.userId, functionId: input.functionId }, (tx) => withGrantNotice(tx, a.clubId, async () => {
      const [m] = await tx.insert(s.groupMembers).values({ groupId: id, userId: input.userId, functionId: input.functionId, validFrom }).returning()
        .catch((e) => this.duplicate(e));
      return m!;
    }));
  }

  /** Amtszeit beenden (Historie bleibt). Ohne Datum: jetzt. */
  @Post(":id/members/:mid/end")
  async endMember(@Param("id", uuidPipe()) id: string, @Param("mid", uuidPipe()) mid: string, @Body() body: unknown, @Req() req: any) {
    const a = this.manager(req);
    const input = parse(groupMemberEndSchema, body ?? {});
    await this.group(this.db, a, id);
    const validTo = input.validTo ? day(input.validTo) : new Date();
    const subject: Record<string, unknown> = { op: "member:end", groupId: id, memberId: mid };
    return writeWithAudit(this.db, a, "group:manage", subject, async (tx) => {
      // Zeile sperren: Prüfung und Änderung sehen denselben Stand (kein gleichzeitiges Ändern dazwischen).
      const [cur] = await tx.select({ validFrom: s.groupMembers.validFrom }).from(s.groupMembers)
        .where(and(eq(s.groupMembers.id, mid), eq(s.groupMembers.groupId, id))).for("update");
      if (!cur) throw new NotFoundException();
      if (cur.validFrom >= validTo) {
        // Noch nicht begonnen: es gibt keine Amtszeit zu beenden. Dafür ist „Löschen“ da.
        if (cur.validFrom > new Date()) throw new ConflictException("Diese Amtszeit hat noch nicht begonnen. Den Eintrag bitte löschen statt beenden.");
        // Läuft schon, aber das gewählte Ende liegt vor dem Beginn.
        throw invalidInput("Das Ende muss nach dem Beginn der Amtszeit liegen.");
      }
      const [m] = await tx.update(s.groupMembers).set({ validTo })
        .where(and(eq(s.groupMembers.id, mid), eq(s.groupMembers.groupId, id), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, validTo))))
        .returning().catch((e) => this.duplicate(e));
      if (!m) throw new NotFoundException();
      subject.userId = m.userId;
      return m;
    });
  }

  /** Eintrag ganz entfernen (z. B. versehentlich angelegt). Für das normale Ende einer Amtszeit gibt es „beenden“. */
  @Delete(":id/members/:mid")
  @HttpCode(204)
  async removeMember(@Param("id", uuidPipe()) id: string, @Param("mid", uuidPipe()) mid: string, @Req() req: any) {
    const a = this.manager(req);
    await this.group(this.db, a, id);
    const subject: Record<string, unknown> = { op: "member:delete", groupId: id, memberId: mid };
    await writeWithAudit(this.db, a, "group:manage", subject, async (tx) => {
      const [gone] = await tx.delete(s.groupMembers).where(and(eq(s.groupMembers.id, mid), eq(s.groupMembers.groupId, id))).returning();
      if (!gone) throw new NotFoundException();
      subject.userId = gone.userId;
    });
  }
}
