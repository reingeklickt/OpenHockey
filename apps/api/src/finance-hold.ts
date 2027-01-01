import { pathToFileURL } from "node:url";
import { ConflictException } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { invoiceNumber, parseInvoiceNumber, type FinanceHold, type holdConfirmSchema, type holdInvoiceSchema } from "@openhockey/shared";
import { createDb, schema as s, type Db, type Tx } from "@openhockey/db";
import { lockFinance, raiseSeries, type FinanceTx } from "./finance";
import { invalidInput } from "./http";
import { cancel, invoiceRow, issue } from "./invoices";

/**
 * M29: Finanzen nach dem Einspielen einer Sicherung (docs/Finanzen-Plan.md, F5). Rechnungen seit der Sicherung sind aus der Datenbank verschwunden,
 * beim Empfänger aber noch da. Ohne Sperre vergäbe OpenHockey ihre Nummern noch einmal. `scripts/finance-export.sql` schreibt deshalb vor dem
 * Löschen der alten Datenbank die Nummern auf; `applyHold` hebt die Kreise an und sperrt, bis jemand im Verein die Lücken geklärt hat.
 */
const uuid = z.string().uuid(), count = z.number().int().min(0);
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/);
const line = z.discriminatedUnion("type", [
  z.object({ type: z.literal("begin") }), z.object({ type: z.literal("end") }),
  z.object({ type: z.literal("unknown") }), // geschrieben von scripts/restore.sh: Die alte Datenbank war nicht lesbar.
  z.object({ type: z.literal("club"), id: uuid, payments: count }),
  z.object({ type: z.literal("series"), clubId: uuid, kind: z.enum(["invoice", "party"]), year: count, last: count }),
  z.object({ type: z.literal("invoice"), clubId: uuid, year: count, seq: count, issuedOn: day, gross: z.number().int(), cancels: z.string().nullable() }),
  z.object({ type: z.literal("hold"), clubId: uuid, known: z.boolean(), missing: z.array(z.object({ number: z.string(), issuedOn: day, gross: z.number().int(), cancels: z.string().nullable() })) }),
]);
type Line = z.infer<typeof line>;
type Lost = FinanceHold["missing"][number];
export class FinanceListError extends Error {}

/** Eine oder mehrere aneinandergehängte Listen. Eine abgeschnittene ist ein Fehler: Sonst fehlten Nummern, ohne dass es auffällt. */
export function parseFinanceList(text: string): Line[] {
  const out: Line[] = [];
  let open = false, lists = 0;
  text.split("\n").forEach((raw, n) => {
    if (!raw.trim()) return;
    let v: Line;
    try { v = line.parse(JSON.parse(raw)); } catch { throw new FinanceListError(`Nummernliste: Zeile ${n + 1} ist ungültig.`); }
    if ((v.type === "begin") === open) throw new FinanceListError(`Nummernliste ist unvollständig (Zeile ${n + 1}).`);
    if (v.type === "begin") open = true; else if (v.type === "end") { open = false; lists++; } else out.push(v);
  });
  if (open || !lists) throw new FinanceListError("Nummernliste ist unvollständig (Ende fehlt).");
  return out;
}

/**
 * Steht `unknown` in den Listen, sperrt es jeden Verein mit Finanzen, und die letzte Nummer trägt der Verein ein. Das gilt auch, wenn daneben eine
 * echte Liste liegt: Sie kann aus einem abgebrochenen Versuch stammen, der die Sicherung schon halb eingespielt hatte. Gibt die Zahl gesperrter Vereine zurück.
 */
export async function applyHold(db: Db, text: string): Promise<number> {
  const list = parseFinanceList(text), unknown = list.some((x) => x.type === "unknown");
  const clubs = (await db.select({ clubId: s.financeSettings.clubId }).from(s.financeSettings)).map((x) => x.clubId);
  // Auch Vereine, die erst nach der Sicherung mit den Finanzen begonnen haben.
  for (const x of list) if (x.type === "club" && !clubs.includes(x.id)) clubs.push(x.id);
  let held = 0;
  for (const clubId of clubs) await db.transaction(async (tx) => {
    const [club] = await tx.select({ id: s.clubs.id }).from(s.clubs).where(eq(s.clubs.id, clubId));
    if (!club) return;
    const row = await lockFinance(tx, clubId);
    const mine = list.filter((x) => "clubId" in x && x.clubId === clubId);
    for (const x of mine) if (x.type === "series") await raiseSeries(tx, clubId, x.kind, x.year, x.last);
    const listed = new Map<string, Lost>(mine.flatMap((x) => (x.type === "invoice" ? [[invoiceNumber(x.year, x.seq), { number: invoiceNumber(x.year, x.seq), issuedOn: x.issuedOn, gross: x.gross, cancels: x.cancels }] as const] : [])));
    // War in der alten Datenbank noch eine Prüfung offen, geht sie weiter. Ist die alte nicht lesbar, zählt, was die Sicherung selbst noch offen hatte.
    const open = mine.flatMap((x) => (x.type === "hold" ? [x] : []));
    for (const x of [...open.flatMap((h) => h.missing), ...(unknown ? row.hold?.missing ?? [] : [])]) if (!listed.has(x.number)) listed.set(x.number, x);
    for (const { number } of await tx.select({ number: s.invoices.number }).from(s.invoices).where(and(eq(s.invoices.clubId, clubId), eq(s.invoices.status, "issued")))) listed.delete(number!);
    // Bewegt haben muss sich etwas, auf einer der beiden Seiten; ein Verein, der nur die Angaben eingetragen hat, braucht keine Prüfung.
    // Kennt die alte Datenbank die Finanzen dieses Vereins nicht, sagt ihre Liste über fehlende Nummern nichts.
    const inList = list.some((x) => x.type === "club" && x.id === clubId);
    const used = open.length > 0 || mine.some((x) => x.type === "invoice") || list.some((x) => x.type === "club" && x.id === clubId && x.payments > 0)
      || (await tx.execute(sql`select 1 from invoices where club_id = ${clubId} and status = 'issued' union all select 1 from payments where club_id = ${clubId} limit 1`)).rows.length > 0;
    if (!unknown && !used) return;
    const hold: FinanceHold = { known: !unknown && inList && open.every((h) => h.known), missing: [...listed.values()].sort((a, b) => a.number.localeCompare(b.number)) };
    await tx.update(s.financeSettings).set({ holdSince: row.holdSince ?? new Date(), hold }).where(eq(s.financeSettings.clubId, clubId));
    held++;
  });
  return held;
}

export async function holdState(db: Db, clubId: string) {
  const [row] = await db.select({ since: s.financeSettings.holdSince, hold: s.financeSettings.hold }).from(s.financeSettings).where(eq(s.financeSettings.clubId, clubId));
  if (!row?.since) return { since: null, known: true, missing: [], last: [] };
  const last = await db.select({ year: s.numberSeries.year, n: s.numberSeries.last }).from(s.numberSeries).where(and(eq(s.numberSeries.clubId, clubId), eq(s.numberSeries.kind, "invoice"))).orderBy(s.numberSeries.year);
  return { since: row.since, known: row.hold?.known ?? false, missing: row.hold?.missing ?? [], last: last.map((x) => invoiceNumber(x.year, x.n)) };
}

async function numberFree(tx: Tx, clubId: string, year: number, seq: number) {
  const [there] = await tx.select({ id: s.invoices.id }).from(s.invoices).where(and(eq(s.invoices.clubId, clubId), eq(s.invoices.year, year), eq(s.invoices.seq, seq)));
  if (there) throw new ConflictException("Diese Nummer gibt es schon.");
}

/** Verlorene Rechnung oder verlorenes Storno unter der alten Nummer und dem alten Datum noch einmal erfassen, nach dem Papier beim Empfänger. */
export async function recreateInvoice(c: FinanceTx, v: z.output<typeof holdInvoiceSchema>) {
  const { tx, clubId } = c, at = parseInvoiceNumber(v.number)!, hold = c.settings.hold;
  if (v.issuedOn.slice(0, 4) !== String(at.year) || v.issuedOn > c.today) throw invalidInput("issuedOn: Das Datum passt nicht zur Nummer");
  const lost = hold?.missing.find((x) => x.number === v.number);
  if (hold?.known && !lost) throw new ConflictException("Diese Nummer fehlt nicht.");
  if (lost && lost.issuedOn !== v.issuedOn) throw new ConflictException("Das Datum stimmt nicht mit der verlorenen Rechnung überein.");
  await numberFree(tx, clubId, at.year, at.n);
  const fixed = { year: at.year, n: at.n, issuedOn: v.issuedOn };
  let r: { id: string; number: string };
  if ("draftId" in v) {
    if (lost?.cancels) throw new ConflictException("Unter dieser Nummer stand ein Storno.");
    const x = await issue(c, await invoiceRow(tx, clubId, v.draftId), fixed);
    if (lost && lost.gross !== x.gross) throw new ConflictException("Der Betrag stimmt nicht mit der verlorenen Rechnung überein.");
    r = { id: x.id, number: x.number };
  } else {
    const inv = await invoiceRow(tx, clubId, v.cancelsId);
    if (lost && lost.cancels !== inv.number) throw new ConflictException("Unter dieser Nummer stand etwas anderes.");
    r = await cancel(c, inv, v.reason, fixed);
  }
  if (hold) await tx.update(s.financeSettings).set({ hold: { ...hold, missing: hold.missing.filter((x) => x.number !== v.number) } }).where(eq(s.financeSettings.clubId, clubId));
  return r;
}

/** Hebt die Sperre auf. Nummern, die weiter fehlen, müssen einzeln bestätigt sein; sie stehen danach im Protokoll und werden nie neu vergeben. */
export async function confirmHold(c: FinanceTx, v: z.output<typeof holdConfirmSchema>) {
  const { tx, clubId } = c, hold = c.settings.hold;
  const left = (hold?.missing ?? []).map((x) => x.number).filter((x) => !v.missing.includes(x));
  if (left.length) throw new ConflictException("Es fehlen noch Rechnungen, die nicht geklärt sind. Bitte die Seite neu laden.");
  // Auch für eine Seite, die vor einer weiteren Wiederherstellung geöffnet wurde: Ohne diese Angabe könnten Nummern doppelt vergeben werden.
  if (!hold?.known && !v.last.length && !v.nothingMissing) throw new ConflictException("Bitte die letzte Nummer eintragen oder bestätigen, dass keine Rechnung fehlt.");
  for (const x of v.last) { const at = parseInvoiceNumber(x)!; await raiseSeries(tx, clubId, "invoice", at.year, at.n); }
  await tx.update(s.financeSettings).set({ holdSince: null, hold: null }).where(eq(s.financeSettings.clubId, clubId));
  Object.assign(c.subject, { missing: (hold?.missing ?? []).map((x) => x.number), last: v.last, known: !!hold?.known, nothingMissing: v.nothingMissing });
  return { ok: true };
}

/** Einstieg für `scripts/restore.sh`: Listen über stdin. */
export async function main(text: string, env: NodeJS.ProcessEnv = process.env, out: (l: string) => void = console.log): Promise<number> {
  if (!env.DATABASE_URL) { out("Fehler: DATABASE_URL fehlt."); return 2; }
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const n = await applyHold(db, text);
    if (n) out(`Finanzen: ${n === 1 ? "1 Verein muss" : `${n} Vereine müssen`} den Nummernstand prüfen, bevor wieder Rechnungen und Zahlungen möglich sind (Seite „Finanzen prüfen“).`);
    return 0;
  } catch (e) {
    if (e instanceof FinanceListError) { out(`Fehler: ${e.message}`); return 1; }
    throw e;
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  main(Buffer.concat(chunks).toString("utf8")).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
