"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus, ReceiptText } from "lucide-react";
import { CLAIM_AGES, INVOICE_FILTERS, type ClaimAge, type InvoiceFilter } from "@openhockey/shared";
import { api, download } from "../../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Money, Notice, Row, Segmented, WhoSees } from "../../../lib/ui";
import { dayText } from "../../partner/parts";
import { FinancePage, InvoicePill, Pager, type InvoiceList, type InvoiceRow } from "../parts";
import f from "../finanzen.module.css";

interface Filter { q: string; filter: InvoiceFilter; age: ClaimAge | ""; page: number }
const START: Filter = { q: "", filter: "all", age: "", page: 1 };
/** Filter stehen in der Adresse: „Zurück“ von einer Rechnung führt zur selben Liste. */
const toQuery = (x: Filter) => new URLSearchParams(Object.entries(x).filter(([k, v]) => v !== START[k as keyof Filter]).map(([k, v]) => [k, String(v).trim()])).toString();
function fromQuery(search: string): Filter {
  const q = new URLSearchParams(search), filter = q.get("filter") as InvoiceFilter, age = q.get("age") as ClaimAge;
  return { q: q.get("q") ?? "", filter: INVOICE_FILTERS.includes(filter) ? filter : "all", age: CLAIM_AGES.includes(age) ? age : "", page: Math.max(1, Number(q.get("page")) || 1) };
}

/** M29: Rechnungen des Vereins mit Suche und Stand. Die Summe gilt für die ganze Auswahl, nicht nur für die Seite. */
export default function Rechnungen() {
  const t = useTranslations("finanzen");
  return <FinancePage title={t("rechnungen.titel")} invoices>{(_, held) => <Liste held={held} />}</FinancePage>;
}

function Liste({ held }: { held: boolean }) {
  const t = useTranslations("finanzen");
  const router = useRouter();
  const [x, setX] = useState<Filter | null>(null);
  const [data, setData] = useState<InvoiceList | null>(null);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  useEffect(() => { setX(fromQuery(window.location.search)); }, []);
  const latest = useRef(0);
  const load = useCallback((v: Filter) => {
    const n = ++latest.current;
    setError("");
    api<InvoiceList>(`/invoices?${toQuery(v)}`).then((d) => { if (n === latest.current) setData(d); }).catch((e: Error) => { if (n === latest.current) { setData(null); setError(e.message); } });
  }, []);
  useEffect(() => {
    if (!x) return;
    const timer = setTimeout(() => {
      const q = toQuery(x);
      window.history.replaceState(window.history.state, "", q ? `/finanzen/rechnungen?${q}` : "/finanzen/rechnungen");
      load(x);
    }, x.q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [x, load]);
  const set = (v: Partial<Filter>) => setX((old) => ({ ...(old ?? START), page: 1, ...v }));
  const filtered = !!x && (!!x.q || x.filter !== "all" || !!x.age);
  async function file() {
    setFileError("");
    try { await download(`/invoices/export.csv?${toQuery({ ...(x ?? START), page: 1 })}`, t("rechnungen.dateiname")); } catch (e) { setFileError((e as Error).message); }
  }
  return (
    <>
      <Actions>
        {data?.canManage && <Button variant="primary" onPress={() => router.push("/finanzen/rechnungen/neu")}><Plus size={18} aria-hidden />{t("rechnung.neu")}</Button>}
        {!!data?.total && <Button onPress={file}><Download size={18} aria-hidden />{t("rechnungen.herunterladen")}</Button>}
      </Actions>
      {fileError && <Notice tone="error">{fileError}</Notice>}
      {held && <p className={f.note}>{t("sperre.entwurf")}</p>}
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <Field label={t("rechnungen.suchen")} hint={t("rechnungen.suchenHinweis")} type="search" maxLength={80} value={x?.q ?? ""} onChange={(e) => set({ q: e.target.value })} />
        <Segmented label={t("rechnungen.stand")} value={x?.filter ?? "all"} onChange={(filter) => set({ filter, age: "" })} options={INVOICE_FILTERS.map((id) => ({ id, label: t(`filter.${id}`) }))} />
      </form>
      {!!x?.age && <Actions><Button onPress={() => set({ age: "" })}>{t("rechnungen.nur", { age: t(`alter.${x.age}`) })}</Button></Actions>}
      {!data ? (error ? <LoadError onRetry={() => x && load(x)}>{error}</LoadError> : <Loading lines={6} />) : data.invoices.length === 0 ? (
        filtered ? <EmptyState icon={ReceiptText} action={<Button onPress={() => setX(START)}>{t("rechnungen.filterWeg")}</Button>}>{t("rechnungen.nichts")}</EmptyState> : <EmptyState icon={ReceiptText}>{t("rechnungen.leer")}</EmptyState>
      ) : <>
        <p className={f.count} aria-live="polite">{t("rechnungen.anzahl", { n: data.total })} <Money cents={data.open} /></p>
        <table className={`${f.table} ${f.wideOnly}`}>
          <caption>{t("rechnungen.titel")}</caption>
          <thead><tr>{(["nummer", "empfaenger", "faellig", "stand"] as const).map((k) => <th key={k} scope="col">{t(`spalte.${k}`)}</th>)}<th scope="col" className={f.right}>{t("spalte.betrag")}</th><th scope="col" className={f.right}>{t("spalte.offen")}</th></tr></thead>
          <tbody>
            {data.invoices.map((r) => (
              <tr key={r.id}>
                <th scope="row"><Link href={`/finanzen/rechnungen/${r.id}`}>{r.number ?? t("stand.draft")}</Link></th>
                <td className={f.name}>{r.recipient ?? t("rechnungen.ohneEmpfaenger")}</td>
                <td>{r.dueOn && r.kind === "invoice" ? dayText(r.dueOn) : "–"}</td>
                <td><InvoicePill {...r} today={data.today} /></td>
                <td className={f.right}><Money cents={r.gross} /></td>
                <td className={f.right}>{hasOpen(r) ? <Money cents={r.open} strong /> : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className={f.narrowOnly}>
          <GroupedList>{data.invoices.map((r) => <Row key={r.id} href={`/finanzen/rechnungen/${r.id}`} sub={[r.number ?? t("stand.draft"), r.open > 0 && r.dueOn && t("rechnungen.faelligAm", { date: dayText(r.dueOn) })].filter(Boolean).join(", ")}
            value={<span className={f.amount}><Money cents={r.open > 0 ? r.open : r.gross} strong /><InvoicePill {...r} today={data.today} /></span>}>{r.recipient ?? t("rechnungen.ohneEmpfaenger")}</Row>)}</GroupedList>
        </div>
        <Pager page={x?.page ?? 1} total={data.total} pageSize={data.pageSize} onPage={(page) => set({ page })} />
      </>}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}
const hasOpen = (r: InvoiceRow) => r.status === "issued" && r.kind === "invoice";
