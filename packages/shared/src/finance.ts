import { z } from "zod";
import { daySchema } from "./schemas";

/**
 * M29 Finanzen (docs/Finanzen-Plan.md), gemeinsame Regeln für Server und Oberfläche. Geld ist immer eine ganze Zahl in Cent, Steuersätze sind
 * Basispunkte (1900 = 19 %), Mengen Tausendstel (1500 = 1,5). Nirgends Fließkomma.
 */
export const INVOICE_RETENTION_YEARS = 8;
export const FINANCE_LOG_RETENTION_YEARS = 10;
export const INVOICE_DRAFT_RETENTION_DAYS = 90;
/** Gespeicherte Antworten zu einem `Idempotency-Key`. */
export const FINANCE_REQUEST_RETENTION_DAYS = 7;
/** Zahler und Empfänger ohne Beleg: so lange nach dem Anlegen, gesperrte sofort. */
export const FINANCE_PARTY_RETENTION_DAYS = 365;
export const FINANCE_PAGE_SIZE = 50;
export const FINANCE_FILE_MAX = 10 * 1024 * 1024;
/** § 33 UStDV: bis zu diesem Betrag (brutto) genügen weniger Angaben. */
export const SMALL_INVOICE_CENTS = 250_00;
/** Ein einzelner Betrag, 100 Mio. €. Auch Summen bleiben damit weit unter der Grenze genauer Ganzzahlen. */
export const MAX_CENTS = 10_000_000_000;

/** 1 ideeller Bereich, 2 Vermögensverwaltung, 3 Zweckbetrieb, 4 wirtschaftlicher Geschäftsbetrieb, 9 noch nicht zugeordnet. */
export const SPHERES = [1, 2, 3, 4, 9] as const;
export type Sphere = (typeof SPHERES)[number];
export const TAX_RATES = [0, 700, 1900] as const;
export const ADJUSTMENT_KINDS = ["cancellation", "correction", "waiver", "write_off"] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];
export const INVOICE_FILTERS = ["all", "draft", "open", "overdue", "paid"] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];
/** Alter offener Forderungen auf dem Überblick. */
export const CLAIM_AGES = ["notDue", "upTo30", "over30"] as const;
export type ClaimAge = (typeof CLAIM_AGES)[number];
export const PAYMENT_DAYS = [0, 7, 14, 30, 60] as const;

// ---------- Geld ----------

/**
 * Betrag aus einer Eingabe: „1234,5“, „1.234,50“, „1234.50“, „−5“. `ambiguous`: ein einzelner Punkt mit genau drei Ziffern dahinter („1.234“)
 * zählt als Tausenderpunkt; die Oberfläche zeigt dann die Lesart. `null`: kein gültiger Betrag.
 */
export function parseMoney(input: string): { cents: number; ambiguous: boolean } | null {
  // Leerraum zuerst weg: So bleibt das Muster eindeutig, und lange Eingaben brauchen nicht quadratisch viel Zeit.
  const m = /^([-−])?([\d.,]+)(?:€|EUR)?$/i.exec(input.replace(/[\s']/g, ""));
  if (!m) return null;
  const s = m[2]!;
  let whole: string, frac = "", ambiguous = false;
  if (/^\d+$/.test(s)) whole = s;
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) { whole = s.replace(/\./g, ""); ambiguous = true; }
  else if (/^\d{1,3}(,\d{3}){2,}$/.test(s)) whole = s.replace(/,/g, "");
  else {
    const x = /^(\d+|\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(s) ?? /^(\d+|\d{1,3}(?:,\d{3})+)\.(\d{1,2})$/.exec(s);
    if (!x) return null;
    whole = x[1]!.replace(/[.,]/g, ""); frac = x[2]!;
  }
  const abs = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (abs > MAX_CENTS) return null;
  return { cents: m[1] && abs ? -abs : abs, ambiguous };
}

/** „1.234,50 €“ bzw. „€1,234.50“, Minus als U+2212. */
export function formatMoney(cents: number, locale = "de-DE"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(cents / 100).replace(/-/g, "−");
}
/** Ohne Währung, für Eingabefelder („1.234,50“). */
export function formatAmount(cents: number, locale = "de-DE"): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100).replace(/-/g, "−");
}
/** Menge in Tausendsteln: 1500 → „1,5“. */
export const formatQuantity = (milli: number, locale = "de-DE") => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(milli / 1000);
/** Steuersatz in Basispunkten: 1900 → „19 %“. */
export const formatRate = (bp: number, locale = "de-DE") => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bp / 10_000);

/** a · b / c kaufmännisch gerundet, ganzzahlig gerechnet (b, c ≥ 0). */
export function mulDiv(a: number, b: number, c: number): number {
  const n = BigInt(Math.abs(a)) * BigInt(b) * 2n + BigInt(c), q = n / (BigInt(c) * 2n);
  return a < 0 ? -Number(q) || 0 : Number(q);
}

/**
 * Verteilt `total` im Verhältnis der Gewichte (≥ 0) nach dem Verfahren des größten Rests: Die Summe der Teile ist immer genau `total`.
 * Ohne Gewicht geht alles auf den ersten Teil.
 */
export function distribute(total: number, weights: readonly number[]): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (sum === 0n) return weights.map((_, i) => (i === 0 ? total : 0));
  const abs = BigInt(Math.abs(total)), sign = total < 0 ? -1 : 1;
  const parts = weights.map((w, i) => { const n = abs * BigInt(w); return { i, q: n / sum, r: n % sum }; });
  let rest = Number(abs - parts.reduce((a, p) => a + p.q, 0n));
  const out = parts.map((p) => Number(p.q));
  for (const p of [...parts].sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))) { if (rest <= 0) break; out[p.i]!++; rest--; }
  return out.map((x) => x * sign || 0);
}

// ---------- Rechnung ----------

export interface InvoiceLineAmounts { quantity: number; unitPrice: number; taxRate: number }
export interface TaxGroup { rate: number; net: number; tax: number }
export interface InvoiceSums { lines: { net: number; tax: number; gross: number }[]; groups: TaxGroup[]; net: number; tax: number; gross: number }

/** Summen einer Rechnung mit Nettopreisen. Die Steuer wird je Steuersatz auf die Summe gerechnet und dann auf die Zeilen verteilt. */
export function invoiceSums(lines: readonly InvoiceLineAmounts[], smallBusiness = false): InvoiceSums {
  const net = lines.map((l) => mulDiv(l.unitPrice, l.quantity, 1000));
  const rate = (l: InvoiceLineAmounts) => (smallBusiness ? 0 : l.taxRate);
  const tax = lines.map(() => 0);
  const groups = [...new Set(lines.map(rate))].sort((a, b) => b - a).map((r): TaxGroup => {
    const at = lines.flatMap((l, i) => (rate(l) === r ? [i] : []));
    const sum = at.reduce((a, i) => a + net[i]!, 0), t = mulDiv(sum, r, 10_000);
    distribute(t, at.map((i) => net[i]!)).forEach((x, n) => { tax[at[n]!] = x; });
    return { rate: r, net: sum, tax: t };
  });
  const total = (x: number[]) => x.reduce((a, b) => a + b, 0);
  return { lines: lines.map((_, i) => ({ net: net[i]!, tax: tax[i]!, gross: net[i]! + tax[i]! })), groups, net: total(net), tax: total(tax), gross: total(net) + total(tax) };
}

/** Was vor dem Ausstellen fehlt; die Oberfläche macht daraus Sätze mit dem Weg zum Feld. */
export const INVOICE_GAPS = ["taxStatus", "senderName", "senderAddress", "senderTaxNumber", "recipient", "recipientAddress", "lines", "lineText", "taxReason", "servicePeriod", "amount"] as const;
export type InvoiceGap = (typeof INVOICE_GAPS)[number];
export interface PostalAddress { name: string | null; street: string | null; postalCode: string | null; city: string | null; country: string | null }

/** Pflichtangaben nach § 14 Abs. 4 UStG, für kleine Beträge § 33 UStDV, für Kleinunternehmer § 34a UStDV. */
export function invoiceGaps(x: {
  sender: PostalAddress & { taxNumber: string | null; vatId: string | null }; recipient: PostalAddress | null;
  smallBusiness: boolean | null; serviceFrom: string | null; lines: readonly (InvoiceLineAmounts & { text: string; taxReason: string | null })[];
}): InvoiceGap[] {
  const gross = invoiceSums(x.lines, x.smallBusiness === true).gross;
  const small = gross <= SMALL_INVOICE_CENTS;
  const full = (a: PostalAddress) => !!a.street && !!a.postalCode && !!a.city;
  const gaps: [InvoiceGap, boolean][] = [
    ["taxStatus", x.smallBusiness === null],
    ["senderName", !x.sender.name],
    ["senderAddress", !full(x.sender)],
    ["senderTaxNumber", !small && !x.sender.taxNumber && !x.sender.vatId],
    ["recipient", !x.recipient?.name],
    ["recipientAddress", !small && !!x.recipient?.name && !full(x.recipient)],
    ["lines", x.lines.length === 0],
    ["lineText", x.lines.some((l) => !l.text.trim())],
    ["taxReason", x.smallBusiness !== true && x.lines.some((l) => l.taxRate === 0 && !l.taxReason?.trim())],
    ["servicePeriod", !small && x.smallBusiness !== true && !x.serviceFrom],
    ["amount", x.lines.length > 0 && gross <= 0],
  ];
  return gaps.filter(([, missing]) => missing).map(([k]) => k);
}

export const invoiceNumber = (year: number, n: number) => `${year}-${String(n).padStart(4, "0")}`;
export function parseInvoiceNumber(s: string): { year: number; n: number } | null {
  const m = /^(2\d{3})-(\d{4,7})$/.exec(s.trim());
  return m && Number(m[2]) > 0 && invoiceNumber(Number(m[1]), Number(m[2])) === s.trim() ? { year: Number(m[1]), n: Number(m[2]) } : null;
}

// ---------- Offener Posten ----------

export const CLAIM_STATES = ["open", "partial", "paid", "cancelled", "written_off"] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];
/** Offen = Betrag + Korrekturen − Zuordnungen. */
export const openAmount = (c: { amount: number; adjusted: number; allocated: number }) => c.amount + c.adjusted - c.allocated;
/** Stand eines Postens, immer berechnet, nie gespeichert. */
export function claimState(c: { amount: number; adjusted: number; allocated: number; cancelled: boolean }): ClaimState {
  if (c.cancelled) return "cancelled";
  if (openAmount(c) > 0) return c.allocated > 0 ? "partial" : "open";
  return c.adjusted < 0 && c.allocated === 0 ? "written_off" : "paid";
}

// ---------- Fristen ----------

/** Alles vor diesem Tag ist älter als `years` volle Kalenderjahre nach seinem Jahresende: Ein Beleg aus 2027 bleibt bei 8 Jahren bis Ende 2035. */
export const retentionCutoff = (today: string, years: number) => `${Number(today.slice(0, 4)) - years}-01-01`;

/** Geschäftsjahr, das am Tag `today` läuft, aus dem Beginn „MM-TT“. */
export function fiscalYearAt(today: string, start: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4)), first = today.slice(5) >= start ? y : y - 1;
  const to = new Date(Date.parse(`${first + 1}-${start}`) - 86_400_000).toISOString().slice(0, 10);
  return { from: `${first}-${start}`, to };
}

/** Kalendertag + n Tage. */
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

// ---------- Eingaben ----------

const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();
const cents = z.number().int().min(-MAX_CENTS).max(MAX_CENTS);
const price = z.number().int().min(0).max(MAX_CENTS);
const rate = z.number().int().min(0).max(2500);
const sphere = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(9)]);
const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Land als zwei Buchstaben, z. B. DE");
const mail = z.union([z.literal("").transform(() => null), z.string().trim().toLowerCase().email().max(200)]).nullable();
const changed = (v: object) => Object.keys(v).length > 0;
const NO_CHANGE = { message: "Keine Änderung angegeben" };

export const financeSettingsSchema = z.object({
  legalName: text(160), street: text(120), postalCode: text(12), city: text(80), country,
  taxNumber: text(30), vatId: z.string().trim().toUpperCase().transform((v) => v.replace(/\s/g, "") || null).nullable().refine((v) => v === null || /^[A-Z]{2}[A-Z0-9+*]{2,13}$/.test(v), "Ungültige USt-IdNr."),
  /** Beginn des Geschäftsjahrs und des Beitragsjahrs als „MM-TT“, immer der Erste eines Monats. */
  fiscalYearStart: z.string().regex(/^(0[1-9]|1[0-2])-01$/, "Ungültiger Monat"), duesYearStart: z.string().regex(/^(0[1-9]|1[0-2])-01$/, "Ungültiger Monat"),
  paymentDays: z.number().int().min(0).max(365), invoiceNote: text(1000), highTurnover: z.boolean(),
}).partial().strict().refine(changed, NO_CHANGE);

export const taxStatusSchema = z.object({
  validFrom: daySchema, smallBusiness: z.boolean(), taxation: z.enum(["accrual", "cash"]), vatReturns: z.enum(["none", "monthly", "quarterly", "yearly"]),
}).strict();
export const fiscalYearSchema = z.object({ startsOn: daySchema, endsOn: daySchema }).strict()
  .refine((v) => v.endsOn >= v.startsOn, { message: "Das Ende liegt vor dem Beginn" })
  .refine((v) => { const d = new Date(`${v.startsOn}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return v.endsOn < d.toISOString().slice(0, 10); }, { message: "Ein Geschäftsjahr dauert höchstens zwölf Monate" });
export const fiscalYearUpdateSchema = z.object({ stillNeeded: z.boolean() }).strict();
export const financeCategorySchema = z.object({ name: z.string().trim().min(1).max(60), sphere, taxRate: rate, taxReason: text(200).default(null) }).strict();
export const financeCategoryUpdateSchema = financeCategorySchema.extend({ taxReason: text(200), archived: z.boolean() }).partial().strict().refine(changed, NO_CHANGE);

/** IBAN ohne Leerzeichen; ob sie stimmt, prüft der Server mit der Prüfziffer. */
const iban = z.string().transform((v) => v.replace(/\s/g, "").toUpperCase() || null).nullable();
const account = { name: z.string().trim().min(1).max(60), holder: text(70), iban, bic: z.string().transform((v) => v.replace(/\s/g, "").toUpperCase() || null).nullable() };
export const moneyAccountSchema = z.object({ kind: z.enum(["bank", "cash"]), ...account, holder: account.holder.default(null), iban: account.iban.default(null), bic: account.bic.default(null) }).strict()
  .refine((v) => (v.kind === "bank") === (v.iban !== null), { message: "Ein Bankkonto braucht eine IBAN, eine Kasse hat keine" });
export const moneyAccountUpdateSchema = z.object({ ...account, archived: z.boolean() }).partial().strict().refine(changed, NO_CHANGE);

const party = { name: z.string().trim().min(1).max(160), street: text(120), postalCode: text(12), city: text(80), country, email: mail };
export const financePartySchema = z.union([
  z.object({ entryId: uuid }).strict(),
  z.object({ ...party, street: party.street.default(null), postalCode: party.postalCode.default(null), city: party.city.default(null), country: country.default("DE"), email: mail.default(null) }).strict(),
]);
export const financePartyUpdateSchema = z.object(party).partial().strict().refine(changed, NO_CHANGE);

const line = z.object({
  text: z.string().trim().max(500), quantity: z.number().int().min(1).max(1_000_000_000), unitPrice: price,
  taxRate: rate, taxReason: text(200).default(null), categoryId: uuid.nullable().default(null),
}).strict();
export const invoiceDraftSchema = z.object({
  partyId: uuid.nullable(), payerId: uuid.nullable().default(null), serviceFrom: daySchema.nullable(), serviceTo: daySchema.nullable(),
  paymentDays: z.number().int().min(0).max(365), accountId: uuid.nullable(), note: text(1000).default(null), lines: z.array(line).max(100),
}).strict()
  .refine((v) => !v.serviceTo || (!!v.serviceFrom && v.serviceTo >= v.serviceFrom), { message: "Das Ende liegt vor dem Beginn" })
  .refine((v) => v.lines.reduce((a, l) => a + (l.unitPrice / 1000) * l.quantity, 0) <= MAX_CENTS, { message: "Der Betrag ist zu hoch" });
export type InvoiceDraftInput = z.output<typeof invoiceDraftSchema>;
export const invoiceDraftUpdateSchema = z.object({ revision: z.number().int().min(1), draft: invoiceDraftSchema }).strict();
/** `revision`: Stand, den die Person gesehen hat. Hat jemand den Entwurf inzwischen geändert, wird nicht ausgestellt. */
export const invoiceIssueSchema = z.object({ revision: z.number().int().min(1) }).strict();
export const invoiceCancelSchema = z.object({ reason: z.string().trim().min(1).max(300) }).strict();
export const invoiceListSchema = z.object({
  filter: z.enum(INVOICE_FILTERS).default("all"), q: z.string().trim().max(80).default(""), age: z.enum(CLAIM_AGES).optional(), partyId: uuid.optional(), page: z.coerce.number().int().min(1).max(100_000).default(1),
});
/** `credit`: nur mit Guthaben, also Geld, das noch keiner Rechnung zugeordnet ist. */
export const financePartyListSchema = z.object({ q: z.string().trim().max(80).default(""), credit: z.literal("1").optional(), page: z.coerce.number().int().min(1).max(100_000).default(1) });

const allocation = z.object({ claimId: uuid, amount: cents.refine((v) => v > 0, "Der Betrag muss größer als null sein") }).strict();
export const paymentSchema = z.object({
  partyId: uuid, accountId: uuid, paidOn: daySchema, amount: cents.refine((v) => v !== 0, "Der Betrag darf nicht null sein"), text: text(200).default(null),
  allocations: z.array(allocation).max(100).default([]),
}).strict().refine((v) => v.amount > 0 || !v.allocations.length, { message: "Eine Auszahlung lässt sich keiner Rechnung zuordnen" });
export const allocationSchema = allocation;
export const paymentReverseSchema = z.object({ paidOn: daySchema, text: text(200).default(null) }).strict();
export const adjustmentSchema = z.object({ kind: z.enum(["waiver", "write_off"]), amount: cents.refine((v) => v > 0, "Der Betrag muss größer als null sein"), reason: z.string().trim().min(1).max(300) }).strict();

const number = z.string().trim().refine((v) => parseInvoiceNumber(v) !== null, "Nummer wie 2027-0001");
export const holdInvoiceSchema = z.union([
  z.object({ draftId: uuid, number, issuedOn: daySchema }).strict(),
  z.object({ cancelsId: uuid, number, issuedOn: daySchema, reason: z.string().trim().min(1).max(300) }).strict(),
]);
/** `missing`: Nummern, die nach Prüfung bewusst fehlen. War die alte Datenbank nicht lesbar: `last` mit der letzten vergebenen Nummer je Jahr oder `nothingMissing` nach Durchsicht der Unterlagen. */
export const holdConfirmSchema = z.object({ missing: z.array(number).max(10_000).default([]), last: z.array(number).max(20).default([]), nothingMissing: z.boolean().default(false) }).strict();

export const FINANCE_FILE_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "application/xml": "xml", "text/csv": "csv" } as const;
export type FinanceFileType = keyof typeof FINANCE_FILE_TYPES;

/** Vorschläge beim Einschalten. Zuordnung und Steuersatz verantwortet der Verein. */
export const DEFAULT_FINANCE_CATEGORIES: readonly { name: string; sphere: Sphere; taxRate: number; taxReason: string | null }[] = [
  { name: "Mitgliedsbeitrag", sphere: 1, taxRate: 0, taxReason: "Echter Mitgliedsbeitrag, nicht umsatzsteuerbar" },
  { name: "Kurs oder Lehrgang", sphere: 3, taxRate: 0, taxReason: "Steuerfrei nach § 4 Nr. 22 Buchst. a UStG" },
  { name: "Startgeld", sphere: 3, taxRate: 0, taxReason: "Steuerfrei nach § 4 Nr. 22 Buchst. b UStG" },
  { name: "Werbung und Sponsoring", sphere: 4, taxRate: 1900, taxReason: null },
  { name: "Verkauf", sphere: 4, taxRate: 1900, taxReason: null },
  { name: "Sonstiges", sphere: 9, taxRate: 1900, taxReason: null },
];

/** Absender, wie er auf der Rechnung steht, samt Konto für die Überweisung. */
export interface InvoiceSender extends PostalAddress { taxNumber: string | null; vatId: string | null; holder: string | null; iban: string | null; bic: string | null }
/** Empfänger, wie er auf der Rechnung steht. `payer`: abweichender Zahler. */
export interface InvoiceRecipient extends PostalAddress { number: number; payer: string | null }
/**
 * Was nach dem Einspielen einer Sicherung zu prüfen ist. `known: false`: Die Nummern der alten Datenbank waren nicht lesbar.
 * `missing`: Belege, die die alte Datenbank hatte und die Sicherung nicht kennt.
 */
export interface FinanceHold { known: boolean; missing: { number: string; issuedOn: string; gross: number; cancels: string | null }[] }
