import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import { electronicFormatIBAN, isValidBIC, isValidIBAN } from "ibantools";
import { can, localDate, type Action, type ActorContext } from "@openhockey/shared";
import { schema as s, writeWithAudit, type Db, type Tx } from "@openhockey/db";
import { clubTimezone } from "./event-access";
import { invalidInput } from "./http";

/** M29: gemeinsame Regeln der Finanzen (docs/Finanzen-Plan.md). Alle Geldvorgänge laufen über `financeWrite`. */
const may = (a: ActorContext, action: Action) => can(a, action, { type: "club", clubId: a.clubId }, new Date());
/** Ändern schließt Sehen ein. */
export const seesFinance = (a: ActorContext) => a.modules.has("finance") && (may(a, "finance:view") || may(a, "finance:manage"));
export const managesFinance = (a: ActorContext) => a.modules.has("finance") && may(a, "finance:manage");
export const banksFinance = (a: ActorContext) => a.modules.has("finance") && may(a, "finance:bank");

export const HOLD_TEXT = "Nach dem Einspielen einer Sicherung sind neue Belege gesperrt. Bitte zuerst unter „Finanzen prüfen“ den Nummernstand bestätigen.";
export type FinanceSettings = typeof s.financeSettings.$inferSelect;
export interface FinanceTx { tx: Tx; clubId: string; settings: FinanceSettings; today: string; /** Zusätzliche Angaben für beide Protokolle. */ subject: Record<string, unknown> }

/** Sperrt die Finanzen eines Vereins bis zum Ende der Transaktion: Nummern, Zuordnungen und Salden sehen sich so nie gegenseitig halb fertig. */
export async function lockFinance(tx: Tx, clubId: string): Promise<FinanceSettings> {
  const load = () => tx.select().from(s.financeSettings).where(eq(s.financeSettings.clubId, clubId)).for("update");
  const [row] = await load();
  if (row) return row;
  await tx.insert(s.financeSettings).values({ clubId }).onConflictDoNothing();
  return (await load())[0]!;
}

/** Protokoll der Finanzen, zehn Jahre. Der Name wird kopiert, weil das Konto früher gelöscht werden kann. */
export async function financeLog(tx: Tx, clubId: string, userId: string | null, op: string, subject: Record<string, unknown>) {
  const [u] = userId ? await tx.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, userId)) : [];
  await tx.insert(s.financeLog).values({ clubId, userId, userName: u?.name ?? null, op, subject });
}

class Replay extends Error { constructor(readonly response: Record<string, unknown>) { super("replay"); } }

interface WriteOptions {
  op: string;
  subject?: Record<string, unknown>;
  action?: "finance:manage" | "finance:bank";
  /** Vorgang mit Geld oder Nummer: `key` aus dem Header `Idempotency-Key` ist Pflicht, und nach dem Einspielen einer Sicherung ist er gesperrt. */
  money?: { key: unknown; input: unknown };
  /** Nur für die Prüfung nach einer Sicherung. */
  duringHold?: boolean;
}

/**
 * Einziger Schreibweg der Finanzen: Sperre je Verein, Protokoll der Verwaltung und der Finanzen in derselben Transaktion. Kommt derselbe
 * Schlüssel noch einmal, gibt es die erste Antwort zurück, ohne noch einmal zu schreiben; mit anderem Inhalt ist es ein Fehler.
 */
export async function financeWrite<T extends Record<string, unknown>>(db: Db, a: ActorContext, o: WriteOptions, fn: (c: FinanceTx) => Promise<T>): Promise<T> {
  const key = o.money ? requestKey(o.money.key) : null;
  const hash = o.money ? createHash("sha256").update(JSON.stringify([o.op, a.userId, o.money.input])).digest("hex") : "";
  const subject: Record<string, unknown> = { op: o.op, ...o.subject };
  const today = localDate(new Date(), await clubTimezone(db, a.clubId));
  try {
    return await writeWithAudit(db, a, o.action ?? "finance:manage", subject, async (tx) => {
      const settings = await lockFinance(tx, a.clubId);
      if (key) {
        const [before] = await tx.select().from(s.financeRequests).where(and(eq(s.financeRequests.clubId, a.clubId), eq(s.financeRequests.key, key)));
        if (before && before.hash !== hash) throw new ConflictException("Dieser Vorgang wurde schon mit anderen Angaben gesendet. Bitte die Seite neu laden.");
        if (before) throw new Replay(before.response);
      }
      if (o.money && settings.holdSince && !o.duringHold) throw new ConflictException(HOLD_TEXT);
      if (o.duringHold && !settings.holdSince) throw new ConflictException("Die Prüfung ist schon abgeschlossen.");
      const result = await fn({ tx, clubId: a.clubId, settings, today, subject });
      if (key) await tx.insert(s.financeRequests).values({ clubId: a.clubId, key, op: o.op, hash, response: result });
      const { op: _, ...rest } = subject;
      await financeLog(tx, a.clubId, a.userId, o.op, rest);
      return result;
    });
  } catch (e) {
    if (e instanceof Replay) return e.response as T;
    throw e;
  }
}

function requestKey(v: unknown): string {
  if (typeof v !== "string" || !/^[\w-]{16,64}$/.test(v)) throw new BadRequestException({ message: "Bitte Eingaben prüfen.", details: ["Der Header Idempotency-Key fehlt oder ist ungültig"] });
  return v;
}

/** Nächste Nummer eines Kreises, nur unter der Sperre von `financeWrite`. Bricht die Transaktion ab, ist sie wieder frei. */
export async function nextNumber(tx: Tx, clubId: string, kind: "invoice" | "party", year = 0): Promise<number> {
  const [r] = await tx.insert(s.numberSeries).values({ clubId, kind, year, last: 1 })
    .onConflictDoUpdate({ target: [s.numberSeries.clubId, s.numberSeries.kind, s.numberSeries.year], set: { last: sql`${s.numberSeries.last} + 1` } }).returning({ last: s.numberSeries.last });
  return r!.last;
}
/** Hebt einen Kreis an, senkt ihn nie. */
export async function raiseSeries(tx: Tx, clubId: string, kind: "invoice" | "party", year: number, last: number) {
  await tx.insert(s.numberSeries).values({ clubId, kind, year, last })
    .onConflictDoUpdate({ target: [s.numberSeries.clubId, s.numberSeries.kind, s.numberSeries.year], set: { last: sql`greatest(${s.numberSeries.last}, excluded.last)` } });
}

// ---------- Zahler und Empfänger ----------

export async function partyRow(q: Db | Tx, clubId: string, id: string) {
  const [p] = await q.select().from(s.financeParties).where(and(eq(s.financeParties.id, id), eq(s.financeParties.clubId, clubId)));
  if (!p) throw new NotFoundException("Zahler oder Empfänger nicht gefunden.");
  return p;
}
/** Für einen neuen Beleg: gesperrte stehen nicht mehr zur Wahl (Adresse gelöscht). */
export async function openParty(tx: Tx, clubId: string, id: string) {
  const p = await partyRow(tx, clubId, id);
  if (p.blockedAt) throw new ConflictException("Diese Adresse wurde gelöscht und ist nur noch für vorhandene Belege gespeichert. Bitte neu anlegen.");
  return p;
}

/** Guthaben: Eingänge minus Auszahlungen minus alles, was Posten zugeordnet ist. */
export async function partyCredit(q: Db | Tx, clubId: string, partyId: string): Promise<number> {
  const [r] = (await q.execute<{ n: string }>(sql`select coalesce(sum(amount - allocated), 0) as n from payment_balances where club_id = ${clubId} and party_id = ${partyId}`)).rows;
  return Number(r!.n);
}

// ---------- Posten und Zahlungen ----------

const cb = s.claimBalances, pb = s.paymentBalances;
export async function claimRow(q: Db | Tx, clubId: string, id: string) {
  const [c] = await q.select().from(cb).where(and(eq(cb.id, id), eq(cb.clubId, clubId)));
  if (!c) throw new NotFoundException("Offener Posten nicht gefunden.");
  return c;
}

/** Ordnet einen Eingang einem Posten zu. Nie mehr, als am Posten offen, von der Zahlung übrig und als Guthaben noch da ist. */
export async function allocate(c: FinanceTx, paymentId: string, x: { claimId: string; amount: number }) {
  const { tx, clubId } = c;
  const [p] = await tx.select().from(pb).where(and(eq(pb.id, paymentId), eq(pb.clubId, clubId)));
  if (!p) throw new NotFoundException("Zahlung nicht gefunden.");
  const claim = await claimRow(tx, clubId, x.claimId);
  if (x.amount > claim.open) throw new ConflictException("So viel ist nicht mehr offen. Bitte die Seite neu laden.");
  if (x.amount > p.rest || x.amount > await partyCredit(tx, clubId, p.partyId)) throw new ConflictException("So viel ist von dieser Zahlung nicht mehr übrig. Bitte die Seite neu laden.");
  const [r] = await tx.insert(s.paymentAllocations).values({ clubId, paymentId, claimId: x.claimId, amount: x.amount }).returning({ id: s.paymentAllocations.id });
  return r!.id;
}

/** Nimmt geltende Erlasse und Ausbuchungen eines Postens durch Gegenzeilen zurück. */
export async function releaseAdjustments(c: FinanceTx, claimId: string) {
  const x = s.claimAdjustments;
  const rows = await c.tx.select().from(x).where(and(eq(x.clubId, c.clubId), eq(x.claimId, claimId), isNull(x.reversesId), sql`${x.kind} <> 'cancellation' and not exists (select 1 from claim_adjustments r where r.reverses_id = ${x.id})`));
  if (rows.length) await c.tx.insert(x).values(rows.map((r) => ({ clubId: c.clubId, claimId, kind: r.kind, amount: -r.amount, reason: r.reason, bookedOn: c.today, reversesId: r.id })));
}

/** Löst geltende Zuordnungen durch Gegenzeilen. Was schon gelöst ist, bleibt, wie es ist. */
export async function releaseAllocations(c: FinanceTx, where: SQL): Promise<number> {
  const x = s.paymentAllocations;
  const rows = await c.tx.select().from(x).where(and(eq(x.clubId, c.clubId), isNull(x.reversesId), sql`not exists (select 1 from payment_allocations r where r.reverses_id = ${x.id})`, where));
  if (rows.length) await c.tx.insert(x).values(rows.map((r) => ({ clubId: c.clubId, paymentId: r.paymentId, claimId: r.claimId, amount: -r.amount, reversesId: r.id })));
  return rows.length;
}

/** Rechnungsnummern zu Posten, für Protokoll und Anzeige. */
export async function numbersOf(q: Db | Tx, claimIds: string[]): Promise<Map<string, { id: string; number: string }>> {
  if (!claimIds.length) return new Map();
  const rows = await q.select({ id: s.invoices.id, number: s.invoices.number, claimId: s.invoices.claimId }).from(s.invoices).where(inArray(s.invoices.claimId, claimIds));
  return new Map(rows.map((r) => [r.claimId!, { id: r.id, number: r.number! }]));
}

// ---------- Angaben ----------

export async function taxStatusAt(q: Db | Tx, clubId: string, day: string) {
  const t = s.financeTaxStatus;
  return (await q.select().from(t).where(and(eq(t.clubId, clubId), lte(t.validFrom, day))).orderBy(desc(t.validFrom)).limit(1))[0] ?? null;
}

export function checkBank(v: { iban?: string | null; bic?: string | null }) {
  if (v.iban && !isValidIBAN(electronicFormatIBAN(v.iban) ?? "")) throw invalidInput("iban: Die IBAN stimmt nicht. Bitte Ziffern prüfen.");
  if (v.bic && !isValidBIC(v.bic)) throw invalidInput("bic: Die BIC stimmt nicht.");
}
/** „DE12 … 3456“, für alle ohne das Recht auf Bankverbindungen. */
export const shortIban = (iban: string | null) => iban && `${iban.slice(0, 4)} … ${iban.slice(-4)}`;

