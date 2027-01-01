import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import pdfmake, { type Content, type TableCell } from "pdfmake";
import { formatMoney, formatQuantity, formatRate, type InvoiceRecipient, type InvoiceSender, type TaxGroup } from "@openhockey/shared";

/**
 * M29: Rechnung oder Storno als PDF, immer auf Deutsch. Schrift Atkinson Hyperlegible Next (OFL), eingebettet; sie liegt getrennt für
 * Grundzeichen und erweiterte Zeichen vor (z. B. ł, ő), deshalb wählt `text` je Zeichen die passende Datei.
 */
const dir = join(dirname(createRequire(import.meta.url).resolve("@fontsource/atkinson-hyperlegible-next/package.json")), "files");
const font = (set: string) => ({ normal: join(dir, `atkinson-hyperlegible-next-${set}-400-normal.woff`), bold: join(dir, `atkinson-hyperlegible-next-${set}-700-normal.woff`) });
pdfmake.setFonts({ Latin: font("latin"), Ext: font("latin-ext") });
// Eine Rechnung lädt nichts nach: weder Adressen aus dem Netz noch andere Dateien als die Schrift.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p) => p.startsWith(dir));

/** Zeichenbereich der Grunddatei (wie ihn die Schrift selbst angibt). Alles andere versucht die zweite Datei. */
const latin = (ch: string) => ch <= "\u00ff" || /[\u0131\u0152\u0153\u02bb\u02bc\u02c6\u02da\u02dc\u2000-\u206f\u20ac\u2122\u2191\u2193\u2212\u2215]/.test(ch);
/** Zeichenbereich beider Dateien zusammen. */
const known = (ch: string) => ch <= "\u024f" || /[\u02b0-\u02ff\u1e00-\u1eff\u2000-\u206f\u20a0-\u20bf\u2122\u2191\u2193\u2212\u2215]/.test(ch);
type Run = { text: string; font?: string };
/** Zeichen, die keine der beiden Dateien kennt, würden als leeres Kästchen gedruckt: Emojis entfallen, Buchstaben anderer Schriften werden sichtbar zu „?“. */
function text(v: string): Run[] {
  const out: Run[] = [];
  for (const raw of v.normalize("NFC").replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, "").replace(/\t/g, " ")) {
    const ch = known(raw) ? raw : "?";
    const font = latin(ch) ? "Latin" : "Ext", last = out.at(-1);
    if (last?.font === font) last.text += ch; else out.push({ text: ch, font });
  }
  return out;
}

const day = (d: string) => d.split("-").reverse().join(".");
const INK = "#1b2733", MUTED = "#55636f", LINE = "#c5ced6";

export interface PdfInvoice {
  kind: "invoice" | "cancellation"; number: string | null; issuedOn: string | null; dueOn: string | null; serviceFrom: string | null; serviceTo: string | null; note: string | null;
  sender: InvoiceSender; recipient: InvoiceRecipient | null; groups: TaxGroup[]; net: number; tax: number; gross: number; smallBusiness: boolean; cashTaxation: boolean;
  lines: { text: string; quantity: number; unitPrice: number; taxRate: number; taxReason: string | null; net: number }[];
  cancels: { number: string; issuedOn: string; reason: string | null } | null; draft: boolean;
}

/** QR-Code „Überweisung“ (EPC069-12, Version 002). Felder dürfen keine Zeilenumbrüche enthalten. */
function transferQr(x: PdfInvoice): string {
  const one = (v: string, max: number) => v.replace(/\s+/g, " ").trim().slice(0, max);
  return ["BCD", "002", "1", "SCT", x.sender.bic ?? "", one(x.sender.holder ?? x.sender.name ?? "", 70), x.sender.iban!, `EUR${(x.gross / 100).toFixed(2)}`, "", "", `Rechnung ${x.number}`].join("\n");
}

export async function invoicePdf(x: PdfInvoice): Promise<Buffer> {
  const { sender: from, recipient: to } = x, invoice = x.kind === "invoice";
  // Anschrift an der Stelle, an der sie im Fenster eines Briefumschlags steht.
  const title = invoice ? "Rechnung" : "Stornorechnung";
  const place = (a: { postalCode: string | null; city: string | null; country: string | null }) => [[a.postalCode, a.city].filter(Boolean).join(" "), a.country && a.country !== "DE" ? a.country : null].filter((v): v is string => !!v);
  const service = x.serviceFrom ? (x.serviceTo && x.serviceTo !== x.serviceFrom ? `${day(x.serviceFrom)} bis ${day(x.serviceTo)}` : day(x.serviceFrom)) : null;
  const facts: [string, string][] = [
    ["Nummer", x.number ?? "Entwurf"], ["Datum", x.issuedOn ? day(x.issuedOn) : "–"], ...(service ? [["Leistung", service] as [string, string]] : []), ...(to ? [["Kundennummer", String(to.number)] as [string, string]] : []),
  ];
  const cell = (v: string, o: Record<string, unknown> = {}): TableCell => ({ text: text(v), ...o });
  const right = { alignment: "right", noWrap: true };
  const reasons = [...new Set(x.lines.filter((r) => !x.smallBusiness && r.taxRate === 0 && r.taxReason).map((r) => r.taxReason!))];
  const pay = invoice && x.gross > 0;
  const sumRow = (label: string, v: number, bold = false): TableCell[] => [cell(label, { bold }), cell(formatMoney(v), { ...right, bold })];

  const content: Content[] = [
    { text: text([from.name, from.street, ...place(from)].filter(Boolean).join(" · ")), fontSize: 8, color: MUTED, margin: [0, 82, 0, 6] },
    { columns: [
      { width: "*", stack: to ? [to.name, to.street, ...place(to), to.payer ? `Zahler: ${to.payer}` : null].filter((v): v is string => !!v).map((v) => ({ text: text(v) })) : [{ text: text("Empfänger fehlt"), color: MUTED }] },
      { width: "auto", table: { body: facts.map(([k, v]) => [cell(k, { color: MUTED }), cell(v, { alignment: "right" })]) }, layout: "noBorders" },
    ], margin: [0, 0, 0, 36] },
    { text: text(x.number ? `${title} ${x.number}` : title), fontSize: 18, bold: true, margin: [0, 0, 0, 10] },
    ...(x.cancels ? [{ text: text(`Storno zur Rechnung ${x.cancels.number} vom ${day(x.cancels.issuedOn)}.${x.cancels.reason ? ` Grund: ${x.cancels.reason}` : ""}`), margin: [0, 0, 0, 10] } as Content] : []),
    { table: {
      headerRows: 1, widths: ["*", "auto", "auto", ...(x.smallBusiness ? [] : ["auto"]), "auto"],
      body: [
        [cell("Leistung"), cell("Menge", right), cell("Einzelpreis", right), ...(x.smallBusiness ? [] : [cell("USt", right)]), cell(x.smallBusiness ? "Betrag" : "Netto", right)].map((c) => ({ ...(c as object), bold: true }) as TableCell),
        ...x.lines.map((r) => [cell(r.text), cell(formatQuantity(r.quantity), right), cell(formatMoney(r.unitPrice), right), ...(x.smallBusiness ? [] : [cell(formatRate(r.taxRate), right)]), cell(formatMoney(r.net), right)]),
      ],
    }, layout: { hLineWidth: (n: number) => (n === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => LINE, paddingLeft: (n: number) => (n ? 10 : 0), paddingRight: () => 0, paddingTop: () => 6, paddingBottom: () => 6 }, margin: [0, 0, 0, 12] },
    { columns: [{ width: "*", text: "" }, { width: "auto", unbreakable: true, table: { body: [
      ...(x.smallBusiness ? [] : [sumRow("Netto", x.net), ...x.groups.map((g) => sumRow(g.rate ? `Umsatzsteuer ${formatRate(g.rate)} auf ${formatMoney(g.net)}` : `Ohne Umsatzsteuer: ${formatMoney(g.net)}`, g.tax))]),
      sumRow(invoice ? "Gesamtbetrag" : "Gutschrift gesamt", x.gross, true),
    ] }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: (n: number) => (n ? 24 : 0), paddingRight: () => 0, paddingTop: () => 3, paddingBottom: () => 3 } } as Content], margin: [0, 0, 0, 16] },
    ...[...(x.smallBusiness ? ["Als Kleinunternehmer im Sinne von § 19 UStG ist der Umsatz steuerfrei."] : []), ...reasons,
      ...(x.cashTaxation && !x.smallBusiness && x.tax !== 0 ? ["Versteuerung nach vereinnahmten Entgelten."] : [])].map((v): Content => ({ text: text(v), margin: [0, 0, 0, 4] })),
    ...(x.note ? [{ text: text(x.note), margin: [0, 10, 0, 0] } as Content] : []),
    ...(pay ? [{ unbreakable: true, margin: [0, 18, 0, 0], columns: [
      { width: "*", stack: [
        { text: text(`Zahlbar${x.dueOn ? ` bis ${day(x.dueOn)}` : ""}${from.iban ? " auf dieses Konto:" : ""}`), bold: true, margin: [0, 0, 0, 4] },
        ...(from.iban ? [`Inhaber: ${from.holder ?? from.name}`, `IBAN: ${from.iban.replace(/(.{4})(?=.)/g, "$1 ")}`, ...(from.bic ? [`BIC: ${from.bic}`] : []), `Verwendungszweck: Rechnung ${x.number ?? "(folgt)"}`].map((v) => ({ text: text(v) })) : []),
      ] },
      ...(from.iban && !x.draft ? [{ width: "auto", stack: [{ qr: transferQr(x), fit: 92, eccLevel: "M" }, { text: text("Überweisen per Code"), fontSize: 8, color: MUTED, alignment: "center", margin: [0, 4, 0, 0] }] }] : []),
    ] } as Content] : []),
  ];

  const foot = [from.name, from.taxNumber && `Steuernummer ${from.taxNumber}`, from.vatId && `USt-IdNr. ${from.vatId}`].filter(Boolean).join(" · ");
  const doc = pdfmake.createPdf({
    pageSize: "A4", pageMargins: [57, 40, 57, 56], content, language: "de-DE",
    info: { title: x.number ? `${title} ${x.number}` : `${title} (Entwurf)`, author: from.name ?? "", creator: "OpenHockey", producer: "OpenHockey" },
    defaultStyle: { font: "Latin", fontSize: 10, color: INK, lineHeight: 1.25 },
    ...(x.draft ? { watermark: { text: "Entwurf", font: "Latin", color: MUTED, opacity: 0.15, bold: true } } : {}),
    footer: (page, pages) => ({ margin: [57, 16, 57, 0], columns: [{ width: "*", text: text(foot), fontSize: 8, color: MUTED }, { width: "auto", text: `Seite ${page} von ${pages}`, fontSize: 8, color: MUTED }] }),
  });
  return Buffer.from(await doc.getBuffer());
}
