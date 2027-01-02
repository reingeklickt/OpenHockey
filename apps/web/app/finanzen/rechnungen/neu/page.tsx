"use client";
import { useTranslations } from "next-intl";
import { FinancePage } from "../../parts";
import { Editor } from "../editor";

/** M29: neue Rechnung. Gespeichert wird sie zuerst als Entwurf. */
export default function NeueRechnung() {
  const t = useTranslations("finanzen");
  return <FinancePage title={t("rechnung.neuTitel")} invoices back={{ href: "/finanzen/rechnungen", label: t("rechnungen.titel") }}>{(_, held) => <Editor invoice={null} held={held} />}</FinancePage>;
}
