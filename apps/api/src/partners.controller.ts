import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  agreementHint, can, hasEnded, inviteUserSchema, localDate, partnerAgreementSchema, partnerAgreementUpdateSchema, partnerContactSchema, partnerContactUpdateSchema,
  partnerEndSchema, partnerInviteSchema, partnerSchema, partnerUpdateSchema, type Action, type ActorContext,
} from "@openhockey/shared";
import { personInClub, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { assertGrantsInClub, invitePerson, type Grants } from "./admin.controller";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
/** Beginn in der Zukunft: läuft noch nicht und fehlt deshalb in „Wer ist wer“. */
const notStarted = (startsOn: string | null, today: string) => startsOn !== null && startsOn > today;
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const may = (a: ActorContext, action: Action) => can(a, action, { type: "club", clubId: a.clubId }, new Date());

/** Sieht die Person den Bereich „Partner“? Pflegen schließt Sehen ein. */
export const seesPartners = (a: ActorContext) => a.modules.has("partners") && (may(a, "partner:view") || may(a, "partner:manage"));

/**
 * Prüft die Verknüpfung einer Gruppe oder Halle mit einem Partner; das Recht für Gruppe bzw. Halle prüft der Aufrufer selbst.
 * Beides ist nötig, sonst könnte jemand über „Beenden“ in Gruppen eingreifen, die er nicht verwalten darf.
 */
export async function assertPartnerLink(db: Db, a: ActorContext, partnerId: string | null | undefined) {
  if (partnerId === undefined) return;
  if (!a.modules.has("partners")) throw invalidInput("Partner sind im Verein ausgeschaltet");
  if (!may(a, "partner:manage")) throw new ForbiddenException();
  if (partnerId === null) return;
  const [p] = await db.select({ id: s.partners.id }).from(s.partners).where(and(eq(s.partners.id, partnerId), eq(s.partners.clubId, a.clubId)));
  if (!p) throw invalidInput("Partner unbekannt");
}

/** Laufende Partner mit Sichtbarkeit „alle im Verein“ für „Wer ist wer“ und die Suche: nie Absprachen, Notizen oder Konten. */
export async function publicPartners(db: Db, a: ActorContext, now = new Date()) {
  if (!a.modules.has("partners")) return [];
  const today = localDate(now, await clubTimezone(db, a.clubId));
  const rows = await db.select({ id: s.partners.id, name: s.partners.name, kind: s.partners.kind, website: s.partners.website }).from(s.partners)
    .where(and(eq(s.partners.clubId, a.clubId), eq(s.partners.visibility, "club"),
      or(isNull(s.partners.startsOn), lte(s.partners.startsOn, today)), or(isNull(s.partners.endsOn), gt(s.partners.endsOn, today))))
    .orderBy(asc(s.partners.name));
  if (!rows.length) return [];
  const contacts = await db.select({ id: s.partnerContacts.id, partnerId: s.partnerContacts.partnerId, name: s.partnerContacts.name, role: s.partnerContacts.role, phone: s.partnerContacts.phone, email: s.partnerContacts.email })
    .from(s.partnerContacts).where(and(inArray(s.partnerContacts.partnerId, rows.map((r) => r.id)), or(isNull(s.partnerContacts.endsOn), gt(s.partnerContacts.endsOn, today))))
    .orderBy(asc(s.partnerContacts.sort), asc(s.partnerContacts.name));
  return rows.map((p) => ({ ...p, contacts: contacts.filter((c) => c.partnerId === p.id).map(({ partnerId: _, ...c }) => c) }));
}

/**
 * M22: Partner des Vereins mit Ansprechpersonen und Absprachen. Lesen mit `partner:view` oder `partner:manage`, schreiben nur mit
 * `partner:manage` (Admin, beide über Gruppen vergebbar). Ein Partner gibt selbst keine Rechte: Zugang läuft nur über Gruppen.
 */
@ApiTags("partners")
@Controller("partners")
@UseGuards(AuthGuard)
@RequiresModule("partners")
export class PartnersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private viewer(req: Request) {
    const a = requireActor(req);
    if (!seesPartners(a)) throw new ForbiddenException();
    return a;
  }

  private manager(req: Request) {
    const a = requireActor(req);
    if (!may(a, "partner:manage")) throw new ForbiddenException();
    return a;
  }

  private async partner(q: Db | Tx, a: ActorContext, id: string) {
    const [p] = await q.select().from(s.partners).where(and(eq(s.partners.id, id), eq(s.partners.clubId, a.clubId)));
    if (!p) throw new NotFoundException();
    return p;
  }

  private async contact(a: ActorContext, partnerId: string, id: string) {
    const [c] = await this.db.select().from(s.partnerContacts)
      .where(and(eq(s.partnerContacts.id, id), eq(s.partnerContacts.partnerId, partnerId), eq(s.partnerContacts.clubId, a.clubId)));
    if (!c) throw new NotFoundException();
    return c;
  }

  private async today(a: ActorContext) {
    return localDate(new Date(), await clubTimezone(this.db, a.clubId));
  }

  private duplicate(e: unknown): never {
    if (pgCode(e) === "23505") throw new ConflictException("Einen Partner mit diesem Namen gibt es schon");
    throw e;
  }

  @Get()
  async list(@Query("status") status: string | undefined, @Query("kind") kind: string | undefined, @Req() req: Request) {
    const a = this.viewer(req);
    const today = await this.today(a);
    const rows = await this.db.select().from(s.partners).where(and(eq(s.partners.clubId, a.clubId),
      status === "ended" ? lte(s.partners.endsOn, today) : status === "all" ? undefined : or(isNull(s.partners.endsOn), gt(s.partners.endsOn, today)),
      kind ? eq(s.partners.kind, kind) : undefined)).orderBy(asc(s.partners.name));
    const agreements = rows.length ? await this.db.select({ partnerId: s.partnerAgreements.partnerId, status: s.partnerAgreements.status, validTo: s.partnerAgreements.validTo })
      .from(s.partnerAgreements).where(inArray(s.partnerAgreements.partnerId, rows.map((r) => r.id))) : [];
    return {
      canManage: may(a, "partner:manage"),
      partners: rows.map((p) => {
        const own = agreements.filter((x) => x.partnerId === p.id);
        const hints = own.map((x) => agreementHint(x, today));
        return {
          id: p.id, name: p.name, kind: p.kind, startsOn: p.startsOn, endsOn: p.endsOn, visibility: p.visibility, ended: hasEnded(p.endsOn, today), upcoming: notStarted(p.startsOn, today),
          agreements: own.filter((x, i) => x.status === "active" && hints[i] !== "expired").length,
          expired: hints.filter((h) => h === "expired").length, expiring: hints.filter((h) => h === "expiring").length,
        };
      }),
    };
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const input = parse(partnerSchema, body);
    const subject: Record<string, unknown> = { op: "create", name: input.name, kind: input.kind };
    return writeWithAudit(this.db, a, "partner:manage", subject, async (tx) => {
      const [p] = await tx.insert(s.partners).values({ clubId: a.clubId, ...input }).returning({ id: s.partners.id }).catch((e) => this.duplicate(e));
      subject.partnerId = p!.id;
      return p!;
    });
  }

  @Get(":id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.viewer(req);
    const p = await this.partner(this.db, a, id);
    const today = await this.today(a);
    const now = new Date();
    const [contacts, agreements, groups, venues] = await Promise.all([
      this.db.select().from(s.partnerContacts).where(eq(s.partnerContacts.partnerId, id)).orderBy(asc(s.partnerContacts.sort), asc(s.partnerContacts.name)),
      this.db.select().from(s.partnerAgreements).where(eq(s.partnerAgreements.partnerId, id)).orderBy(sql`${s.partnerAgreements.validFrom} desc nulls last`, asc(s.partnerAgreements.title)),
      this.db.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(eq(s.groups.partnerId, id)).orderBy(asc(s.groups.name)),
      this.db.select({ id: s.venues.id, name: s.venues.name, archivedAt: s.venues.archivedAt }).from(s.venues).where(eq(s.venues.partnerId, id)).orderBy(asc(s.venues.name)),
    ]);
    // Konten, die den Verein verlassen haben, nicht mehr als verknüpft zeigen.
    const linked = new Set<string>();
    for (const c of contacts) if (c.userId && await personInClub(this.db, c.userId, a.clubId)) linked.add(c.userId);
    // Personen mit bestehendem Konto sind erst nach ihrer Bestätigung verknüpft; bis dahin steht die Einladung da.
    const open = contacts.length ? await this.db.select({ grants: s.clubInvitations.grants }).from(s.clubInvitations)
      .where(and(eq(s.clubInvitations.clubId, a.clubId), gt(s.clubInvitations.expiresAt, now), sql`${s.clubInvitations.grants} -> 'partnerContactIds' is not null`)) : [];
    const invited = new Set(open.flatMap((x) => (x.grants as Grants).partnerContactIds ?? []));
    // Wer in den Gruppen ist, sieht nur, wer Gruppen verwaltet (Vorschau beim Beenden, Auswahl des Kontos).
    const groupsOn = a.modules.has("groups");
    const manageGroups = groupsOn && may(a, "group:manage") && may(a, "partner:manage");
    const members = manageGroups && groups.length ? await this.db.select({ groupId: s.groupMembers.groupId, userId: s.users.id, name: s.users.name })
      .from(s.groupMembers).innerJoin(s.users, eq(s.users.id, s.groupMembers.userId))
      .where(and(inArray(s.groupMembers.groupId, groups.map((g) => g.id)), or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now)))).orderBy(asc(s.users.name)) : [];
    return {
      id: p.id, name: p.name, kind: p.kind, description: p.description, website: p.website, address: p.address, startsOn: p.startsOn, endsOn: p.endsOn, visibility: p.visibility,
      ended: hasEnded(p.endsOn, today), upcoming: notStarted(p.startsOn, today), today,
      canManage: may(a, "partner:manage"), canEndMemberships: manageGroups, canInvite: manageGroups && may(a, "user:invite"),
      contacts: contacts.map((c) => ({ id: c.id, name: c.name, role: c.role, phone: c.phone, email: c.email, note: c.note, sort: c.sort, endsOn: c.endsOn, former: hasEnded(c.endsOn, today),
        userId: c.userId && linked.has(c.userId) ? c.userId : null, invited: invited.has(c.id) })),
      agreements: agreements.map((x) => ({ id: x.id, kind: x.kind, title: x.title, validFrom: x.validFrom, validTo: x.validTo, content: x.content, filedAt: x.filedAt, status: x.status, hint: agreementHint(x, today) })),
      groups: groupsOn ? groups.map((g) => ({ ...g, members: manageGroups ? members.filter((m) => m.groupId === g.id).map(({ userId, name }) => ({ userId, name })) : null })) : [],
      venues: a.modules.has("venues") ? venues.map((v) => ({ id: v.id, name: v.name, archived: v.archivedAt !== null })) : [],
    };
  }

  @Patch(":id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const p = await this.partner(this.db, a, id);
    const input = parse(partnerUpdateSchema, body);
    const next = { ...p, ...input };
    if (next.startsOn && next.endsOn && next.endsOn < next.startsOn) throw invalidInput("Das Ende liegt vor dem Beginn");
    return writeWithAudit(this.db, a, "partner:manage", { op: "update", partnerId: id, fields: Object.keys(input) }, async (tx) => {
      await tx.update(s.partners).set({ ...input, updatedAt: new Date() }).where(eq(s.partners.id, id)).catch((e) => this.duplicate(e));
      return { ok: true };
    });
  }

  /** Löscht Partner, Ansprechpersonen und Absprachen sofort. Gruppen und Hallen bleiben, auch die Rechte der Gruppen. */
  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.manager(req);
    const p = await this.partner(this.db, a, id);
    await writeWithAudit(this.db, a, "partner:manage", { op: "delete", partnerId: id, name: p.name }, (tx) => tx.delete(s.partners).where(eq(s.partners.id, id)));
  }

  /**
   * Beendet die Partnerschaft ab Beginn von `endsOn`: aktive Absprachen enden mit, auf Wunsch auch alle Amtszeiten in den Gruppen
   * des Partners. So verliert z. B. eine Praxis ihren Zugang ohne Handarbeit; ein Datum in der Zukunft gibt bis dahin Rechte.
   */
  @Put(":id/end")
  async end(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const { endsOn, endMemberships } = parse(partnerEndSchema, body);
    if (endMemberships && !(a.modules.has("groups") && may(a, "group:manage"))) throw new ForbiddenException();
    const subject: Record<string, unknown> = { op: "end", partnerId: id, endsOn, endMemberships };
    return writeWithAudit(this.db, a, "partner:manage", subject, async (tx) => {
      const [p] = await tx.select().from(s.partners).where(and(eq(s.partners.id, id), eq(s.partners.clubId, a.clubId))).for("update");
      if (!p) throw new NotFoundException();
      if (p.startsOn && endsOn < p.startsOn) throw invalidInput("Das Ende liegt vor dem Beginn");
      const now = new Date();
      await tx.update(s.partners).set({ endsOn, updatedAt: now }).where(eq(s.partners.id, id));
      // Absprachen: letzter gültiger Tag höchstens das Ende, nie vor dem eigenen Beginn.
      await tx.update(s.partnerAgreements).set({ status: "ended", updatedAt: now, validTo: sql`greatest(least(${s.partnerAgreements.validTo}, ${endsOn}::date), ${s.partnerAgreements.validFrom})` })
        .where(and(eq(s.partnerAgreements.partnerId, id), eq(s.partnerAgreements.status, "active")));
      const groups = await tx.select({ id: s.groups.id, name: s.groups.name }).from(s.groups).where(eq(s.groups.partnerId, id)).orderBy(asc(s.groups.name));
      let ended = 0;
      if (endMemberships && groups.length) {
        const inGroups = inArray(s.groupMembers.groupId, groups.map((g) => g.id));
        const end = day(endsOn);
        // Zuerst die Einladungen (gesperrt): Wer gleichzeitig bestätigt, ist danach schon Mitglied und wird unten mit beendet.
        await this.limitInvitations(tx, a.clubId, new Set(groups.map((g) => g.id)), endsOn, end <= now);
        // Erst später beginnende Amtszeiten fallen weg (sonst läge ihr Ende vor dem Beginn).
        const never = await tx.delete(s.groupMembers).where(and(inGroups, gt(s.groupMembers.validFrom, now), sql`${s.groupMembers.validFrom} >= ${end}`)).returning({ id: s.groupMembers.id });
        const running = and(inGroups, or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, end)));
        const cut = await tx.update(s.groupMembers).set({ validTo: end }).where(and(running, lt(s.groupMembers.validFrom, end))).returning({ id: s.groupMembers.id });
        // Heute oder nach einem zurückliegenden Ende begonnen: endet jetzt.
        const today = await tx.update(s.groupMembers).set({ validTo: now })
          .where(and(inGroups, or(isNull(s.groupMembers.validTo), gt(s.groupMembers.validTo, now)), sql`${s.groupMembers.validFrom} >= ${end}`, lt(s.groupMembers.validFrom, now))).returning({ id: s.groupMembers.id });
        ended = never.length + cut.length + today.length;
      }
      subject.memberships = ended;
      return { endedMemberships: ended, groups: groups.map((g) => g.name) };
    });
  }

  /** Offene Einladungen in Gruppen des Partners: sonst käme jemand mit einer späteren Bestätigung wieder hinein. */
  private async limitInvitations(tx: Tx, clubId: string, groupIds: Set<string>, endsOn: string, over: boolean) {
    const open = await tx.select({ id: s.clubInvitations.id, grants: s.clubInvitations.grants }).from(s.clubInvitations).where(eq(s.clubInvitations.clubId, clubId)).for("update");
    for (const inv of open) {
      const g = inv.grants as Grants;
      if (!g.groups?.some((x) => groupIds.has(x.groupId))) continue;
      const groups = over ? g.groups.filter((x) => !groupIds.has(x.groupId))
        : g.groups.map((x) => (groupIds.has(x.groupId) && !(x.validTo && x.validTo < endsOn) ? { ...x, validTo: endsOn } : x));
      const empty = !groups.length && !g.clubRole && !g.staff.length && !g.parentOfPlayerIds.length && !g.playerSelfId;
      if (empty) await tx.delete(s.clubInvitations).where(eq(s.clubInvitations.id, inv.id));
      else await tx.update(s.clubInvitations).set({ grants: { ...g, groups } }).where(eq(s.clubInvitations.id, inv.id));
    }
  }

  // ---------- Ansprechpersonen ----------

  private async assertAccount(a: ActorContext, userId: string | null | undefined) {
    if (userId && !(await personInClub(this.db, userId, a.clubId))) throw invalidInput("Person gehört nicht zum Verein");
  }

  @Post(":id/contacts")
  async addContact(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    await this.partner(this.db, a, id);
    const input = parse(partnerContactSchema, body);
    await this.assertAccount(a, input.userId);
    // Kein Name im Protokoll: es bleibt länger als die Ansprechperson.
    return writeWithAudit(this.db, a, "partner:manage", { op: "contact:add", partnerId: id }, async (tx) =>
      (await tx.insert(s.partnerContacts).values({ partnerId: id, clubId: a.clubId, ...input }).returning({ id: s.partnerContacts.id }))[0]!);
  }

  @Patch(":id/contacts/:contactId")
  async updateContact(@Param("id", uuidPipe()) id: string, @Param("contactId", uuidPipe()) contactId: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    await this.contact(a, id, contactId);
    const input = parse(partnerContactUpdateSchema, body);
    await this.assertAccount(a, input.userId);
    return writeWithAudit(this.db, a, "partner:manage", { op: "contact:update", partnerId: id, contactId, fields: Object.keys(input) }, async (tx) => {
      await tx.update(s.partnerContacts).set(input).where(eq(s.partnerContacts.id, contactId));
      return { ok: true };
    });
  }

  @Delete(":id/contacts/:contactId")
  @HttpCode(204)
  async removeContact(@Param("id", uuidPipe()) id: string, @Param("contactId", uuidPipe()) contactId: string, @Req() req: Request) {
    const a = this.manager(req);
    await this.contact(a, id, contactId);
    await writeWithAudit(this.db, a, "partner:manage", { op: "contact:delete", partnerId: id, contactId }, (tx) => tx.delete(s.partnerContacts).where(eq(s.partnerContacts.id, contactId)));
  }

  /**
   * Lädt die Ansprechperson in eine Gruppe dieses Partners ein (gleicher Weg wie „Person einladen“, deshalb auch dessen Rechte).
   * Das Konto wird verknüpft, sobald es feststeht: bei neuer E-Mail sofort, sonst mit der Bestätigung.
   */
  @Post(":id/contacts/:contactId/invite")
  async invite(@Param("id", uuidPipe()) id: string, @Param("contactId", uuidPipe()) contactId: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    if (!a.modules.has("groups") || !may(a, "user:invite") || !may(a, "group:manage")) throw new ForbiddenException();
    const c = await this.contact(a, id, contactId);
    const p = await this.partner(this.db, a, id);
    const today = await this.today(a);
    if (hasEnded(p.endsOn, today) || hasEnded(c.endsOn, today)) throw invalidInput("Die Zusammenarbeit ist beendet");
    if (!c.email) throw invalidInput("Für eine Einladung braucht die Ansprechperson eine E-Mail-Adresse");
    const { groupId, functionId } = parse(partnerInviteSchema, body);
    const [g] = await this.db.select({ id: s.groups.id }).from(s.groups).where(and(eq(s.groups.id, groupId), eq(s.groups.clubId, a.clubId), eq(s.groups.partnerId, id)));
    if (!g) throw invalidInput("Die Gruppe gehört nicht zu diesem Partner");
    const input = parse(inviteUserSchema, { email: c.email, name: c.name, groups: [{ groupId, functionId }] });
    await assertGrantsInClub(this.db, a.clubId, input);
    const subject: Record<string, unknown> = { email: input.email, name: input.name, clubRole: null, teams: [], players: [], playerSelfId: null, groups: input.groups, partnerContactId: contactId };
    await writeWithAudit(this.db, a, "user:invite", subject, async (tx) => {
      // Beendet jemand den Partner gerade, wartet die Einladung und sieht dann das Ende.
      const [now] = await tx.select({ endsOn: s.partners.endsOn }).from(s.partners).where(eq(s.partners.id, id)).for("share");
      if (!now || hasEnded(now.endsOn, today)) throw invalidInput("Die Zusammenarbeit ist beendet");
      const r = await invitePerson(tx, a.clubId, a.userId, { ...input, groups: input.groups.map((x) => ({ ...x, validTo: now.endsOn })), partnerContactIds: [contactId] });
      subject.userId = r.userId;
      subject.pendingConfirmation = !r.created;
    });
    return { ok: true };
  }

  // ---------- Absprachen ----------

  private async agreement(a: ActorContext, partnerId: string, id: string) {
    const [x] = await this.db.select().from(s.partnerAgreements)
      .where(and(eq(s.partnerAgreements.id, id), eq(s.partnerAgreements.partnerId, partnerId), eq(s.partnerAgreements.clubId, a.clubId)));
    if (!x) throw new NotFoundException();
    return x;
  }

  private assertRange(x: { validFrom?: string | null; validTo?: string | null }) {
    if (x.validFrom && x.validTo && x.validTo < x.validFrom) throw invalidInput("Das Ende liegt vor dem Beginn");
  }

  @Post(":id/agreements")
  async addAgreement(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    await this.partner(this.db, a, id);
    const input = parse(partnerAgreementSchema, body);
    this.assertRange(input);
    return writeWithAudit(this.db, a, "partner:manage", { op: "agreement:add", partnerId: id, title: input.title }, async (tx) =>
      (await tx.insert(s.partnerAgreements).values({ partnerId: id, clubId: a.clubId, createdBy: a.userId, ...input }).returning({ id: s.partnerAgreements.id }))[0]!);
  }

  @Patch(":id/agreements/:agreementId")
  async updateAgreement(@Param("id", uuidPipe()) id: string, @Param("agreementId", uuidPipe()) agreementId: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req);
    const x = await this.agreement(a, id, agreementId);
    const input = parse(partnerAgreementUpdateSchema, body);
    this.assertRange({ ...x, ...input });
    return writeWithAudit(this.db, a, "partner:manage", { op: "agreement:update", partnerId: id, agreementId, fields: Object.keys(input) }, async (tx) => {
      await tx.update(s.partnerAgreements).set({ ...input, updatedAt: new Date() }).where(eq(s.partnerAgreements.id, agreementId));
      return { ok: true };
    });
  }

  @Delete(":id/agreements/:agreementId")
  @HttpCode(204)
  async removeAgreement(@Param("id", uuidPipe()) id: string, @Param("agreementId", uuidPipe()) agreementId: string, @Req() req: Request) {
    const a = this.manager(req);
    await this.agreement(a, id, agreementId);
    await writeWithAudit(this.db, a, "partner:manage", { op: "agreement:delete", partnerId: id, agreementId }, (tx) => tx.delete(s.partnerAgreements).where(eq(s.partnerAgreements.id, agreementId)));
  }
}
