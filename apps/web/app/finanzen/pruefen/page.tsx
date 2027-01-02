"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { formatMoney, parseInvoiceNumber, type FinanceHold } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { appLocale } from "../../../lib/locale";
import { useMoneyPost } from "../../../lib/money-post";
import { useOpenForms } from "../../../lib/open-forms";
import { SaveForm } from "../../../lib/SaveForm";
import { Actions, Button, Field, LoadError, Loading, Notice, Section, SelectField, Surface, Toggle, WhoSees, useToast } from "../../../lib/ui";
import { dayText } from "../../partner/parts";
import { FinancePage, useLoad, type InvoiceList } from "../parts";
import v from "../../verwaltung.module.css";
import f from "../finanzen.module.css";

interface Hold extends FinanceHold { canManage: boolean; since: string | null; last: string[] }

/**
 * M29: Nach dem Einspielen einer Sicherung fehlen vielleicht Rechnungen, die schon verschickt sind. Hier erfasst der Verein sie unter der alten
 * Nummer neu oder bestätigt, dass sie fehlen. Erst danach geht es weiter, sonst bekäme eine neue Rechnung eine alte Nummer.
 */
export default function Pruefen() {
  const t = useTranslations("finanzen");
  return <FinancePage title={t("pruefen.titel")} holdPage>{() => <Inhalt />}</FinancePage>;
}

function Inhalt() {
  const t = useTranslations("finanzen");
  const router = useRouter(), toast = useToast(), post = useMoneyPost(), forms = useOpenForms();
  const { data: h, error, load } = useLoad<Hold>("/finance/hold");
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [last, setLast] = useState("");
  const [nothing, setNothing] = useState(false);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  if (!h) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={4} />;
  if (!h.since) return <><Notice tone="success">{t("pruefen.fertig")}</Notice><Actions><Button onPress={() => router.push("/finanzen")}>{t("pruefen.zumUeberblick")}</Button></Actions></>;
  const left = h.missing.filter((x) => !gone.has(x.number));
  const numbers = last.split(/[\s,;]+/).filter(Boolean), badNumbers = numbers.some((x) => !parseInvoiceNumber(x));
  // Ist der alte Stand unbekannt, muss der Verein die letzte Nummer nennen oder ausdrücklich sagen, dass nichts fehlt.
  const ready = !left.length && !badNumbers && (h.known || numbers.length > 0 || nothing);
  async function done() {
    setBusy(true); setFailed("");
    try { await api("/finance/hold/confirm", { method: "POST", body: { missing: [...gone], last: numbers, nothingMissing: nothing } }); toast.show(t("pruefen.freigegeben")); router.push("/finanzen"); } catch (e) { setFailed((e as Error).message); setBusy(false); }
  }
  const recreate = async (body: unknown) => {
    try { const r = await post<{ number: string }>("/finance/hold/invoices", body); toast.show(t("pruefen.erfasst", { number: r.number })); await load(); return null; } catch (e) { return (e as Error).message; }
  };
  return (
    <>
      <p className={f.lead}>{t("pruefen.text")}</p>
      <Section title={t("pruefen.stand")}><Surface><p>{h.last.length ? t("pruefen.letzte", { numbers: h.last.join(", ") }) : t("pruefen.keineNummer")}</p>{!h.known && <p>{t("pruefen.unbekannt")}</p>}</Surface></Section>
      {h.missing.length > 0 && (
        <Section title={t("pruefen.fehlen")}>
          <p className={v.lead}>{t("pruefen.fehlenText")}</p>
          <ul className={v.list}>{h.missing.map((x) => (
            <li key={x.number} className={v.item}>
              <span className={v.itemMain}><span className={v.itemTitle}>{x.number}</span><span className={v.sub}>{t(x.cancels ? "pruefen.warStorno" : "pruefen.war", { date: dayText(x.issuedOn), amount: formatMoney(x.gross, appLocale()), number: x.cancels ?? "" })}</span></span>
              {h.canManage && !forms.has(x.number) && !gone.has(x.number) && <Button aria-label={t("pruefen.erfassenName", { number: x.number })} onPress={() => forms.open(x.number)}>{t("pruefen.erfassen")}</Button>}
              {forms.has(x.number) && <div className={v.panel}><Recreate x={x} save={recreate} onCancel={() => forms.close(x.number)} /></div>}
              {h.canManage && <div className={v.panel}><Toggle label={t("pruefen.fehltBewusst", { number: x.number })} hint={t("pruefen.fehltHinweis")} checked={gone.has(x.number)} onChange={(on) => setGone((old) => { const n = new Set(old); if (on) n.add(x.number); else n.delete(x.number); return n; })} /></div>}
            </li>
          ))}</ul>
        </Section>
      )}
      {h.canManage && !h.known && (
        <Section title={t("pruefen.nachPapier")}>
          <Surface className={f.card}>
            <p className={v.lead}>{t("pruefen.nachPapierText")}</p>
            <Field label={t("pruefen.letzteNummer")} hint={t("pruefen.letzteNummerHinweis")} autoComplete="off" value={last} error={badNumbers ? t("pruefen.nummerFehler") : undefined} onChange={(e) => setLast(e.target.value)} />
            <Toggle label={t("pruefen.nichtsFehlt")} checked={nothing} onChange={setNothing} />
          </Surface>
          {forms.has("frei") && <Recreate x={null} save={recreate} onCancel={() => forms.close("frei")} />}
          {!forms.has("frei") && <Actions><Button onPress={() => forms.open("frei")}><Plus size={18} aria-hidden />{t("pruefen.verloreneErfassen")}</Button></Actions>}
        </Section>
      )}
      {failed && <Notice tone="error">{failed}</Notice>}
      {h.canManage && <>
        {!ready && <p className={f.note} id="offen">{t(left.length ? "pruefen.nochOffen" : "pruefen.nummerNoetig", { n: left.length })}</p>}
        <Actions><Button variant="primary" isDisabled={!ready || busy} aria-describedby={ready ? undefined : "offen"} onPress={done}>{t("pruefen.freigeben")}</Button></Actions>
      </>}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}

/** Verlorene Rechnung aus einem Entwurf, der dem Papier entspricht, oder ein verlorenes Storno. `x` null: alte Nummern waren nicht lesbar. */
function Recreate({ x, save, onCancel }: { x: FinanceHold["missing"][number] | null; save: (b: unknown) => Promise<string | null>; onCancel: () => void }) {
  const t = useTranslations("finanzen");
  const router = useRouter();
  const [kind, setKind] = useState<"invoice" | "cancellation">(x?.cancels ? "cancellation" : "invoice");
  const storno = kind === "cancellation";
  const list = useLoad<InvoiceList>(storno ? `/invoices?${new URLSearchParams({ q: x?.cancels ?? "" })}` : "/invoices?filter=draft");
  const choices = list.data?.invoices.filter((i) => (storno ? i.status === "issued" && i.kind === "invoice" && i.state !== "cancelled" && (!x || i.number === x.cancels) : i.status === "draft" && (!x || i.gross === x.gross))) ?? [];
  return (
    <SaveForm label={t("pruefen.erfassen")} submit={t("pruefen.erfassen")} onCancel={onCancel} save={async (d) => {
      const id = String(d.get("id") ?? "");
      if (!id) return t(storno ? "pruefen.rechnungWaehlen" : "pruefen.entwurfWaehlen");
      const at = { number: x?.number ?? String(d.get("number")), issuedOn: x?.issuedOn ?? String(d.get("issuedOn")) };
      return save(storno ? { cancelsId: id, reason: String(d.get("reason")), ...at } : { draftId: id, ...at });
    }}>
      {!x && <>
        <SelectField label={t("pruefen.art")} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="invoice">{t("rechnung.titel")}</option><option value="cancellation">{t("stand.storno")}</option></SelectField>
        <div className={v.two}><Field label={t("spalte.nummer")} name="number" required pattern="2\d{3}-\d{4,7}" title={t("pruefen.nummerFehler")} /><Field label={t("rechnung.datum")} name="issuedOn" type="date" required /></div>
      </>}
      {list.error && <Notice tone="error">{list.error}</Notice>}
      {!list.data && !list.error && <Loading lines={1} />}
      {!storno && list.data && <p className={v.lead}>{t(choices.length ? "pruefen.entwurfText" : "pruefen.entwurfFehlt")}</p>}
      {storno && list.data && !choices.length && <p className={v.lead}>{t("pruefen.ersteRechnung")}</p>}
      {!storno && list.data && !choices.length && <Actions><Button onPress={() => router.push("/finanzen/rechnungen/neu")}>{t("rechnung.neu")}</Button></Actions>}
      {choices.length > 0 && <SelectField label={t(storno ? "rechnung.titel" : "stand.draft")} name="id" required>{choices.map((i) => <option key={i.id} value={i.id}>{[i.number, i.recipient, formatMoney(i.gross, appLocale())].filter(Boolean).join(", ")}</option>)}</SelectField>}
      {storno && <Field label={t("grund")} name="reason" required maxLength={300} />}
    </SaveForm>
  );
}
