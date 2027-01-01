import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, count, eq, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import {
  ADDRESS_PAGE_SIZE, addressEntrySchema, addressEntryUpdateSchema, addressListSchema, can, entryAreaSchema, entryAreaUpdateSchema, localDate, membershipSchema, membershipUpdateSchema,
  type ActorContext,
} from "@openhockey/shared";
import { hasPurpose, isMinor, schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { addressWhere, deletesOn, eraseMerged, exportsMembers, managesMembers, seesMembers } from "./address-book";
import { addGuardian, assertChild, assertPlayer, assertType, dbError, entryRow, extraFor, insertArea, insertMembership, joinFamily, leaveFamily, mayPlayers, NO_PURPOSE, setLabels } from "./address-write";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { nameMatches } from "./person-list";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
const e = s.addressEntries, v = s.addressEntryPeople;
const ADDRESS_FIELDS = ["street", "postalCode", "city", "country"] as const;

/**
 * M27 Teil A: Adressbuch des Vereins (docs/Mitglieder-Plan.md). Lesen mit `member:view` oder `member:manage`, schreiben nur mit
 * `member:manage`; endgültig löschen nur Admins (`privacy:erase`). Ein Eintrag gibt niemandem Zugang zum Verein. Ins Protokoll kommen nur
 * Kennungen und Feldnamen, nie Werte.
 */
@ApiTags("members")
@Controller("address-entries")
@UseGuards(AuthGuard)
@RequiresModule("members")
export class AddressEntriesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private viewer(req: Request) {
    const a = requireActor(req);
    if (!seesMembers(a)) throw new ForbiddenException();
    return a;
  }

  private manager(req: Request) {
    const a = requireActor(req);
    if (!managesMembers(a)) throw new ForbiddenException();
    return a;
  }

  private mayErase(a: ActorContext) { return can(a, "privacy:erase", { type: "player", clubId: a.clubId, playerId: "", teamIds: [] }, new Date()); }
  private async today(a: ActorContext) { return localDate(new Date(), await clubTimezone(this.db, a.clubId)); }

  // ---------- Lesen ----------

  @Get()
  async list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const a = this.viewer(req);
    const f = parse(addressListSchema, query);
    const today = await this.today(a);
    const where = addressWhere(a.clubId, f, today);
    const [total] = await this.db.select({ n: count() }).from(e).innerJoin(v, eq(v.id, e.id)).where(where);
    const rows = await this.db.select({ id: e.id, kind: e.kind, name: v.name, birthDate: v.birthDate, city: e.city, memberNumber: e.memberNumber, inactiveSince: e.inactiveSince })
      .from(e).innerJoin(v, eq(v.id, e.id)).where(where).orderBy(asc(v.sortName), asc(e.id)).limit(ADDRESS_PAGE_SIZE).offset((f.page - 1) * ADDRESS_PAGE_SIZE);
    const ids = rows.map((r) => r.id);
    const types = ids.length ? await this.db.select({ entryId: s.clubMemberships.entryId, name: s.membershipTypes.name, from: s.clubMemberships.validFrom, to: s.clubMemberships.validTo }).from(s.clubMemberships)
      .innerJoin(s.membershipTypes, eq(s.membershipTypes.id, s.clubMemberships.typeId)).where(inArray(s.clubMemberships.entryId, ids)).orderBy(asc(s.clubMemberships.validFrom)) : [];
    const labels = ids.length ? await this.db.select({ entryId: s.entryLabels.entryId, name: s.addressLabels.name }).from(s.entryLabels)
      .innerJoin(s.addressLabels, eq(s.addressLabels.id, s.entryLabels.labelId)).where(and(inArray(s.entryLabels.entryId, ids), or(isNull(s.entryLabels.until), sql`${s.entryLabels.until} >= ${today}`)))
      .orderBy(asc(s.addressLabels.sort), asc(s.addressLabels.name)) : [];
    return {
      canManage: managesMembers(a), canExport: exportsMembers(a), canAdopt: managesMembers(a) && mayPlayers(a), total: total!.n, page: f.page, pageSize: ADDRESS_PAGE_SIZE, today,
      entries: rows.map(({ birthDate, inactiveSince, ...r }) => {
        const own = types.filter((t) => t.entryId === r.id);
        const now = own.find((t) => t.from <= today && (!t.to || t.to >= today));
        const shown = now ?? own.find((t) => t.from > today) ?? own.at(-1);
        return {
          ...r, membership: shown ? { type: shown.name, from: own[0]!.from, to: own.at(-1)!.to, state: now ? "running" : shown.from > today ? "future" : "ended" } : null,
          labels: labels.filter((l) => l.entryId === r.id).map((l) => l.name), birthDateMissing: r.kind === "person" && !birthDate && !!now, deletesOn: deletesOn(inactiveSince),
        };
      }),
    };
  }

  /** Spieler ohne Adresseintrag, zum Verknüpfen. Nur mit `player:manage`: Der Kader gehört nicht zum Adressbuch. */
  @Get("players")
  async players(@Query("q") q: string | undefined, @Req() req: Request) {
    const a = this.manager(req);
    if (!mayPlayers(a)) throw new ForbiddenException();
    const term = (q ?? "").trim().slice(0, 80);
    return this.db.select({ id: s.players.id, firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate }).from(s.players)
      .where(and(eq(s.players.clubId, a.clubId), isNull(s.players.anonymizedAt), notExists(this.db.select({ x: sql`1` }).from(e).where(eq(e.playerId, s.players.id))),
        term ? nameMatches(sql`${s.players.firstName} || ' ' || ${s.players.lastName}`, term) : undefined))
      .orderBy(asc(s.players.lastName), asc(s.players.firstName)).limit(20);
  }

  @Get(":id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.viewer(req);
    const x = await entryRow(this.db, a, id);
    const today = await this.today(a);
    const [p] = await this.db.select({ name: v.name, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate, minor: sql<boolean | null>`${isMinor(v.birthDate, today)}`, purpose: sql<boolean>`${hasPurpose(v.id, today)}` }).from(v).where(eq(v.id, id));
    const related = (link: typeof s.entryGuardians.childEntryId | typeof s.entryGuardians.guardianEntryId, self: typeof link) =>
      this.db.select({ id: v.id, name: v.name }).from(s.entryGuardians).innerJoin(v, eq(v.id, link)).where(eq(self, id)).orderBy(asc(v.sortName));
    const [memberships, areas, labels, guardians, guardianOf, family] = await Promise.all([
      this.db.select({ id: s.clubMemberships.id, typeId: s.clubMemberships.typeId, type: s.membershipTypes.name, validFrom: s.clubMemberships.validFrom, validTo: s.clubMemberships.validTo }).from(s.clubMemberships)
        .innerJoin(s.membershipTypes, eq(s.membershipTypes.id, s.clubMemberships.typeId)).where(eq(s.clubMemberships.entryId, id)).orderBy(sql`${s.clubMemberships.validFrom} desc`),
      this.db.select({ id: s.membershipAreas.id, areaId: s.membershipAreas.areaId, area: s.areas.name, validFrom: s.membershipAreas.validFrom, validTo: s.membershipAreas.validTo }).from(s.membershipAreas)
        .innerJoin(s.areas, eq(s.areas.id, s.membershipAreas.areaId)).where(eq(s.membershipAreas.entryId, id)).orderBy(sql`${s.membershipAreas.validFrom} desc`, asc(s.areas.name)),
      this.db.select({ labelId: s.entryLabels.labelId, name: s.addressLabels.name, until: s.entryLabels.until }).from(s.entryLabels)
        .innerJoin(s.addressLabels, eq(s.addressLabels.id, s.entryLabels.labelId)).where(eq(s.entryLabels.entryId, id)).orderBy(asc(s.addressLabels.sort), asc(s.addressLabels.name)),
      related(s.entryGuardians.guardianEntryId, s.entryGuardians.childEntryId),
      related(s.entryGuardians.childEntryId, s.entryGuardians.guardianEntryId),
      x.familyId ? this.db.select({ id: v.id, name: v.name, family: s.families.name }).from(e).innerJoin(v, eq(v.id, e.id)).innerJoin(s.families, eq(s.families.id, e.familyId))
        .where(eq(e.familyId, x.familyId)).orderBy(asc(v.birthDate), asc(v.sortName)) : [],
    ]);
    const manage = managesMembers(a), players = mayPlayers(a);
    return {
      id: x.id, kind: x.kind, name: p!.name, firstName: p!.firstName, lastName: p!.lastName, orgName: x.orgName, birthDate: p!.birthDate, minor: p!.minor === true, gender: x.gender,
      street: x.street, postalCode: x.postalCode, city: x.city, country: x.country, email: x.email, phone: x.phone, memberNumber: x.memberNumber, hideAddress: x.hideAddress, extra: x.extra,
      playerLinked: x.playerId !== null, memberships, areas, labels, guardians, guardianOf,
      family: family.length ? { name: family[0]!.family, members: family.filter((m) => m.id !== id).map(({ id: mid, name }) => ({ id: mid, name })) } : null,
      hasPurpose: p!.purpose, inactiveSince: x.inactiveSince, deletesOn: p!.purpose ? null : deletesOn(x.inactiveSince), updatedAt: x.updatedAt, today,
      canManage: manage, canErase: this.mayErase(a), canEditPerson: manage && (!x.playerId || players), canLinkPlayer: manage && players && x.kind === "person",
    };
  }

  // ---------- Schreiben ----------

  @Post()
  async create(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(addressEntrySchema, body);
    const today = await this.today(a);
    const subject: Record<string, unknown> = { op: "entry:create", kind: input.kind };
    return writeWithAudit(this.db, a, "member:manage", subject, async (tx) => {
      const { kind, labels, extra, country, ...rest } = input;
      const person = "firstName" in rest ? { firstName: rest.firstName, lastName: rest.lastName, birthDate: rest.birthDate ?? null } : {};
      const playerId = "playerId" in rest ? rest.playerId : null;
      if (playerId) await assertPlayer(tx, a, playerId);
      const values = await extraFor(tx, a, extra ?? {});
      const [row] = await tx.insert(e).values({
        clubId: a.clubId, kind, ...person, playerId, gender: "gender" in rest ? rest.gender ?? null : null, orgName: "orgName" in rest ? rest.orgName : null,
        street: rest.street, postalCode: rest.postalCode, city: rest.city, country: country ?? "DE", email: rest.email, phone: rest.phone, memberNumber: rest.memberNumber, hideAddress: rest.hideAddress,
        extra: values.set,
      }).returning({ id: e.id }).catch((err) => dbError(err));
      const id = row!.id;
      if (labels) await setLabels(tx, a, id, labels);
      if ("membership" in rest && rest.membership) await insertMembership(tx, a, id, rest.membership);
      if ("areaIds" in rest && rest.areaIds?.length) {
        if (!rest.membership) throw invalidInput("Abteilungen gehören zu einer Mitgliedschaft");
        for (const areaId of new Set(rest.areaIds)) await insertArea(tx, a, id, { areaId, validFrom: rest.membership.validFrom, validTo: rest.membership.validTo });
      }
      if ("familyWith" in rest && rest.familyWith) await joinFamily(tx, a, id, rest.familyWith);
      if ("guardianOf" in rest && rest.guardianOf) await addGuardian(tx, a, rest.guardianOf, id, today);
      const [p] = await tx.select({ ok: sql<boolean>`${hasPurpose(e.id, today)}` }).from(e).where(eq(e.id, id));
      if (!p!.ok) throw invalidInput(NO_PURPOSE);
      subject.addressEntryId = id;
      return { id };
    });
  }

  @Patch(":id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(addressEntryUpdateSchema, body);
    const today = await this.today(a);
    return writeWithAudit(this.db, a, "member:manage", { op: "entry:update", addressEntryId: id, fields: Object.keys(input) }, async (tx) => {
      const x = await entryRow(tx, a, id, true);
      const { firstName, lastName, birthDate, playerId, labels, familyWith, familyName, guardianIds, addressAlsoFor, extra, orgName, ...plain } = input;
      const person = Object.fromEntries(Object.entries({ firstName, lastName, birthDate }).filter(([, val]) => val !== undefined)) as { firstName?: string; lastName?: string; birthDate?: string | null };
      const named = Object.keys(person).length > 0;
      if (x.kind === "organization" && (named || playerId || plain.gender || guardianIds?.length || familyWith)) throw invalidInput("Diese Angabe gibt es nur bei Personen");
      if (x.kind === "person" && orgName !== undefined) throw invalidInput("Diese Angabe gibt es nur bei Organisationen");
      const set: Partial<typeof e.$inferInsert> = { ...plain, ...(orgName !== undefined ? { orgName } : {}), updatedAt: new Date(), updatedBySelf: false };
      if (playerId !== undefined) {
        if (named) throw invalidInput("Bitte erst verknüpfen und danach den Namen ändern");
        if (!mayPlayers(a)) throw new ForbiddenException();
        if (playerId) { await assertPlayer(tx, a, playerId); Object.assign(set, { playerId, firstName: null, lastName: null, birthDate: null }); }
        else if (x.playerId) {
          const [p] = await tx.select({ firstName: s.players.firstName, lastName: s.players.lastName, birthDate: s.players.birthDate }).from(s.players).where(eq(s.players.id, x.playerId));
          Object.assign(set, { playerId: null, ...p });
        }
      } else if (named && x.playerId) {
        // F1: Der Spieler ist die Quelle. Ohne `player:manage` ließen sich hier Altersklassen und Einwilligungsgrenzen verschieben.
        if (!mayPlayers(a)) throw new ForbiddenException();
        const { birthDate: born, ...names } = person;
        if (born === null) throw invalidInput("Ein Spieler braucht ein Geburtsdatum");
        await tx.update(s.players).set({ ...names, ...(born ? { birthDate: born } : {}) }).where(eq(s.players.id, x.playerId)).catch((err) => dbError(err));
        await tx.insert(s.auditLog).values({ clubId: a.clubId, actorId: a.userId, action: "player:manage", subject: { op: "update", playerId: x.playerId, fields: Object.keys(person) } });
      } else Object.assign(set, person);
      if (extra) {
        const values = await extraFor(tx, a, extra);
        set.extra = sql`(${e.extra} || ${JSON.stringify(values.set)}::jsonb) - ${sql.param(values.remove)}::text[]` as never;
      }
      await tx.update(e).set(set).where(eq(e.id, id)).catch((err) => dbError(err));
      if (labels) await setLabels(tx, a, id, labels);
      if (familyWith !== undefined) { if (familyWith) await joinFamily(tx, a, id, familyWith); else await leaveFamily(tx, id, x.familyId); }
      if (familyName !== undefined) {
        const [now] = await tx.select({ familyId: e.familyId }).from(e).where(eq(e.id, id));
        if (!now!.familyId) throw invalidInput("Der Eintrag gehört zu keiner Familie");
        await tx.update(s.families).set({ name: familyName }).where(eq(s.families.id, now!.familyId));
      }
      if (guardianIds) {
        await tx.delete(s.entryGuardians).where(eq(s.entryGuardians.childEntryId, id));
        for (const g of new Set(guardianIds)) await addGuardian(tx, a, id, g, today);
      } else if (birthDate !== undefined || playerId !== undefined) await assertChild(tx, id, today);
      if (addressAlsoFor?.length) {
        const [now] = await tx.select().from(e).where(eq(e.id, id));
        const ids = [...new Set(addressAlsoFor)].filter((m) => m !== id);
        const done = now!.familyId ? await tx.update(e).set({ ...Object.fromEntries(ADDRESS_FIELDS.map((k) => [k, now![k]])), updatedAt: new Date(), updatedBySelf: false })
          .where(and(inArray(e.id, ids), eq(e.clubId, a.clubId), eq(e.familyId, now!.familyId))).returning({ id: e.id }) : [];
        if (done.length !== ids.length) throw invalidInput("Die Anschrift lässt sich nur für dieselbe Familie übernehmen");
        // Je Person ein eigener Eintrag: So steht die Änderung auch in ihrer Auskunft.
        for (const m of done) await tx.insert(s.auditLog).values({ clubId: a.clubId, actorId: a.userId, action: "member:manage", subject: { op: "entry:update", addressEntryId: m.id, fields: [...ADDRESS_FIELDS] } });
      }
      return { ok: true };
    });
  }

  /** Endgültig löschen (Art. 17 DSGVO), nur Admins. Ein verknüpfter Spieler bleibt im Kader. Der Nachweis wirkt auch nach einer Wiederherstellung. */
  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.viewer(req);
    if (!this.mayErase(a)) throw new ForbiddenException();
    await writeWithAudit(this.db, a, "privacy:erase", { op: "address", addressEntryId: id }, async (tx) => {
      const x = await entryRow(tx, a, id, true);
      await leaveFamily(tx, id, x.familyId);
      await eraseMerged(tx, a.clubId, a.userId, id);
      await tx.delete(e).where(eq(e.id, id));
    });
  }

  // ---------- Zeiträume ----------

  @Post(":id/memberships")
  async addMembership(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(membershipSchema, body);
    return writeWithAudit(this.db, a, "member:manage", { op: "membership:add", addressEntryId: id }, async (tx) => {
      const x = await entryRow(tx, a, id, true);
      if (x.kind !== "person") throw invalidInput("Diese Angabe gibt es nur bei Personen");
      return insertMembership(tx, a, id, input);
    });
  }

  /** Zeitraum ändern, z. B. Austritt eintragen. Endet damit die letzte Mitgliedschaft, enden auch laufende Abteilungen an diesem Tag. */
  @Patch(":id/memberships/:mid")
  async updateMembership(@Param("id", uuidPipe()) id: string, @Param("mid", uuidPipe()) mid: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(membershipUpdateSchema, body);
    return writeWithAudit(this.db, a, "member:manage", { op: "membership:update", addressEntryId: id, fields: Object.keys(input) }, async (tx) => {
      await entryRow(tx, a, id, true);
      if (input.typeId) await assertType(tx, a, input.typeId, mid);
      const m = s.clubMemberships;
      const [row] = await tx.update(m).set(input).where(and(eq(m.id, mid), eq(m.entryId, id))).returning().catch((err) => dbError(err));
      if (!row) throw new NotFoundException();
      if (input.validTo) {
        const [later] = await tx.select({ id: m.id }).from(m).where(and(eq(m.entryId, id), ne(m.id, mid), or(isNull(m.validTo), sql`${m.validTo} > ${input.validTo}`))).limit(1);
        const x = s.membershipAreas;
        if (!later) {
          await tx.delete(x).where(and(eq(x.entryId, id), sql`${x.validFrom} > ${input.validTo}`));
          await tx.update(x).set({ validTo: input.validTo }).where(and(eq(x.entryId, id), or(isNull(x.validTo), sql`${x.validTo} > ${input.validTo}`)));
        }
      }
      return { ok: true };
    });
  }

  /** Nur für falsch angelegte Zeiträume; einen Austritt trägt man als Ende ein. */
  @Delete(":id/memberships/:mid")
  @HttpCode(204)
  async removeMembership(@Param("id", uuidPipe()) id: string, @Param("mid", uuidPipe()) mid: string, @Req() req: Request) {
    const a = this.manager(req);
    await writeWithAudit(this.db, a, "member:manage", { op: "membership:delete", addressEntryId: id }, async (tx) => {
      await entryRow(tx, a, id, true);
      const done = await tx.delete(s.clubMemberships).where(and(eq(s.clubMemberships.id, mid), eq(s.clubMemberships.entryId, id))).returning({ id: s.clubMemberships.id });
      if (!done.length) throw new NotFoundException();
    });
  }

  @Post(":id/areas")
  async addArea(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(entryAreaSchema, body);
    return writeWithAudit(this.db, a, "member:manage", { op: "area:add", addressEntryId: id }, async (tx) => {
      const x = await entryRow(tx, a, id, true);
      if (x.kind !== "person") throw invalidInput("Diese Angabe gibt es nur bei Personen");
      return insertArea(tx, a, id, input);
    });
  }

  @Patch(":id/areas/:aid")
  async updateArea(@Param("id", uuidPipe()) id: string, @Param("aid", uuidPipe()) aid: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(entryAreaUpdateSchema, body);
    return writeWithAudit(this.db, a, "member:manage", { op: "area:update", addressEntryId: id, fields: Object.keys(input) }, async (tx) => {
      await entryRow(tx, a, id, true);
      const [row] = await tx.update(s.membershipAreas).set(input).where(and(eq(s.membershipAreas.id, aid), eq(s.membershipAreas.entryId, id))).returning({ id: s.membershipAreas.id }).catch((err) => dbError(err));
      if (!row) throw new NotFoundException();
      return { ok: true };
    });
  }

  @Delete(":id/areas/:aid")
  @HttpCode(204)
  async removeArea(@Param("id", uuidPipe()) id: string, @Param("aid", uuidPipe()) aid: string, @Req() req: Request) {
    const a = this.manager(req);
    await writeWithAudit(this.db, a, "member:manage", { op: "area:delete", addressEntryId: id }, async (tx) => {
      await entryRow(tx, a, id, true);
      const done = await tx.delete(s.membershipAreas).where(and(eq(s.membershipAreas.id, aid), eq(s.membershipAreas.entryId, id))).returning({ id: s.membershipAreas.id });
      if (!done.length) throw new NotFoundException();
    });
  }
}
