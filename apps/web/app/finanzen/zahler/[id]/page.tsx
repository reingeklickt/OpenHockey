"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useRef, useState } from "react";
import { Download, Pencil, Plus, Undo2, Upload } from "lucide-react";
import { FINANCE_FILE_MAX, formatMoney, MAX_CENTS } from "@openhockey/shared";
import { api, download, upload } from "../../../../lib/api";
import { appLocale } from "../../../../lib/locale";
import { useMoneyPost } from "../../../../lib/money-post";
import { useOpenForms } from "../../../../lib/open-forms";
import { SaveForm } from "../../../../lib/SaveForm";
import { Actions, Button, EmptyState, Field, GroupedList, LoadError, Loading, Money, MoneyField, Notice, Row, Section, SelectField, Surface, WhoSees, useConfirm, useToast } from "../../../../lib/ui";
import { dayText, textOf } from "../../../partner/parts";
import { AccountSelect, FinancePage, partyAddress, partyBody, PartyFields, useLoad, type FinanceSettings, type Party } from "../../parts";
import { ReceiptText } from "lucide-react";
import v from "../../../verwaltung.module.css";
import f from "../../finanzen.module.css";

interface Ref { id: string; number: string }
interface Claim { id: string; invoice: Ref | null; amount: number; open: number; issuedOn: string; dueOn: string; paysOther: boolean }
interface Payment { id: string; paidOn: string; amount: number; text: string | null; account: string; reversesId: string | null; reversed: boolean; rest: number; allocations: { id: string; amount: number; claimId: string; invoice: Ref | null }[] }
interface Detail extends Party { today: string; canManage: boolean; email: string | null; linked: boolean; entryId: string | null; credit: number; claims: Claim[]; payments: Payment[]; files: { id: string; name: string; size: number; docDate: string }[] }

/** M29: Zahler oder Empfänger mit offenen Posten, Zahlungen, Guthaben und Belegen. */
export default function Zahler() {
  const t = useTranslations("finanzen");
  const { id } = useParams<{ id: string }>();
  const { data, error, load } = useLoad<Detail>(`/finance/parties/${id}`);
  return (
    <FinancePage title={data?.name ?? t("zahler.einzeln")} back={{ href: "/finanzen/zahler", label: t("zahler.titel") }}>
      {(_, held) => !data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={5} />) : <Inhalt x={data} held={held} reload={load} />}
    </FinancePage>
  );
}

function Inhalt({ x, held, reload }: { x: Detail; held: boolean; reload: () => Promise<void> }) {
  const t = useTranslations("finanzen");
  const confirm = useConfirm(), toast = useToast(), post = useMoneyPost(), forms = useOpenForms();
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const settings = useLoad<FinanceSettings>(x.canManage ? "/finance/settings" : null);
  const act = x.canManage && !held;
  const money = (c: number) => formatMoney(c, appLocale());
  const openClaims = x.claims.filter((c) => c.open > 0), accounts = settings.data?.accounts.filter((a) => !a.archivedAt) ?? [];
  const send = async (path: string, body: unknown, done: string) => { await post(path, body); toast.show(done); await reload(); };
  async function run(fn: () => Promise<unknown>) { setBusy(true); setFailed(""); try { await fn(); } catch (e) { setFailed((e as Error).message); } setBusy(false); }
  return (
    <>
      {x.blocked && <Notice tone="info">{t("zahler.gesperrtText")}</Notice>}
      <Surface className={f.card}>
        <dl className={f.facts}>
          <div><dt>{t("zahler.anschrift")}</dt><dd>{partyAddress(x).join("\n") || t("zahler.keineAnschrift")}</dd></div>
          <div><dt>{t("zahler.nummerLabel")}</dt><dd>{x.number}</dd></div>
          {x.email && <div><dt>{t("zahler.email")}</dt><dd>{x.email}</dd></div>}
          {x.credit !== 0 && <div><dt>{t("zahler.guthaben")}</dt><dd><Money cents={x.credit} strong /></dd></div>}
        </dl>
        {x.linked && <p className={f.note}>{t("zahler.verknuepft")} {x.entryId && <Link href={`/mitglieder/${x.entryId}`}>{t("zahler.zumAdressbuch")}</Link>}</p>}
      </Surface>
      {failed && <Notice tone="error">{failed}</Notice>}
      {x.canManage && <Actions>
        {act && !forms.has("pay") && <Button variant="primary" onPress={() => forms.open("pay")}><Plus size={18} aria-hidden />{t("zahlung.neu")}</Button>}
        {act && x.credit > 0 && !forms.has("out") && <Button onPress={() => forms.open("out")}>{t("zahlung.auszahlen")}</Button>}
        {!x.linked && !x.blocked && !forms.has("edit") && <Button onPress={() => forms.open("edit")}><Pencil size={18} aria-hidden />{t("aendern")}</Button>}
      </Actions>}
      {forms.has("edit") && <SaveForm label={t("aendern")} onCancel={() => forms.close("edit")} save={async (d) => {
        try { await api(`/finance/parties/${x.id}`, { method: "PATCH", body: partyBody(d) }); await reload(); return null; } catch (e) { return (e as Error).message; }
      }}><PartyFields p={x} /></SaveForm>}
      {forms.has("pay") && <MoneyForm label={t("zahlung.neu")} submit={t("zahlung.eintragen")} accounts={accounts} today={x.today} onCancel={() => forms.close("pay")} hint={openClaims.length ? t("zahlung.danachZuordnen") : undefined}
        send={(b) => send("/finance/payments", { ...b, partyId: x.id }, t("zahlung.gespeichert"))} />}
      {forms.has("out") && <MoneyForm label={t("zahlung.auszahlen")} submit={t("zahlung.auszahlungEintragen")} accounts={accounts} today={x.today} max={x.credit} start={x.credit} onCancel={() => forms.close("out")} hint={t("zahlung.auszahlenText")}
        send={(b) => send("/finance/payments", { ...b, amount: -b.amount, partyId: x.id }, t("zahlung.ausgezahlt"))} />}

      {x.claims.length === 0 ? <EmptyState icon={ReceiptText}>{t("zahler.keineRechnung")}</EmptyState> : (
        <GroupedList title={t("rechnungen.titel")}>
          {x.claims.map((c) => <Row key={c.id} href={c.invoice ? `/finanzen/rechnungen/${c.invoice.id}` : undefined} sub={[t("vom", { date: dayText(c.issuedOn) }), t("rechnungen.faelligAm", { date: dayText(c.dueOn) }), c.paysOther && t("zahler.fuerAndere")].filter(Boolean).join(", ")}
            value={<span className={f.amount}><Money cents={c.amount} />{c.open > 0 && <span>{t("rechnung.nochOffen")} <Money cents={c.open} strong /></span>}</span>}>{c.invoice?.number ?? t("zahler.posten")}</Row>)}
        </GroupedList>
      )}

      {x.payments.length > 0 && (
        <Section title={t("zahlung.titel")}>
          <ul className={v.list}>
            {x.payments.map((p) => (
              <li key={p.id} className={v.item}>
                <span className={v.itemMain}>
                  <span><Money cents={p.amount} strong /></span>
                  <span className={v.sub}>{[dayText(p.paidOn), p.account, p.text, p.reversesId ? t("zahlung.istRuecknahme") : p.reversed ? t("zahlung.zurueckgenommenSub") : p.amount < 0 ? t("zahlung.auszahlung") : null].filter(Boolean).join(", ")}</span>
                  {p.allocations.map((a) => <span key={a.id} className={v.sub}>{t("zahlung.zugeordnet", { amount: money(a.amount), number: a.invoice?.number ?? t("zahler.posten") })} {act && <Button variant="plain" isDisabled={busy} aria-label={t("zahlung.loesenName", { number: a.invoice?.number ?? "" })} onPress={() => run(() => send(`/finance/allocations/${a.id}/reverse`, undefined, t("zahlung.geloest")))}>{t("zahlung.loesen")}</Button>}</span>)}
                  {p.rest > 0 && p.amount > 0 && <span className={v.sub}>{t("zahlung.rest", { amount: money(p.rest) })}</span>}
                </span>
                {act && !p.reversesId && !p.reversed && (
                  <Actions>
                    {p.rest > 0 && p.amount > 0 && openClaims.length > 0 && !forms.has(p.id) && <Button onPress={() => forms.open(p.id)}>{t("zahlung.zuordnen")}</Button>}
                    <Button isDisabled={busy} aria-label={t("zahlung.zuruecknehmenName", { amount: money(p.amount), date: dayText(p.paidOn) })} onPress={async () => {
                      if (await confirm({ title: t("zahlung.zuruecknehmenFrage"), message: t("zahlung.zuruecknehmenText", { amount: money(p.amount) }), confirm: t("zahlung.zuruecknehmen"), cancel: t("zurueck"), danger: true })) await run(() => send(`/finance/payments/${p.id}/reverse`, { paidOn: x.today }, t("zahlung.zurueckgenommen")));
                    }}><Undo2 size={18} aria-hidden />{t("zahlung.zuruecknehmen")}</Button>
                  </Actions>
                )}
                {forms.has(p.id) && <div className={v.panel}><AssignForm p={p} claims={openClaims} onCancel={() => forms.close(p.id)} send={(b) => send(`/finance/payments/${p.id}/allocations`, b, t("zahlung.istZugeordnet"))} /></div>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Files x={x} reload={reload} />
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}

function MoneyForm({ label, submit, hint, accounts, today, start = null, max = MAX_CENTS, send, onCancel }: {
  label: string; submit: string; hint?: string; accounts: FinanceSettings["accounts"]; today: string; start?: number | null; max?: number;
  send: (b: { amount: number; accountId: string; paidOn: string; text: string | null }) => Promise<void>; onCancel: () => void;
}) {
  const t = useTranslations("finanzen");
  const [amount, setAmount] = useState<number | null>(start);
  const [picked, setPicked] = useState<string | null>(null);
  const accountId = picked ?? (accounts.length === 1 ? accounts[0]!.id : "");
  return (
    <SaveForm label={label} submit={submit} onCancel={onCancel} save={async (d) => {
      if (!amount || amount < 0) return t("betragFehler");
      try { await send({ amount, accountId, paidOn: String(d.get("paidOn")), text: textOf(d, "text") }); return null; } catch (e) { return (e as Error).message; }
    }}>
      {hint && <p className={v.lead}>{hint}</p>}
      <div className={v.two}>
        <MoneyField label={t("betrag")} required unreadable={t("betragFehler")} max={max} value={amount} onChange={setAmount} />
        <Field label={t("zahlung.tag")} name="paidOn" type="date" required defaultValue={today} max={today} />
        <AccountSelect label={t("zahlung.konto")} accounts={accounts} value={accountId} onChange={setPicked} />
        <Field label={t("zahlung.text")} name="text" maxLength={200} autoComplete="off" />
      </div>
    </SaveForm>
  );
}

function AssignForm({ p, claims, send, onCancel }: { p: Payment; claims: Claim[]; send: (b: { claimId: string; amount: number }) => Promise<void>; onCancel: () => void }) {
  const t = useTranslations("finanzen");
  const fit = (c: Claim) => Math.min(c.open, p.rest);
  const [claim, setClaim] = useState(claims.find((c) => c.open === p.rest) ?? claims.at(-1)!);
  const [amount, setAmount] = useState<number | null>(fit(claim));
  return (
    <SaveForm label={t("zahlung.zuordnen")} submit={t("zahlung.zuordnen")} onCancel={onCancel} save={async () => {
      if (!amount || amount < 0) return t("betragFehler");
      try { await send({ claimId: claim.id, amount }); return null; } catch (e) { return (e as Error).message; }
    }}>
      <div className={v.two}>
        <SelectField label={t("rechnung.titel")} value={claim.id} onChange={(e) => { const c = claims.find((y) => y.id === e.target.value)!; setClaim(c); setAmount(fit(c)); }}>
          {claims.map((c) => <option key={c.id} value={c.id}>{t("zahlung.offenVon", { number: c.invoice?.number ?? t("zahler.posten"), amount: formatMoney(c.open, appLocale()) })}</option>)}
        </SelectField>
        <MoneyField label={t("betrag")} required unreadable={t("betragFehler")} max={fit(claim)} value={amount} onChange={setAmount} />
      </div>
    </SaveForm>
  );
}

/** Belege, zum Beispiel eine erhaltene Rechnung. Sie bleiben bis zum Ende der Aufbewahrungsfrist. */
function Files({ x, reload }: { x: Detail; reload: () => Promise<void> }) {
  const t = useTranslations("finanzen");
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState("");
  const input = useRef<HTMLInputElement>(null);
  if (!x.canManage && !x.files.length) return null;
  const size = (n: number) => t("belege.groesse", { n: (n / 1_048_576).toLocaleString(appLocale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }) });
  return (
    <Section title={t("belege.titel")}>
      {failed && <Notice tone="error">{failed}</Notice>}
      {x.files.length > 0 && <ul className={v.list}>{x.files.map((d) => (
        <li key={d.id} className={v.item}>
          <span className={v.itemMain}><span className={v.itemTitle}>{d.name}</span><span className={v.sub}>{dayText(d.docDate)}, {size(d.size)}</span></span>
          <Button aria-label={t("belege.ladenName", { name: d.name })} onPress={() => { setFailed(""); void download(`/finance/files/${d.id}`, d.name).catch((e: Error) => setFailed(e.message)); }}><Download size={18} aria-hidden />{t("belege.laden")}</Button>
        </li>
      ))}</ul>}
      {x.canManage && !open && <Actions><Button onPress={() => setOpen(true)}><Upload size={18} aria-hidden />{t("belege.neu")}</Button></Actions>}
      {open && <SaveForm label={t("belege.neu")} submit={t("belege.hochladen")} onCancel={() => setOpen(false)} save={async (d) => {
        const file = input.current?.files?.[0];
        if (!file) return t("belege.fehlt");
        if (file.size > FINANCE_FILE_MAX) return t("belege.zuGross");
        try { await upload(`/finance/parties/${x.id}/files?${new URLSearchParams({ name: file.name.slice(-160), docDate: String(d.get("docDate")) })}`, new Blob([file], { type: "application/octet-stream" })); await reload(); return null; } catch (e) { return (e as Error).message; }
      }}>
        <Field ref={input} label={t("belege.datei")} hint={t("belege.hinweis")} type="file" accept=".pdf,.jpg,.jpeg,.png,.xml,.csv" required />
        <Field label={t("belege.datum")} name="docDate" type="date" required defaultValue={x.today} max={x.today} />
      </SaveForm>}
    </Section>
  );
}
