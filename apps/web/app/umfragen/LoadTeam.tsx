"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, GroupedList, Notice, Row, StatusPill } from "../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../lib/section-load";
import u from "./umfragen.module.css";

interface Info {
  canManage: boolean; canView: boolean; minorsAllowed: boolean; players: number; consented: number;
  survey: { id: string; eventTypes: string[]; openHours: number } | null;
}

/**
 * v0.9.0 Teil G: Belastung des Teams. Einrichten (Trainerstab mit `survey:manage`): nach Training und Spiel fragt ein kurzer
 * Fragebogen Anstrengung und Minuten ab. Werte sieht nur, wer `load:view` hat (Teamseite).
 */
export function LoadTeam({ teamId }: { teamId: string }) {
  const t = useTranslations("belastung");
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loading = useSectionLoad();
  const load = () => api<Info>(`/teams/${teamId}/load/setup`).then(setInfo).catch((e) => { setInfo(null); loading.fail(e); });
  useEffect(() => { setInfo(null); loading.clear(); load(); }, [teamId]);
  if (loading.error) return <SectionLoadError title={t("teamTitel")} load={loading} retry={load} />;
  if (!info) return null;

  async function setup() {
    setBusy(true); setError("");
    try { await api(`/teams/${teamId}/load/setup`, { method: "POST", body: {} }); await load(); }
    catch (e: any) { setError(e?.message ?? t("fehler")); }
    finally { setBusy(false); }
  }

  return (
    <>
      <h2 className={u.subtitle}>{t("teamTitel")}</h2>
      {error && <Notice tone="error">{error}</Notice>}
      {!info.survey ? (
        info.canManage ? (
          <div className={u.form}>
            <p className={u.hint}>{t("einrichtenText")}</p>
            <Actions><Button variant="primary" onPress={setup} isDisabled={busy}><Activity size={18} aria-hidden />{t("einrichten")}</Button></Actions>
          </div>
        ) : <Notice>{t("nochNicht")}</Notice>
      ) : (
        <GroupedList>
          <Row href={info.canView ? `/umfragen/belastung/${teamId}` : undefined} sub={t("nachEinheit")}
            value={<StatusPill tone={info.consented ? "success" : "neutral"}>{t("eingewilligt", { n: info.consented, gesamt: info.players })}</StatusPill>}>
            {t("uebersicht")}
          </Row>
        </GroupedList>
      )}
      {!info.minorsAllowed && <p className={u.hint}>{t("minderjaehrigeAus")}</p>}
    </>
  );
}
