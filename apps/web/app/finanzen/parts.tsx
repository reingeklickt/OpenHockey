"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, CircleDashed, Clock, Pencil, Undo2 } from "lucide-react";
import type { ClaimState, InvoiceFilter, InvoiceGap, Sphere } from "@openhockey/shared";
import { api, useMe, type Me } from "../../lib/api";
import { Actions, Button, Field, Loading, Notice, SelectField, Shell, StatusPill } from "../../lib/ui";
import { SaveForm } from "../../lib/SaveForm";
import { addressBody, AddressFields, addressLines, Picker, type EntryList, type Found } from "../mitglieder/parts";
import { textOf } from "../partner/parts";
import f from "./finanzen.module.css";

export type InvoiceState = ClaimState | "draft" | "issued";
export interface InvoiceRow { id: string; status: "draft" | "issued"; kind: "invoice" | "cancellation"; number: string | null; issuedOn: string | null; dueOn: string | null; recipient: string | null; net: number; tax: number; gross: number; state: InvoiceState; open: number; overdue: boolean }
export interface InvoiceList { today: string; canManage: boolean; total: number; open: number; pageSize: number; invoices: InvoiceRow[] }
export interface Party { id: string; number: number; name: string; street: string | null; postalCode: string | null; city: string | null; country: string; blocked: boolean }
export interface Line { id: string; text: string; quantity: number; unitPrice: number; taxRate: number; taxReason: string | null; categoryId: string | null; net: number; tax: number }
export interface Invoice {
  id: string; status: "draft" | "issued"; kind: "invoice" | "cancellation"; revision: number; number: string | null; issuedOn: string | null; dueOn: string | null; serviceFrom: string | null; serviceTo: string | null;
  paymentDays: number; accountId: string | null; note: string | null; smallBusiness: boolean; net: number; tax: number; gross: number; recipient: { name: string | null; street: string | null; postalCode: string | null; city: string | null; country: string | null; payer: string | null } | null;
  today: string; canManage: boolean; party: Party | null; payer: Party | null; lines: Line[]; gaps?: InvoiceGap[];
  state: InvoiceState; open: number; claimId: string | null;
  payments: { allocationId: string; paymentId: string; paidOn: string; text: string | null; account: string; amount: number; full: number }[];
  adjustments: { id: string; kind: "waiver" | "write_off"; amount: number; reason: string | null; bookedOn: string }[];
  log: { at: string; by: string | null; op: string; amount: number | null; reason: string | null }[];
  cancels: { id: string; number: string; issuedOn: string } | null; cancelledBy: { id: string; number: string; issuedOn: string } | null;
}
export interface Account { id: string; kind: "bank" | "cash"; name: string; holder: string | null; iban: string | null; bic: string | null; archivedAt: string | null }
export interface Category { id: string; name: string; sphere: Sphere; taxRate: number; taxReason: string | null; archivedAt: string | null }
export interface TaxStatus { id: string; validFrom: string; smallBusiness: boolean; taxation: "accrual" | "cash"; vatReturns: "none" | "monthly" | "quarterly" | "yearly" }
export interface FinanceSettings {
  today: string; canManage: boolean; canBank: boolean; hold: boolean;
  settings: { legalName: string | null; street: string | null; postalCode: string | null; city: string | null; country: string; taxNumber: string | null; vatId: string | null; fiscalYearStart: string; paymentDays: number; invoiceNote: string | null; highTurnover: boolean };
  accounts: Account[]; taxStatus: TaxStatus[]; fiscalYears: { id: string; startsOn: string; endsOn: string; stillNeeded: boolean }[]; categories: Category[];
}

/** Lädt eine Angabe der Finanzen und hält Fehler zum erneuten Versuch fest. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!path) return;
    setError("");
    await api<T>(path).then(setData).catch((e: Error) => setError(e.message));
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, load };
}

/**
 * Rahmen aller Finanzseiten: kein Recht, Modul aus und die Sperre nach einer Sicherung stehen an einer Stelle. `bank`: Die Seite gibt es auch
 * für Personen, die nur die Bankkonten pflegen.
 */
export function FinancePage({ title, back, invoices, bank, holdPage, children }: { title: string; back?: { href: string; label: string } | null; invoices?: boolean; bank?: boolean; holdPage?: boolean; children: (me: Me, held: boolean) => ReactNode }) {
  const t = useTranslations("finanzen");
  const me = useMe();
  const router = useRouter();
  const on = !!me && (!!me.canViewFinance || (!!bank && !!me.canBankFinance)) && (!invoices || me.modules.includes("invoices"));
  const hold = useLoad<{ since: string | null }>(on && me.canViewFinance ? "/finance/hold" : null);
  const up = back === null ? undefined : back ?? { href: "/finanzen", label: t("titel") };
  if (!me) return <Shell title={title} wide back={up}><Loading lines={5} /></Shell>;
  if (!on) return <Shell title={title} wide><Notice tone="info">{t(!me.modules.includes("finance") || (invoices && !me.modules.includes("invoices")) ? "modulAus" : "keinRecht")}</Notice></Shell>;
  const held = !!hold.data?.since;
  return (
    <Shell title={title} wide back={up}>
      {held && !holdPage && <>
        <Notice tone="warning">{t("sperre.text")}</Notice>
        <Actions><Button onPress={() => router.push("/finanzen/pruefen")}>{t("sperre.pruefen")}</Button></Actions>
      </>}
      {children(me, held)}
    </Shell>
  );
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** Stand einer Rechnung, immer mit Symbol und Wort. */
export function InvoicePill({ state, kind, dueOn, open, today }: { state: InvoiceState; kind: "invoice" | "cancellation"; dueOn: string | null; open: number; today: string }) {
  const t = useTranslations("finanzen.stand");
  if (kind === "cancellation") return <StatusPill tone="neutral" icon={Undo2}>{t("storno")}</StatusPill>;
  if (dueOn && 0 < open && dueOn < today) return <StatusPill tone="error" icon={CircleAlert}>{t("ueberfaellig", { n: daysBetween(dueOn, today) })}</StatusPill>;
  switch (state) {
    case "draft": return <StatusPill tone="neutral" icon={Pencil}>{t("draft")}</StatusPill>;
    case "open": return <StatusPill tone="info" icon={Clock}>{t("open")}</StatusPill>;
    case "partial": return <StatusPill tone="info" icon={CircleDashed}>{t("partial")}</StatusPill>;
    case "cancelled": return <StatusPill tone="neutral" icon={Undo2}>{t("cancelled")}</StatusPill>;
    case "written_off": return <StatusPill tone="neutral" icon={Undo2}>{t("written_off")}</StatusPill>;
    default: return <StatusPill tone="success">{t("paid")}</StatusPill>;
  }
}

export const invoicesHref = (x: { filter?: InvoiceFilter; age?: string }) => `/finanzen/rechnungen?${new URLSearchParams(Object.entries(x))}`;

export function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (p: number) => void }) {
  const t = useTranslations("mitglieder");
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages < 2) return null;
  return (
    <nav className={f.pager} aria-label={t("blaettern")}>
      <Button isDisabled={page <= 1} onPress={() => onPage(page - 1)}>{t("zurueck")}</Button>
      <span>{t("seite", { page, pages })}</span>
      <Button isDisabled={page >= pages} onPress={() => onPage(page + 1)}>{t("weiter")}</Button>
    </nav>
  );
}

export const partyAddress = (p: Pick<Party, "street" | "postalCode" | "city" | "country">) => addressLines(p);

/** Name und Anschrift von Hand, für jemanden, der nicht im Adressbuch steht. */
export function PartyFields({ p, name }: { p?: Party & { email?: string | null }; name?: string }) {
  const t = useTranslations("finanzen");
  return (
    <>
      <Field label={t("zahler.name")} name="name" required maxLength={160} autoComplete="off" defaultValue={p?.name ?? name} />
      <AddressFields x={p} />
      <Field label={t("zahler.email")} name="email" type="email" maxLength={200} autoComplete="off" defaultValue={p?.email ?? ""} />
    </>
  );
}
export const partyBody = (x: FormData) => ({ name: String(x.get("name")), ...addressBody(x), email: textOf(x, "email") });

const FROM_BOOK = "entry:";
/** Sucht unter den bekannten Zahlern und, wenn die Person es sehen darf, im Adressbuch. Ein Eintrag von dort wird beim Auswählen übernommen. */
export function usePartySearch() {
  const t = useTranslations("finanzen");
  return useCallback(async (q: string): Promise<Found[]> => {
    const known = await api<{ canPickMembers: boolean; parties: { id: string; name: string; city: string | null; blocked: boolean; entryId: string | null }[] }>(`/finance/parties?q=${encodeURIComponent(q)}`);
    const out: Found[] = known.parties.filter((x) => !x.blocked).map((x) => ({ id: x.id, name: x.name, detail: x.city ?? undefined }));
    if (known.canPickMembers) {
      const there = new Set(known.parties.map((x) => x.entryId));
      const book = await api<EntryList>(`/address-entries?status=all&q=${encodeURIComponent(q)}`);
      out.push(...book.entries.filter((x) => !there.has(x.id)).map((x) => ({ id: FROM_BOOK + x.id, name: x.name, detail: [x.city, t("zahler.ausAdressbuch")].filter(Boolean).join(", ") })));
    }
    return out;
  }, [t]);
}
/** Gewählte Person mit Anschrift; ein Eintrag aus dem Adressbuch wird dabei zum Zahler. */
export async function takeParty(x: Found): Promise<Party> {
  const id = x.id.startsWith(FROM_BOOK) ? (await api<{ id: string }>("/finance/parties", { method: "POST", body: { entryId: x.id.slice(FROM_BOOK.length) } })).id : x.id;
  return api<Party>(`/finance/parties/${id}`);
}

/** Zahler oder Empfänger suchen, auswählen oder neu anlegen. */
export function PartyPicker({ label, hint, party, onPick }: { label: string; hint?: string; party: Party | null; onPick: (p: Party | null) => void }) {
  const t = useTranslations("finanzen");
  const search = usePartySearch();
  // Wer vergeblich gesucht hat, muss den Namen beim Anlegen nicht noch einmal tippen.
  const typed = useRef("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const pick = (x: Found | null) => { setError(""); if (!x) onPick(null); else void takeParty(x).then(onPick).catch((e: Error) => setError(e.message)); };
  return (
    <>
      {party && <p className={f.pickedLabel}>{label}</p>}
      <Picker label={label} hint={hint} search={search} onType={(q) => { typed.current = q.trim(); }} onPick={pick} picked={party && { id: party.id, name: party.name, detail: partyAddress(party).join(", ") || undefined }} />
      {error && <Notice tone="error">{error}</Notice>}
      {!party && !adding && <Actions><Button onPress={() => setAdding(true)}>{t("zahler.neu")}</Button></Actions>}
      {!party && adding && <PartyForm name={typed.current} onCancel={() => setAdding(false)} onSaved={(id) => { setAdding(false); return pick({ id, name: "" }); }} />}
    </>
  );
}
export function PartyForm({ name, onCancel, onSaved }: { name?: string; onCancel: () => void; onSaved: (id: string) => void }) {
  const t = useTranslations("finanzen");
  return (
    <SaveForm label={t("zahler.neu")} submit={t("zahler.anlegen")} onCancel={onCancel} save={async (x) => {
      try { onSaved((await api<{ id: string }>("/finance/parties", { method: "POST", body: partyBody(x) })).id); return null; } catch (e) { return (e as Error).message; }
    }}><PartyFields name={name} /></SaveForm>
  );
}

/** Auf welches Konto: nur offene, mit den letzten Ziffern der IBAN. */
export function AccountSelect({ accounts, value, onChange, label, none, bankOnly }: { accounts: Account[]; value: string; onChange: (id: string) => void; label: string; none?: string; bankOnly?: boolean }) {
  const t = useTranslations("finanzen");
  const shown = accounts.filter((x) => (!x.archivedAt || x.id === value) && (!bankOnly || x.kind === "bank"));
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)} required={none === undefined}>
      {(none !== undefined || !value) && <option value="">{none ?? t("bitteWaehlen")}</option>}
      {shown.map((x) => <option key={x.id} value={x.id}>{x.iban ? t("kontoEndet", { name: x.name, end: x.iban.slice(-4) }) : x.name}</option>)}
    </SelectField>
  );
}
