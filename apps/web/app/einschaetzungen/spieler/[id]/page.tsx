"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { MessageSquareText, Pencil, Plus, Trash2 } from "lucide-react";
import { api, useMe } from "../../../../lib/api";
import { AssessmentForm } from "../../../../lib/assessments/AssessmentForm";
import { AssessmentView } from "../../../../lib/assessments/AssessmentView";
import type { Assessment, PlayerAssessments } from "../../../../lib/assessments/types";
import { Actions, Button, EmptyState, Loading, LoadError, Notice, Shell, useConfirm, useToast, WhoSees } from "../../../../lib/ui";
import { getParam, numericDay, todayIn } from "../../../../lib/views";

/**
 * Einschätzungen eines Spielers, neueste zuerst. Der Trainerstab schreibt hier, Spieler und Eltern lesen, was freigegeben ist.
 * Was sichtbar ist, entscheidet der Server (`canManage`).
 */
export default function SpielerEinschaetzungen() {
  const t = useTranslations("einschaetzungen");
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const confirm = useConfirm();
  const toast = useToast();
  const [data, setData] = useState<PlayerAssessments | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const load = useCallback(() => { setError(""); return api<PlayerAssessments>(`/players/${id}/assessments`).then(setData).catch((e) => setError(e.status === 404 ? t("nichtDa") : e.message)); }, [id]);
  useEffect(() => { void load(); }, [load]);
  const today = todayIn(me?.club?.timezone ?? "Europe/Berlin");
  // Team, aus dessen Liste man kommt: Spieler in zwei Teams sonst immer beim alphabetisch ersten.
  const from = data?.teams.find((x) => x.id === getParam("team")) ?? data?.teams[0];
  const back = data?.canManage ? { href: `/einschaetzungen?team=${from?.id ?? ""}`, label: t("titel") } : { href: `/spieler/${id}`, label: t("zumProfil") };
  const done = (saved: boolean) => { setEditing(null); if (saved) { toast.show(t("gespeichert")); void load(); } };

  async function remove(x: Assessment) {
    if (!(await confirm({ title: t("loeschenFrage"), message: t("loeschenText", { datum: numericDay(x.heldOn) }), confirm: t("loeschen"), danger: true }))) return;
    setActionError("");
    try { await api(`/assessments/${x.id}`, { method: "DELETE" }); toast.show(t("geloescht")); await load(); } catch (e: any) { setActionError(e.message); }
  }

  return (
    <Shell title={data ? t("von", { name: data.name }) : t("titel")} back={back}>
      {error && <LoadError onRetry={load}>{error}</LoadError>}
      {!data && !error && <Loading lines={5} />}
      {data && (
        <>
          {data.canManage && editing !== "new" && <Actions><Button variant="primary" onPress={() => setEditing("new")}><Plus size={18} aria-hidden />{t("neu")}</Button></Actions>}
          {editing === "new" && (
            <>
              {data.criteria.length === 0 && <Notice>{t("ohneKriterien")}{" "}<a href="/einschaetzungen#kriterien">{t("kriterienAnlegen")}</a></Notice>}
              <AssessmentForm playerId={id} today={today} teams={data.teams} initialTeam={from?.id} criteria={data.criteria} item={null} onDone={done} />
            </>
          )}
          {actionError && <Notice tone="error">{actionError}</Notice>}
          {data.items.length === 0 && editing !== "new" && <EmptyState icon={MessageSquareText}>{data.canManage ? t("leerTrainerstab") : t("leerFamilie")}</EmptyState>}
          {data.items.map((x) => (editing === x.id
            ? <AssessmentForm key={x.id} playerId={id} today={today} teams={data.teams} criteria={data.criteria} item={x} onDone={done} />
            : <AssessmentView key={x.id} item={x} staff={data.canManage} actions={data.canManage && (
              <Actions>
                <Button aria-label={t("aendernVom", { datum: numericDay(x.heldOn) })} onPress={() => setEditing(x.id)}><Pencil size={18} aria-hidden />{t("bearbeiten")}</Button>
                <Button variant="danger" aria-label={t("loeschenVom", { datum: numericDay(x.heldOn) })} onPress={() => remove(x)}><Trash2 size={18} aria-hidden />{t("loeschen")}</Button>
              </Actions>
            )} />))}
          <WhoSees>{data.canManage ? t("werSiehtTrainerstab") : t("werSiehtFamilie")}</WhoSees>
        </>
      )}
    </Shell>
  );
}
