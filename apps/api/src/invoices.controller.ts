import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { and, count, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { addDays, claimState, FINANCE_PAGE_SIZE, invoiceCancelSchema, invoiceDraftSchema, invoiceDraftUpdateSchema, invoiceIssueSchema, invoiceListSchema, localDate, parseMoney, type ActorContext } from "@openhockey/shared";
import { schema as s, type Db } from "@openhockey/db";
import { CostlyRoute, DOWNLOAD_LIMIT } from "./costly";
import { AuthGuard } from "./auth.guard";
import { csvCell } from "./csv-import";
import { clubTimezone } from "./event-access";
import { claimRow, financeWrite, managesFinance, seesFinance } from "./finance";
import { sendFinanceFile } from "./finance-files";
import { parse, requireActor, uuidPipe } from "./http";
import { requestLocale } from "./i18n-filter";
import { invoicePdf } from "./invoice-pdf";
import { cancel, compose, ensurePdf, invoiceRow, issue, linesOf, saveDraft } from "./invoices";
import { RequiresModule } from "./module-key";
import { likePattern } from "./person-list";
import { DB } from "./tokens";

type Request = Parameters<typeof requireActor>[0] & { headers: Record<string, string | string[] | undefined> };
const i = s.invoices, cb = s.claimBalances, p = s.financeParties;
const STALE = "Jemand hat den Entwurf inzwischen geändert. Bitte die Seite neu laden und prüfen.";
const NAME = sql<string | null>`coalesce(${i.recipient}->>'name', ${p.name})`;
const CSV = {
  de: { head: ["Nummer", "Art", "Datum", "Fällig", "Empfänger", "Netto", "Umsatzsteuer", "Brutto", "Offen", "Stand"], invoice: "Rechnung", cancellation: "Storno", state: { draft: "Entwurf", open: "offen", partial: "teilweise bezahlt", paid: "bezahlt", cancelled: "storniert", written_off: "erlassen oder ausgebucht", issued: "ausgestellt" } },
  en: { head: ["Number", "Type", "Date", "Due", "Recipient", "Net", "VAT", "Gross", "Open", "Status"], invoice: "Invoice", cancellation: "Cancellation", state: { draft: "Draft", open: "open", partial: "partly paid", paid: "paid", cancelled: "cancelled", written_off: "waived or written off", issued: "issued" } },
} as const;

/**
 * M29 Teil A: Rechnungen des Vereins (docs/Finanzen-Plan.md). Ein Entwurf ist frei änderbar. Ausgestellt bekommt er die nächste Nummer und ist
 * danach unveränderlich, auch in der Datenbank; ein Fehler wird storniert und neu geschrieben.
 */
@ApiTags("finance")
@Controller("invoices")
@UseGuards(AuthGuard)
@RequiresModule("invoices")
export class InvoicesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private viewer(req: Request) { const a = requireActor(req); if (!seesFinance(a)) throw new ForbiddenException(); return a; }
  private manager(req: Request) { const a = requireActor(req); if (!managesFinance(a)) throw new ForbiddenException(); return a; }
  private async today(a: ActorContext) { return localDate(new Date(), await clubTimezone(this.db, a.clubId)); }

  private where(clubId: string, f: ReturnType<typeof invoiceListSchema.parse>, today: string): SQL {
    const open = sql`${cb.open} > 0`, late = sql`${cb.open} > 0 and ${cb.dueOn} < ${today}`;
    const by = { all: undefined, draft: eq(i.status, "draft"), open, overdue: late, paid: sql`${cb.open} = 0 and not ${cb.cancelled} and ${cb.allocated} > 0` }[f.filter];
    const age = f.age && { notDue: sql`${open} and ${cb.dueOn} >= ${today}`, upTo30: sql`${late} and ${cb.dueOn} >= ${today}::date - 30`, over30: sql`${open} and ${cb.dueOn} < ${today}::date - 30` }[f.age];
    const money = f.q ? parseMoney(f.q) : null;
    return and(eq(i.clubId, clubId), by, age, f.partyId ? or(eq(i.partyId, f.partyId), eq(i.payerId, f.partyId)) : undefined,
      f.q ? or(sql`lower(${NAME}) like ${likePattern(f.q)} escape '\\'`, sql`${i.number} like ${likePattern(f.q)} escape '\\'`, money ? eq(i.gross, money.cents) : undefined) : undefined)!;
  }
  private rows(where: SQL) {
    return this.db.select({ id: i.id, status: i.status, kind: i.kind, number: i.number, issuedOn: i.issuedOn, dueOn: i.dueOn, recipient: NAME, net: i.net, tax: i.tax, gross: i.gross, updatedAt: i.updatedAt, claim: { amount: cb.amount, adjusted: cb.adjusted, allocated: cb.allocated, open: cb.open, cancelled: cb.cancelled } })
      .from(i).leftJoin(p, eq(p.id, i.partyId)).leftJoin(cb, eq(cb.id, i.claimId)).where(where).orderBy(sql`${i.status} = 'draft' desc`, sql`${i.year} desc nulls first`, sql`${i.seq} desc nulls first`, desc(i.updatedAt), i.id);
  }

  @Get()
  async list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const a = this.viewer(req), f = parse(invoiceListSchema, query), today = await this.today(a);
    const where = this.where(a.clubId, f, today);
    const [sum] = await this.db.select({ n: count(), open: sql<number>`coalesce(sum(${cb.open}), 0)`.mapWith(Number) }).from(i).leftJoin(p, eq(p.id, i.partyId)).leftJoin(cb, eq(cb.id, i.claimId)).where(where);
    const rows = await this.rows(where).limit(FINANCE_PAGE_SIZE).offset((f.page - 1) * FINANCE_PAGE_SIZE);
    return {
      today, canManage: managesFinance(a), total: sum!.n, open: sum!.open, pageSize: FINANCE_PAGE_SIZE,
      invoices: rows.map(({ claim, updatedAt: _, ...r }) => ({ ...r, state: claim ? claimState(claim) : r.status === "draft" ? "draft" : "issued", open: claim?.open ?? 0, overdue: !!claim && claim.open > 0 && r.dueOn! < today })),
    };
  }

  /** Ausgestellte Belege der Auswahl als CSV für eine Tabellenkalkulation. Zellen sind gegen Formeln entschärft. */
  @Get("export.csv")
  @CostlyRoute(DOWNLOAD_LIMIT)
  async csv(@Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    const a = this.viewer(req), f = parse(invoiceListSchema, query), t = CSV[requestLocale(req) === "en" ? "en" : "de"], today = await this.today(a);
    const rows = await this.rows(this.where(a.clubId, f, today));
    // Beträge mit Komma und ohne Tausenderpunkt liest jede Tabellenkalkulation als Zahl; ein Minus ist hier kein Formelzeichen.
    const money = (v: number) => `${v < 0 ? "-" : ""}${Math.floor(Math.abs(v) / 100)},${String(Math.abs(v) % 100).padStart(2, "0")}`;
    const lines = rows.map((r) => [...[r.number, t[r.kind], r.issuedOn, r.dueOn, r.recipient].map((x) => csvCell(x)), money(r.net), money(r.tax), money(r.gross), money(r.claim?.open ?? 0), csvCell(t.state[r.claim ? claimState(r.claim) : r.status === "draft" ? "draft" : "issued"])].join(";"));
    sendFinanceFile(res, requestLocale(req) === "en" ? "invoices.csv" : "rechnungen.csv", "text/csv", `\uFEFF${[t.head.join(";"), ...lines].join("\r\n")}\r\n`);
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(invoiceDraftSchema, body);
    return financeWrite(this.db, a, { op: "draft:add" }, async (c) => { const r = await saveDraft(c, v, null); c.subject.invoiceId = r.id; return r; });
  }

  @Get(":id")
  async detail(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.viewer(req), today = await this.today(a), inv = await invoiceRow(this.db, a.clubId, id);
    const lines = (await linesOf(this.db, id)).map(({ clubId: _, invoiceId: _i, position: _p, ...r }) => r);
    const party = async (x: string | null) => { const [r] = x ? await this.db.select({ id: p.id, name: p.name, number: p.number, street: p.street, postalCode: p.postalCode, city: p.city, country: p.country, blocked: sql<boolean>`${p.blockedAt} is not null` }).from(p).where(eq(p.id, x)) : []; return r ?? null; };
    const { clubId: _, claimId, pdfFileId: _p, seq: _s, year: _y, ...head } = inv;
    const base = { ...head, today, canManage: managesFinance(a), party: await party(inv.partyId), payer: await party(inv.payerId), lines };
    if (inv.status === "draft") return { ...base, gaps: (await compose(this.db, inv, today)).gaps };
    const rel = async (where: SQL) => (await this.db.select({ id: i.id, number: i.number, issuedOn: i.issuedOn }).from(i).where(where))[0] ?? null;
    const x = s.paymentAllocations, adj = s.claimAdjustments;
    const claim = claimId ? await claimRow(this.db, a.clubId, claimId) : null;
    const payments = claimId ? await this.db.select({ allocationId: x.id, paymentId: s.payments.id, paidOn: s.payments.paidOn, text: s.payments.text, account: s.moneyAccounts.name, amount: x.amount, full: s.payments.amount }).from(x)
      .innerJoin(s.payments, eq(s.payments.id, x.paymentId)).innerJoin(s.moneyAccounts, eq(s.moneyAccounts.id, s.payments.accountId))
      .where(and(eq(x.claimId, claimId), sql`${x.reversesId} is null and not exists (select 1 from payment_allocations r where r.reverses_id = ${x.id})`)).orderBy(s.payments.paidOn, x.createdAt) : [];
    const adjustments = claimId ? await this.db.select({ id: adj.id, kind: adj.kind, amount: adj.amount, reason: adj.reason, bookedOn: adj.bookedOn }).from(adj)
      .where(and(eq(adj.claimId, claimId), sql`${adj.reversesId} is null and ${adj.kind} <> 'cancellation' and not exists (select 1 from claim_adjustments r where r.reverses_id = ${adj.id})`)).orderBy(adj.createdAt) : [];
    const log = await this.db.select({ at: s.financeLog.at, by: s.financeLog.userName, op: s.financeLog.op, amount: sql<number | null>`(${s.financeLog.subject}->>'amount')::bigint`.mapWith(Number), reason: sql<string | null>`${s.financeLog.subject}->>'reason'` }).from(s.financeLog)
      .where(and(eq(s.financeLog.clubId, a.clubId), or(sql`${s.financeLog.subject}->>'invoiceId' = ${id}`, sql`${s.financeLog.subject}->>'cancelsId' = ${id}`,
        claimId ? sql`(${s.financeLog.subject}->>'claimId' = ${claimId} or ${s.financeLog.subject}->'allocations' @> ${JSON.stringify([{ claimId }])}::jsonb)` : undefined))).orderBy(desc(s.financeLog.at)).limit(50);
    return {
      ...base, state: claim ? claimState(claim) : "issued", open: claim?.open ?? 0, claimId, payments, adjustments, log,
      cancels: inv.cancelsId ? await rel(eq(i.id, inv.cancelsId)) : null, cancelledBy: await rel(eq(i.cancelsId, id)),
    };
  }

  @Put(":id")
  async update(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(invoiceDraftUpdateSchema, body);
    return financeWrite(this.db, a, { op: "draft:update", subject: { invoiceId: id } }, async (c) => {
      const inv = await invoiceRow(c.tx, a.clubId, id);
      if (inv.status !== "draft") throw new ConflictException("Diese Rechnung ist schon ausgestellt.");
      if (inv.revision !== v.revision) throw new ConflictException(STALE);
      return saveDraft(c, v.draft, inv);
    });
  }

  @Delete(":id")
  async remove(@Param("id", uuidPipe()) id: string, @Req() req: Request) {
    const a = this.manager(req);
    return financeWrite(this.db, a, { op: "draft:delete", subject: { invoiceId: id } }, async ({ tx }) => {
      if ((await invoiceRow(tx, a.clubId, id)).status !== "draft") throw new ConflictException("Diese Rechnung ist schon ausgestellt. Sie lässt sich nur stornieren.");
      await tx.delete(i).where(eq(i.id, id));
      return { ok: true };
    });
  }

  @Post(":id/issue")
  @HttpCode(200)
  async issue(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(invoiceIssueSchema, body);
    const r = await financeWrite(this.db, a, { op: "invoice:issue", money: { key, input: [id, v] } }, async (c) => {
      const inv = await invoiceRow(c.tx, a.clubId, id);
      if (inv.status === "draft" && inv.revision !== v.revision) throw new ConflictException(STALE);
      return issue(c, inv);
    });
    return { id: r.id, number: r.number };
  }

  @Post(":id/cancel")
  @HttpCode(200)
  async cancel(@Param("id", uuidPipe()) id: string, @Body() body: unknown, @Headers("idempotency-key") key: unknown, @Req() req: Request) {
    const a = this.manager(req), v = parse(invoiceCancelSchema, body);
    return financeWrite(this.db, a, { op: "invoice:cancel", money: { key, input: [id, v] } }, async (c) => cancel(c, await invoiceRow(c.tx, a.clubId, id), v.reason));
  }

  /** Ausgestellt: immer dieselbe gespeicherte Datei. Entwurf: Vorschau mit dem Aufdruck „Entwurf“, wird nicht gespeichert. */
  @Get(":id/pdf")
  async pdf(@Param("id", uuidPipe()) id: string, @Req() req: Request, @Res() res: Response) {
    const a = this.viewer(req), inv = await invoiceRow(this.db, a.clubId, id);
    if (inv.status === "issued") { const f = await ensurePdf(this.db, a.clubId, id); return sendFinanceFile(res, f.name, "application/pdf", f.data); }
    const today = await this.today(a), x = await compose(this.db, inv, today);
    sendFinanceFile(res, "Rechnung-Entwurf.pdf", "application/pdf", await invoicePdf({
      ...inv, sender: x.sender, recipient: x.recipient, lines: x.lines, groups: x.sums.groups, net: x.sums.net, tax: x.sums.tax, gross: x.sums.gross, smallBusiness: x.smallBusiness, cashTaxation: x.cashTaxation,
      issuedOn: today, dueOn: addDays(today, inv.paymentDays), cancels: null, draft: true,
    }));
  }
}
