import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { can, entryFieldSchema, entryFieldUpdateSchema, MAX_ENTRY_FIELDS, memberSettingsSchema, namedItemSchema, namedItemUpdateSchema, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { seesMembers } from "./address-book";
import { AuthGuard } from "./auth.guard";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
const isAdmin = (a: ActorContext) => can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());
const byOrder = <T extends { sort: number; name: string; archivedAt: Date | null }>(rows: T[]) => rows.map(({ archivedAt, ...r }) => ({ ...r, archived: archivedAt !== null }));

/** M27: Mitgliedsarten, Kennzeichen, eigene Felder und die nächste Mitgliedsnummer. Lesen mit Adressbuch-Recht, ändern nur Admins (`club:settings`). */
@ApiTags("members")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("members")
export class MemberSettingsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private admin(req: Request) {
    const a = requireActor(req);
    if (!isAdmin(a)) throw new ForbiddenException();
    return a;
  }

  private taken(e: unknown): never {
    if (pgCode(e) === "23505") throw new ConflictException("Diesen Namen gibt es schon");
    throw e;
  }

  /** Alles, was Formulare und Filter brauchen, in einem Abruf. */
  @Get("member-settings")
  async settings(@Req() req: Request) {
    const a = requireActor(req);
    if (!seesMembers(a)) throw new ForbiddenException();
    const [[set], types, labels, fields, areas] = await Promise.all([
      this.db.select({ nextNumber: s.memberSettings.nextNumber }).from(s.memberSettings).where(eq(s.memberSettings.clubId, a.clubId)),
      this.db.select({ id: s.membershipTypes.id, name: s.membershipTypes.name, sort: s.membershipTypes.sort, archivedAt: s.membershipTypes.archivedAt }).from(s.membershipTypes)
        .where(eq(s.membershipTypes.clubId, a.clubId)).orderBy(asc(s.membershipTypes.sort), asc(s.membershipTypes.name)),
      this.db.select({ id: s.addressLabels.id, name: s.addressLabels.name, sort: s.addressLabels.sort, archivedAt: s.addressLabels.archivedAt }).from(s.addressLabels)
        .where(eq(s.addressLabels.clubId, a.clubId)).orderBy(asc(s.addressLabels.sort), asc(s.addressLabels.name)),
      this.db.select().from(s.entryFields).where(eq(s.entryFields.clubId, a.clubId)).orderBy(asc(s.entryFields.sort), asc(s.entryFields.name)),
      this.db.select({ id: s.areas.id, name: s.areas.name, sort: s.areas.sort, archivedAt: s.areas.archivedAt }).from(s.areas).where(eq(s.areas.clubId, a.clubId)).orderBy(asc(s.areas.sort), asc(s.areas.name)),
    ]);
    return { canEdit: isAdmin(a), nextNumber: set?.nextNumber ?? 1, types: byOrder(types), labels: byOrder(labels), fields: byOrder(fields).map(({ clubId: _, ...f }) => f), areas: byOrder(areas) };
  }

  @Put("member-settings")
  async setSettings(@Body() body: unknown, @Req() req: Request) {
    const a = this.admin(req);
    const { nextNumber } = parse(memberSettingsSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "member-settings" }, async (tx) => {
      await tx.insert(s.memberSettings).values({ clubId: a.clubId, nextNumber }).onConflictDoUpdate({ target: s.memberSettings.clubId, set: { nextNumber } });
      return { ok: true };
    });
  }

  // ---------- Mitgliedsarten und Kennzeichen: gleiche Form, archivieren statt löschen ----------

  private async addItem(a: ActorContext, table: typeof s.membershipTypes | typeof s.addressLabels, op: string, body: unknown) {
    const { name } = parse(namedItemSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op, name }, async (tx) =>
      (await tx.insert(table).values({ clubId: a.clubId, name, sort: sql`(select coalesce(max(x.sort), 0) + 10 from ${table} x where x.club_id = ${a.clubId})` }).returning({ id: table.id }).catch((e) => this.taken(e)))[0]!);
  }

  private async updateItem(a: ActorContext, table: typeof s.membershipTypes | typeof s.addressLabels, op: string, id: string, body: unknown) {
    const { archived, ...set } = parse(namedItemUpdateSchema, body);
    const subject: Record<string, unknown> = { op, id };
    return writeWithAudit(this.db, a, "club:settings", subject, async (tx) => {
      const done = await tx.update(table).set({ ...set, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) })
        .where(and(eq(table.id, id), eq(table.clubId, a.clubId))).returning({ name: table.name }).catch((e) => this.taken(e));
      if (!done.length) throw new NotFoundException();
      subject.name = done[0]!.name;
      return { ok: true };
    });
  }

  @Post("membership-types")
  addType(@Body() body: unknown, @Req() req: Request) { return this.addItem(this.admin(req), s.membershipTypes, "member-settings", body); }

  @Patch("membership-types/:id")
  updateType(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) { return this.updateItem(this.admin(req), s.membershipTypes, "member-settings", id, body); }

  @Post("address-labels")
  addLabel(@Body() body: unknown, @Req() req: Request) { return this.addItem(this.admin(req), s.addressLabels, "member-settings", body); }

  @Patch("address-labels/:id")
  updateLabel(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) { return this.updateItem(this.admin(req), s.addressLabels, "member-settings", id, body); }

  // ---------- Eigene Felder ----------

  @Post("entry-fields")
  async addField(@Body() body: unknown, @Req() req: Request) {
    const a = this.admin(req);
    const input = parse(entryFieldSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "member-field:add", name: input.name }, async (tx) => {
      // Sperre auf den Verein, damit zwei gleichzeitige Klicks nicht über die Grenze kommen.
      await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, a.clubId)).for("update");
      const [n] = await tx.select({ n: count(), last: sql<number>`coalesce(max(${s.entryFields.sort}), 0)::int` }).from(s.entryFields).where(eq(s.entryFields.clubId, a.clubId));
      if (n!.n >= MAX_ENTRY_FIELDS) throw invalidInput(`Höchstens ${MAX_ENTRY_FIELDS} eigene Felder`);
      return (await tx.insert(s.entryFields).values({ clubId: a.clubId, ...input, sort: n!.last + 10 }).returning({ id: s.entryFields.id }).catch((e) => this.taken(e)))[0]!;
    });
  }

  @Patch("entry-fields/:id")
  async updateField(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.admin(req);
    const { archived, ...set } = parse(entryFieldUpdateSchema, body);
    const subject: Record<string, unknown> = { op: "member-field:update", id, fields: Object.keys(set) };
    return writeWithAudit(this.db, a, "club:settings", subject, async (tx) => {
      const [f] = await tx.select().from(s.entryFields).where(and(eq(s.entryFields.id, id), eq(s.entryFields.clubId, a.clubId))).for("update");
      if (!f) throw new NotFoundException();
      subject.name = set.name ?? f.name;
      if (set.options && (f.type === "choice") !== (set.options.length > 0)) throw invalidInput("Eine Auswahl braucht mindestens einen Eintrag, andere Felder keinen");
      await tx.update(s.entryFields).set({ ...set, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) }).where(eq(s.entryFields.id, id)).catch((e) => this.taken(e));
      return { ok: true };
    });
  }

  /** Löscht das Feld mit allen Werten. Archivieren behält sie. */
  @Delete("entry-fields/:id")
  @HttpCode(204)
  async removeField(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.admin(req);
    const subject: Record<string, unknown> = { op: "member-field:delete", id };
    await writeWithAudit(this.db, a, "club:settings", subject, async (tx) => {
      const done = await tx.delete(s.entryFields).where(and(eq(s.entryFields.id, id), eq(s.entryFields.clubId, a.clubId))).returning({ name: s.entryFields.name });
      if (!done.length) throw new NotFoundException();
      subject.name = done[0]!.name;
      await tx.update(s.addressEntries).set({ extra: sql`${s.addressEntries.extra} - ${id}::text` }).where(and(eq(s.addressEntries.clubId, a.clubId), sql`${s.addressEntries.extra} ? ${id}`));
    });
  }
}
