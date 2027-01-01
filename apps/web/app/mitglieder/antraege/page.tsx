"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Inbox } from "lucide-react";
import type { MemberRequestKind, MemberRequestWanted } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { useOpenForms } from "../../../lib/open-forms";
import { SaveForm } from "../../../lib/SaveForm";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Notice, Row, Section, Shell, TextArea, WhoSees, useToast } from "../../../lib/ui";
import { dayText, textOf } from "../../partner/parts";
import { dayOf } from "../parts";
import { ApplicationList, type Applications } from "./applications";
import { RequestPill, requestText } from "../requests";
import v from "../../verwaltung.module.css";

interface Ask {
  id: string; entryId: string; name: string; kind: MemberRequestKind; wanted: MemberRequestWanted; type: string | null; area: string | null; before: string | null; by: string | null;
  createdAt: string; status: "open" | "accepted" | "declined"; decidedAt: string | null; effectiveOn: string | null; note: string | null; canDecide: boolean; keepsAccess: boolean;
}
interface Data { today: string; requests: Ask[]; changed: { id: string; name: string; at: string }[] }

/** M27 Teil C und D: Aufnahmeanträge, dazu was Mitglieder beantragt oder selbst geändert haben. Entscheiden darf, wer das Adressbuch pflegt (`member:manage`). */
export default function Antraege() {
  const t = useTranslations("mitgliederAntraege");
  const tm = useTranslations("mitglieder");
  const toast = useToast();
  const forms = useOpenForms();
  const me = useMe();
  const area = !!me?.modules.includes("member_area"), applications = !!me?.modules.includes("member_applications");
  const [data, setData] = useState<Data | null>(null);
  const [asked, setAsked] = useState<Applications | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    return Promise.all([area ? api<Data>("/member-requests") : { today: "", requests: [], changed: [] }, applications ? api<Applications>("/membership-applications") : null])
      .then(([d, a]) => { setData(d); setAsked(a); }).catch((e: Error) => setError(e.message));
  }, [area, applications]);
  useEffect(() => { if (me) void load(); }, [me, load]);
  const back = { href: "/mitglieder", label: tm("titel") };
  if (!data) return <Shell title={t("titel")} back={back}>{error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />}</Shell>;
  const open = data.requests.filter((r) => r.status === "open"), done = data.requests.filter((r) => r.status !== "open");

  async function decide(r: Ask, accept: boolean, f: FormData) {
    const effectiveOn = textOf(f, "effectiveOn");
    try { await api(`/member-requests/${r.id}/decide`, { method: "POST", body: { accept, note: textOf(f, "note"), ...(effectiveOn ? { effectiveOn } : {}) } }); }
    catch (e) { return (e as Error).message; }
    toast.show(t(accept ? "angenommen" : "abgelehnt"));
    await load();
    return null;
  }
  return (
    <Shell title={t("titel")} back={back}>
      {error && <Notice tone="error">{error}</Notice>}
      {asked && <ApplicationList data={asked} reload={load} />}
      {area && <p className={v.lead}>{t("einleitung")}</p>}
      {area && open.length + data.changed.length === 0 && <EmptyState icon={Inbox}>{t("nichts")}</EmptyState>}
      {open.length > 0 && (
        <Section title={t("offen")}>
          <ul className={v.list}>{open.map((r) => {
            const what = requestText(t, r), yes = `ja-${r.id}`, no = `nein-${r.id}`, exit = r.kind === "exit";
            return (
              <li key={r.id} className={v.item}>
                <div className={v.itemMain}>
                  <a className={v.itemTitle} href={`/mitglieder/${r.entryId}`}>{r.name}</a>
                  <span>{what}</span>
                  {r.before && <span className={v.sub}>{t("bisher", { value: r.kind === "birth_date" ? dayText(r.before) : r.before })}</span>}
                  <span className={v.sub}>{t(r.by && r.by !== r.name ? "gestelltVon" : "gestellt", { date: dayOf(r.createdAt), name: r.by ?? "" })}</span>
                  {!r.canDecide && <span className={v.sub}>{t("nurKader")}</span>}
                </div>
                {r.canDecide && !forms.has(yes) && !forms.has(no) && <Actions>
                  <Button aria-label={`${t(exit ? "eintragen" : "annehmen")}: ${r.name}, ${what}`} onPress={() => forms.open(yes)}>{t(exit ? "eintragen" : "annehmen")}</Button>
                  {!exit && <Button variant="plain" aria-label={`${t("ablehnen")}: ${r.name}, ${what}`} onPress={() => forms.open(no)}>{t("ablehnen")}</Button>}
                </Actions>}
                {forms.has(yes) && <div className={v.panel}><SaveForm label={`${t(exit ? "eintragen" : "annehmen")}: ${what}`} submit={t(exit ? "eintragen" : "annehmen")} onCancel={() => forms.close(yes)} save={(f) => decide(r, true, f)}>
                  {exit && <p className={v.lead}>{t("austrittRecht")}</p>}
                  {exit && r.keepsAccess && <Notice tone="info">{t("behaeltZugang")}</Notice>}
                  {(exit || r.kind === "type" || r.kind === "area") && <Field label={t(exit || r.wanted.join === false ? "letzterTag" : "abWann")} name="effectiveOn" type="date" required defaultValue={r.wanted.on ?? data.today} />}
                  <TextArea label={t("nachricht")} name="note" rows={2} maxLength={500} hint={exit ? t("nachrichtAustritt") : undefined} />
                </SaveForm></div>}
                {forms.has(no) && <div className={v.panel}><SaveForm label={`${t("ablehnen")}: ${what}`} submit={t("ablehnen")} onCancel={() => forms.close(no)} save={(f) => decide(r, false, f)}>
                  <TextArea label={t("begruendung")} name="note" rows={2} maxLength={500} required hint={t("begruendungHinweis")} />
                </SaveForm></div>}
              </li>
            );
          })}</ul>
        </Section>
      )}
      {data.changed.length > 0 && <Section title={t("geaendert")}><p className={v.lead}>{t("geaendertText")}</p>
        <GroupedList>{data.changed.map((x) => <Row key={x.id} href={`/mitglieder/${x.id}`} sub={t("geaendertAm", { date: dayOf(x.at) })}>{x.name}</Row>)}</GroupedList></Section>}
      {done.length > 0 && <Section title={t("erledigt")}><p className={v.lead}>{t("erledigtText")}</p>
        <GroupedList>{done.map((r) => <Row key={r.id} href={`/mitglieder/${r.entryId}`} sub={[requestText(t, r), r.effectiveOn && t(r.kind === "exit" || r.wanted.join === false ? "giltBis" : "giltAb", { date: dayText(r.effectiveOn) }), r.note].filter(Boolean).join(", ")} value={<RequestPill status={r.status} />}>{r.name}</Row>)}</GroupedList></Section>}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}
