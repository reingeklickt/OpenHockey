import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { and, count, eq, isNull } from "drizzle-orm";
import { can, CAREER_MAX_ENTRIES, careerEntrySchema, type Action, type ActorContext } from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { careerEntriesOf, careerOf, clubStations } from "./career";
import { clubTimezone } from "./event-access";
import { parse, requireActor, uuidPipe } from "./http";
import { sendFile } from "./privacy.controller";
import { actsForPlayer } from "./sensitive-log";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];

/** M24: Karriere im Spielerprofil (Stationen und Erfolge) und Karrieredatei zum Mitnehmen (docs/Karrieredatei.md). */
@ApiTags("career")
@Controller("players/:id/career")
@UseGuards(AuthGuard)
export class CareerController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Spieler, wenn die Person das Profil sieht oder für ihn handelt. Unbekannt, fremd und nicht sichtbar sehen gleich aus (404). */
  private async player(a: ActorContext, id: string, now: Date) {
    const [p] = await this.db.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt)));
    if (!p) throw new NotFoundException();
    const may = (action: Action) => can(a, action, { type: "player", clubId: a.clubId, playerId: id, teamIds }, now);
    const teamIds = await playerTeamIdsAt(this.db, id, now);
    if (!may("player:view") && !may("career:edit") && !may("privacy:export")) throw new NotFoundException();
    return { p, canEdit: may("career:edit"), canExport: may("privacy:export") };
  }

  @Get()
  async view(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = requireActor(req);
    const now = new Date();
    const { canEdit, canExport } = await this.player(a, id, now);
    const stations = await clubStations(this.db, id, now, await clubTimezone(this.db, a.clubId));
    return { canEdit, canExport, stations, entries: await careerEntriesOf(this.db, id) };
  }

  @Get("file")
  async file(@Param("id", uuidPipe()) id: string, @Req() req: Request, @Res() res: Response) {
    const a = requireActor(req);
    const now = new Date();
    const { p, canExport } = await this.player(a, id, now);
    if (!canExport) throw new ForbiddenException();
    sendFile(res, `openhockey-karriere-${id.slice(0, 8)}.json`, await writeWithAudit(this.db, a, "privacy:export", { op: "career", playerId: id }, (tx) => careerOf(tx, p, now)));
  }

  @Post("entries")
  async add(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    const now = new Date();
    const { canEdit } = await this.player(a, id, now);
    if (!canEdit) throw new ForbiddenException();
    const v = parse(careerEntrySchema, body);
    const enteredBy = actsForPlayer(a, id, now) ? "family" as const : "club" as const;
    return writeWithAudit(this.db, a, "career:edit", { op: "entry:add", playerId: id, kind: v.kind }, async (tx) => {
      // Sperre am Spieler: Sonst überschreiten zwei gleichzeitige Einträge die Obergrenze, oder ein Eintrag überlebt das Anonymisieren.
      const [still] = await tx.select({ id: s.players.id }).from(s.players).where(and(eq(s.players.id, id), isNull(s.players.anonymizedAt))).for("update");
      if (!still) throw new NotFoundException();
      const [n] = await tx.select({ n: count() }).from(s.careerEntries).where(and(eq(s.careerEntries.playerId, id), eq(s.careerEntries.kind, v.kind)));
      if (n!.n >= CAREER_MAX_ENTRIES) throw new ConflictException(`Höchstens ${CAREER_MAX_ENTRIES} Einträge je Art`);
      const [row] = await tx.insert(s.careerEntries).values({ playerId: id, ...v, enteredBy, createdBy: a.userId }).returning({ id: s.careerEntries.id });
      return row!;
    });
  }

  @Delete("entries/:entryId")
  async remove(@Param("id", uuidPipe()) id: string, @Param("entryId", uuidPipe()) entryId: string, @Req() req: Request) {
    const a = requireActor(req);
    const { canEdit } = await this.player(a, id, new Date());
    if (!canEdit) throw new ForbiddenException();
    // `entryId` im Protokoll: Die Löschliste holt das Löschen nach einer Wiederherstellung nach (erasures-apply.ts).
    return writeWithAudit(this.db, a, "career:edit", { op: "entry:remove", playerId: id, entryId }, async (tx) => {
      const rows = await tx.delete(s.careerEntries).where(and(eq(s.careerEntries.id, entryId), eq(s.careerEntries.playerId, id))).returning({ id: s.careerEntries.id });
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true };
    });
  }
}
