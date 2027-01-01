import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { and, asc, count, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  adjustmentSchema, allocationSchema, claimState, daySchema, FINANCE_FILE_TYPES, FINANCE_PAGE_SIZE, financeCategorySchema, financeCategoryUpdateSchema, financePartyListSchema, financePartySchema, financePartyUpdateSchema,
  financeSettingsSchema, fiscalYearSchema, fiscalYearUpdateSchema, holdConfirmSchema, holdInvoiceSchema, localDate, moneyAccountSchema, moneyAccountUpdateSchema, paymentReverseSchema, paymentSchema, taxStatusSchema,
} from "@openhockey/shared";
import { clubAdminIds, enqueueSystemMail, schema as s, type Db, type Tx } from "@openhockey/db";
import { seesMembers } from "./address-book";
import { AuthGuard } from "./auth.guard";
import { clubTimezone } from "./event-access";
import { allocate, banksFinance, checkBank, claimRow, financeWrite, managesFinance, nextNumber, numbersOf, openParty, partyCredit, partyRow, releaseAllocations, seesFinance, shortIban } from "./finance";
import { confirmHold, holdState, recreateInvoice } from "./finance-hold";
import { fileType, sendFinanceFile } from "./finance-files";
import { invalidInput, parse, pgCode, requireActor, uuidPipe } from "./http";
import { RequiresModule } from "./module-key";
import { likePattern } from "./person-list";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0];
const p = s.financeParties, pay = s.payments, pb = s.paymentBalances, cb = s.claimBalances;
const fileQuery = z.object({ name: z.string().trim().min(1).max(160), docDate: daySchema });

/** Doppelte Namen, überlappende Jahre und Tage, die es schon gibt. */
function conflict(text: string) { return (e: unknown): never => { if (["23505", "23P01"].includes(pgCode(e) ?? "")) throw new ConflictException(text); throw e; }; }

/**
 * M29 Teil A: Kern der Finanzen (docs/Finanzen-Plan.md). Sehen mit `finance:view`, ändern mit `finance:manage`, Bankverbindungen des Vereins
 * nur mit `finance:bank`. Vorgänge mit Geld brauchen den Header `Idempotency-Key`. Belege werden nie geändert, sondern mit Gegenzeilen berichtigt.
 */
@ApiTags("finance")
@Controller("finance")
@UseGuards(AuthGuard)
@RequiresModule("finance")
export class FinanceController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private viewer(req: Request) { const a = requireActor(req); if (!seesFinance(a)) throw new ForbiddenException(); return a; }
  private manager(req: Request) { const a = requireActor(req); if (!managesFinance(a)) throw new ForbiddenException(); return a; }
  private banker(req: Request) { const a = requireActor(req); if (!banksFinance(a)) throw new ForbiddenException(); return a; }
  private async today(clubId: string) { return localDate(new Date(), await clubTimezone(this.db, clubId)); }

  // ---------- Überblick ----------

  @Get("overview")
  async overview(@Req() req: Request) {
    const a = this.viewer(req), { clubId } = a;
    const today = await this.today(clubId);
    const [settings] = await this.db.select().from(s.financeSettings).where(eq(s.financeSettings.clubId, clubId));
    const ages = (await this.db.execute<{ age: "notDue" | "upTo30" | "over30"; n: string; open: string }>(sql`select case when due_on >= ${today} then 'notDue' when due_on >= ${today}::date - 30 then 'upTo30' else 'over30' end as age,
      count(*) as n, sum(open) as open from claim_balances where club_id = ${clubId} and direction = 'receivable' and open > 0 group by 1`)).rows;
    const of = (k: string) => { const r = ages.find((x) => x.age === k); return { count: Number(r?.n ?? 0), open: Number(r?.open ?? 0) }; };
    const invoices = a.modules.has("invoices");
    const [drafts] = invoices ? await this.db.select({ n: count() }).from(s.invoices).where(and(eq(s.invoices.clubId, clubId), eq(s.invoices.status, "draft"))) : [];
    const [unassigned] = (await this.db.execute<{ n: string; rest: string }>(sql`select count(*) as n, coalesce(sum(credit), 0) as rest from (select sum(amount - allocated) as credit from payment_balances where club_id = ${clubId} group by party_id having sum(amount - allocated) > 0) x`)).rows;
    const [accounts] = await this.db.select({ n: count() }).from(s.moneyAccounts).where(and(eq(s.moneyAccounts.clubId, clubId), isNull(s.moneyAccounts.archivedAt)));
    const [tax] = await this.db.select({ n: count() }).from(s.financeTaxStatus).where(and(eq(s.financeTaxStatus.clubId, clubId), lte(s.financeTaxStatus.validFrom, today)));
    const [anyInvoice] = await this.db.select({ n: count() }).from(s.invoices).where(eq(s.invoices.clubId, clubId));
    return {
      today, hold: !!settings?.holdSince, canManage: managesFinance(a), canBank: banksFinance(a),
      claims: { notDue: of("notDue"), upTo30: of("upTo30"), over30: of("over30") },
      drafts: drafts?.n ?? 0, credits: { count: Number(unassigned!.n), amount: Number(unassigned!.rest) },
      setup: {
        sender: !!(settings?.legalName && settings.street && settings.postalCode && settings.city && (settings.taxNumber || settings.vatId)),
        tax: tax!.n > 0, account: accounts!.n > 0, invoice: anyInvoice!.n > 0,
      },
    };
  }

  // ---------- Einstellungen ----------

  @Get("settings")
  async settings(@Req() req: Request) {
    const a = requireActor(req), { clubId } = a, bank = banksFinance(a);
    if (!seesFinance(a) && !bank) throw new ForbiddenException();
    const today = await this.today(clubId);
    const [row] = await this.db.select().from(s.financeSettings).where(eq(s.financeSettings.clubId, clubId));
    const { clubId: _, hold: _h, holdSince, ...settings } = row ?? { clubId, hold: null, holdSince: null, legalName: null, street: null, postalCode: null, city: null, country: "DE", taxNumber: null, vatId: null, fiscalYearStart: "01-01", duesYearStart: "01-01", paymentDays: 14, invoiceNote: null, highTurnover: false };
    const accounts = await this.db.select({ id: s.moneyAccounts.id, kind: s.moneyAccounts.kind, name: s.moneyAccounts.name, holder: s.moneyAccounts.holder, iban: s.moneyAccounts.iban, bic: s.moneyAccounts.bic, archivedAt: s.moneyAccounts.archivedAt })
      .from(s.moneyAccounts).where(eq(s.moneyAccounts.clubId, clubId)).orderBy(asc(s.moneyAccounts.kind), asc(s.moneyAccounts.name));
    return {
      today, canManage: managesFinance(a), canBank: bank, hold: !!holdSince, settings,
      accounts: accounts.map((x) => ({ ...x, iban: bank ? x.iban : shortIban(x.iban), bic: bank ? x.bic : null })),
      taxStatus: await this.db.select({ id: s.financeTaxStatus.id, validFrom: s.financeTaxStatus.validFrom, smallBusiness: s.financeTaxStatus.smallBusiness, taxation: s.financeTaxStatus.taxation, vatReturns: s.financeTaxStatus.vatReturns })
        .from(s.financeTaxStatus).where(eq(s.financeTaxStatus.clubId, clubId)).orderBy(desc(s.financeTaxStatus.validFrom)),
      fiscalYears: await this.db.select({ id: s.fiscalYears.id, startsOn: s.fiscalYears.startsOn, endsOn: s.fiscalYears.endsOn, stillNeeded: s.fiscalYears.stillNeeded }).from(s.fiscalYears).where(eq(s.fiscalYears.clubId, clubId)).orderBy(desc(s.fiscalYears.startsOn)),
      categories: await this.db.select({ id: s.financeCategories.id, name: s.financeCategories.name, sphere: s.financeCategories.sphere, taxRate: s.financeCategories.taxRate, taxReason: s.financeCategories.taxReason, archivedAt: s.financeCategories.archivedAt })
        .from(s.financeCategories).where(eq(s.financeCategories.clubId, clubId)).orderBy(asc(s.financeCategories.sort), asc(s.financeCategories.name)),
    };
  }

  @Patch("settings")
  async updateSettings(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(financeSettingsSchema, body);
    return financeWrite(this.db, a, { op: "settings", subject: { fields: Object.keys(v) } }, async ({ tx }) => {
      await tx.update(s.financeSettings).set(v).where(eq(s.financeSettings.clubId, a.clubId));
      return { ok: true };
    });
  }

  @Post("tax-status")
  async addTaxStatus(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(taxStatusSchema, body);
    return financeWrite(this.db, a, { op: "tax-status:add", subject: { ...v } }, async ({ tx }) => {
      const [r] = await tx.insert(s.financeTaxStatus).values({ clubId: a.clubId, ...v }).returning({ id: s.financeTaxStatus.id }).catch(conflict("Für diesen Tag gibt es schon eine Angabe."));
      return { id: r!.id };
    });
  }

  @Delete("tax-status/:id")
  async removeTaxStatus(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.manager(req);
    return financeWrite(this.db, a, { op: "tax-status:delete" }, async ({ tx, subject }) => {
      const [r] = await tx.delete(s.financeTaxStatus).where(and(eq(s.financeTaxStatus.id, id), eq(s.financeTaxStatus.clubId, a.clubId))).returning();
      if (!r) throw new NotFoundException();
      subject.validFrom = r.validFrom;
      return { ok: true };
    });
  }

  @Post("fiscal-years")
  async addFiscalYear(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(fiscalYearSchema, body);
    return financeWrite(this.db, a, { op: "fiscal-year:add", subject: { ...v } }, async ({ tx }) => {
      const [r] = await tx.insert(s.fiscalYears).values({ clubId: a.clubId, ...v }).returning({ id: s.fiscalYears.id }).catch(conflict("Der Zeitraum überschneidet sich mit einem anderen Geschäftsjahr."));
      return { id: r!.id };
    });
  }

  @Patch("fiscal-years/:id")
  async updateFiscalYear(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(fiscalYearUpdateSchema, body);
    return financeWrite(this.db, a, { op: "fiscal-year:update", subject: { ...v } }, async ({ tx, subject }) => {
      const [r] = await tx.update(s.fiscalYears).set(v).where(and(eq(s.fiscalYears.id, id), eq(s.fiscalYears.clubId, a.clubId))).returning();
      if (!r) throw new NotFoundException();
      subject.startsOn = r.startsOn;
      return { ok: true };
    });
  }

  @Delete("fiscal-years/:id")
  async removeFiscalYear(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.manager(req);
    return financeWrite(this.db, a, { op: "fiscal-year:delete" }, async ({ tx, subject }) => {
      const [r] = await tx.delete(s.fiscalYears).where(and(eq(s.fiscalYears.id, id), eq(s.fiscalYears.clubId, a.clubId))).returning();
      if (!r) throw new NotFoundException();
      subject.startsOn = r.startsOn;
      return { ok: true };
    });
  }

  @Post("categories")
  async addCategory(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(financeCategorySchema, body);
    return financeWrite(this.db, a, { op: "category:add", subject: { name: v.name } }, async ({ tx }) => {
      const [r] = await tx.insert(s.financeCategories).values({ clubId: a.clubId, ...v, sort: sql`(select coalesce(max(sort), 0) + 10 from finance_categories where club_id = ${a.clubId})` })
        .returning({ id: s.financeCategories.id }).catch(conflict("Diesen Namen gibt es schon."));
      return { id: r!.id };
    });
  }

  @Patch("categories/:id")
  async updateCategory(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), { archived, ...v } = parse(financeCategoryUpdateSchema, body);
    return financeWrite(this.db, a, { op: "category:update" }, async ({ tx, subject }) => {
      const [r] = await tx.update(s.financeCategories).set({ ...v, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) })
        .where(and(eq(s.financeCategories.id, id), eq(s.financeCategories.clubId, a.clubId))).returning().catch(conflict("Diesen Namen gibt es schon."));
      if (!r) throw new NotFoundException();
      subject.name = r.name;
      return { ok: true };
    });
  }

  /** Neue oder geänderte IBAN: Mail an alle Admins und alle mit diesem Recht, auch an die Person selbst. So fällt eine Umleitung von Geld auf. */
  private async ibanNotice(tx: Tx, clubId: string, byId: string, account: string) {
    const { groupMembers: m, groups: g, groupGrants: r } = s;
    const holders = await tx.selectDistinct({ id: m.userId }).from(m).innerJoin(g, eq(g.id, m.groupId)).innerJoin(r, and(eq(r.groupId, g.id), or(isNull(r.functionId), eq(r.functionId, m.functionId))))
      .where(and(eq(g.clubId, clubId), eq(r.action, "finance:bank"), lte(m.validFrom, new Date()), or(isNull(m.validTo), sql`${m.validTo} > now()`)));
    await enqueueSystemMail(tx, clubId, [...await clubAdminIds(tx, clubId), ...holders.map((x) => x.id)], "finance_iban_changed", { personId: byId, account });
  }

  @Post("accounts")
  async addAccount(@Body() body: unknown, @Req() req: Request) {
    const a = this.banker(req), v = parse(moneyAccountSchema, body);
    checkBank(v);
    return financeWrite(this.db, a, { op: "account:add", action: "finance:bank", subject: { name: v.name } }, async ({ tx }) => {
      const [r] = await tx.insert(s.moneyAccounts).values({ clubId: a.clubId, ...v }).returning({ id: s.moneyAccounts.id }).catch(conflict("Diesen Namen gibt es schon."));
      if (v.iban) await this.ibanNotice(tx, a.clubId, a.userId, v.name);
      return { id: r!.id };
    });
  }

  @Patch("accounts/:id")
  async updateAccount(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.banker(req), { archived, ...v } = parse(moneyAccountUpdateSchema, body);
    checkBank(v);
    return financeWrite(this.db, a, { op: "account:update", action: "finance:bank" }, async ({ tx, subject }) => {
      const where = and(eq(s.moneyAccounts.id, id), eq(s.moneyAccounts.clubId, a.clubId));
      const [before] = await tx.select().from(s.moneyAccounts).where(where);
      if (!before) throw new NotFoundException();
      if (v.iban !== undefined && (before.kind === "bank") !== (v.iban !== null)) throw invalidInput("Ein Bankkonto braucht eine IBAN, eine Kasse hat keine");
      const [r] = await tx.update(s.moneyAccounts).set({ ...v, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) }).where(where).returning().catch(conflict("Diesen Namen gibt es schon."));
      Object.assign(subject, { name: r!.name, ibanChanged: r!.iban !== before.iban });
      if (r!.iban && r!.iban !== before.iban) await this.ibanNotice(tx, a.clubId, a.userId, r!.name);
      return { ok: true };
    });
  }

  // ---------- Zahler und Empfänger ----------

  @Get("parties")
  async parties(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const a = this.viewer(req), f = parse(financePartyListSchema, query);
    // Ausgeschrieben: In der Auswahl lässt Drizzle bei nur einer Tabelle deren Namen weg, dann wäre `id` die Spalte der inneren Abfrage.
    const self = sql.raw("finance_parties.id");
    const credit = sql<number>`(select coalesce(sum(b.amount - b.allocated), 0) from payment_balances b where b.club_id = ${a.clubId} and b.party_id = ${self})`.mapWith(Number);
    const where = and(eq(p.clubId, a.clubId), f.credit ? sql`${credit} > 0` : undefined, f.q ? or(sql`lower(${p.name}) like ${likePattern(f.q)} escape '\\'`, sql`lower(${p.city}) like ${likePattern(f.q)} escape '\\'`, sql`${p.number}::text = ${f.q}`) : f.credit ? undefined : isNull(p.blockedAt));
    const [total] = await this.db.select({ n: count() }).from(p).where(where);
    const rows = await this.db.select({
      id: p.id, number: p.number, name: p.name, city: p.city, blocked: sql<boolean>`${p.blockedAt} is not null`, entryId: p.entryId,
      open: sql<number>`(select coalesce(sum(c.open), 0) from claim_balances c where c.club_id = ${a.clubId} and coalesce(c.payer_id, c.party_id) = ${self})`.mapWith(Number),
      credit,
    }).from(p).where(where).orderBy(sql`lower(${p.name})`, asc(p.id)).limit(FINANCE_PAGE_SIZE).offset((f.page - 1) * FINANCE_PAGE_SIZE);
    return { total: total!.n, pageSize: FINANCE_PAGE_SIZE, canManage: managesFinance(a), canPickMembers: managesFinance(a) && seesMembers(a), parties: rows };
  }

  /** Aus dem Adressbuch (nur wer es sehen darf) oder von Hand. Zum selben Eintrag gibt es höchstens eine Zeile, ein zweites Mal kommt dieselbe zurück. */
  @Post("parties")
  async addParty(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(financePartySchema, body);
    if ("entryId" in v) {
      if (!seesMembers(a)) throw new ForbiddenException();
      const known = () => this.db.select({ id: p.id }).from(p).where(and(eq(p.clubId, a.clubId), eq(p.entryId, v.entryId))).limit(1);
      const [there] = await known();
      if (there) return { id: there.id };
    }
    return financeWrite(this.db, a, { op: "party:add" }, async ({ tx, subject }) => {
      let values: Omit<typeof p.$inferInsert, "clubId" | "number">;
      if ("entryId" in v) {
        const e = s.addressEntries;
        const [x] = await tx.select({ id: e.id, name: s.addressEntryPeople.name, street: e.street, postalCode: e.postalCode, city: e.city, country: e.country, email: e.email })
          .from(e).innerJoin(s.addressEntryPeople, eq(s.addressEntryPeople.id, e.id)).where(and(eq(e.id, v.entryId), eq(e.clubId, a.clubId)));
        if (!x) throw new NotFoundException("Eintrag nicht gefunden.");
        const [there] = await tx.select({ id: p.id }).from(p).where(and(eq(p.clubId, a.clubId), eq(p.entryId, x.id))).limit(1);
        if (there) return { id: there.id };
        const { id: entryId, ...rest } = x;
        values = { entryId, ...rest };
      } else values = v;
      const [r] = await tx.insert(p).values({ ...values, clubId: a.clubId, number: await nextNumber(tx, a.clubId, "party") }).returning({ id: p.id, number: p.number });
      Object.assign(subject, { partyId: r!.id, partyNumber: r!.number });
      return { id: r!.id };
    });
  }

  @Get("parties/:id")
  async party(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.viewer(req), { clubId } = a, today = await this.today(clubId);
    const { clubId: _, blockedAt, ...row } = await partyRow(this.db, clubId, id);
    const claims = await this.db.select().from(cb).where(and(eq(cb.clubId, clubId), or(eq(cb.partyId, id), eq(cb.payerId, id)))).orderBy(desc(cb.issuedOn), desc(cb.id)).limit(200);
    const payments = await this.db.select({ id: pay.id, paidOn: pay.paidOn, amount: pay.amount, text: pay.text, account: s.moneyAccounts.name, reversesId: pay.reversesId, reversed: pb.reversed, rest: pb.rest })
      .from(pay).innerJoin(pb, eq(pb.id, pay.id)).innerJoin(s.moneyAccounts, eq(s.moneyAccounts.id, pay.accountId)).where(and(eq(pay.clubId, clubId), eq(pay.partyId, id))).orderBy(desc(pay.paidOn), desc(pay.createdAt)).limit(200);
    const allocations = payments.length ? await this.db.select({ id: s.paymentAllocations.id, paymentId: s.paymentAllocations.paymentId, claimId: s.paymentAllocations.claimId, amount: s.paymentAllocations.amount }).from(s.paymentAllocations)
      .where(and(inArray(s.paymentAllocations.paymentId, payments.map((x) => x.id)), isNull(s.paymentAllocations.reversesId), sql`not exists (select 1 from payment_allocations r where r.reverses_id = ${s.paymentAllocations.id})`)) : [];
    const numbers = await numbersOf(this.db, [...new Set([...claims.map((c) => c.id), ...allocations.map((x) => x.claimId)])]);
    const files = await this.db.select({ id: s.financeFiles.id, name: s.financeFiles.name, mime: s.financeFiles.mime, size: s.financeFiles.size, docDate: s.financeFiles.docDate }).from(s.financeFiles)
      .where(and(eq(s.financeFiles.clubId, clubId), eq(s.financeFiles.partyId, id))).orderBy(desc(s.financeFiles.docDate), desc(s.financeFiles.createdAt)).limit(200);
    return {
      today, canManage: managesFinance(a), blocked: !!blockedAt, ...row, entryId: seesMembers(a) ? row.entryId : null, linked: !!row.entryId, credit: await partyCredit(this.db, clubId, id),
      claims: claims.map((c) => ({ id: c.id, invoice: numbers.get(c.id) ?? null, amount: c.amount, open: c.open, issuedOn: c.issuedOn, dueOn: c.dueOn, state: claimState(c), paysOther: c.partyId !== id })),
      payments: payments.map((x) => ({ ...x, allocations: allocations.filter((l) => l.paymentId === x.id).map((l) => ({ id: l.id, amount: l.amount, claimId: l.claimId, invoice: numbers.get(l.claimId) ?? null })) })), files,
    };
  }

  /** Nur ohne Verknüpfung: Sonst gelten die Angaben aus dem Adressbuch. */
  @Patch("parties/:id")
  async updateParty(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(financePartyUpdateSchema, body);
    return financeWrite(this.db, a, { op: "party:update", subject: { partyId: id, fields: Object.keys(v) } }, async ({ tx, subject }) => {
      const row = await openParty(tx, a.clubId, id);
      if (row.entryId) throw new ConflictException("Name und Anschrift kommen aus dem Adressbuch. Bitte dort ändern.");
      subject.partyNumber = row.number;
      await tx.update(p).set(v).where(eq(p.id, id));
      return { ok: true };
    });
  }

  // ---------- Belege ----------

  /** Der Body ist die Datei selbst; die Art bestimmt der Inhalt, nicht der Name. */
  @Put("parties/:id/files")
  async addFile(@Param("id", uuidPipe()) id: string, @Query() query: Record<string, unknown>, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), q = parse(fileQuery, query);
    if (!Buffer.isBuffer(body) || !body.length) throw invalidInput("Die Datei ist leer.");
    const mime = fileType(body, q.name);
    if (!mime) throw invalidInput("Nur PDF, JPG, PNG, XML oder CSV.");
    const sha256 = createHash("sha256").update(body).digest("hex");
    return financeWrite(this.db, a, { op: "file:add", subject: { partyId: id, sha256 } }, async ({ tx, subject, today }) => {
      if (q.docDate > today) throw invalidInput("docDate: Das Datum liegt in der Zukunft");
      subject.partyNumber = (await partyRow(tx, a.clubId, id)).number;
      const f = s.financeFiles;
      const [same] = await tx.select({ id: f.id }).from(f).where(and(eq(f.clubId, a.clubId), eq(f.partyId, id), eq(f.sha256, sha256)));
      if (same) throw new ConflictException("Diese Datei liegt hier schon.");
      const [r] = await tx.insert(f).values({ clubId: a.clubId, partyId: id, name: q.name, mime, size: body.length, sha256, data: body, docDate: q.docDate }).returning({ id: f.id });
      subject.fileId = r!.id;
      return { id: r!.id, mime, ext: FINANCE_FILE_TYPES[mime] };
    });
  }

  @Get("files/:id")
  async file(@Param("id", uuidPipe()) id: string, @Req() req: Request, @Res() res: Response) {
    const a = this.viewer(req);
    const [f] = await this.db.select().from(s.financeFiles).where(and(eq(s.financeFiles.id, id), eq(s.financeFiles.clubId, a.clubId)));
    if (!f) throw new NotFoundException();
    sendFinanceFile(res, f.name, f.mime, f.data);
  }

  // ---------- Zahlungen ----------

  @Post("payments")
  async addPayment(@Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(paymentSchema, body);
    return financeWrite(this.db, a, { op: v.amount > 0 ? "payment:add" : "payment:payout", money: { key, input: v }, subject: { partyId: v.partyId, amount: v.amount, paidOn: v.paidOn } }, async (c) => {
      const party = await partyRow(c.tx, a.clubId, v.partyId);
      if (v.paidOn > c.today) throw invalidInput("paidOn: Das Datum liegt in der Zukunft");
      const [account] = await c.tx.select({ id: s.moneyAccounts.id }).from(s.moneyAccounts).where(and(eq(s.moneyAccounts.id, v.accountId), eq(s.moneyAccounts.clubId, a.clubId), isNull(s.moneyAccounts.archivedAt)));
      if (!account) throw invalidInput("accountId: Dieses Konto gibt es nicht mehr.");
      if (v.amount < 0 && -v.amount > await partyCredit(c.tx, a.clubId, v.partyId)) throw new ConflictException("So viel Guthaben ist nicht da. Auszahlen lässt sich höchstens das Guthaben.");
      const [r] = await c.tx.insert(pay).values({ clubId: a.clubId, partyId: v.partyId, accountId: v.accountId, paidOn: v.paidOn, amount: v.amount, text: v.text }).returning({ id: pay.id });
      for (const x of v.allocations) await allocate(c, r!.id, x);
      Object.assign(c.subject, { paymentId: r!.id, partyNumber: party.number, allocations: v.allocations });
      return { id: r!.id };
    });
  }

  @Post("payments/:id/allocations")
  async addAllocation(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(allocationSchema, body);
    return financeWrite(this.db, a, { op: "payment:allocate", money: { key, input: [id, v] }, subject: { paymentId: id, allocations: [v] } }, async (c) => ({ id: await allocate(c, id, v) }));
  }

  @Post("allocations/:id/reverse")
  @HttpCode(200)
  async reverseAllocation(@Param("id", uuidPipe()) id: string, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), x = s.paymentAllocations;
    return financeWrite(this.db, a, { op: "payment:release", money: { key, input: id } }, async (c) => {
      const [row] = await c.tx.select().from(x).where(and(eq(x.id, id), eq(x.clubId, a.clubId), isNull(x.reversesId)));
      if (!row) throw new NotFoundException("Zuordnung nicht gefunden.");
      if (!(await releaseAllocations(c, eq(x.id, id)))) throw new ConflictException("Diese Zuordnung ist schon gelöst.");
      Object.assign(c.subject, { paymentId: row.paymentId, allocations: [{ claimId: row.claimId, amount: -row.amount }] });
      return { ok: true };
    });
  }

  /** Rücklauf der Bank oder falsch eingetragen: Gegenzahlung, und alle Zuordnungen lösen sich. Die Rechnung ist danach wieder offen. */
  @Post("payments/:id/reverse")
  async reversePayment(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(paymentReverseSchema, body);
    return financeWrite(this.db, a, { op: "payment:reverse", money: { key, input: [id, v] }, subject: { paymentId: id } }, async (c) => {
      const [x] = await c.tx.select().from(pay).where(and(eq(pay.id, id), eq(pay.clubId, a.clubId)));
      if (!x) throw new NotFoundException("Zahlung nicht gefunden.");
      if (x.reversesId) throw new ConflictException("Diese Zeile nimmt selbst schon eine Zahlung zurück.");
      if (v.paidOn > c.today || v.paidOn < x.paidOn) throw invalidInput("paidOn: Das Datum liegt vor der Zahlung oder in der Zukunft");
      const [done] = await c.tx.select({ id: pay.id }).from(pay).where(eq(pay.reversesId, id));
      if (done) throw new ConflictException("Diese Zahlung ist schon zurückgenommen.");
      await releaseAllocations(c, eq(s.paymentAllocations.paymentId, id));
      const [r] = await c.tx.insert(pay).values({ clubId: a.clubId, partyId: x.partyId, accountId: x.accountId, paidOn: v.paidOn, amount: -x.amount, text: v.text, reversesId: id }).returning({ id: pay.id });
      if (await partyCredit(c.tx, a.clubId, x.partyId) < 0) throw new ConflictException("Ein Teil dieser Zahlung ist schon ausgezahlt oder anders verrechnet. Bitte das zuerst zurücknehmen.");
      Object.assign(c.subject, { partyId: x.partyId, amount: -x.amount, reversalId: r!.id });
      return { id: r!.id };
    });
  }

  // ---------- Erlass und Ausbuchung ----------

  @Post("claims/:id/adjustments")
  async adjust(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(adjustmentSchema, body);
    return financeWrite(this.db, a, { op: `claim:${v.kind === "waiver" ? "waive" : "write-off"}`, money: { key, input: [id, v] }, subject: { claimId: id, amount: v.amount, reason: v.reason } }, async (c) => {
      const claim = await claimRow(c.tx, a.clubId, id);
      if (v.amount > claim.open) throw new ConflictException("So viel ist nicht mehr offen. Bitte die Seite neu laden.");
      const [r] = await c.tx.insert(s.claimAdjustments).values({ clubId: a.clubId, claimId: id, kind: v.kind, amount: -v.amount, reason: v.reason, bookedOn: c.today }).returning({ id: s.claimAdjustments.id });
      c.subject.number = (await numbersOf(c.tx, [id])).get(id)?.number;
      return { id: r!.id };
    });
  }

  @Post("adjustments/:id/reverse")
  @HttpCode(200)
  async reverseAdjustment(@Param("id", uuidPipe()) id: string, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), x = s.claimAdjustments;
    return financeWrite(this.db, a, { op: "claim:restore", money: { key, input: id } }, async (c) => {
      const [row] = await c.tx.select().from(x).where(and(eq(x.id, id), eq(x.clubId, a.clubId), isNull(x.reversesId), ne(x.kind, "cancellation")));
      if (!row) throw new NotFoundException();
      if ((await claimRow(c.tx, a.clubId, row.claimId)).cancelled) throw new ConflictException("Die Rechnung ist storniert.");
      const [done] = await c.tx.select({ id: x.id }).from(x).where(eq(x.reversesId, id));
      if (done) throw new ConflictException("Das ist schon zurückgenommen.");
      await c.tx.insert(x).values({ clubId: a.clubId, claimId: row.claimId, kind: row.kind, amount: -row.amount, bookedOn: c.today, reversesId: id });
      Object.assign(c.subject, { claimId: row.claimId, amount: -row.amount, number: (await numbersOf(c.tx, [row.claimId])).get(row.claimId)?.number });
      return { ok: true };
    });
  }

  // ---------- Nach dem Einspielen einer Sicherung ----------

  @Get("hold")
  async hold(@Req() req: Request) {
    const a = this.viewer(req);
    return { canManage: managesFinance(a), ...(await holdState(this.db, a.clubId)) };
  }

  @Post("hold/invoices")
  async holdInvoice(@Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(holdInvoiceSchema, body);
    return financeWrite(this.db, a, { op: "invoice:recreate", money: { key, input: v }, duringHold: true }, (c) => recreateInvoice(c, v));
  }

  @Post("hold/confirm")
  @HttpCode(200)
  async holdConfirm(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(holdConfirmSchema, body);
    return financeWrite(this.db, a, { op: "hold:confirm", duringHold: true }, (c) => confirmHold(c, v));
  }
}
