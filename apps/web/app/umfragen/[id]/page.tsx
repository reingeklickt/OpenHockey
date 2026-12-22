"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Archive, ArrowLeft, Trash2 } from "lucide-react";
import { api, fmt, useMe } from "../../../lib/api";
import { Actions, Button, EmptyState, GroupedList, Loading, Notice, Row, Section, Shell, StatusPill, Surface, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import type { SurveyDetail } from "../types";
import u from "../umfragen.module.css";
import { ClipboardCheck } from "lucide-react";

/** v0.9.0 Teil D: ein Fragebogen mit Fragen und Durchgängen (Trainerstab). Ergebnis je Durchgang auf dessen Seite. */
export default function Fragebogen() {
  const t = useTranslations("umfragen.detail");
  const tl = useTranslations("umfragen");
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const toast = useToast();
  const confirm = useConfirm();
  const [d, setD] = useState<SurveyDetail | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setD(await api<SurveyDetail>(`/surveys/${id}`)); setError(""); }
    catch (e: any) { setError(e.status === 404 || e.status === 400 ? t("nichtGefunden") : e.message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const archive = async (archived: boolean) => {
    try { await api(`/surveys/${id}`, { method: "PATCH", body: { archived } }); toast.show(archived ? t("archiviertMeldung") : t("wiederAktivMeldung")); await load(); }
    catch (e: any) { setError(e.message); }
  };
  const remove = async () => {
    if (!(await confirm({ title: t("loeschenFrage"), message: t("loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/surveys/${id}`, { method: "DELETE" }); window.location.href = "/umfragen"; }
    catch (e: any) { setError(e.message); }
  };

  const back = <p><a href="/umfragen" className={u.back}><ArrowLeft size={18} aria-hidden />{" "}{tl("alle")}</a></p>;
  if (error && !d) return <Shell title={tl("titel")}><Notice tone="error">{error}</Notice>{back}</Shell>;
  if (!d) return <Shell title={tl("titel")}><Loading lines={5} /></Shell>;

  const plan = d.schedule === "after_event" ? t("planNachTermin", { arten: d.eventTypes.map((x) => tl(`terminart.${x as "training"}`)).join(", "), stunden: d.openHours })
    : t("planZeit", { art: tl(`zeitplan.${d.schedule as "once"}`), zeit: d.timeLocal ?? "", stunden: d.openHours });

  return (
    <Shell title={d.title} back={{ href: "/umfragen", label: tl("alle") }}>
      <p className={u.meta}>
        {d.teamName}{d.subgroupName ? `, ${d.subgroupName}` : ""}{", "}{plan}
        {d.anonymous && `, ${tl("anonym")}`}{d.results === "staff_and_team" && `, ${t("ergebnisAuchTeam")}`}
      </p>
      {error && <Notice tone="error">{error}</Notice>}

      <Section title={t("fragen")}>
        <Surface>
          <ol className={u.texts}>
            {d.questions.map((q) => <li key={q.id}>{q.label}{" "}<span className={u.hint}>({tl(`fragetyp.${q.type}`)}{q.type === "scale" ? ` ${q.min}–${q.max}` : ""}{q.required ? `, ${t("pflicht")}` : ""})</span></li>)}
          </ol>
        </Surface>
      </Section>

      <Section title={t("durchgaenge")}>
        {d.rounds.length === 0 ? <EmptyState icon={ClipboardCheck}>{t("nochKeinDurchgang")}</EmptyState> : (
          <GroupedList>
            {d.rounds.map((r) => (
              <Row key={r.id} href={`/umfragen/runde/${r.id}`}
                sub={t("antwortenVon", { antworten: r.responses, gefragt: r.asked })}
                value={r.open ? <StatusPill tone="info">{tl("offen")}</StatusPill> : <StatusPill tone="neutral">{t("geschlossen")}</StatusPill>}>
                {fmt(r.opensAt, tz)}
              </Row>
            ))}
          </GroupedList>
        )}
      </Section>

      {d.canManage && (
        <Actions>
          <Button onPress={() => archive(!d.archived)}><Archive size={18} aria-hidden />{d.archived ? t("wiederAktiv") : t("archivieren")}</Button>
          <Button variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />{t("loeschen")}</Button>
        </Actions>
      )}
      <WhoSees>{d.anonymous ? t("werSiehtAnonym") : t("werSieht")}</WhoSees>
    </Shell>
  );
}
