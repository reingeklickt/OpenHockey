import { describe, expect, it } from "vitest";
import {
  addDays, claimState, distribute, financePartySchema, fiscalYearAt, fiscalYearSchema, formatMoney, invoiceDraftSchema, invoiceGaps, invoiceNumber, invoiceSums, mulDiv, openAmount, parseInvoiceNumber, parseMoney, paymentSchema, retentionCutoff,
} from "./finance";

const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
/** Fester Zufall, damit ein Fehlschlag wiederholbar ist. */
function random(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

describe("Beträge lesen und schreiben", () => {
  it.each([["12", 1200], ["1234,5", 123450], ["1.234,50", 123450], ["1234.50", 123450], ["1,234.50", 123450], ["0,07", 7], ["−5,00", -500], ["-5", -500], [" 3 000,00 € ", 300000], ["1.000.000", 100000000]])("%s", (v, cents) => {
    expect(parseMoney(v)?.cents).toBe(cents);
  });
  it.each(["", "abc", "1,234", "1.23.4", "12,345", "1,2,3", "1e5", "--1", "€", "99999999999"])("lehnt %s ab", (v) => expect(parseMoney(v)).toBeNull());
  it("ein einzelner Punkt vor drei Ziffern ist ein Tausenderpunkt und wird zurückgefragt", () => {
    expect(parseMoney("1.234")).toEqual({ cents: 123400, ambiguous: true });
    expect(parseMoney("1.234,00")!.ambiguous).toBe(false);
  });
  it("bleibt auch bei langen Eingaben schnell", () => {
    const start = performance.now();
    for (const c of ["\t", "1", " 1", "'"]) expect(parseMoney(`1${c.repeat(100_000)}x`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
  });
  it("schreibt zwei Nachkommastellen und ein echtes Minus", () => {
    expect(formatMoney(123450).replace(/\s/g, " ")).toBe("1.234,50 €");
    expect(formatMoney(-500).replace(/\s/g, " ")).toBe("−5,00 €");
    expect(formatMoney(-500, "en-GB")).toBe("−€5.00");
  });
});

describe("Runden und Verteilen", () => {
  it("rundet kaufmännisch, auch negativ und bei großen Beträgen", () => {
    expect([mulDiv(5, 1, 2), mulDiv(-5, 1, 2), mulDiv(4, 1, 10), mulDiv(-1, 1, 10)]).toEqual([3, -3, 0, 0]);
    expect(mulDiv(10_000_000_000, 1_000_000_000, 1000)).toBe(1e16);
  });
  it("die Summe der Teile ist immer der ganze Betrag, und kein Teil weicht um mehr als einen Cent ab", () => {
    const r = random(7);
    for (let n = 0; n < 500; n++) {
      const weights = Array.from({ length: 1 + Math.floor(r() * 9) }, () => Math.floor(r() * 100_000));
      const total = Math.floor((r() - 0.3) * 1_000_000), parts = distribute(total, weights), all = sum(weights);
      expect(sum(parts)).toBe(total);
      if (all) parts.forEach((p, i) => expect(Math.abs(p - (total * weights[i]!) / all)).toBeLessThan(1));
    }
    expect(distribute(100, [0, 0])).toEqual([100, 0]);
    expect(distribute(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(distribute(5, [])).toEqual([]);
  });
});

describe("Summen einer Rechnung", () => {
  it("rechnet die Steuer je Satz auf die Summe, nicht je Zeile", () => {
    const line = { quantity: 1000, unitPrice: 33, taxRate: 1900 };
    const s = invoiceSums([line, line, line, { quantity: 2500, unitPrice: 1000, taxRate: 700 }, { quantity: 1000, unitPrice: 5000, taxRate: 0 }]);
    expect(s.groups).toEqual([{ rate: 1900, net: 99, tax: 19 }, { rate: 700, net: 2500, tax: 175 }, { rate: 0, net: 5000, tax: 0 }]);
    expect([s.net, s.tax, s.gross]).toEqual([7599, 194, 7793]);
    expect(sum(s.lines.map((l) => l.tax))).toBe(s.tax);
  });
  it("Kleinunternehmer: nie Steuer, egal was an der Zeile steht", () => {
    expect(invoiceSums([{ quantity: 1000, unitPrice: 100, taxRate: 1900 }], true)).toMatchObject({ net: 100, tax: 0, gross: 100, groups: [{ rate: 0 }] });
  });
});

describe("Pflichtangaben", () => {
  const sender = { name: "Verein", street: "Weg 1", postalCode: "12345", city: "Ort", country: "DE", taxNumber: "1/2/3", vatId: null };
  const recipient = { name: "Firma", street: "Weg 2", postalCode: "12345", city: "Ort", country: "DE" };
  const line = { text: "Bande", quantity: 1000, unitPrice: 100_000, taxRate: 1900, taxReason: null };
  const ok = { sender, recipient, smallBusiness: false, serviceFrom: "2027-01-01", lines: [line] };
  it("vollständig", () => expect(invoiceGaps(ok)).toEqual([]));
  it("nennt jede Lücke", () => {
    expect(invoiceGaps({ sender: { ...sender, name: null, street: null, taxNumber: null }, recipient: null, smallBusiness: null, serviceFrom: null, lines: [{ ...line, text: " ", taxRate: 0 }] }))
      .toEqual(["taxStatus", "senderName", "senderAddress", "senderTaxNumber", "recipient", "lineText", "taxReason", "servicePeriod"]);
    expect(invoiceGaps({ ...ok, recipient: { ...recipient, city: null } })).toEqual(["recipientAddress"]);
    expect(invoiceGaps({ ...ok, lines: [] })).toEqual(["lines"]);
    expect(invoiceGaps({ ...ok, lines: [{ ...line, unitPrice: 0 }] })).toEqual(["amount"]);
  });
  it("bis 250 € brutto genügen weniger Angaben (§ 33 UStDV), ab einem Cent mehr nicht", () => {
    const small = { ...ok, recipient: { ...recipient, street: null }, serviceFrom: null };
    expect(invoiceGaps({ ...small, lines: [{ ...line, unitPrice: 21_008 }] })).toEqual([]); // 250,00 €
    expect(invoiceGaps({ ...small, lines: [{ ...line, unitPrice: 21_009 }] })).toEqual(["recipientAddress", "servicePeriod"]);
  });
  it("Kleinunternehmer brauchen keinen Zeitraum (§ 34a UStDV) und keinen Grund", () => {
    expect(invoiceGaps({ ...ok, smallBusiness: true, serviceFrom: null, lines: [{ ...line, taxRate: 0 }] })).toEqual([]);
  });
});

describe("Offene Posten, Nummern und Fristen", () => {
  it("Stand eines Postens", () => {
    const c = (amount: number, adjusted: number, allocated: number, cancelled = false) => claimState({ amount, adjusted, allocated, cancelled });
    expect([c(100, 0, 0), c(100, 0, 40), c(100, 0, 100), c(100, -60, 40), c(100, -100, 0), c(100, -100, 0, true)]).toEqual(["open", "partial", "paid", "paid", "written_off", "cancelled"]);
    expect(openAmount({ amount: 100, adjusted: -20, allocated: 30 })).toBe(50);
  });
  it("Nummern", () => {
    expect(invoiceNumber(2027, 7)).toBe("2027-0007");
    expect(parseInvoiceNumber("2027-12345")).toEqual({ year: 2027, n: 12345 });
    for (const x of ["2027-7", "2027-00007", "2027-0000", "1999-0001", "RE-1"]) expect(parseInvoiceNumber(x)).toBeNull();
  });
  it("die Frist läuft ab dem Ende des Kalenderjahres", () => {
    expect(retentionCutoff("2035-12-31", 8)).toBe("2027-01-01"); // Beleg vom 31.12.2026 ist Ende 2034 abgelaufen
    expect(retentionCutoff("2036-01-01", 8)).toBe("2028-01-01");
    expect(addDays("2027-02-27", 3)).toBe("2027-03-02");
  });
  it("Geschäftsjahr", () => {
    expect(fiscalYearAt("2027-03-01", "07-01")).toEqual({ from: "2026-07-01", to: "2027-06-30" });
    expect(fiscalYearAt("2027-07-01", "07-01")).toEqual({ from: "2027-07-01", to: "2028-06-30" });
    expect(fiscalYearSchema.safeParse({ startsOn: "2027-01-01", endsOn: "2027-12-31" }).success).toBe(true);
    expect(fiscalYearSchema.safeParse({ startsOn: "2027-01-01", endsOn: "2028-01-01" }).success).toBe(false);
  });
});

describe("Eingaben", () => {
  const id = "3f0c0e0a-0000-4000-8000-000000000001";
  it("Entwurf: Zeitraum und Gesamtbetrag", () => {
    const d = { partyId: null, serviceFrom: "2027-01-02", serviceTo: "2027-01-01", paymentDays: 14, accountId: null, lines: [] };
    expect(invoiceDraftSchema.safeParse(d).success).toBe(false);
    expect(invoiceDraftSchema.safeParse({ ...d, serviceTo: null }).success).toBe(true);
    const line = { text: "x", quantity: 1_000_000_000, unitPrice: 1_000_000, taxRate: 0 };
    expect(invoiceDraftSchema.safeParse({ ...d, serviceTo: null, lines: [line, line] }).success).toBe(false);
    expect(invoiceDraftSchema.safeParse({ ...d, serviceTo: null, lines: [{ ...line, unitPrice: -1 }] }).success).toBe(false);
  });
  it("Zahlung: nie null, eine Auszahlung ohne Zuordnung", () => {
    const p = { partyId: id, accountId: id, paidOn: "2027-01-01", amount: -500 };
    expect(paymentSchema.safeParse(p).success).toBe(true);
    expect(paymentSchema.safeParse({ ...p, amount: 0 }).success).toBe(false);
    expect(paymentSchema.safeParse({ ...p, allocations: [{ claimId: id, amount: 500 }] }).success).toBe(false);
  });
  it("Zahler: aus dem Adressbuch oder von Hand, nicht beides", () => {
    expect(financePartySchema.safeParse({ entryId: id }).success).toBe(true);
    expect(financePartySchema.parse({ name: "Firma" })).toMatchObject({ country: "DE", email: null });
    expect(financePartySchema.safeParse({ entryId: id, name: "Firma" }).success).toBe(false);
  });
});
