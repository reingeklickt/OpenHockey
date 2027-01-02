"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Contact, Plus } from "lucide-react";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Money, Row, StatusPill, WhoSees } from "../../../lib/ui";
import { FinancePage, Pager, PartyPicker, useLoad } from "../parts";
import f from "../finanzen.module.css";

interface PartyList { total: number; pageSize: number; canManage: boolean; parties: { id: string; number: number; name: string; city: string | null; blocked: boolean; open: number; credit: number }[] }

/** M29: Zahler und Empfänger, also alle, die eine Rechnung bekommen oder Geld zahlen. */
export default function ZahlerListe() {
  const t = useTranslations("finanzen");
  return <FinancePage title={t("zahler.titel")}>{() => <Liste />}</FinancePage>;
}

function Liste() {
  const t = useTranslations("finanzen");
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [credit, setCredit] = useState<boolean | null>(null);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => { setCredit(new URLSearchParams(window.location.search).has("guthaben")); }, []);
  useEffect(() => { const timer = setTimeout(() => { setTerm(q.trim()); setPage(1); }, 300); return () => clearTimeout(timer); }, [q]);
  const { data, error, load } = useLoad<PartyList>(credit === null ? null : `/finance/parties?${new URLSearchParams({ q: term, page: String(page), ...(credit ? { credit: "1" } : {}) })}`);
  return (
    <>
      <p className={f.lead}>{t("zahler.einleitung")}</p>
      {data?.canManage && !adding && <Actions><Button variant="primary" onPress={() => setAdding(true)}><Plus size={18} aria-hidden />{t("zahler.aufnehmen")}</Button></Actions>}
      {adding && <PartyPicker label={t("zahler.suchenOderNeu")} hint={t("zahler.suchenHinweis")} party={null} onPick={(p) => { if (p) router.push(`/finanzen/zahler/${p.id}`); }} />}
      <form role="search" onSubmit={(e) => e.preventDefault()}><Field label={t("zahler.suchen")} hint={t("zahler.listeHinweis")} type="search" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} /></form>
      {credit && <Actions><Button onPress={() => { setCredit(false); window.history.replaceState(window.history.state, "", "/finanzen/zahler"); }}>{t("zahler.nurGuthaben")}</Button></Actions>}
      {!data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={5} />) : !data.parties.length ? <EmptyState icon={Contact}>{t(term || credit ? "zahler.nichts" : "zahler.leer")}</EmptyState> : <>
        <p className={f.count} aria-live="polite">{t("zahler.anzahl", { n: data.total })}</p>
        <GroupedList>{data.parties.map((x) => (
          <Row key={x.id} href={`/finanzen/zahler/${x.id}`} sub={[t("zahler.nummer", { n: x.number }), x.city].filter(Boolean).join(", ")} value={(x.open !== 0 || x.credit > 0 || x.blocked) ? (
            <span className={f.amount}>
              {x.open !== 0 && <span>{t("rechnung.nochOffen")} <Money cents={x.open} strong /></span>}
              {x.credit > 0 && <span>{t("zahler.guthaben")} <Money cents={x.credit} strong /></span>}
              {x.blocked && <StatusPill tone="neutral">{t("zahler.geloescht")}</StatusPill>}
            </span>
          ) : undefined}>{x.name}</Row>
        ))}</GroupedList>
        <Pager page={page} total={data.total} pageSize={data.pageSize} onPage={setPage} />
      </>}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}
