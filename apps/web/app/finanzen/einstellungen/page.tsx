"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import { fiscalYearAt, formatRate, SPHERES, TAX_RATES } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { appLocale } from "../../../lib/locale";
import { useOpenForms } from "../../../lib/open-forms";
import { SaveForm } from "../../../lib/SaveForm";
import { Actions, Button, Field, LoadError, Loading, Notice, Section, SelectField, StatusPill, Surface, TextArea, Toggle, WhoSees, useConfirm, useToast } from "../../../lib/ui";
import { addressBody, AddressFields } from "../../mitglieder/parts";
import { dayText, textOf } from "../../partner/parts";
import { FinancePage, partyAddress, useLoad, type Account, type Category, type FinanceSettings } from "../parts";
import v from "../../verwaltung.module.css";
import f from "../finanzen.module.css";

interface Ctx { s: FinanceSettings; send: (path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => Promise<string | null> }

/** M29: Angaben für Rechnungen. Bankkonten hängen an einem eigenen Recht, weil dort falsche Angaben Geld umleiten. */
export default function Einstellungen() {
  const t = useTranslations("finanzen");
  return <FinancePage title={t("einstellungen.titel")} bank>{() => <Inhalt />}</FinancePage>;
}

function Inhalt() {
  const t = useTranslations("finanzen");
  const toast = useToast();
  const { data: s, error, load } = useLoad<FinanceSettings>("/finance/settings");
  // Der Anker aus der Prüfliste greift erst, wenn der Abschnitt da ist.
  const ready = !!s;
  useEffect(() => { if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, [ready]);
  if (!s) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={6} />;
  const c: Ctx = { s, send: async (path, method, body) => {
    try { await api(`/finance/${path}`, { method, body }); await load(); toast.show(t("gespeichert")); return null; } catch (e) { return (e as Error).message; }
  } };
  return (
    <>
      <p className={f.lead}>{t("einstellungen.einleitung")}</p>
      <Verein {...c} />
      <Steuer {...c} />
      <Konten {...c} />
      <Kategorien {...c} />
      <Jahre {...c} />
      <WhoSees>{t("einstellungen.werSieht")}</WhoSees>
    </>
  );
}

function Verein({ s, send }: Ctx) {
  const t = useTranslations("finanzen");
  const [open, setOpen] = useState(false);
  const x = s.settings;
  const months = Array.from({ length: 12 }, (_, i) => ({ id: `${String(i + 1).padStart(2, "0")}-01`, name: new Date(Date.UTC(2027, i, 1)).toLocaleDateString(appLocale(), { month: "long", timeZone: "UTC" }) }));
  const fact = (label: string, value: ReactNode) => <div><dt>{label}</dt><dd>{value || t("einstellungen.fehlt")}</dd></div>;
  return (
    <Section title={t("einstellungen.verein")} anchor="verein">
      {open ? (
        <SaveForm label={t("einstellungen.verein")} onCancel={() => setOpen(false)} save={(d) => send("settings", "PATCH", {
          legalName: textOf(d, "legalName"), ...addressBody(d), taxNumber: textOf(d, "taxNumber"), vatId: textOf(d, "vatId"), paymentDays: Number(d.get("paymentDays")), invoiceNote: textOf(d, "invoiceNote"), fiscalYearStart: String(d.get("fiscalYearStart")), highTurnover: d.get("highTurnover") === "on",
        })}>
          <Field label={t("einstellungen.name")} name="legalName" hint={t("einstellungen.nameHinweis")} required maxLength={160} defaultValue={x.legalName ?? ""} />
          <AddressFields x={x} />
          <div className={v.two}>
            <Field label={t("einstellungen.steuernummer")} name="taxNumber" maxLength={30} autoComplete="off" hint={t("einstellungen.steuernummerHinweis")} defaultValue={x.taxNumber ?? ""} />
            <Field label={t("einstellungen.ustId")} name="vatId" maxLength={20} autoComplete="off" defaultValue={x.vatId ?? ""} />
            <Field label={t("einstellungen.zahlungsziel")} name="paymentDays" type="number" min={0} max={365} required defaultValue={x.paymentDays} />
            <SelectField label={t("einstellungen.jahresbeginn")} name="fiscalYearStart" defaultValue={x.fiscalYearStart}>{months.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>
          </div>
          <TextArea label={t("einstellungen.hinweis")} name="invoiceNote" hint={t("einstellungen.hinweisText")} rows={3} maxLength={1000} defaultValue={x.invoiceNote ?? ""} />
          <label className={v.pick}><input type="checkbox" name="highTurnover" defaultChecked={x.highTurnover} /><span>{t("einstellungen.umsatz")}</span></label>
        </SaveForm>
      ) : (
        <Surface>
          <dl className={f.facts}>
            {fact(t("einstellungen.name"), [x.legalName, ...partyAddress(x)].filter(Boolean).join("\n"))}
            {fact(t("einstellungen.steuernummer"), [x.taxNumber, x.vatId].filter(Boolean).join("\n"))}
            {fact(t("einstellungen.zahlungsziel"), t("tage", { n: x.paymentDays }))}
            {fact(t("einstellungen.jahresbeginn"), months.find((m) => m.id === x.fiscalYearStart)?.name)}
            {x.invoiceNote && fact(t("einstellungen.hinweis"), x.invoiceNote)}
          </dl>
        </Surface>
      )}
      {x.highTurnover && <Notice tone="warning">{t("einstellungen.umsatzWarnung")}</Notice>}
      {s.canManage && !open && <div className={f.tools}><Actions><Button onPress={() => setOpen(true)}><Pencil size={18} aria-hidden />{t("aendern")}</Button></Actions></div>}
    </Section>
  );
}

function Steuer({ s, send }: Ctx) {
  const t = useTranslations("finanzen");
  const [open, setOpen] = useState(false);
  const [small, setSmall] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const now = s.taxStatus.find((x) => x.validFrom <= s.today);
  return (
    <Section title={t("steuer.titel")} anchor="steuer">
      {!s.taxStatus.length && <Notice tone="info">{t("steuer.leer")}</Notice>}
      {failed && <Notice tone="error">{failed}</Notice>}
      {s.taxStatus.length > 0 && <ul className={v.list}>{s.taxStatus.map((x) => (
        <li key={x.id} className={v.item}>
          <span className={v.itemMain}><span className={v.itemTitle}>{t(x.smallBusiness ? "steuer.klein" : "steuer.normal")}</span><span className={v.sub}>{[t("abDatum", { date: dayText(x.validFrom) }), !x.smallBusiness && t(`steuer.${x.taxation}`), !x.smallBusiness && t(`steuer.meldung.${x.vatReturns}`)].filter(Boolean).join(", ")}</span></span>
          {x === now && <StatusPill tone="success">{t("steuer.gilt")}</StatusPill>}
          {s.canManage && s.today < x.validFrom && <Button variant="danger" onPress={async () => setFailed(await send(`tax-status/${x.id}`, "DELETE"))}>{t("entfernen")}</Button>}
        </li>
      ))}</ul>}
      {open && <SaveForm label={t("steuer.neu")} onCancel={() => setOpen(false)} save={(d) => send("tax-status", "POST", { validFrom: String(d.get("validFrom")), smallBusiness: small, taxation: small ? "accrual" : String(d.get("taxation")), vatReturns: small ? "none" : String(d.get("vatReturns")) })}>
        <p className={v.lead}>{t("steuer.text")}</p>
        <Toggle label={t("steuer.klein")} hint={t("steuer.kleinHinweis")} checked={small} onChange={setSmall} />
        <Field label={t("steuer.ab")} name="validFrom" type="date" required defaultValue={s.taxStatus.length ? "" : fiscalYearAt(s.today, s.settings.fiscalYearStart).from} />
        {!small && <div className={v.two}>
          <SelectField label={t("steuer.art")} name="taxation" hint={t("steuer.artHinweis")} defaultValue="accrual"><option value="accrual">{t("steuer.accrual")}</option><option value="cash">{t("steuer.cash")}</option></SelectField>
          <SelectField label={t("steuer.meldungen")} name="vatReturns" defaultValue="yearly">{(["none", "monthly", "quarterly", "yearly"] as const).map((k) => <option key={k} value={k}>{t(`steuer.meldung.${k}`)}</option>)}</SelectField>
        </div>}
      </SaveForm>}
      {s.canManage && !open && <div className={f.tools}><Actions><Button onPress={() => setOpen(true)}><Plus size={18} aria-hidden />{t(s.taxStatus.length ? "steuer.aendern" : "steuer.neu")}</Button></Actions></div>}
    </Section>
  );
}

const groups = (iban: string) => iban.replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ");
function Konten({ s, send }: Ctx) {
  const t = useTranslations("finanzen");
  const forms = useOpenForms();
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Section title={t("konto.titel")} anchor="konten">
      {!s.accounts.length && <Notice tone="info">{t(s.canBank ? "konto.leer" : "konto.leerOhneRecht")}</Notice>}
      {failed && <Notice tone="error">{failed}</Notice>}
      {s.accounts.length > 0 && <ul className={v.list}>{s.accounts.map((x) => (
        <li key={x.id} className={v.item}>
          <span className={v.itemMain}><span className={v.itemTitle}>{x.name}</span><span className={v.sub}>{x.iban ? [s.canBank ? groups(x.iban) : x.iban, x.holder].filter(Boolean).join(", ") : t("konto.cash")}</span></span>
          {x.archivedAt && <StatusPill tone="neutral">{t("archiviert")}</StatusPill>}
          {s.canBank && !forms.has(x.id) && <Actions>
            <Button aria-label={t("aendernName", { name: x.name })} onPress={() => forms.open(x.id)}>{t("aendern")}</Button>
            <Button variant="plain" aria-label={t(x.archivedAt ? "ablage.zurueckName" : "ablage.wegName", { name: x.name })} onPress={async () => setFailed(await send(`accounts/${x.id}`, "PATCH", { archived: !x.archivedAt }))}>{t(x.archivedAt ? "ablage.zurueck" : "ablage.weg")}</Button>
          </Actions>}
          {forms.has(x.id) && <div className={v.panel}><KontoForm x={x} label={t("aendern")} onCancel={() => forms.close(x.id)} save={(b) => send(`accounts/${x.id}`, "PATCH", b)} /></div>}
        </li>
      ))}</ul>}
      {(["bank", "cash"] as const).map((kind) => forms.has(kind) && <KontoForm key={kind} kind={kind} label={t(`konto.neu.${kind}`)} onCancel={() => forms.close(kind)} save={(b) => send("accounts", "POST", { kind, ...(b as object) })} />)}
      {s.canBank && <div className={f.tools}><Actions>{(["bank", "cash"] as const).map((kind) => !forms.has(kind) && <Button key={kind} onPress={() => forms.open(kind)}><Plus size={18} aria-hidden />{t(`konto.neu.${kind}`)}</Button>)}</Actions></div>}
      <p className={f.note}>{t("konto.mail")}</p>
    </Section>
  );
}
function KontoForm({ x, kind = x!.kind, label, save, onCancel }: { x?: Account; kind?: "bank" | "cash"; label: string; save: (b: unknown) => Promise<string | null>; onCancel: () => void }) {
  const t = useTranslations("finanzen");
  return (
    <SaveForm label={label} onCancel={onCancel} save={(d) => save({ name: String(d.get("name")), ...(kind === "bank" ? { iban: String(d.get("iban")), bic: textOf(d, "bic"), holder: textOf(d, "holder") } : {}) })}>
      <Field label={t("konto.name")} name="name" required maxLength={60} autoComplete="off" defaultValue={x?.name ?? t(`konto.${kind}`)} />
      {kind === "bank" && <>
        <Field label={t("konto.iban")} name="iban" required maxLength={42} autoComplete="off" spellCheck={false} defaultValue={x?.iban ? groups(x.iban) : ""} />
        <div className={v.two}>
          <Field label={t("konto.holder")} name="holder" maxLength={70} autoComplete="off" hint={t("konto.holderHinweis")} defaultValue={x?.holder ?? ""} />
          <Field label={t("konto.bic")} name="bic" maxLength={11} autoComplete="off" spellCheck={false} hint={t("konto.bicHinweis")} defaultValue={x?.bic ?? ""} />
        </div>
      </>}
    </SaveForm>
  );
}

function Kategorien({ s, send }: Ctx) {
  const t = useTranslations("finanzen");
  const forms = useOpenForms();
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Section title={t("kategorie.titel")} anchor="kategorien">
      <p className={v.lead}>{t("kategorie.text")}</p>
      {failed && <Notice tone="error">{failed}</Notice>}
      <ul className={v.list}>{s.categories.map((x) => (
        <li key={x.id} className={v.item}>
          <span className={v.itemMain}><span className={v.itemTitle}>{x.name}</span><span className={v.sub}>{[t(`bereich.${x.sphere}`), x.taxRate ? t("rechnung.umsatzsteuer", { rate: formatRate(x.taxRate, appLocale()) }) : x.taxReason ?? t("kategorie.ohneSteuer")].join(", ")}</span></span>
          {x.archivedAt && <StatusPill tone="neutral">{t("archiviert")}</StatusPill>}
          {s.canManage && !forms.has(x.id) && <Actions>
            <Button aria-label={t("aendernName", { name: x.name })} onPress={() => forms.open(x.id)}>{t("aendern")}</Button>
            <Button variant="plain" aria-label={t(x.archivedAt ? "ablage.zurueckName" : "ablage.wegName", { name: x.name })} onPress={async () => setFailed(await send(`categories/${x.id}`, "PATCH", { archived: !x.archivedAt }))}>{t(x.archivedAt ? "ablage.zurueck" : "ablage.weg")}</Button>
          </Actions>}
          {forms.has(x.id) && <div className={v.panel}><KategorieForm x={x} label={t("aendern")} onCancel={() => forms.close(x.id)} save={(b) => send(`categories/${x.id}`, "PATCH", b)} /></div>}
        </li>
      ))}</ul>
      {forms.has("new") && <KategorieForm label={t("kategorie.neu")} onCancel={() => forms.close("new")} save={(b) => send("categories", "POST", b)} />}
      {s.canManage && !forms.has("new") && <div className={f.tools}><Actions><Button onPress={() => forms.open("new")}><Plus size={18} aria-hidden />{t("kategorie.neu")}</Button></Actions></div>}
    </Section>
  );
}
function KategorieForm({ x, label, save, onCancel }: { x?: Category; label: string; save: (b: unknown) => Promise<string | null>; onCancel: () => void }) {
  const t = useTranslations("finanzen");
  const [sphere, setSphere] = useState(x?.sphere ?? 9);
  const [rate, setRate] = useState(x?.taxRate ?? 1900);
  const rates = [...new Set([...TAX_RATES, rate])].sort((a, b) => b - a);
  return (
    <SaveForm label={label} onCancel={onCancel} save={(d) => save({ name: String(d.get("name")), sphere, taxRate: rate, taxReason: rate ? null : textOf(d, "taxReason") })}>
      <Field label={t("kategorie.name")} name="name" required maxLength={60} defaultValue={x?.name} />
      <div className={v.two}>
        <SelectField label={t("kategorie.bereich")} hint={t(`bereichText.${sphere}`)} value={sphere} onChange={(e) => setSphere(Number(e.target.value) as typeof sphere)}>{SPHERES.map((n) => <option key={n} value={n}>{t(`bereich.${n}`)}</option>)}</SelectField>
        <SelectField label={t("rechnung.steuer")} value={rate} onChange={(e) => setRate(Number(e.target.value))}>{rates.map((r) => <option key={r} value={r}>{formatRate(r, appLocale())}</option>)}</SelectField>
      </div>
      {rate === 0 && <Field label={t("rechnung.steuerGrund")} name="taxReason" hint={t("rechnung.steuerGrundHinweis")} maxLength={200} defaultValue={x?.taxReason ?? ""} />}
    </SaveForm>
  );
}

function Jahre({ s, send }: Ctx) {
  const t = useTranslations("finanzen");
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const next = fiscalYearAt(s.today, s.settings.fiscalYearStart);
  const known = s.fiscalYears.some((y) => y.startsOn <= next.to && y.endsOn >= next.from);
  return (
    <Section title={t("jahr.titel")} anchor="jahre">
      <p className={v.lead}>{t("jahr.text")}</p>
      {failed && <Notice tone="error">{failed}</Notice>}
      {s.fiscalYears.length > 0 && <ul className={v.list}>{s.fiscalYears.map((y) => (
        <li key={y.id} className={v.block}><div className={v.blockBody}>
          <Toggle label={t("vonBis", { from: dayText(y.startsOn), to: dayText(y.endsOn) })} hint={t("jahr.gebraucht")} checked={y.stillNeeded} disabled={!s.canManage} onChange={async (stillNeeded) => setFailed(await send(`fiscal-years/${y.id}`, "PATCH", { stillNeeded }))} />
          {s.canManage && <Actions><Button variant="danger" aria-label={t("jahr.entfernenName", { from: dayText(y.startsOn) })} onPress={async () => {
            if (await confirm({ title: t("jahr.entfernenFrage"), message: t("jahr.entfernenText"), confirm: t("entfernen"), danger: true })) setFailed(await send(`fiscal-years/${y.id}`, "DELETE"));
          }}>{t("entfernen")}</Button></Actions>}
        </div></li>
      ))}</ul>}
      {open && <SaveForm label={t("jahr.neu")} onCancel={() => setOpen(false)} save={(d) => send("fiscal-years", "POST", { startsOn: String(d.get("startsOn")), endsOn: String(d.get("endsOn")) })}>
        <div className={v.two}><Field label={t("jahr.von")} name="startsOn" type="date" required defaultValue={known ? "" : next.from} /><Field label={t("jahr.bis")} name="endsOn" type="date" required defaultValue={known ? "" : next.to} /></div>
      </SaveForm>}
      {s.canManage && !open && <div className={f.tools}><Actions><Button onPress={() => setOpen(true)}><Plus size={18} aria-hidden />{t("jahr.neu")}</Button></Actions></div>}
    </Section>
  );
}
