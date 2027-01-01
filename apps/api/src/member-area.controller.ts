import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { entryConsentSchema, localDate, memberRequestSchema, selfUpdateSchema, type ActorContext } from "@openhockey/shared";
import { enqueueSystemMail, schema as s, type Db, type Tx } from "@openhockey/db";
import { entryRow, extraFor } from "./address-write";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { areaNames, consentsOf, memberEntries, ownFields, requestsOf, typeNames, type MemberEntry } from "./member-access";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
const e = s.addressEntries, m = s.clubMemberships, x = s.membershipAreas;

/**
 * M27 Teil C: „Mitgliedschaft“ unter „Mein Konto“. Jeder Zugriff geht über `memberEntries`: nur der eigene Eintrag und die der Kinder unter 18,
 * alles andere gibt es nicht (404). Ins Protokoll kommen Kennungen und Feldnamen, nie Werte.
 */
@ApiTags("me")
@Controller("me/memberships")
@UseGuards(AuthGuard)
@RequiresModule("member_area")
export class MemberAreaController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async mine(q: Db | Tx, a: ActorContext, id: string): Promise<MemberEntry> {
    const [found] = await memberEntries(q, a, id);
    if (!found) throw new NotFoundException();
    return found;
  }

  /** Schreibt in einer Transaktion mit Nachweis. Erst sperren, dann prüfen: Zugriff und Rechte gelten auf dem Stand, der geändert wird. */
  private write<T>(a: ActorContext, id: string, subject: Record<string, unknown>, fn: (tx: Tx, me: MemberEntry) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await entryRow(tx, a, id, true);
      const out = await fn(tx, await this.mine(tx, a, id));
      await tx.insert(s.auditLog).values({ clubId: a.clubId, actorId: a.userId, action: "membership:self", subject: { ...subject, addressEntryId: id } });
      return out;
    });
  }

  @Get()
  async list(@Req() req: Request) {
    const a = requireActor(req);
    return (await memberEntries(this.db, a)).map(({ entry, name, access }) => ({ id: entry.id, name, as: access.as }));
  }

  @Get(":id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = requireActor(req);
    const { entry, name, firstName, lastName, birthDate, access, rights } = await this.mine(this.db, a, id);
    const today = localDate(new Date(), await clubTimezone(this.db, a.clubId));
    const [memberships, areas, fields, requests, consents, types, allAreas] = await Promise.all([
      this.db.select({ typeId: m.typeId, type: s.membershipTypes.name, validFrom: m.validFrom, validTo: m.validTo }).from(m).innerJoin(s.membershipTypes, eq(s.membershipTypes.id, m.typeId)).where(eq(m.entryId, id)).orderBy(desc(m.validFrom)),
      this.db.select({ areaId: x.areaId, area: s.areas.name, validFrom: x.validFrom, validTo: x.validTo }).from(x).innerJoin(s.areas, eq(s.areas.id, x.areaId)).where(eq(x.entryId, id)).orderBy(desc(x.validFrom), s.areas.name),
      ownFields(this.db, a.clubId), requestsOf(this.db, id), consentsOf(this.db, a.clubId, entry, access.age, access.ageLimit), typeNames(this.db, a.clubId), areaNames(this.db, a.clubId),
    ]);
    const contact = { street: entry.street, postalCode: entry.postalCode, city: entry.city, country: entry.country, email: entry.email, phone: entry.phone };
    return {
      id, as: access.as, name, firstName, lastName, birthDate, memberNumber: entry.memberNumber, minor: access.age !== null && access.age < 18, today,
      contact: access.contactHidden ? null : contact, rights, memberships, areas, requests, types, allAreas,
      fields: fields.map((f) => ({ id: f.id, name: f.name, type: f.type, options: f.options, editable: f.selfEditable && rights.edit, value: entry.extra[f.id] ?? null })),
      consents: consents.map(({ self, guardian, ...c }) => ({ ...c, given: access.as === "self" ? self : guardian, other: (access.as === "self" ? guardian : self) !== null })),
    };
  }

  /** Anschrift, Kontakt und freigegebene eigene Felder gelten sofort; die Geschäftsstelle sieht, dass das Mitglied etwas geändert hat. */
  @Patch(":id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    const { extra, ...contact } = parse(selfUpdateSchema, body);
    const fields = [...Object.keys(contact), ...(extra ? ["extra"] : [])];
    return this.write(a, id, { op: "update", fields }, async (tx, { rights }) => {
      if ((Object.keys(contact).length && !rights.editContact) || !rights.edit) throw new ForbiddenException("Diese Angaben ändert nur die Geschäftsstelle.");
      const now = new Date();
      const set: Partial<typeof e.$inferInsert> = { ...contact, updatedAt: now, updatedBySelf: true, selfChangedAt: now };
      if (extra) {
        const open = new Set((await ownFields(tx, a.clubId, Object.keys(extra))).filter((f) => f.selfEditable).map((f) => f.id));
        if (Object.keys(extra).some((k) => !open.has(k))) throw new ForbiddenException("Diese Angaben ändert nur die Geschäftsstelle.");
        const values = await extraFor(tx, a, extra);
        set.extra = sql`(${e.extra} || ${JSON.stringify(values.set)}::jsonb) - ${sql.param(values.remove)}::text[]` as never;
      }
      await tx.update(e).set(set).where(eq(e.id, id));
      return { ok: true };
    });
  }

  /** Antrag an die Geschäftsstelle. Der Austritt wirkt als Erklärung mit dem Eingang; die Bestätigung geht sofort per E-Mail hinaus. */
  @Post(":id/requests")
  async request(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    const input = parse(memberRequestSchema, body);
    const { kind, ...wanted } = input;
    const today = localDate(new Date(), await clubTimezone(this.db, a.clubId));
    return this.write(a, id, { op: `request:${kind}` }, async (tx, me) => {
      if (!me.rights.request) throw new ForbiddenException("Bis 18 stellen nur die gesetzlichen Vertreter Anträge.");
      await this.assertWanted(tx, a, id, input, today);
      const [row] = await tx.insert(s.memberRequests).values({ clubId: a.clubId, entryId: id, kind, wanted, requestedBy: a.userId }).returning({ id: s.memberRequests.id })
        .catch((err) => { if (pgCode(err) === "23505") throw new ConflictException("Dazu liegt schon ein offener Antrag vor."); throw err; });
      await enqueueSystemMail(tx, a.clubId, [a.userId], "member_request_received", { request: kind, name: me.name, on: "on" in wanted ? wanted.on : null });
      return row!;
    });
  }

  private async assertWanted(tx: Tx, a: ActorContext, id: string, w: ReturnType<typeof memberRequestSchema.parse>, today: string) {
    if (w.kind === "name" || w.kind === "birth_date") return;
    const open = await tx.select({ typeId: m.typeId, validTo: m.validTo }).from(m).where(and(eq(m.entryId, id), or(isNull(m.validTo), sql`${m.validTo} >= ${today}`))).orderBy(desc(m.validFrom));
    if (!open.length) throw new ConflictException("Es gibt keine laufende Mitgliedschaft.");
    if (w.kind === "exit") {
      if (w.on < today) throw invalidInput("Der Austritt kann nicht in der Vergangenheit liegen");
      if (open.every((o) => o.validTo && o.validTo <= w.on)) throw new ConflictException("Die Mitgliedschaft endet schon an diesem Tag oder früher.");
      return;
    }
    if (w.kind === "type") {
      if (!(await typeNames(tx, a.clubId)).some((t) => t.id === w.typeId)) throw new NotFoundException();
      if (open[0]!.typeId === w.typeId) throw new ConflictException("Diese Mitgliedsart gilt schon.");
      return;
    }
    const running = await tx.select({ id: x.id }).from(x).where(and(eq(x.entryId, id), eq(x.areaId, w.areaId), or(isNull(x.validTo), sql`${x.validTo} >= ${today}`)));
    if (w.join && !(await areaNames(tx, a.clubId)).some((t) => t.id === w.areaId)) throw new NotFoundException();
    if (w.join === running.length > 0) throw new ConflictException(w.join ? "Diese Abteilung ist schon eingetragen." : "Diese Abteilung ist nicht eingetragen.");
  }

  /** Einwilligung geben oder widerrufen (Art. 7 DSGVO). Gespeichert wird der Wortlaut, der auf dem Bildschirm stand. */
  @Put(":id/consents/:purposeId")
  async consent(@Param("id", uuidPipe()) id: string, @Param("purposeId", uuidPipe()) purposeId: string, @Body() body: unknown, @Req() req: Request) {
    const a = requireActor(req);
    const input = parse(entryConsentSchema, body);
    const subject: Record<string, unknown> = { op: input.given ? "consent:give" : "consent:revoke", purposeId };
    return this.write(a, id, subject, async (tx, { access, rights }) => {
      if (!rights.consent) throw new ForbiddenException("Das entscheiden die gesetzlichen Vertreter.");
      const c = s.entryConsents, bySelf = access.as === "self", now = new Date();
      const [p] = await tx.select().from(s.consentPurposes).where(and(eq(s.consentPurposes.id, purposeId), eq(s.consentPurposes.clubId, a.clubId))).for("share");
      if (!p) throw new NotFoundException();
      const running = and(eq(c.entryId, id), eq(c.purposeId, purposeId), eq(c.bySelf, bySelf), isNull(c.revokedAt));
      if (!input.given) {
        const gone = await tx.update(c).set({ revokedAt: now, revokedBy: a.userId }).where(running).returning({ id: c.id });
        // Für die Löschliste (scripts/erasures-export.sql): Nach dem Einspielen einer Sicherung gilt der Widerruf weiter. Auch die Zustimmungen zu
        // früheren Fassungen gehören dazu, denn in einer alten Sicherung läuft vielleicht noch eine davon.
        if (gone.length) subject.consentIds = (await tx.select({ id: c.id }).from(c).where(and(eq(c.entryId, id), eq(c.purposeId, purposeId), eq(c.bySelf, bySelf)))).map((y) => y.id);
        return { ok: true };
      }
      if (p.archivedAt) throw new ConflictException("Diese Einwilligung holt der Verein nicht mehr ein.");
      if (p.version !== input.version) throw new ConflictException("Der Verein hat den Text inzwischen geändert. Bitte neu laden und noch einmal lesen.");
      const [now0] = await tx.select({ version: c.textVersion }).from(c).where(running);
      if (now0?.version === p.version) return { ok: true };
      // Neue Fassung: Die alte Zustimmung bleibt als Nachweis mit ihrem Ende stehen.
      if (now0) await tx.update(c).set({ revokedAt: now, revokedBy: a.userId }).where(running);
      await tx.insert(c).values({ clubId: a.clubId, entryId: id, purposeId, textVersion: p.version, text: p.text, bySelf, grantedBy: a.userId, grantedAt: now });
      return { ok: true };
    });
  }
}
