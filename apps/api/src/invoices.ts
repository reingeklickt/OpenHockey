import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { addDays, invoiceGaps, invoiceNumber, invoiceSums, type InvoiceDraftInput, type InvoiceGap, type InvoiceRecipient, type InvoiceSender, type TaxGroup } from "@openhockey/shared";
import { schema as s, type Db, type Tx } from "@openhockey/db";
import { nextNumber, openParty, partyRow, raiseSeries, releaseAdjustments, releaseAllocations, taxStatusAt, type FinanceTx } from "./finance";
import { invalidInput } from "./http";
import { invoicePdf } from "./invoice-pdf";

/** M29: Rechnungen ausstellen und stornieren. Nur innerhalb von `financeWrite` aufrufen: Nummer, Kopien und Posten entstehen in einer Transaktion. */
const i = s.invoices, l = s.invoiceLines;
export type InvoiceRow = typeof i.$inferSelect;
type Q = Db | Tx;

export async function invoiceRow(q: Q, clubId: string, id: string): Promise<InvoiceRow> {
  const [r] = await q.select().from(i).where(and(eq(i.id, id), eq(i.clubId, clubId)));
  if (!r) throw new NotFoundException("Rechnung nicht gefunden.");
  return r;
}
export const linesOf = (q: Q, id: string) => q.select().from(l).where(eq(l.invoiceId, id)).orderBy(asc(l.position));

/** Schreibt Inhalt und Zeilen eines Entwurfs. Zahler, Konto und Kategorien müssen zum Verein gehören und wählbar sein. */
export async function saveDraft(c: FinanceTx, v: InvoiceDraftInput, old: InvoiceRow | null): Promise<{ id: string; revision: number }> {
  const { tx, clubId } = c;
  for (const id of new Set([v.partyId, v.payerId])) if (id) await openParty(tx, clubId, id);
  if (v.accountId) await bankAccount(tx, clubId, v.accountId);
  const cats = [...new Set(v.lines.flatMap((x) => x.categoryId ?? []))];
  if (cats.length && (await tx.select({ id: s.financeCategories.id }).from(s.financeCategories).where(and(inArray(s.financeCategories.id, cats), eq(s.financeCategories.clubId, clubId)))).length !== cats.length) throw invalidInput("categoryId: Diese Kategorie gibt es nicht.");
  const tax = await taxStatusAt(tx, clubId, c.today);
  const sums = invoiceSums(v.lines, tax?.smallBusiness);
  const { lines, ...head } = v;
  const values = { ...head, payerId: v.payerId === v.partyId ? null : v.payerId, smallBusiness: tax?.smallBusiness ?? false, cashTaxation: tax?.taxation === "cash", net: sums.net, tax: sums.tax, gross: sums.gross, updatedAt: new Date() };
  const [r] = old ? await tx.update(i).set({ ...values, revision: old.revision + 1 }).where(eq(i.id, old.id)).returning({ id: i.id, revision: i.revision })
    : await tx.insert(i).values({ clubId, ...values }).returning({ id: i.id, revision: i.revision });
  await tx.delete(l).where(eq(l.invoiceId, r!.id));
  if (lines.length) await tx.insert(l).values(lines.map((x, n) => ({ clubId, invoiceId: r!.id, position: n + 1, ...x, net: sums.lines[n]!.net, tax: sums.lines[n]!.tax })));
  return r!;
}

async function bankAccount(q: Q, clubId: string, id: string) {
  const [r] = await q.select().from(s.moneyAccounts).where(and(eq(s.moneyAccounts.id, id), eq(s.moneyAccounts.clubId, clubId), eq(s.moneyAccounts.kind, "bank"), isNull(s.moneyAccounts.archivedAt)));
  if (!r) throw invalidInput("accountId: Dieses Konto gibt es nicht mehr.");
  return r;
}

/** Was eine Rechnung am Tag `day` auf dem Papier hätte, und was dafür noch fehlt. Grundlage für Vorschau, Prüfliste und Ausstellen. */
export async function compose(q: Q, inv: InvoiceRow, day: string) {
  const { clubId } = inv;
  const [set] = await q.select().from(s.financeSettings).where(eq(s.financeSettings.clubId, clubId));
  const lines = await linesOf(q, inv.id), tax = await taxStatusAt(q, clubId, day);
  const party = inv.partyId ? await partyRow(q, clubId, inv.partyId) : null, payer = inv.payerId ? await partyRow(q, clubId, inv.payerId) : null;
  const [account] = inv.accountId ? await q.select().from(s.moneyAccounts).where(and(eq(s.moneyAccounts.id, inv.accountId), isNull(s.moneyAccounts.archivedAt))) : [];
  const sender: InvoiceSender = {
    name: set?.legalName ?? null, street: set?.street ?? null, postalCode: set?.postalCode ?? null, city: set?.city ?? null, country: set?.country ?? "DE",
    taxNumber: set?.taxNumber ?? null, vatId: set?.vatId ?? null, holder: account ? account.holder ?? set?.legalName ?? null : null, iban: account?.iban ?? null, bic: account?.bic ?? null,
  };
  const recipient: InvoiceRecipient | null = party && { name: party.name, street: party.street, postalCode: party.postalCode, city: party.city, country: party.country, number: party.number, payer: payer?.name ?? null };
  const smallBusiness = tax?.smallBusiness ?? null;
  const sums = invoiceSums(lines, smallBusiness === true);
  const gaps = invoiceGaps({ sender, recipient, smallBusiness, serviceFrom: inv.serviceFrom, lines });
  return { sender, recipient, lines: lines.map((x, n) => ({ ...x, taxRate: smallBusiness ? 0 : x.taxRate, net: sums.lines[n]!.net, tax: sums.lines[n]!.tax })), sums, gaps, smallBusiness: smallBusiness === true, cashTaxation: tax?.taxation === "cash" };
}

/** Maschinenlesbar in `gaps`, als Satz in `details`. */
function missing(gaps: InvoiceGap[]): never {
  const text: Record<InvoiceGap, string> = {
    taxStatus: "Umsatzsteuer des Vereins", senderName: "Name des Vereins", senderAddress: "Anschrift des Vereins", senderTaxNumber: "Steuernummer oder USt-IdNr. des Vereins", recipient: "Empfänger", recipientAddress: "Anschrift des Empfängers",
    lines: "mindestens eine Position", lineText: "Text jeder Position", taxReason: "Grund, warum keine Umsatzsteuer anfällt", servicePeriod: "Zeitraum der Leistung", amount: "ein Betrag über null",
  };
  throw new BadRequestException({ message: "Für die Rechnung fehlen noch Angaben.", details: gaps.map((g) => text[g]), gaps });
}

/** Stellt einen Entwurf aus. `fixed`: nach einer Sicherung unter der alten Nummer und dem alten Datum nacherfasst. */
export async function issue(c: FinanceTx, inv: InvoiceRow, fixed?: { year: number; n: number; issuedOn: string }) {
  const { tx, clubId } = c, day = fixed?.issuedOn ?? c.today;
  if (inv.status !== "draft") throw new ConflictException("Diese Rechnung ist schon ausgestellt.");
  if (inv.partyId) await openParty(tx, clubId, inv.partyId);
  if (inv.payerId) await openParty(tx, clubId, inv.payerId);
  if (inv.accountId) await bankAccount(tx, clubId, inv.accountId);
  const x = await compose(tx, inv, day);
  if (x.gaps.length) missing(x.gaps);

  const year = Number(day.slice(0, 4));
  const n = fixed?.n ?? await nextNumber(tx, clubId, "invoice", year);
  if (fixed) await raiseSeries(tx, clubId, "invoice", year, n);
  const number = invoiceNumber(year, n), dueOn = addDays(day, inv.paymentDays);
  const [claim] = await tx.insert(s.claims).values({ clubId, partyId: inv.partyId!, payerId: inv.payerId, amount: x.sums.gross, issuedOn: day, dueOn }).returning({ id: s.claims.id });
  const cats = new Map((await tx.select({ id: s.financeCategories.id, sphere: s.financeCategories.sphere }).from(s.financeCategories).where(eq(s.financeCategories.clubId, clubId))).map((r) => [r.id, r.sphere]));
  await tx.insert(s.claimLines).values(x.lines.map((r) => ({ clubId, claimId: claim!.id, position: r.position, text: r.text, net: r.net, tax: r.tax, taxRate: r.taxRate, categoryId: r.categoryId, sphere: cats.get(r.categoryId ?? "") ?? 9 })));
  // Erst die Zeilen, dann der Kopf: Danach sind beide unveränderlich.
  for (const r of x.lines) await tx.update(l).set({ taxRate: r.taxRate, net: r.net, tax: r.tax }).where(eq(l.id, r.id));
  await tx.update(i).set({
    status: "issued", number, year, seq: n, issuedOn: day, dueOn, sender: x.sender, recipient: x.recipient, taxGroups: x.sums.groups, smallBusiness: x.smallBusiness, cashTaxation: x.cashTaxation,
    net: x.sums.net, tax: x.sums.tax, gross: x.sums.gross, claimId: claim!.id, recreated: !!fixed, updatedAt: new Date(),
  }).where(eq(i.id, inv.id));
  Object.assign(c.subject, { invoiceId: inv.id, number, gross: x.sums.gross, partyId: inv.partyId });
  return { id: inv.id, number, gross: x.sums.gross };
}

/** Storno: eigener Beleg mit eigener Nummer und umgekehrten Beträgen. Gezahltes löst sich von der Rechnung und wird Guthaben. */
export async function cancel(c: FinanceTx, inv: InvoiceRow, reason: string, fixed?: { year: number; n: number; issuedOn: string }) {
  const { tx, clubId } = c, day = fixed?.issuedOn ?? c.today;
  if (inv.status !== "issued" || inv.kind !== "invoice") throw new ConflictException("Stornieren lässt sich nur eine ausgestellte Rechnung.");
  const [done] = await tx.select({ id: i.id }).from(i).where(eq(i.cancelsId, inv.id));
  if (done) throw new ConflictException("Diese Rechnung ist schon storniert.");
  if (day < inv.issuedOn!) throw invalidInput("issuedOn: Das Storno liegt vor der Rechnung");
  const year = Number(day.slice(0, 4));
  const n = fixed?.n ?? await nextNumber(tx, clubId, "invoice", year);
  if (fixed) await raiseSeries(tx, clubId, "invoice", year, n);
  const number = invoiceNumber(year, n);
  const { id: _, createdAt: _c, claimId, pdfFileId: _p, ...copy } = inv;
  const groups = inv.taxGroups!.map((g): TaxGroup => ({ rate: g.rate, net: -g.net || 0, tax: -g.tax || 0 }));
  // Als Entwurf anlegen, Zeilen schreiben, dann ausstellen: An einen ausgestellten Beleg lässt die Datenbank keine Zeilen mehr.
  const [r] = await tx.insert(i).values({ clubId }).returning({ id: i.id });
  await tx.insert(l).values((await linesOf(tx, inv.id)).map(({ id: _id, ...x }) => ({ ...x, invoiceId: r!.id, quantity: -x.quantity, net: -x.net || 0, tax: -x.tax || 0 })));
  await tx.update(i).set({
    ...copy, kind: "cancellation", number, year, seq: n, issuedOn: day, dueOn: null, taxGroups: groups, net: -inv.net || 0, tax: -inv.tax || 0, gross: -inv.gross, claimId: null, cancelsId: inv.id, cancelReason: reason, recreated: !!fixed, revision: 1, updatedAt: new Date(),
  }).where(eq(i.id, r!.id));
  await releaseAllocations(c, eq(s.paymentAllocations.claimId, claimId!));
  // Auch Erlass und Ausbuchung: Das Storno hebt den ganzen Betrag auf, sonst ließe sich ein Erlass danach noch zurücknehmen und der Betrag wäre wieder offen.
  await releaseAdjustments(c, claimId!);
  const [b] = await tx.select().from(s.claimBalances).where(eq(s.claimBalances.id, claimId!));
  await tx.insert(s.claimAdjustments).values({ clubId, claimId: claimId!, kind: "cancellation", amount: -b!.open, reason, bookedOn: day });
  Object.assign(c.subject, { invoiceId: r!.id, number, cancelsId: inv.id, cancels: inv.number, reason });
  return { id: r!.id, number };
}

// ---------- PDF ----------

/** PDF eines ausgestellten Belegs. Beim ersten Mal erzeugt und gespeichert, danach immer dieselbe Datei. Läuft nach der Transaktion mit der Nummer: Scheitert es, holt der nächste Abruf es nach. */
export async function ensurePdf(db: Db, clubId: string, id: string): Promise<{ name: string; data: Buffer }> {
  const inv = await invoiceRow(db, clubId, id);
  if (inv.status !== "issued") throw new ConflictException("Diese Rechnung ist noch ein Entwurf.");
  const stored = async (q: Q, fileId: string) => { const [f] = await q.select({ name: s.financeFiles.name, data: s.financeFiles.data }).from(s.financeFiles).where(eq(s.financeFiles.id, fileId)); return f!; };
  if (inv.pdfFileId) return stored(db, inv.pdfFileId);
  const [orig] = inv.cancelsId ? await db.select({ number: i.number, issuedOn: i.issuedOn }).from(i).where(eq(i.id, inv.cancelsId)) : [];
  const data = await invoicePdf({
    ...inv, sender: inv.sender!, recipient: inv.recipient!, groups: inv.taxGroups!, lines: await linesOf(db, id), cancels: orig ? { number: orig.number!, issuedOn: orig.issuedOn!, reason: inv.cancelReason } : null, draft: false,
  });
  const name = `${inv.kind === "invoice" ? "Rechnung" : "Storno"}-${inv.number}.pdf`;
  return db.transaction(async (tx) => {
    const [now] = await tx.select({ pdfFileId: i.pdfFileId }).from(i).where(eq(i.id, id)).for("update");
    if (now!.pdfFileId) return stored(tx, now!.pdfFileId);
    const [f] = await tx.insert(s.financeFiles).values({ clubId, name, mime: "application/pdf", size: data.length, sha256: createHash("sha256").update(data).digest("hex"), data, docDate: inv.issuedOn! }).returning({ id: s.financeFiles.id });
    await tx.update(i).set({ pdfFileId: f!.id }).where(eq(i.id, id));
    return { name, data };
  });
}
