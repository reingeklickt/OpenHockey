import { and, desc, eq, inArray, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import { FINANCE_LOG_RETENTION_YEARS, FINANCE_PARTY_RETENTION_DAYS, FINANCE_REQUEST_RETENTION_DAYS, INVOICE_DRAFT_RETENTION_DAYS, INVOICE_RETENTION_YEARS, localDate, retentionCutoff } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { lockFinance } from "./finance";

/** M29: Aufbewahren und Löschen der Finanzen (docs/Finanzen-Plan.md, Abschnitt Aufbewahrung), unabhängig davon, ob das Modul an ist. */
export interface FinanceRetention { financeRecords: number; financeFiles: number; financeLog: number; invoiceDrafts: number; financeParties: number }
const DAY = 86_400_000;

export async function runFinanceRetention(db: Db, now: Date): Promise<FinanceRetention> {
  const out: FinanceRetention = { financeRecords: 0, financeFiles: 0, financeLog: 0, invoiceDrafts: 0, financeParties: 0 };
  await db.delete(s.financeRequests).where(lt(s.financeRequests.createdAt, new Date(now.getTime() - FINANCE_REQUEST_RETENTION_DAYS * DAY)));
  const clubs = await db.select({ id: s.clubs.id, tz: s.clubs.timezone }).from(s.clubs).innerJoin(s.financeSettings, eq(s.financeSettings.clubId, s.clubs.id));
  for (const club of clubs) await db.transaction(async (tx) => {
    await lockFinance(tx, club.id);
    // Erlaubt dieser Transaktion, abgelaufene Belege zu löschen (Trigger `finance_keep`).
    await tx.execute(sql`select set_config('openhockey.finance_cleanup', 'on', true)`);
    const today = localDate(now, club.tz), cut = retentionCutoff(today, INVOICE_RETENTION_YEARS);
    /** Liegt der Tag in einem Geschäftsjahr, dessen Unterlagen noch gebraucht werden? */
    const needed = (day: SQL) => sql`exists (select 1 from fiscal_years y where y.club_id = ${club.id} and y.still_needed and ${day} between y.starts_on and y.ends_on)`;

    out.invoiceDrafts += (await tx.delete(s.invoices).where(and(eq(s.invoices.clubId, club.id), eq(s.invoices.status, "draft"), lt(s.invoices.updatedAt, new Date(now.getTime() - INVOICE_DRAFT_RETENTION_DAYS * DAY)))).returning({ id: s.invoices.id })).length;
    out.financeRecords += await deleteRecords(tx, club.id, cut, needed);
    const f = s.financeFiles;
    out.financeFiles += (await tx.delete(f).where(and(eq(f.clubId, club.id), isNotNull(f.partyId), lt(f.docDate, cut), sql`not ${needed(sql`${f.docDate}`)}`)).returning({ id: f.id })).length;
    const l = s.financeLog, localDay = sql`(${l.at} at time zone ${club.tz})::date`;
    out.financeLog += (await tx.delete(l).where(and(eq(l.clubId, club.id), sql`${localDay} < ${retentionCutoff(today, FINANCE_LOG_RETENTION_YEARS)}`, sql`not ${needed(localDay)}`)).returning({ id: l.id })).length;
    const p = s.financeParties;
    out.financeParties += (await tx.delete(p).where(and(eq(p.clubId, club.id), sql`(${p.blockedAt} is not null or ${p.createdAt} < ${new Date(now.getTime() - FINANCE_PARTY_RETENTION_DAYS * DAY)})`,
      sql`not exists (select 1 from invoices x where ${p.id} in (x.party_id, x.payer_id)) and not exists (select 1 from claims x where ${p.id} in (x.party_id, x.payer_id))
        and not exists (select 1 from payments x where x.party_id = ${p.id}) and not exists (select 1 from finance_files x where x.party_id = ${p.id})`)).returning({ id: p.id })).length;
  });
  return out;
}

/**
 * Rechnungen, Posten und Zahlungen hängen zusammen: Eine Zahlung aus dem neuen Jahr zu einer alten Rechnung hält beide. Gelöscht wird deshalb
 * nur eine ganze Gruppe, in der alles abgelaufen und ausgeglichen ist; so stimmen Salden danach noch.
 */
async function deleteRecords(tx: Tx, clubId: string, cut: string, needed: (day: SQL) => SQL): Promise<number> {
  const all = async (q: SQL) => (await tx.execute<Record<string, string>>(q)).rows;
  const claims = await all(sql`select id, (open <> 0 or ${needed(sql`issued_on`)} or exists (select 1 from claim_adjustments x where x.claim_id = b.id and x.booked_on >= ${cut})) as keep from claim_balances b where club_id = ${clubId} and issued_on < ${cut}`);
  const payments = await all(sql`select p.id, p.party_id, p.reverses_id, b.amount - b.allocated <> 0 as rest, ${needed(sql`p.paid_on`)} as keep from payments p join payment_balances b on b.id = p.id where p.club_id = ${clubId} and p.paid_on < ${cut}`);
  const invoices = await all(sql`select id, claim_id, cancels_id, pdf_file_id, ${needed(sql`issued_on`)} as keep from invoices where club_id = ${clubId} and status = 'issued' and issued_on < ${cut}`);
  if (!claims.length && !payments.length && !invoices.length) return 0;

  const group = new Map<string, string>(), old = new Set<string>(), kept = new Set<string>();
  const find = (x: string): string => { let r = x; while ((group.get(r) ?? r) !== r) r = group.get(r)!; group.set(x, r); return r; };
  const join = (a: string, b: string) => { group.set(find(a), find(b)); };
  for (const r of [...claims, ...payments, ...invoices]) { old.add(r.id!); if (r.keep as unknown) kept.add(r.id!); }
  const ids = (rows: Record<string, string>[]) => sql`${sql.param(rows.map((r) => r.id!))}::uuid[]`;
  const edges = await all(sql`select payment_id as a, claim_id as b from payment_allocations where payment_id = any(${ids(payments)}) or claim_id = any(${ids(claims)})
    union select id, claim_id from invoices where claim_id is not null and (id = any(${ids(invoices)}) or claim_id = any(${ids(claims)}))
    union select id, cancels_id from invoices where cancels_id is not null and (id = any(${ids(invoices)}) or cancels_id = any(${ids(invoices)}))
    union select id, reverses_id from payments where reverses_id is not null and (id = any(${ids(payments)}) or reverses_id = any(${ids(payments)}))`);
  for (const e of edges) join(e.a!, e.b!);
  // Was keinem Posten zugeordnet ist, gleicht sich nur je Zahler aus (Guthaben und Auszahlung).
  const open = await all(sql`select party_id as id, sum(amount - allocated) <> 0 as keep, array_agg(id::text) filter (where amount <> allocated) as rows from payment_balances where club_id = ${clubId}
    and party_id = any(${sql.param([...new Set(payments.filter((p) => p.rest as unknown).map((p) => p.party_id!))])}::uuid[]) group by party_id`);
  for (const o of open) for (const x of (o.rows as unknown as string[] | null) ?? []) { join(x, `party:${o.id}`); if (o.keep as unknown) kept.add(x); }

  const stays = new Set<string>();
  for (const x of new Set([...group.keys(), ...old])) if (!x.startsWith("party:") && (!old.has(x) || kept.has(x))) stays.add(find(x));
  const due = (rows: Record<string, string>[]) => rows.filter((r) => !stays.has(find(r.id!)));
  const c = due(claims), p = due(payments), i = due(invoices);
  if (!c.length && !p.length && !i.length) return 0;
  const inIds = (rows: Record<string, string>[]) => rows.map((r) => r.id!);
  if (p.length || c.length) await tx.execute(sql`delete from payment_allocations where payment_id = any(${ids(p)}) or claim_id = any(${ids(c)})`);
  if (i.length) await tx.delete(s.invoices).where(inArray(s.invoices.id, inIds(i)));
  if (c.length) {
    await tx.delete(s.claimAdjustments).where(inArray(s.claimAdjustments.claimId, inIds(c)));
    await tx.delete(s.claimLines).where(inArray(s.claimLines.claimId, inIds(c)));
    await tx.delete(s.claims).where(inArray(s.claims.id, inIds(c)));
  }
  if (p.length) await tx.delete(s.payments).where(inArray(s.payments.id, inIds(p)));
  const files = i.map((x) => x.pdf_file_id).filter((x): x is string => !!x);
  if (files.length) await tx.delete(s.financeFiles).where(inArray(s.financeFiles.id, files));
  return c.length + p.length + i.length;
}

/** Auskunft (Art. 15 DSGVO): was die Finanzen zu einem Adresseintrag führen. Lädt ein Elternteil sie für das Kind (`forParent`), fehlen Anschrift, Zahler und Zahlungstext: Sie könnten vom anderen Elternteil stammen. Wer eine Rechnung nur bezahlt, bekommt vom Empfänger den Namen, nicht die Anschrift. */
export async function financeExport(q: Db | Tx, entryId: string, forParent: boolean) {
  const out = [];
  for (const p of await q.select().from(s.financeParties).where(eq(s.financeParties.entryId, entryId))) {
    const i = s.invoices, mine = sql`${p.id} in (${i.partyId}, ${i.payerId})`;
    const invoices = await q.select({ number: i.number, kind: i.kind, issuedOn: i.issuedOn, dueOn: i.dueOn, gross: i.gross, open: s.claimBalances.open, recipient: i.recipient, partyId: i.partyId }).from(i).leftJoin(s.claimBalances, eq(s.claimBalances.id, i.claimId))
      .where(and(forParent ? eq(i.partyId, p.id) : mine, eq(i.status, "issued"))).orderBy(desc(i.issuedOn));
    const payments = await q.select({ paidOn: s.payments.paidOn, amount: s.payments.amount, text: s.payments.text }).from(s.payments).where(eq(s.payments.partyId, p.id)).orderBy(desc(s.payments.paidOn));
    const files = await q.select({ name: s.financeFiles.name, docDate: s.financeFiles.docDate }).from(s.financeFiles).where(eq(s.financeFiles.partyId, p.id));
    const drafts = await q.select({ updatedAt: i.updatedAt, gross: i.gross }).from(i).where(and(eq(i.partyId, p.id), eq(i.status, "draft"), isNull(i.number)));
    out.push({
      number: p.number, name: p.name, since: p.createdAt,
      invoices: invoices.map(({ recipient, partyId, ...x }) => (forParent ? x : { ...x, recipient: partyId === p.id ? recipient : { name: recipient?.name } })), payments: payments.map(({ text, ...x }) => (forParent ? x : { ...x, text })),
      ...(forParent ? {} : { files }), drafts,
    });
  }
  return out;
}
