"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { Me } from "../../../../lib/api";
import { LoadError, Loading } from "../../../../lib/ui";
import { FinancePage, useLoad, type Invoice } from "../../parts";
import { Editor } from "../editor";
import { Issued } from "./issued";

/** M29: eine Rechnung. Als Entwurf das Formular, ausgestellt der Stand mit Zahlungen, PDF und Storno. */
export default function Rechnung() {
  const t = useTranslations("finanzen");
  const { id } = useParams<{ id: string }>();
  // Der Titel nennt die Nummer erst nach dem Laden, darum lädt die Seite selbst und nicht ihr Inhalt.
  const { data, error, load } = useLoad<Invoice>(`/invoices/${id}`);
  const title = !data ? t("rechnung.titel") : data.status === "draft" ? t("rechnung.entwurfTitel") : t(data.kind === "cancellation" ? "rechnung.stornoNummer" : "rechnung.nummer", { number: data.number! });
  return (
    <FinancePage title={title} invoices back={{ href: "/finanzen/rechnungen", label: t("rechnungen.titel") }}>
      {(me: Me, held) => !data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={6} />)
        : data.status === "draft" ? <Editor key={data.revision} invoice={data} held={held} onIssued={load} /> : <Issued x={data} me={me} held={held} reload={load} />}
    </FinancePage>
  );
}
