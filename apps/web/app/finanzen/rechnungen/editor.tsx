"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, Plus, Trash2 } from "lucide-react";
import { formatMoney, formatRate, INVOICE_GAPS, invoiceGaps, invoiceSums, MAX_CENTS, mulDiv, PAYMENT_DAYS, TAX_RATES, type InvoiceGap } from "@openhockey/shared";
import { api, download } from "../../../lib/api";
import { decimalText, parseDecimal } from "../../../lib/decimal";
import { appLocale } from "../../../lib/locale";
import { useMoneyPost } from "../../../lib/money-post";
import { newUuid } from "../../../lib/uuid";
import { Actions, Button, Field, Loading, LoadError, Money, MoneyField, Notice, Section, SelectField, SumPanel, Surface, TextArea, Toggle, useConfirm, useToast } from "../../../lib/ui";
import { AccountSelect, PartyPicker, useLoad, type FinanceSettings, type Invoice, type Party } from "../parts";
import v from "../../verwaltung.module.css";
import f from "../finanzen.module.css";

interface LineDraft { key: string; text: string; quantity: number | null; quantityText: string; unitPrice: number | null; categoryId: string; taxRate: number; taxReason: string }
interface Draft { party: Party | null; payer: Party | null; serviceFrom: string; serviceTo: string; paymentDays: number; accountId: string; note: string; lines: LineDraft[] }
const emptyLine = (): LineDraft => ({ key: newUuid(), text: "", quantity: 1000, quantityText: "1", unitPrice: null, categoryId: "", taxRate: 1900, taxReason: "" });
/** Tausendstel; bis drei Nachkommastellen und größer als null, sonst `null`. */
function quantityOf(text: string): number | null {
  const n = parseDecimal(text);
  if (n === null || Number.isNaN(n)) return null;
  const q = Math.round(n * 1000);
  return q >= 1 && q <= 1_000_000_000 && Math.abs(q / 1000 - n) < 1e-9 ? q : null;
}
function draftOf(x: Invoice | null, s: FinanceSettings): Draft {
  const usable = (p: Party | null) => (p && !p.blocked ? p : null);
  const banks = s.accounts.filter((a) => a.kind === "bank" && !a.archivedAt);
  if (!x) return { party: null, payer: null, serviceFrom: "", serviceTo: "", paymentDays: s.settings.paymentDays, accountId: banks.length === 1 ? banks[0]!.id : "", note: s.settings.invoiceNote ?? "", lines: [emptyLine()] };
  return {
    party: usable(x.party), payer: usable(x.payer), serviceFrom: x.serviceFrom ?? "", serviceTo: x.serviceTo ?? "", paymentDays: x.paymentDays, accountId: banks.some((a) => a.id === x.accountId) ? x.accountId! : "", note: x.note ?? "",
    lines: x.lines.length ? x.lines.map((l) => ({ key: l.id, text: l.text, quantity: l.quantity, quantityText: decimalText(l.quantity / 1000, appLocale()), unitPrice: l.unitPrice, categoryId: l.categoryId ?? "", taxRate: l.taxRate, taxReason: l.taxReason ?? "" })) : [emptyLine()],
  };
}
/** Leere Zeilen zählen nicht, damit eine angefangene Position das Speichern nicht aufhält. */
const filled = (d: Draft) => d.lines.filter((l) => l.text.trim() || l.unitPrice !== null);
const bodyOf = (d: Draft) => ({
  partyId: d.party?.id ?? null, payerId: d.payer?.id ?? null, serviceFrom: d.serviceFrom || null, serviceTo: (d.serviceFrom && d.serviceTo) || null, paymentDays: d.paymentDays, accountId: d.accountId || null, note: d.note.trim() || null,
  lines: filled(d).map((l) => ({ text: l.text.trim(), quantity: l.quantity ?? 1000, unitPrice: l.unitPrice ?? 0, taxRate: l.taxRate, taxReason: l.taxRate === 0 ? l.taxReason.trim() || null : null, categoryId: l.categoryId || null })),
});
/** Angaben des Vereins ändert man in den Einstellungen, alles andere auf dieser Seite. */
const CLUB_GAPS: Partial<Record<InvoiceGap, string>> = { taxStatus: "#steuer", senderName: "#verein", senderAddress: "#verein", senderTaxNumber: "#verein" };
const GROUPS: { ok: "verein" | "empfaenger" | "positionen"; gaps: InvoiceGap[] }[] = [
  { ok: "verein", gaps: ["taxStatus", "senderName", "senderAddress", "senderTaxNumber"] }, { ok: "empfaenger", gaps: ["recipient", "recipientAddress"] },
  { ok: "positionen", gaps: ["lines", "lineText", "amount", "taxReason", "servicePeriod"] },
];

export function Editor({ invoice, held, onIssued }: { invoice: Invoice | null; held: boolean; onIssued?: () => void }) {
  const { data, error, load } = useLoad<FinanceSettings>("/finance/settings");
  const t = useTranslations("finanzen");
  if (!data) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={6} />;
  if (!data.canManage) return <Notice tone="info">{t("nurAnsehen")}</Notice>;
  return <Form invoice={invoice} settings={data} held={held} onIssued={onIssued} />;
}

function Form({ invoice, settings, held, onIssued }: { invoice: Invoice | null; settings: FinanceSettings; held: boolean; onIssued?: () => void }) {
  const t = useTranslations("finanzen");
  const router = useRouter(), confirm = useConfirm(), toast = useToast(), post = useMoneyPost();
  const [d, setD] = useState<Draft>(() => draftOf(invoice, settings));
  const [saved, setSaved] = useState<{ id: string; revision: number } | null>(invoice && { id: invoice.id, revision: invoice.revision });
  // Hat das Formular etwas weggelassen (gelöschte Adresse, archiviertes Konto), gilt es als geändert: Ausgestellt wird nur, was hier zu sehen ist.
  const dropped = !!invoice && (d.party?.id !== invoice.party?.id || d.payer?.id !== invoice.payer?.id || (d.accountId || null) !== invoice.accountId);
  const clean = useRef(dropped ? "" : JSON.stringify(bodyOf(d)));
  const [busy, setBusy] = useState<"save" | "pdf" | "issue" | null>(null);
  const [failed, setFailed] = useState("");
  const [otherPayer, setOtherPayer] = useState(!!d.payer);
  const dirty = JSON.stringify(bodyOf(d)) !== clean.current;
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [dirty]);

  const set = (x: Partial<Draft>) => { setFailed(""); setD((old) => ({ ...old, ...x })); };
  const setLine = (key: string, x: Partial<LineDraft>) => { setFailed(""); setD((old) => ({ ...old, lines: old.lines.map((l) => (l.key === key ? { ...l, ...x } : l)) })); };
  const tax = settings.taxStatus.find((x) => x.validFrom <= settings.today) ?? null, small = tax?.smallBusiness === true;
  const body = bodyOf(d);
  const sums = invoiceSums(body.lines, small);
  const gaps = invoiceGaps({
    sender: { ...settings.settings, name: settings.settings.legalName }, recipient: d.party, smallBusiness: tax ? small : null, serviceFrom: body.serviceFrom, lines: body.lines,
  });
  const badLine = d.lines.find((l) => l.quantity === null);
  const badPeriod = !!d.serviceTo && (!d.serviceFrom || d.serviceTo < d.serviceFrom);
  const categories = settings.categories.filter((c) => !c.archivedAt || d.lines.some((l) => l.categoryId === c.id));
  const rates = [...new Set([...TAX_RATES, ...categories.map((c) => c.taxRate), ...d.lines.map((l) => l.taxRate)])].sort((a, b) => b - a);

  function toField(gap: InvoiceGap) {
    const line = d.lines.find((l) => (gap === "taxReason" ? l.taxRate === 0 && !l.taxReason.trim() && (l.text.trim() || l.unitPrice !== null) : gap === "amount" ? !l.unitPrice : !l.text.trim())) ?? d.lines[0];
    const id = { recipient: "empfaenger", recipientAddress: "empfaenger", servicePeriod: "service-from", taxReason: `grund-${line?.key}`, amount: `preis-${line?.key}` }[gap as string] ?? `text-${line?.key}`;
    const at = document.getElementById(id);
    (at?.matches("input,select") ? at : at?.querySelector<HTMLElement>("input,button"))?.focus();
  }
  /** Speichert, wenn es etwas zu speichern gibt, und liefert den Stand auf dem Server. */
  async function save(): Promise<{ id: string; revision: number }> {
    if (badLine) { document.getElementById(`menge-${badLine.key}`)?.focus(); throw new Error(t("rechnung.mengeFehler")); }
    if (badPeriod) { document.getElementById("service-to")?.focus(); throw new Error(t("rechnung.zeitraumFehler")); }
    if (saved && !dirty) return saved;
    const r = await api<{ id: string; revision: number }>(saved ? `/invoices/${saved.id}` : "/invoices", saved ? { method: "PUT", body: { revision: saved.revision, draft: body } } : { method: "POST", body });
    clean.current = JSON.stringify(body);
    setSaved(r);
    // Neu laden soll danach den Entwurf öffnen, nicht einen zweiten anfangen.
    if (!saved) window.history.replaceState(window.history.state, "", `/finanzen/rechnungen/${r.id}`);
    return r;
  }
  async function run(what: "save" | "pdf" | "issue", fn: () => Promise<void>) {
    setBusy(what); setFailed("");
    try { await fn(); } catch (e) { setFailed((e as Error).message); }
    setBusy(null);
  }
  const keep = () => run("save", async () => { await save(); toast.show(t("rechnung.entwurfGespeichert")); });
  const preview = () => run("pdf", async () => { const r = await save(); await download(`/invoices/${r.id}/pdf`, t("rechnung.entwurfDatei")); });
  async function issue() {
    if (gaps.length) {
      setFailed(t("rechnung.esFehlt", { what: gaps.map((g) => t(`fehlt.${g}`)).join(" ") }));
      const own = gaps.find((g) => !CLUB_GAPS[g]);
      if (own) toField(own);
      return;
    }
    if (!(await confirm({ title: t("rechnung.ausstellenFrage"), message: t("rechnung.ausstellenText", { name: d.party!.name, amount: formatMoney(sums.gross, appLocale()) }), confirm: t("rechnung.ausstellenKnopf"), cancel: t("zurueck"), careful: true }))) return;
    await run("issue", async () => {
      const at = await save();
      const r = await post<{ id: string; number: string }>(`/invoices/${at.id}/issue`, { revision: at.revision });
      toast.show(t("rechnung.ausgestellt", { number: r.number }));
      if (onIssued) onIssued(); else router.replace(`/finanzen/rechnungen/${r.id}`);
    });
  }
  async function remove() {
    if (!(await confirm({ title: t("rechnung.loeschenFrage"), message: t("rechnung.loeschenText"), confirm: t("rechnung.loeschen"), danger: true }))) return;
    await run("save", async () => { await api(`/invoices/${saved!.id}`, { method: "DELETE" }); clean.current = JSON.stringify(bodyOf(d)); router.push("/finanzen/rechnungen"); });
  }

  return (
    <div className={f.split}>
      <div>
        <Surface className={f.card}>
          <div id="empfaenger"><PartyPicker label={t("rechnung.empfaenger")} hint={t("zahler.suchenHinweis")} party={d.party} onPick={(party) => set({ party })} /></div>
          <Toggle label={t("rechnung.andererZahler")} hint={t("rechnung.andererZahlerHinweis")} checked={otherPayer} onChange={(on) => { setOtherPayer(on); if (!on) set({ payer: null }); }} />
          {otherPayer && <PartyPicker label={t("rechnung.zahler")} party={d.payer} onPick={(payer) => set({ payer })} />}
          <div className={v.two}>
            <Field id="service-from" label={t("rechnung.leistungVon")} type="date" value={d.serviceFrom} onChange={(e) => set({ serviceFrom: e.target.value })} />
            <Field id="service-to" label={t("rechnung.leistungBis")} type="date" hint={t("rechnung.leistungHinweis")} value={d.serviceTo} min={d.serviceFrom || undefined} error={badPeriod ? t("rechnung.zeitraumFehler") : undefined} onChange={(e) => set({ serviceTo: e.target.value })} />
          </div>
        </Surface>

        <Section title={t("rechnung.positionen")}>
          {d.lines.map((l, n) => (
            <Surface key={l.key} className={f.card}>
              <fieldset className={f.line}>
                <legend>{t("rechnung.position", { n: n + 1 })}</legend>
                <Field id={`text-${l.key}`} label={t("rechnung.wofuer")} maxLength={500} autoComplete="off" value={l.text} onChange={(e) => setLine(l.key, { text: e.target.value })} />
                <div className={f.lineGrid}>
                  <Field id={`menge-${l.key}`} label={t("rechnung.menge")} inputMode="decimal" autoComplete="off" value={l.quantityText} error={l.quantity === null ? t("rechnung.mengeKurz") : undefined} onChange={(e) => setLine(l.key, { quantityText: e.target.value, quantity: quantityOf(e.target.value) })} />
                  <MoneyField id={`preis-${l.key}`} label={t(small ? "rechnung.einzelpreis" : "rechnung.einzelpreisNetto")} unreadable={t("betragFehler")} max={MAX_CENTS} value={l.unitPrice} onChange={(unitPrice) => setLine(l.key, { unitPrice: unitPrice !== null && unitPrice < 0 ? null : unitPrice })} />
                  <SelectField label={t("rechnung.kategorie")} value={l.categoryId} onChange={(e) => { const c = categories.find((x) => x.id === e.target.value); setLine(l.key, { categoryId: e.target.value, ...(c ? { taxRate: c.taxRate, taxReason: c.taxReason ?? "" } : {}) }); }}>
                    <option value="">{t("rechnung.ohneKategorie")}</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </SelectField>
                  {!small && <SelectField label={t("rechnung.steuer")} value={l.taxRate} onChange={(e) => setLine(l.key, { taxRate: Number(e.target.value) })}>{rates.map((r) => <option key={r} value={r}>{formatRate(r, appLocale())}</option>)}</SelectField>}
                </div>
                {!small && l.taxRate === 0 && <Field id={`grund-${l.key}`} label={t("rechnung.steuerGrund")} hint={t("rechnung.steuerGrundHinweis")} maxLength={200} value={l.taxReason} onChange={(e) => setLine(l.key, { taxReason: e.target.value })} />}
                <div className={f.lineFoot}>
                  <span>{t(small ? "rechnung.betrag" : "rechnung.netto")} <Money cents={mulDiv(l.unitPrice ?? 0, l.quantity ?? 0, 1000)} strong /></span>
                  {d.lines.length > 1 && <Button variant="plain" aria-label={t("rechnung.positionWeg", { n: n + 1 })} onPress={() => set({ lines: d.lines.filter((x) => x.key !== l.key) })}><Trash2 size={18} aria-hidden />{t("entfernen")}</Button>}
                </div>
              </fieldset>
            </Surface>
          ))}
          {d.lines.length < 100 && <Actions><Button onPress={() => { const l = emptyLine(); set({ lines: [...d.lines, l] }); requestAnimationFrame(() => document.getElementById(`text-${l.key}`)?.focus()); }}><Plus size={18} aria-hidden />{t("rechnung.positionNeu")}</Button></Actions>}
        </Section>

        <Section title={t("rechnung.zahlung")}>
          <Surface>
            <div className={v.two}>
              <SelectField label={t("rechnung.zahlungsziel")} value={d.paymentDays} onChange={(e) => set({ paymentDays: Number(e.target.value) })}>
                {[...new Set([...PAYMENT_DAYS, settings.settings.paymentDays, d.paymentDays])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{t("tage", { n })}</option>)}
              </SelectField>
              <AccountSelect label={t("rechnung.konto")} none={t("rechnung.ohneKonto")} bankOnly accounts={settings.accounts} value={d.accountId} onChange={(accountId) => set({ accountId })} />
            </div>
            <TextArea label={t("rechnung.hinweis")} hint={t("rechnung.hinweisText")} rows={3} maxLength={1000} value={d.note} onChange={(e) => set({ note: e.target.value })} />
          </Surface>
        </Section>
      </div>

      <div className={f.side}>
        <SumPanel title={t("rechnung.summe")} total={{ label: t("rechnung.zuZahlen"), cents: sums.gross }} note={small ? t("rechnung.kleinunternehmer") : undefined}
          rows={small ? [] : [{ label: t("rechnung.netto"), cents: sums.net }, ...sums.groups.filter((g) => g.rate > 0).map((g) => ({ label: t("rechnung.umsatzsteuer", { rate: formatRate(g.rate, appLocale()) }), cents: g.tax }))]} />
        <Section title={t("rechnung.vorher")}>
          <Surface>
            <ul className={f.checks}>
              {GROUPS.map((g) => {
                const open = INVOICE_GAPS.filter((x) => g.gaps.includes(x) && gaps.includes(x));
                if (!open.length) return <li key={g.ok}><Check size={20} className={f.done} aria-hidden /><span>{t(`bereit.${g.ok}`)}</span></li>;
                return open.map((x) => <li key={x}><CircleAlert size={20} className={f.missing} aria-hidden /><span>{CLUB_GAPS[x] ? <Link href={`/finanzen/einstellungen${CLUB_GAPS[x]}`}>{t(`fehlt.${x}`)}</Link> : <button type="button" onClick={() => toField(x)}>{t(`fehlt.${x}`)}</button>}</span></li>);
              })}
              {!d.accountId && <li><CircleAlert size={20} className={f.missing} aria-hidden /><span>{t("rechnung.keinKonto")}</span></li>}
            </ul>
          </Surface>
        </Section>
        {failed && <Notice tone="error">{failed}</Notice>}
        {held && <p className={f.note} id="gesperrt">{t("sperre.ausstellen")}</p>}
        <Actions>
          <Button variant="primary" isDisabled={!!busy || held} aria-describedby={held ? "gesperrt" : undefined} onPress={issue}>{t(busy === "issue" ? "rechnung.wirdAusgestellt" : "rechnung.ausstellen")}</Button>
          <Button isDisabled={!!busy} onPress={preview}>{t(busy === "pdf" ? "rechnung.pdfWird" : "rechnung.vorschau")}</Button>
          <Button isDisabled={!!busy || (!dirty && !!saved)} onPress={keep}>{t(busy === "save" ? "rechnung.wirdGespeichert" : "rechnung.entwurfSpeichern")}</Button>
          {saved && <Button variant="danger" isDisabled={!!busy} onPress={remove}>{t("rechnung.loeschen")}</Button>}
        </Actions>
        <p className={f.note} role="status">{t(dirty ? "rechnung.nichtGespeichert" : saved ? "rechnung.istGespeichert" : "rechnung.nochNicht")}</p>
      </div>
    </div>
  );
}
