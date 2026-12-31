import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { and, count, eq, isNull } from "drizzle-orm";
import { can, CAREER_MAX_ENTRIES, careerEntrySchema, careerImportSchema, schedulePlayerIds, type Action, type ActorContext, type CareerImportResult } from "@openhockey/shared";
import { playerTeamIdsAt, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { AuthGuard } from "./auth.guard";
import { careerEntriesOf, careerOf, careerSectionsOf, clubStations, importCareer, sectionView } from "./career";
import { careerHolders, queueCareerReminder, validReminder } from "./career-reminder";
import { clubTimezone } from "./event-access";
import { formerReviewMonths, formerSince, reviewDueOn } from "./former";
import { parse, requireActor, uuidPipe } from "./http";
import { sendFile } from "./privacy.controller";
import { actsForPlayer } from "./sensitive-log";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];

/** Trägt das Ergebnis der Vorschau aus der zurückgerollten Transaktion. */
class Preview extends Error {
  constructor(readonly result: CareerImportResult) { super("Vorschau"); }
}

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
    // Werte früherer Vereine sehen nur die Familie und der Trainerstab eines aktuellen Teams, und nur wenn der Bereich eingeschaltet ist.
    const family = actsForPlayer(a, id, now) || schedulePlayerIds(a, now).has(id);
    const staff = (action: Action) => teamIds.some((teamId) => can(a, action, { type: "team", clubId: a.clubId, teamId }, now));
    const values = { stats: a.modules.has("games") && (family || staff("stats:view")), tests: a.modules.has("tests") && (family || staff("test:view")) };
    return { p, canEdit: may("career:edit"), canExport: may("privacy:export"), values };
  }

  @Get()
  async view(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = requireActor(req);
    const now = new Date();
    const { canEdit, canExport, values } = await this.player(a, id, now);
    const stations = await clubStations(this.db, id, now, await clubTimezone(this.db, a.clubId));
    const sections = (await careerSectionsOf(this.db, id)).map((x) => sectionView(x, values));
    return { canEdit, canExport, stations, entries: await careerEntriesOf(this.db, id), sections };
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

  /** Karrieredatei einlesen. `apply: false` ist die Vorschau: derselbe Weg, danach zurückgerollt. */
  @Post("import")
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 15 * 60_000 } })
  async import(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    const now = new Date();
    const { p, canEdit } = await this.player(a, id, now);
    if (!canEdit) throw new ForbiddenException();
    const v = parse(careerImportSchema, body);
    const by = { userId: a.userId, manages: can(a, "player:manage", { type: "club", clubId: a.clubId }, now), family: actsForPlayer(a, id, now), confirmed: v.confirmed, apply: v.apply };
    if (!v.apply) {
      try {
        return await this.db.transaction(async (tx): Promise<CareerImportResult> => { throw new Preview(await importCareer(tx, p, v.file, by, now)); });
      } catch (e) {
        if (e instanceof Preview) return e.result;
        throw e;
      }
    }
    return writeWithAudit(this.db, a, "career:edit", { op: "import", playerId: id, confirmed: v.confirmed }, (tx) => importCareer(tx, p, v.file, by, now));
  }

  @Delete("sections/:sectionId")
  async removeSection(@Param("id", uuidPipe()) id: string, @Param("sectionId", uuidPipe()) careerSectionId: string, @Req() req: Request) {
    const a = requireActor(req);
    const { canEdit } = await this.player(a, id, new Date());
    if (!canEdit) throw new ForbiddenException();
    return writeWithAudit(this.db, a, "career:edit", { op: "section:remove", playerId: id, careerSectionId }, async (tx) => {
      const rows = await tx.delete(s.careerSections).where(and(eq(s.careerSections.id, careerSectionId), eq(s.careerSections.playerId, id))).returning({ id: s.careerSections.id });
      if (rows.length === 0) throw new NotFoundException();
      return { ok: true };
    });
  }

  /** Teil C: Familie eines Ehemaligen an die Karrieredatei erinnern (wer anonymisieren darf). Höchstens eine Mail am Tag, auch bei zwei Klicks zugleich. */
  @Post("remind")
  async remind(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = requireActor(req);
    const now = new Date();
    if (!can(a, "privacy:erase", { type: "player", clubId: a.clubId, playerId: id, teamIds: [] }, now)) throw new ForbiddenException();
    const tz = await clubTimezone(this.db, a.clubId);
    return writeWithAudit(this.db, a, "career:edit", { op: "remind", playerId: id }, async (tx) => {
      const [p] = await tx.select().from(s.players).where(and(eq(s.players.id, id), eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt))).for("update");
      if (!p) throw new NotFoundException();
      const since = (await formerSince(tx, [id], now, tz)).get(id);
      if (!since) throw new ConflictException("Nur die Familie von Ehemaligen ohne laufendes oder künftiges Team wird erinnert");
      const last = validReminder(p.careerRemindedAt, since, tz);
      if (last && now.getTime() - last.getTime() < 24 * 3600_000) throw new ConflictException("In den letzten 24 Stunden ging schon eine Erinnerung raus");
      const users = (await careerHolders(tx, a.clubId, [id], now)).get(id) ?? [];
      if (users.length === 0) throw new ConflictException("Niemand kann die Karrieredatei selbst laden. Bitte herunterladen und übergeben.");
      await queueCareerReminder(tx, a.clubId, id, users, reviewDueOn(since, await formerReviewMonths(tx, a.clubId)), now);
      return { sent: users.length };
    });
  }
}
