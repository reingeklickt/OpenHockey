import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { and, asc, count, desc, eq, gte, isNotNull, lte, or, sql } from "drizzle-orm";
import { ageOn, can, consentPurposeSchema, consentPurposeUpdateSchema, entryInviteSchema, localDate, MAX_CONSENT_PURPOSES, MEMBER_REQUEST_RETENTION_DAYS, memberDecisionSchema, type ActorContext, type MemberRequestKind } from "@openhockey/shared";
import { enqueueSystemMail, personInClub, schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { managesMembers, seesMembers } from "./address-book";
import { applyBulk } from "./address-bulk";
import { assertChild, assertType, dbError, endAreas, entryRow, insertArea, mayPlayers, writePerson } from "./address-write";
import { invitePerson } from "./admin.controller";
import { z } from "zod";
import { AuthGuard } from "./auth.guard";
import { removeFromClub } from "./club-leave";
import { clubTimezone } from "./event-access";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { assertLinkable, consentsOf, keepsAccess, releaseEntryInvitations, requestsOf } from "./member-access";
import { RequiresModule } from "./module-key";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
type Row = typeof s.memberRequests.$inferSelect;
const e = s.addressEntries, v = s.addressEntryPeople, r = s.memberRequests, m = s.clubMemberships, x = s.membershipAreas, p = s.consentPurposes;
const isAdmin = (a: ActorContext) => can(a, "user:invite", { type: "club", clubId: a.clubId }, new Date());
const maySettings = (a: ActorContext) => can(a, "club:settings", { type: "club", clubId: a.clubId }, new Date());

/** M27 Teil C, Seite der Geschäftsstelle: Anträge entscheiden (`member:manage`), Konten einladen (nur Admins, F6), Texte der Einwilligungen (`club:settings`). */
@ApiTags("members")
@Controller()
@UseGuards(AuthGuard)
@RequiresModule("member_area")
export class MemberRequestsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private actor(req: Request, may: (a: ActorContext) => boolean) {
    const a = requireActor(req);
    if (!may(a)) throw new ForbiddenException();
    return a;
  }
  private async today(a: ActorContext) { return localDate(new Date(), await clubTimezone(this.db, a.clubId)); }

  // ---------- Anträge ----------

  /** Offene Anträge, älteste zuerst, dazu entschiedene der letzten 90 Tage und Einträge, die Mitglieder selbst geändert haben. */
  @Get("member-requests")
  async list(@Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const rows = await this.db.select({ r, name: v.name, firstName: v.firstName, lastName: v.lastName, birthDate: v.birthDate, by: s.users.name, type: s.membershipTypes.name, area: s.areas.name, entry: e })
      .from(r).innerJoin(v, eq(v.id, r.entryId)).innerJoin(e, eq(e.id, r.entryId)).leftJoin(s.users, eq(s.users.id, r.requestedBy))
      .leftJoin(s.membershipTypes, sql`${s.membershipTypes.id}::text = ${r.wanted}->>'typeId'`).leftJoin(s.areas, sql`${s.areas.id}::text = ${r.wanted}->>'areaId'`)
      .where(and(eq(r.clubId, a.clubId), or(eq(r.status, "open"), gte(r.decidedAt, new Date(Date.now() - MEMBER_REQUEST_RETENTION_DAYS * 86_400_000)))))
      .orderBy(sql`${r.status} <> 'open'`, sql`case when ${r.status} = 'open' then ${r.createdAt} end asc`, desc(r.decidedAt)).limit(200);
    const requests = [];
    for (const { r: q, entry, name, firstName, lastName, birthDate, ...rest } of rows) {
      requests.push({
        id: q.id, entryId: q.entryId, kind: q.kind, wanted: q.wanted, createdAt: q.createdAt, status: q.status, decidedAt: q.decidedAt, effectiveOn: q.effectiveOn, note: q.note, name, ...rest,
        before: q.status !== "open" ? null : q.kind === "name" ? `${firstName} ${lastName}` : q.kind === "birth_date" ? birthDate : null,
        // Name und Geburtsdatum eines Athleten ändert nur, wer auch den Kader pflegt (F1).
        canDecide: !(entry.playerId && (q.kind === "name" || q.kind === "birth_date")) || mayPlayers(a),
        keepsAccess: q.kind === "exit" && q.status === "open" && (await keepsAccess(this.db, entry)),
      });
    }
    const changed = await this.db.select({ id: e.id, name: v.name, at: e.selfChangedAt }).from(e).innerJoin(v, eq(v.id, e.id)).where(and(eq(e.clubId, a.clubId), isNotNull(e.selfChangedAt))).orderBy(asc(e.selfChangedAt)).limit(200);
    return { today: await this.today(a), requests, changed };
  }

  /**
   * Antrag annehmen oder ablehnen. Annehmen ändert den Eintrag in derselben Transaktion. Über einen Austritt entscheidet der Verein nicht (§ 39 BGB):
   * Er trägt ihn ein, und wenn die Satzung einen anderen Tag verlangt, mit Begründung.
   */
  @Post("member-requests/:id/decide")
  @HttpCode(200)
  async decide(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const input = parse(memberDecisionSchema, body);
    const today = await this.today(a);
    const [found] = await this.db.select({ entryId: r.entryId }).from(r).where(and(eq(r.id, id), eq(r.clubId, a.clubId)));
    if (!found) throw new NotFoundException();
    const subject: Record<string, unknown> = { op: input.accept ? "request:accept" : "request:decline", addressEntryId: found.entryId, requestId: id };
    return writeWithAudit(this.db, a, "member:manage", subject, async (tx) => {
      // Wie überall erst der Eintrag, dann der Antrag; zwei gleichzeitige Entscheidungen laufen so nacheinander.
      await entryRow(tx, a, found.entryId, true);
      const [q] = await tx.select().from(r).where(and(eq(r.id, id), eq(r.entryId, found.entryId))).for("update");
      if (!q) throw new NotFoundException();
      if (q.status !== "open") throw new ConflictException("Über diesen Antrag wurde schon entschieden.");
      subject.request = q.kind;
      if (q.kind === "exit" && !input.accept) throw invalidInput("Ein Austritt lässt sich nicht ablehnen, nur mit einem anderen Tag eintragen");
      let effectiveOn = !input.accept || q.kind === "name" || q.kind === "birth_date" ? null : input.effectiveOn ?? q.wanted.on ?? today;
      if (q.kind === "exit" && effectiveOn !== q.wanted.on && !input.note) throw invalidInput("Bitte kurz begründen, warum ein anderer Tag gilt");
      if (input.accept) effectiveOn = (await this.carryOut(tx, a, q, effectiveOn ?? today, today)) ?? effectiveOn;
      await tx.update(r).set({ status: input.accept ? "accepted" : "declined", decidedBy: a.userId, decidedAt: new Date(), effectiveOn, note: input.note ?? null }).where(eq(r.id, id));
      const [who] = await tx.select({ name: v.name }).from(v).where(eq(v.id, q.entryId));
      if (q.requestedBy) await enqueueSystemMail(tx, a.clubId, [q.requestedBy], "member_request_decided", { request: q.kind satisfies MemberRequestKind, name: who!.name, accepted: input.accept, on: effectiveOn, leave: q.wanted.join === false, note: input.note ?? null });
      return { ok: true };
    });
  }

  /** Ergebnis: der tatsächliche letzte Tag, wenn er schon vorher feststand. */
  private async carryOut(tx: Tx, a: ActorContext, q: Row, day: string, today: string): Promise<string | void> {
    const w = q.wanted, id = q.entryId;
    if (q.kind === "name" || q.kind === "birth_date") {
      const set = await writePerson(tx, a, await entryRow(tx, a, id), q.kind === "name" ? { firstName: w.firstName, lastName: w.lastName } : { birthDate: w.birthDate });
      await tx.update(e).set({ ...set, updatedAt: new Date(), updatedBySelf: false }).where(eq(e.id, id)).catch((err) => dbError(err));
      if (q.kind === "birth_date") await assertChild(tx, id, today);
      return;
    }
    const at = <T extends typeof m | typeof x>(t: T) => and(eq(t.entryId, id), lte(t.validFrom, day), or(sql`${t.validTo} is null`, gte(t.validTo, day)));
    const [now] = await tx.select().from(m).where(at(m));
    if (!now && q.kind === "exit") {
      // Hat die Geschäftsstelle die Mitgliedschaft schon selbst beendet oder gelöscht, gibt es nichts mehr einzutragen; der Antrag wird trotzdem erledigt.
      const [last] = await tx.select({ validTo: m.validTo }).from(m).where(eq(m.entryId, id)).orderBy(desc(m.validFrom)).limit(1);
      if (!last) return;
      if (last.validTo && last.validTo < day) return last.validTo;
    }
    if (!now) throw new ConflictException("An diesem Tag läuft keine Mitgliedschaft.");
    if (q.kind === "type") {
      await assertType(tx, a, w.typeId!);
      if (now.typeId === w.typeId) throw new ConflictException("Diese Mitgliedsart gilt schon.");
      await applyBulk(tx, a, { kind: "type", typeId: w.typeId!, validFrom: day }, [{ id, row: now.id, from: now.validFrom, to: now.validTo }]);
      return;
    }
    if (q.kind === "area" && w.join) {
      // Schließt eine weitere Mitgliedschaft an (z. B. eine andere Art ab nächstem Jahr), läuft die Abteilung mit ihr weiter.
      const [last] = await tx.select({ validTo: m.validTo }).from(m).where(eq(m.entryId, id)).orderBy(desc(m.validFrom)).limit(1);
      await insertArea(tx, a, id, { areaId: w.areaId!, validFrom: day, validTo: last!.validTo });
      return;
    }
    if (q.kind === "area") {
      const done = await tx.update(x).set({ validTo: day }).where(and(at(x), eq(x.areaId, w.areaId!))).returning({ id: x.id });
      if (!done.length) throw new ConflictException("Diese Abteilung ist nicht eingetragen.");
      return;
    }
    // Austritt: Die laufende Mitgliedschaft endet an dem Tag, eine schon eingetragene spätere fällt weg.
    await tx.delete(m).where(and(eq(m.entryId, id), sql`${m.validFrom} > ${day}`));
    await tx.update(m).set({ validTo: day }).where(eq(m.id, now.id));
    await endAreas(tx, id, day);
  }

  // ---------- Am Eintrag ----------

  /** Was der Mitgliederbereich auf der Seite eines Eintrags ergänzt: Konto, Anträge, Einwilligungen. */
  @Get("address-entries/:id/member-area")
  async entry(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.actor(req, seesMembers);
    const entry = await entryRow(this.db, a, id);
    const [who] = await this.db.select({ birthDate: v.birthDate }).from(v).where(eq(v.id, id));
    const age = who!.birthDate ? ageOn(new Date(who!.birthDate), new Date(await this.today(a))) : null;
    const [account] = entry.userId ? await this.db.select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, entry.userId)) : [];
    const [invited] = await this.db.select({ expiresAt: s.clubInvitations.expiresAt, email: s.clubInvitations.email }).from(s.clubInvitations).where(and(eq(s.clubInvitations.clubId, a.clubId), sql`${s.clubInvitations.grants}->>'addressEntryId' = ${id}`)).limit(1);
    const blocked = await assertLinkable(this.db, a.clubId, id).then(() => null, (err: Error) => err.message);
    return {
      // E-Mail und Name des Kontos sehen nur Admins, wie in der Personenliste.
      account: account ? (isAdmin(a) ? account : { name: null, email: null }) : null, invitedUntil: invited?.expiresAt ?? null, invitedEmail: isAdmin(a) ? invited?.email ?? null : null,
      canInvite: isAdmin(a) && !entry.userId && !blocked, canUnlink: isAdmin(a) && !!entry.userId,
      selfChangedAt: entry.selfChangedAt, updatedBySelf: entry.updatedBySelf, updatedAt: entry.updatedAt, keepsAccess: await keepsAccess(this.db, entry),
      requests: (await requestsOf(this.db, id)).filter((q) => q.status === "open").length,
      consents: (await consentsOf(this.db, a.clubId, entry, age, a.parentProxyAgeLimit)).map(({ id: pid, name, valid, version, self, guardian }) => {
        const given = [self, guardian].filter((g) => g !== null).sort((g, h) => +g.at - +h.at);
        return { id: pid, name, valid, at: given.at(-1)?.at ?? null, outdated: given.some((g) => g.version !== version) };
      }),
    };
  }

  /** Nur Admins laden ein (`user:invite` ist nie vergebbar). Die Einladung nennt nur den Eintrag und keine Rolle. */
  @Post("address-entries/:id/invite")
  async invite(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, isAdmin);
    const input = parse(entryInviteSchema, body);
    await entryRow(this.db, a, id);
    const subject: Record<string, unknown> = { addressEntryId: id };
    await writeWithAudit(this.db, a, "user:invite", subject, async (tx) => {
      const { entry, name } = await assertLinkable(tx, a.clubId, id, true);
      if (entry.userId) throw new ConflictException("An diesem Eintrag hängt schon ein Konto.");
      const email = input.email ?? entry.email;
      if (!email) throw invalidInput("Am Eintrag steht keine E-Mail. Bitte eine angeben.");
      await releaseEntryInvitations(tx, a.clubId, [id]);
      const done = await invitePerson(tx, a.clubId, a.userId, { email, name, parentOfPlayerIds: [], staff: [], groups: [], addressEntryId: id });
      Object.assign(subject, { email, name, userId: done.userId, pendingConfirmation: !done.created });
    });
    return { ok: true };
  }

  /** Konto vom Eintrag lösen, z. B. nach einer falsch eingegebenen E-Mail. Gehört es danach nicht mehr zum Verein, endet alles Übrige wie beim Entfernen. */
  @Delete("address-entries/:id/account")
  @HttpCode(204)
  async unlink(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.actor(req, isAdmin);
    const subject: Record<string, unknown> = { op: "member-account:unlink", addressEntryId: id };
    await writeWithAudit(this.db, a, "user:invite", subject, async (tx) => {
      const { userId } = await entryRow(tx, a, id, true);
      if (!userId) throw new NotFoundException();
      subject.userId = userId;
      await tx.update(e).set({ userId: null }).where(eq(e.id, id));
      if (!(await personInClub(tx, userId, a.clubId))) await removeFromClub(tx, userId, a.clubId, new Date());
    });
  }

  /** „Angesehen“: nur Änderungen bis `until`, dem Stand auf der Seite; eine gerade erst gespeicherte bleibt offen. Ändert keine Angabe, deshalb ohne Eintrag im Protokoll. */
  @Post("address-entries/:id/seen")
  @HttpCode(200)
  async seen(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, managesMembers);
    const { until } = parse(z.object({ until: z.iso.datetime() }).strict(), body);
    await this.db.update(e).set({ selfChangedAt: null }).where(and(eq(e.id, id), eq(e.clubId, a.clubId), sql`date_trunc('milliseconds', ${e.selfChangedAt}) <= ${until}::timestamptz`));
    return { ok: true };
  }

  // ---------- Einwilligungen: Zwecke und Texte ----------

  @Get("consent-purposes")
  async purposes(@Req() req: Request) {
    const a = this.actor(req, seesMembers);
    const rows = await this.db.select({ id: p.id, name: p.name, text: p.text, version: p.version, archivedAt: p.archivedAt }).from(p).where(eq(p.clubId, a.clubId)).orderBy(asc(p.sort), asc(p.name));
    return { canEdit: maySettings(a), purposes: rows.map(({ archivedAt, ...y }) => ({ ...y, archived: archivedAt !== null })) };
  }

  private taken(err: unknown): never {
    if (pgCode(err) === "23505") throw new ConflictException("Diesen Namen gibt es schon");
    throw err;
  }

  @Post("consent-purposes")
  async addPurpose(@Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, maySettings);
    const input = parse(consentPurposeSchema, body);
    return writeWithAudit(this.db, a, "club:settings", { op: "member-settings", name: input.name }, async (tx) => {
      await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, a.clubId)).for("update");
      const [n] = await tx.select({ n: count(), last: sql<number>`coalesce(max(${p.sort}), 0)::int` }).from(p).where(eq(p.clubId, a.clubId));
      if (n!.n >= MAX_CONSENT_PURPOSES) throw invalidInput(`Höchstens ${MAX_CONSENT_PURPOSES} Einwilligungen`);
      return (await tx.insert(p).values({ clubId: a.clubId, ...input, sort: n!.last + 10 }).returning({ id: p.id }).catch((err) => this.taken(err)))[0]!;
    });
  }

  /** Ein neuer Text ist eine neue Fassung; erteilte Einwilligungen gelten für den alten Wortlaut weiter, bis jemand neu zustimmt oder widerruft. */
  @Patch("consent-purposes/:id")
  async updatePurpose(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.actor(req, maySettings);
    const { archived, ...set } = parse(consentPurposeUpdateSchema, body);
    const subject: Record<string, unknown> = { op: "member-settings", id };
    return writeWithAudit(this.db, a, "club:settings", subject, async (tx) => {
      const [old] = await tx.select().from(p).where(and(eq(p.id, id), eq(p.clubId, a.clubId))).for("update");
      if (!old) throw new NotFoundException();
      subject.name = set.name ?? old.name;
      await tx.update(p).set({ ...set, version: old.version + (set.text !== undefined && set.text !== old.text ? 1 : 0), ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) })
        .where(eq(p.id, id)).catch((err) => this.taken(err));
      return { ok: true };
    });
  }
}
