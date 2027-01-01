"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Copy, Download, Plus, Undo2 } from "lucide-react";
import { formatMoney, formatQuantity, formatRate, MAX_CENTS } from "@openhockey/shared";
import { api, download, type Me } from "../../../../lib/api";
import { appLocale } from "../../../../lib/locale";
import { useMoneyPost } from "../../../../lib/money-post";
import { useOpenForms } from "../../../../lib/open-forms";
import { SaveForm } from "../../../../lib/SaveForm";
import { Actions, Button, Field, GroupedList, Money, MoneyField, Notice, Row, Section, SelectField, SumPanel, Surface, WhoSees, useConfirm, useToast } from "../../../../lib/ui";
import { addressLines } from "../../../mitglieder/parts";
import { dayText, textOf } from "../../../partner/parts";
import { AccountSelect, InvoicePill, useLoad, type FinanceSettings, type Invoice } from "../../parts";
import v from "../../../verwaltung.module.css";
import f from "../../finanzen.module.css";

/** Ausgestellte Rechnung: zuerst Stand und offener Betrag, dann Zahlungen und PDF, unten Verlauf und Storno. */
export function Issued({ x, me, held, reload }: { x: Invoice; me: Me; held: boolean; reload: () => Promise<void> }) {
  const t = useTranslations("finanzen");
  const router = useRouter(), confirm = useConfirm(), toast = useToast(), post = useMoneyPost(), forms = useOpenForms();
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const act = x.canManage && !held, invoice = x.kind === "invoice";
  const r = x.recipient!;
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setFailed("");
    try { await fn(); } catch (e) { setFailed((e as Error).message); }
    setBusy(false);
  }
  const pdf = () => run(() => download(`/invoices/${x.id}/pdf`, t(invoice ? "rechnung.datei" : "rechnung.stornoDatei", { number: x.number! })));
  async function copy() {
    await run(async () => {
      const s = await api<FinanceSettings>("/finance/settings");
      const usable = (p: Invoice["party"]) => (p && !p.blocked ? p.id : null);
      const n = await api<{ id: string }>("/invoices", { method: "POST", body: {
        partyId: usable(x.party), payerId: usable(x.payer), serviceFrom: null, serviceTo: null, paymentDays: x.paymentDays, accountId: s.accounts.some((a) => a.id === x.accountId && !a.archivedAt) ? x.accountId : null, note: x.note,
        lines: x.lines.map((l) => ({ text: l.text, quantity: l.quantity, unitPrice: l.unitPrice, taxRate: l.taxRate, taxReason: l.taxReason, categoryId: l.categoryId })),
      } });
      router.push(`/finanzen/rechnungen/${n.id}`);
    });
  }
  async function undo(ask: { title: string; message: string; confirm: string }, path: string, body: unknown, done: string) {
    if (!(await confirm({ ...ask, cancel: t("zurueck"), danger: true }))) return;
    await run(async () => { await post(path, body); toast.show(done); await reload(); });
  }
  const money = (c: number) => formatMoney(c, appLocale());
  const groups = [...new Set(x.lines.map((l) => l.taxRate))].sort((a, b) => b - a).map((rate) => ({ rate, tax: x.lines.filter((l) => l.taxRate === rate).reduce((a, l) => a + l.tax, 0) })).filter((g) => g.rate > 0);
  return (
    <div className={f.split}>
      <div>
        <div className={f.head}>
          <InvoicePill state={x.state} kind={x.kind} dueOn={x.dueOn} open={x.open} today={x.today} />
          {invoice && x.open > 0 && <span className={f.big}>{t("rechnung.nochOffen")} <Money cents={x.open} strong /></span>}
        </div>
        {x.cancels && <p className={f.lead}>{t("rechnung.storniert")} <Link href={`/finanzen/rechnungen/${x.cancels.id}`}>{t("rechnung.nummerVom", { number: x.cancels.number, date: dayText(x.cancels.issuedOn) })}</Link></p>}
        {x.cancelledBy && <p className={f.lead}>{t("rechnung.storniertDurch")} <Link href={`/finanzen/rechnungen/${x.cancelledBy.id}`}>{t("rechnung.nummerVom", { number: x.cancelledBy.number, date: dayText(x.cancelledBy.issuedOn) })}</Link></p>}
        {failed && <Notice tone="error">{failed}</Notice>}
        <Actions>
          {act && invoice && x.open > 0 && !forms.has("pay") && <Button variant="primary" onPress={() => forms.open("pay")}><Plus size={18} aria-hidden />{t("zahlung.neu")}</Button>}
          <Button isDisabled={busy} onPress={pdf}><Download size={18} aria-hidden />{t("rechnung.pdfLaden")}</Button>
          {x.canManage && invoice && <Button isDisabled={busy} onPress={copy}><Copy size={18} aria-hidden />{t("rechnung.vorlage")}</Button>}
        </Actions>
        {forms.has("pay") && <PayForm x={x} onCancel={() => forms.close("pay")} send={async (body, text) => { await post("/finance/payments", body); toast.show(text); await reload(); }} />}

        <Surface className={f.card}>
          <dl className={f.facts}>
            <div><dt>{t("rechnung.empfaenger")}</dt><dd>{x.party ? <Link href={`/finanzen/zahler/${x.party.id}`}>{r.name}</Link> : r.name}{"\n"}{addressLines({ ...r, country: r.country ?? "DE" }).join("\n")}</dd></div>
            {r.payer && <div><dt>{t("rechnung.zahler")}</dt><dd>{x.payer ? <Link href={`/finanzen/zahler/${x.payer.id}`}>{r.payer}</Link> : r.payer}</dd></div>}
            <div><dt>{t("rechnung.datum")}</dt><dd>{dayText(x.issuedOn!)}</dd></div>
            {invoice && <div><dt>{t("spalte.faellig")}</dt><dd>{dayText(x.dueOn!)}</dd></div>}
            {x.serviceFrom && <div><dt>{t("rechnung.leistung")}</dt><dd>{x.serviceTo && x.serviceTo !== x.serviceFrom ? t("vonBis", { from: dayText(x.serviceFrom), to: dayText(x.serviceTo) }) : dayText(x.serviceFrom)}</dd></div>}
            {x.note && <div><dt>{t("rechnung.hinweis")}</dt><dd>{x.note}</dd></div>}
          </dl>
        </Surface>
        <GroupedList title={t("rechnung.positionen")}>
          {x.lines.map((l) => <Row key={l.id} sub={[t("rechnung.mengeMal", { n: formatQuantity(l.quantity, appLocale()), price: money(l.unitPrice) }), !x.smallBusiness && (l.taxRate ? t("rechnung.umsatzsteuer", { rate: formatRate(l.taxRate, appLocale()) }) : l.taxReason)].filter(Boolean).join(", ")} value={<Money cents={l.net} />}>{l.text}</Row>)}
        </GroupedList>

        {(x.payments.length > 0 || x.adjustments.length > 0) && (
          <Section title={t("zahlung.titel")}>
            <ul className={v.list}>
              {x.payments.map((p) => (
                <li key={p.allocationId} className={v.item}>
                  <span className={v.itemMain}><span><Money cents={p.amount} strong /></span><span className={v.sub}>{[dayText(p.paidOn), p.account, p.text, p.full !== p.amount && t("zahlung.vonGesamt", { amount: money(p.full) })].filter(Boolean).join(", ")}</span></span>
                  {act && <Button isDisabled={busy} aria-label={t("zahlung.zuruecknehmenName", { amount: money(p.full), date: dayText(p.paidOn) })} onPress={() => undo({ title: t("zahlung.zuruecknehmenFrage"), message: t("zahlung.zuruecknehmenText", { amount: money(p.full) }), confirm: t("zahlung.zuruecknehmen") }, `/finance/payments/${p.paymentId}/reverse`, { paidOn: x.today }, t("zahlung.zurueckgenommen"))}><Undo2 size={18} aria-hidden />{t("zahlung.zuruecknehmen")}</Button>}
                </li>
              ))}
              {x.adjustments.map((a) => (
                <li key={a.id} className={v.item}>
                  <span className={v.itemMain}><span><Money cents={a.amount} strong /></span><span className={v.sub}>{[t(`erlass.${a.kind}`), dayText(a.bookedOn), a.reason].filter(Boolean).join(", ")}</span></span>
                  {act && x.state !== "cancelled" && <Button isDisabled={busy} onPress={() => undo({ title: t("erlass.zurueckFrage"), message: t("erlass.zurueckText", { amount: money(-a.amount) }), confirm: t("zahlung.zuruecknehmen") }, `/finance/adjustments/${a.id}/reverse`, undefined, t("erlass.zurueckgenommen"))}><Undo2 size={18} aria-hidden />{t("zahlung.zuruecknehmen")}</Button>}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {act && invoice && x.state !== "cancelled" && (
          <Section title={t("rechnung.berichtigen")}>
            <Actions>
              {!forms.has("cancel") && <Button variant="danger" onPress={() => forms.open("cancel")}>{t("rechnung.stornieren")}</Button>}
              {x.open > 0 && !forms.has("drop") && <Button onPress={() => forms.open("drop")}>{t("erlass.neu")}</Button>}
            </Actions>
            {forms.has("cancel") && (
              <SaveForm label={t("rechnung.stornieren")} submit={t("rechnung.stornieren")} onCancel={() => forms.close("cancel")} save={async (d) => {
                try {
                  const c = await post<{ number: string }>(`/invoices/${x.id}/cancel`, { reason: String(d.get("reason")) });
                  toast.show(t("rechnung.storniertMit", { number: c.number })); await reload(); return null;
                } catch (e) { return (e as Error).message; }
              }}>
                <p className={v.lead}>{t(x.payments.length ? "rechnung.stornoTextBezahlt" : "rechnung.stornoText")}</p>
                <Field label={t("grund")} name="reason" required maxLength={300} hint={t("rechnung.stornoGrund")} />
              </SaveForm>
            )}
            {forms.has("drop") && <DropForm x={x} onCancel={() => forms.close("drop")} send={async (body) => { await post(`/finance/claims/${x.claimId}/adjustments`, body); toast.show(t("erlass.gespeichert")); await reload(); }} />}
          </Section>
        )}

        {x.log.length > 0 && (
          <GroupedList title={t("verlauf.titel")}>
            {x.log.map((l, i) => <Row key={i} sub={[new Date(l.at).toLocaleString(appLocale(), { timeZone: me.club!.timezone, dateStyle: "medium", timeStyle: "short" }), l.by ?? t("verlauf.geloeschtesKonto"), l.reason].filter(Boolean).join(", ")} value={l.amount ? <Money cents={l.amount} /> : undefined}>{t(`verlauf.${l.op.replace(/[^a-z]/g, "_")}` as "verlauf.invoice_issue")}</Row>)}
          </GroupedList>
        )}
        <WhoSees>{t("werSieht")}</WhoSees>
      </div>
      <div className={f.side}>
        <SumPanel title={t("rechnung.summe")} total={{ label: t(invoice ? "rechnung.brutto" : "rechnung.stornoBetrag"), cents: x.gross }} note={x.smallBusiness ? t("rechnung.kleinunternehmer") : undefined}
          rows={x.smallBusiness ? [] : [{ label: t("rechnung.netto"), cents: x.net }, ...groups.map((g) => ({ label: t("rechnung.umsatzsteuer", { rate: formatRate(g.rate, appLocale()) }), cents: g.tax }))]} />
      </div>
    </div>
  );
}

function PayForm({ x, send, onCancel }: { x: Invoice; send: (body: unknown, done: string) => Promise<void>; onCancel: () => void }) {
  const t = useTranslations("finanzen");
  const settings = useLoad<FinanceSettings>("/finance/settings");
  const [amount, setAmount] = useState<number | null>(x.open);
  const [picked, setPicked] = useState<string | null>(null);
  const accounts = settings.data?.accounts.filter((a) => !a.archivedAt) ?? [];
  const accountId = picked ?? (accounts.some((a) => a.id === x.accountId) ? x.accountId! : accounts.length === 1 ? accounts[0]!.id : "");
  const over = amount !== null && amount > x.open ? amount - x.open : 0;
  return (
    <SaveForm label={t("zahlung.neu")} submit={t("zahlung.eintragen")} onCancel={onCancel} save={async (d) => {
      if (!amount || amount < 0) return t("betragFehler");
      const payer = x.payer ?? x.party!;
      try {
        await send({ partyId: payer.id, accountId, paidOn: String(d.get("paidOn")), amount, text: textOf(d, "text"), allocations: [{ claimId: x.claimId, amount: Math.min(amount, x.open) }] }, t("zahlung.gespeichert"));
        return null;
      } catch (e) { return (e as Error).message; }
    }}>
      {settings.error && <Notice tone="error">{settings.error}</Notice>}
      {settings.data && !accounts.length && <Notice tone="warning">{t("zahlung.ohneKonto")} <Link href="/finanzen/einstellungen#konten">{t("einstellungen.titel")}</Link></Notice>}
      <div className={v.two}>
        <MoneyField label={t("betrag")} required unreadable={t("betragFehler")} max={MAX_CENTS} value={amount} onChange={setAmount} />
        <Field label={t("zahlung.tag")} name="paidOn" type="date" required defaultValue={x.today} max={x.today} />
      </div>
      {over > 0 && <p className={v.lead}>{t("zahlung.zuViel", { amount: formatMoney(over, appLocale()) })}</p>}
      <div className={v.two}>
        <AccountSelect label={t("zahlung.konto")} accounts={accounts} value={accountId} onChange={setPicked} />
        <Field label={t("zahlung.text")} name="text" maxLength={200} autoComplete="off" />
      </div>
    </SaveForm>
  );
}

function DropForm({ x, send, onCancel }: { x: Invoice; send: (body: unknown) => Promise<void>; onCancel: () => void }) {
  const t = useTranslations("finanzen");
  const [amount, setAmount] = useState<number | null>(x.open);
  return (
    <SaveForm label={t("erlass.neu")} submit={t("erlass.speichern")} onCancel={onCancel} save={async (d) => {
      if (!amount || amount < 0) return t("betragFehler");
      try { await send({ kind: String(d.get("kind")), amount, reason: String(d.get("reason")) }); return null; } catch (e) { return (e as Error).message; }
    }}>
      <p className={v.lead}>{t("erlass.text")}</p>
      <div className={v.two}>
        <SelectField label={t("erlass.art")} name="kind" defaultValue="waiver"><option value="waiver">{t("erlass.waiver")}</option><option value="write_off">{t("erlass.write_off")}</option></SelectField>
        <MoneyField label={t("betrag")} required unreadable={t("betragFehler")} max={x.open} value={amount} onChange={setAmount} />
      </div>
      <Field label={t("grund")} name="reason" required maxLength={300} />
    </SaveForm>
  );
}
