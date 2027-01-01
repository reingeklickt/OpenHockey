import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { createHash } from "node:crypto";
import { and, asc, count, eq, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import {
  ADDRESS_EXPORT_HEADERS, ADDRESS_GENDER_LABELS, addressExportSchema, adoptSchema, bulkSchema, entryListSchema, exportFieldId, findDuplicates, localDate, MAX_ENTRY_LISTS, mergeSchema,
  type ActorContext, type AddressExportField,
} from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db } from "@openhockey/db";
import { addressWhere, exportsMembers, managesMembers, seesMembers } from "./address-book";
import { applyBulk, planBulk } from "./address-bulk";
import { mergeEntries } from "./address-merge";
import { assertPlayer, dbError, insertMembership, mayPlayers } from "./address-write";
import { AuthGuard } from "./auth.guard";
import { csvCell } from "./csv-import";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { requestLocale } from "./i18n-filter";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0] & Parameters<typeof requestLocale>[0];
const e = s.addressEntries, v = s.addressEntryPeople, lists = s.entryLists;
/** So viele Paare zeigt die Seite auf einmal; nach dem Zusammenführen rücken weitere nach. */
const PAIRS = 50;

/**
 * M27 Teil B: Werkzeuge für viele Einträge. Herunterladen mit `member:export`, alles Schreibende mit `member:manage`. Steht im Modul vor
 * `AddressEntriesController`, damit `address-entries/duplicates` nicht als Kennung gelesen wird.
 */
@ApiTags("members")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("members")
export class AddressListsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private actor(req: Request, may: (a: ActorContext) => boolean) {
    const a = requireActor(req);
    if (!may(a)) throw new ForbiddenException();
    return a;
  }
  private async today(a: ActorContext) { return localDate(new Date(), await clubTimezone(this.db, a.clubId)); }

  // ---------- Herunterladen ----------

  @Post("address-entries/export")
  @HttpCode(200)
  async export(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, exportsMembers);
    const { filter, fields } = parse(addressExportSchema, body);
    const today = await this.today(a), lang = requestLocale(req) === "en" ? "en" : "de";
    const ownIds = fields.map(exportFieldId).filter((x) => x !== null);
    const own = ownIds.length ? await this.db.select({ id: s.entryFields.id, name: s.entryFields.name }).from(s.entryFields).where(and(eq(s.entryFields.clubId, a.clubId), inArray(s.entryFields.id, ownIds))) : [];
    if (own.length !== ownIds.length) throw new NotFoundException();
    const rows = await this.exportRows(a, filter, today, lang);
    const title = (k: string) => own.find((f) => f.id === exportFieldId(k))?.name ?? ADDRESS_EXPORT_HEADERS[lang][k as AddressExportField];
    const yesNo = lang === "en" ? ["Yes", "No"] : ["Ja", "Nein"];
    const value = (r: (typeof rows)[number], k: string) => {
      const id = exportFieldId(k);
      if (!id) return r.fixed[k as AddressExportField];
      const x = r.extra[id];
      return x === undefined ? null : typeof x === "boolean" ? yesNo[x ? 0 : 1]! : typeof x === "number" && lang === "de" ? String(x).replace(".", ",") : x;
    };
    const csv = `\uFEFF${[fields.map(title), ...rows.map((r) => fields.map((k) => value(r, k)))].map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`;
    // Protokoll ohne Werte: Der Suchtext ist meist ein Name.
    const { q, ...rest } = filter;
    return writeWithAudit(this.db, a, "member:export", { fields, filter: { ...rest, ...(q ? { search: true } : {}) }, rows: rows.length }, async () =>
      ({ filename: `${lang === "en" ? "members" : "mitglieder"}-${today}.csv`, csv, rows: rows.length }));
  }

  private async exportRows(a: ActorContext, filter: Parameters<typeof addressWhere>[1], today: string, lang: "de" | "en") {
    const db = this.db;
    const rows = await db.select({ e, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate, family: s.families.name })
      .from(e).innerJoin(v, eq(v.id, e.id)).leftJoin(s.families, eq(s.families.id, e.familyId)).where(addressWhere(a.clubId, filter, today)).orderBy(asc(v.sortName), asc(e.id));
    const all = and(eq(e.clubId, a.clubId), addressWhere(a.clubId, filter, today));
    const ids = db.select({ id: e.id }).from(e).innerJoin(v, eq(v.id, e.id)).where(all);
    const [memberships, areas, labels, guardians] = await Promise.all([
      db.select({ id: s.clubMemberships.entryId, name: s.membershipTypes.name, from: s.clubMemberships.validFrom, to: s.clubMemberships.validTo }).from(s.clubMemberships)
        .innerJoin(s.membershipTypes, eq(s.membershipTypes.id, s.clubMemberships.typeId)).where(inArray(s.clubMemberships.entryId, ids)).orderBy(asc(s.clubMemberships.validFrom)),
      db.select({ id: s.membershipAreas.entryId, name: s.areas.name }).from(s.membershipAreas).innerJoin(s.areas, eq(s.areas.id, s.membershipAreas.areaId))
        .where(and(inArray(s.membershipAreas.entryId, ids), sql`${s.membershipAreas.validFrom} <= ${today}`, or(isNull(s.membershipAreas.validTo), sql`${s.membershipAreas.validTo} >= ${today}`))).orderBy(asc(s.areas.sort), asc(s.areas.name)),
      db.select({ id: s.entryLabels.entryId, name: s.addressLabels.name }).from(s.entryLabels).innerJoin(s.addressLabels, eq(s.addressLabels.id, s.entryLabels.labelId))
        .where(and(inArray(s.entryLabels.entryId, ids), or(isNull(s.entryLabels.until), sql`${s.entryLabels.until} >= ${today}`))).orderBy(asc(s.addressLabels.sort), asc(s.addressLabels.name)),
      db.select({ id: s.entryGuardians.childEntryId, name: v.name, email: e.email, phone: e.phone }).from(s.entryGuardians).innerJoin(e, eq(e.id, s.entryGuardians.guardianEntryId)).innerJoin(v, eq(v.id, e.id))
        .where(inArray(s.entryGuardians.childEntryId, ids)).orderBy(asc(v.sortName)),
    ]);
    const byId = <T extends { id: string }>(items: T[]) => { const m = new Map<string, T[]>(); for (const x of items) m.set(x.id, [...(m.get(x.id) ?? []), x]); return (id: string) => m.get(id) ?? []; };
    const [ms, ar, la, gu] = [byId(memberships), byId(areas), byId(labels), byId(guardians)];
    const join = (x: (string | null)[]) => x.filter(Boolean).join(" | ") || null;
    return rows.map(({ e: x, firstName, lastName, birthDate, family }) => {
      const own = ms(x.id), now = own.find((m) => m.from <= today && (!m.to || m.to >= today)) ?? own.find((m) => m.from > today) ?? own.at(-1);
      const fixed: Record<AddressExportField, string | null> = {
        member_number: x.memberNumber, last_name: lastName, first_name: firstName, organization: x.orgName, birth_date: birthDate, gender: x.gender && ADDRESS_GENDER_LABELS[lang][x.gender], street: x.street,
        postal_code: x.postalCode, city: x.city, country: x.country, email: x.email, phone: x.phone, type: now?.name ?? null, joined: own[0]?.from ?? null, left: own.at(-1)?.to ?? null,
        areas: join(ar(x.id).map((y) => y.name)), family, guardians: join(gu(x.id).map((g) => g.name)), guardian_contacts: join(gu(x.id).map((g) => [g.name, g.email, g.phone].filter(Boolean).join(", "))),
        labels: join(la(x.id).map((l) => l.name)),
      };
      return { fixed, extra: x.extra };
    });
  }

  // ---------- Gespeicherte Listen ----------

  @Get("entry-lists")
  async savedLists(@Req() req: Request) {
    const a = this.actor(req, seesMembers);
    return this.db.select({ id: lists.id, name: lists.name, filter: lists.filter, fields: lists.fields }).from(lists).where(eq(lists.clubId, a.clubId)).orderBy(asc(sql`lower(${lists.name})`));
  }

  @Post("entry-lists")
  async saveList(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const input = parse(entryListSchema, body);
    return writeWithAudit(this.db, a, "member:manage", { op: "list:add", name: input.name }, async (tx) => {
      const [n] = await tx.select({ n: count() }).from(lists).where(eq(lists.clubId, a.clubId));
      if (n!.n >= MAX_ENTRY_LISTS) throw invalidInput(`Höchstens ${MAX_ENTRY_LISTS} Listen`);
      return (await tx.insert(lists).values({ clubId: a.clubId, ...input }).returning({ id: lists.id }).catch((err) => this.taken(err)))[0]!;
    });
  }

  @Put("entry-lists/:id")
  async changeList(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const input = parse(entryListSchema, body);
    return writeWithAudit(this.db, a, "member:manage", { op: "list:update", name: input.name }, async (tx) => {
      const done = await tx.update(lists).set(input).where(and(eq(lists.id, id), eq(lists.clubId, a.clubId))).returning({ id: lists.id }).catch((err) => this.taken(err));
      if (!done.length) throw new NotFoundException();
      return { ok: true };
    });
  }

  @Delete("entry-lists/:id")
  @HttpCode(204)
  async removeList(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const subject: Record<string, unknown> = { op: "list:delete" };
    await writeWithAudit(this.db, a, "member:manage", subject, async (tx) => {
      const [gone] = await tx.delete(lists).where(and(eq(lists.id, id), eq(lists.clubId, a.clubId))).returning({ name: lists.name });
      if (!gone) throw new NotFoundException();
      subject.name = gone.name;
    });
  }

  private taken(err: unknown): never {
    if (pgCode(err) === "23505") throw new ConflictException("Diesen Namen gibt es schon");
    throw err;
  }

  // ---------- Sammeländerung ----------

  /** Ohne Prüfsumme nur die Vorschau. Mit Prüfsumme wird geschrieben, wenn sie noch zu den betroffenen Einträgen passt, sonst 409. */
  @Post("address-entries/bulk")
  @HttpCode(200)
  async bulk(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const { filter, change, checksum } = parse(bulkSchema, body);
    const today = await this.today(a);
    const sum = (plan: Awaited<ReturnType<typeof planBulk>>) => createHash("sha256").update(JSON.stringify([change, plan.steps])).digest("hex");
    if (!checksum) {
      const plan = await this.db.transaction((tx) => planBulk(tx, a, filter, change, today), { accessMode: "read only" });
      return { applied: false, selected: plan.selected, count: plan.steps.length, checksum: sum(plan) };
    }
    const subject: Record<string, unknown> = { op: `bulk:${change.kind}` };
    return writeWithAudit(this.db, a, "member:manage", subject, async (tx) => {
      const plan = await planBulk(tx, a, filter, change, today, true);
      if (sum(plan) !== checksum) throw new ConflictException("Inzwischen hat sich etwas geändert. Bitte die Vorschau neu laden.");
      await applyBulk(tx, a, change, plan.steps);
      // Kennungen gesammelt: eine Zeile im Protokoll, und jede Person findet die Änderung trotzdem in ihrer Auskunft.
      Object.assign(subject, { count: plan.steps.length, addressEntryIds: plan.steps.map((x) => x.id) });
      return { applied: true, selected: plan.selected, count: plan.steps.length, checksum };
    });
  }

  // ---------- Aus dem Kader übernehmen ----------

  /** Spieler ohne Eintrag. `match`: genau ein Eintrag mit gleichem Namen und Geburtsdatum, den man verknüpfen kann. */
  @Get("address-entries/adoptable")
  async adoptable(@Req() req: Request) {
    const a = this.actor(req, (x) => managesMembers(x) && mayPlayers(x));
    const p = s.players;
    const rows = await this.db.select({
      id: p.id, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate,
      // Spalten mit Tabelle ausgeschrieben: In einer Unterabfrage ließe Drizzle sie sonst weg.
      since: sql<string | null>`(select min((tm.valid_from at time zone c.timezone)::date)::text from team_memberships tm, clubs c where tm.player_id = "players"."id" and c.id = "players"."club_id")`,
      matches: sql<string[]>`array(select x.id::text from address_entries x where x.club_id = "players"."club_id" and x.player_id is null and x.kind = 'person'
        and lower(x.first_name) = lower("players"."first_name") and lower(x.last_name) = lower("players"."last_name") and x.birth_date = "players"."birth_date")`,
      active: sql<boolean>`exists (select 1 from team_memberships tm where tm.player_id = "players"."id" and (tm.valid_to is null or tm.valid_to > now()))`,
    }).from(p).where(and(eq(p.clubId, a.clubId), isNull(p.anonymizedAt), notExists(this.db.select({ x: sql`1` }).from(e).where(eq(e.playerId, p.id))))).orderBy(asc(p.lastName), asc(p.firstName));
    return rows.map(({ matches, ...r }) => ({ ...r, match: matches.length === 1 ? matches[0]! : null, several: matches.length > 1 }));
  }

  @Post("address-entries/adopt")
  @HttpCode(200)
  async adopt(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, (x) => managesMembers(x) && mayPlayers(x));
    const input = parse(adoptSchema, body);
    const tz = await clubTimezone(this.db, a.clubId);
    const subject: Record<string, unknown> = { op: "adopt" };
    return writeWithAudit(this.db, a, "member:manage", subject, async (tx) => {
      const done: string[] = [];
      let linked = 0;
      for (const { playerId, entryId } of input.players) {
        await assertPlayer(tx, a, playerId);
        if (entryId) {
          // Wie auf der Seite gezeigt: nur ein freier Eintrag derselben Person. Alles andere geht einzeln am Eintrag.
          const [ok] = await tx.update(e).set({ playerId, firstName: null, lastName: null, birthDate: null, updatedAt: new Date(), updatedBySelf: false })
            .where(and(eq(e.id, entryId), eq(e.clubId, a.clubId), isNull(e.playerId), sql`exists (select 1 from players p where p.id = ${playerId} and lower(p.first_name) = lower(${e.firstName})
              and lower(p.last_name) = lower(${e.lastName}) and p.birth_date = ${e.birthDate})`)).returning({ id: e.id }).catch((err) => dbError(err));
          if (!ok) throw new ConflictException("Inzwischen hat sich etwas geändert. Bitte die Seite neu laden.");
          done.push(ok.id); linked++;
          continue;
        }
        const [first] = input.validFrom ? [{ day: input.validFrom }] : await tx.select({ day: sql<string | null>`min((${s.teamMemberships.validFrom} at time zone ${tz})::date)::text` }).from(s.teamMemberships).where(eq(s.teamMemberships.playerId, playerId));
        if (!first?.day) throw invalidInput("Nicht jeder Athlet war schon in einem Team. Bitte einen Tag für den Eintritt angeben.");
        const [row] = await tx.insert(e).values({ clubId: a.clubId, kind: "person", playerId }).returning({ id: e.id }).catch((err) => dbError(err));
        await insertMembership(tx, a, row!.id, { typeId: input.typeId, validFrom: first.day });
        done.push(row!.id);
      }
      Object.assign(subject, { count: done.length, addressEntryIds: done });
      return { created: done.length - linked, linked };
    });
  }

  // ---------- Doppelte Einträge ----------

  @Get("address-entries/duplicates")
  async duplicates(@Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const all = await this.db.select({ id: e.id, kind: e.kind, firstName: v.firstName, lastName: v.lastName, orgName: e.orgName, birthDate: v.birthDate, email: e.email }).from(e).innerJoin(v, eq(v.id, e.id))
      .where(eq(e.clubId, a.clubId)).orderBy(asc(v.sortName), asc(e.id));
    const pairs = findDuplicates(all);
    const shown = pairs.slice(0, PAIRS), ids = [...new Set(shown.flat())];
    const rows = ids.length ? await this.db.select({ e, name: v.name, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate }).from(e).innerJoin(v, eq(v.id, e.id)).where(inArray(e.id, ids)) : [];
    const ms = ids.length ? await this.db.select({ id: s.clubMemberships.entryId, type: s.membershipTypes.name, from: s.clubMemberships.validFrom, to: s.clubMemberships.validTo }).from(s.clubMemberships)
      .innerJoin(s.membershipTypes, eq(s.membershipTypes.id, s.clubMemberships.typeId)).where(inArray(s.clubMemberships.entryId, ids)).orderBy(asc(s.clubMemberships.validFrom)) : [];
    const side = (id: string) => {
      const { e: x, ...p } = rows.find((r) => r.e.id === id)!;
      return {
        id, kind: x.kind, ...p, gender: x.gender, street: x.street, postalCode: x.postalCode, city: x.city, country: x.country, email: x.email, phone: x.phone, memberNumber: x.memberNumber, extra: x.extra,
        playerLinked: x.playerId !== null, hasAccount: x.userId !== null, memberships: ms.filter((m) => m.id === id).map(({ type, from, to }) => ({ type, from, to })),
      };
    };
    return { total: pairs.length, pairs: shown.map(([x, y]) => [side(x), side(y)]) };
  }

  @Post("address-entries/merge")
  @HttpCode(200)
  async merge(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const input = parse(mergeSchema, body);
    const today = await this.today(a);
    return writeWithAudit(this.db, a, "member:manage", { op: "entry:merge", addressEntryId: input.keepId, mergedEntryId: input.dropId, fields: input.take }, async (tx) => {
      await mergeEntries(tx, a, input, today);
      return { id: input.keepId };
    });
  }
}
