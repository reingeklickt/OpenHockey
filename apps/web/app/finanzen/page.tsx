"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Circle, CircleCheck } from "lucide-react";
import { CLAIM_AGES, type ClaimAge } from "@openhockey/shared";
import type { Me } from "../../lib/api";
import { GroupedList, Loading, LoadError, Money, Row, Shell, WhoSees } from "../../lib/ui";
import { useMe } from "../../lib/api";
import { dayText } from "../partner/parts";
import { FinancePage, invoicesHref, useLoad } from "./parts";
import f from "./finanzen.module.css";

interface Overview {
  today: string; canManage: boolean; canBank: boolean; claims: Record<ClaimAge, { count: number; open: number }>;
  drafts: number; credits: { count: number; amount: number }; setup: { sender: boolean; tax: boolean; account: boolean; invoice: boolean };
}

/** M29: Überblick der Finanzen. Oben, was liegen geblieben ist, dann offene Forderungen nach Alter. */
export default function Finanzen() {
  const t = useTranslations("finanzen");
  const me = useMe();
  const router = useRouter();
  // Wer nur die Bankkonten pflegt, hat hier nichts zu sehen.
  const onlyBank = !!me?.canBankFinance && !me.canViewFinance;
  useEffect(() => { if (onlyBank) router.replace("/finanzen/einstellungen"); }, [onlyBank, router]);
  if (onlyBank) return <Shell title={t("titel")} wide><Loading /></Shell>;
  return <FinancePage title={t("titel")} back={null}>{(m) => <Content me={m} />}</FinancePage>;
}

function Content({ me }: { me: Me }) {
  const t = useTranslations("finanzen");
  const { data, error, load } = useLoad<Overview>("/finance/overview");
  const invoices = me.modules.includes("invoices");
  if (!data) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={5} />;
  const late = { count: data.claims.upTo30.count + data.claims.over30.count, open: data.claims.upTo30.open + data.claims.over30.open };
  const count = CLAIM_AGES.reduce((a, k) => a + data.claims[k].count, 0), sum = CLAIM_AGES.reduce((a, k) => a + data.claims[k].open, 0);
  const link = (href: string) => (invoices ? href : undefined);
  const first = data.canManage && !data.setup.invoice && invoices;
  const num = (n: number) => <span className={f.number}>{n}</span>;
  const todo = data.canManage ? [
    late.count > 0 && <Row key="late" href={link(invoicesHref({ filter: "overdue" }))} leading={num(late.count)} sub={<>{t("ueberblick.zusammenSub")} <Money cents={late.open} /></>}>{t("ueberblick.ueberfaellig", { n: late.count })}</Row>,
    data.credits.count > 0 && <Row key="credits" href="/finanzen/zahler?guthaben=1" leading={num(data.credits.count)} sub={<>{t("ueberblick.guthabenSub")} <Money cents={data.credits.amount} /></>}>{t("ueberblick.guthaben", { n: data.credits.count })}</Row>,
    invoices && data.drafts > 0 && <Row key="drafts" href={invoicesHref({ filter: "draft" })} leading={num(data.drafts)} sub={t("ueberblick.entwuerfeSub")}>{t("ueberblick.entwuerfe", { n: data.drafts })}</Row>,
  ].filter(Boolean) : [];
  const step = (k: "sender" | "tax" | "account", href: string) => (
    <Row key={k} href={data.setup[k] ? undefined : href} leading={data.setup[k] ? <CircleCheck size={22} className={f.done} role="img" aria-label={t("start.erledigt")} /> : <Circle size={22} className={f.openStep} aria-hidden />}
      sub={k === "account" && !data.setup.account && !data.canBank ? t("start.accountOhneRecht") : t(`start.${k}Sub`)}>{t(`start.${k}`)}</Row>
  );
  return (
    <>
      {first && (
        <GroupedList title={t("start.titel")}>
          {step("sender", "/finanzen/einstellungen#verein")}{step("tax", "/finanzen/einstellungen#steuer")}{step("account", "/finanzen/einstellungen#konten")}
          <Row href="/finanzen/rechnungen/neu" leading={<Circle size={22} className={f.openStep} aria-hidden />} sub={t("start.rechnungSub")}>{t("rechnung.neu")}</Row>
        </GroupedList>
      )}
      {data.canManage && !first && (todo.length ? <GroupedList title={t("ueberblick.zuErledigen")}>{todo}</GroupedList> : <p className={f.head}><CircleCheck size={20} className={f.done} aria-hidden />{t("ueberblick.nichtsOffen")}</p>)}
      {(!first || count > 0) && (
        <GroupedList title={t("ueberblick.forderungen")} footer={<p className={f.note}>{t("ueberblick.stand", { date: dayText(data.today) })}</p>}>
          {CLAIM_AGES.map((k) => <Row key={k} href={data.claims[k].count ? link(invoicesHref({ age: k })) : undefined} sub={t("ueberblick.posten", { n: data.claims[k].count })} value={<span className={f.strong}><Money cents={data.claims[k].open} /></span>}>{t(`alter.${k}`)}</Row>)}
          <Row value={<span className={`${f.strong} ${f.big}`}><Money cents={sum} /></span>}><strong>{t("ueberblick.zusammen")}</strong></Row>
        </GroupedList>
      )}
      <GroupedList title={t("ueberblick.weiteres")}>
        {invoices && <Row href="/finanzen/rechnungen" sub={t("rechnungen.sub")}>{t("rechnungen.titel")}</Row>}
        <Row href="/finanzen/zahler" sub={t("zahler.sub")}>{t("zahler.titel")}</Row>
        <Row href="/finanzen/einstellungen" sub={t("einstellungen.sub")}>{t("einstellungen.titel")}</Row>
      </GroupedList>
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}
