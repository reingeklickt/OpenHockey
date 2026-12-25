"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { HeartPulse } from "lucide-react";
import { api, fmt } from "../../lib/api";
import { Actions, Button, Field, GroupedList, Notice, Row, StatusPill } from "../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../lib/section-load";
import u from "./umfragen.module.css";

interface Info {
  canManage: boolean; canView: boolean; minorsAllowed: boolean; players: number; consented: number;
  survey: { id: string; timeLocal: string; openHours: number; startsOn: string; lastRoundId: string | null; lastOpensAt: string | null } | null;
}

/**
 * v0.9.0 Teil E: Wellness-Check-in des Teams. Einrichten (Trainerstab mit `survey:manage`), Stand der Einwilligungen und der
 * letzte Durchgang. Werte sieht nur, wer `wellness:view` hat; das prüft der Server beim Ergebnis.
 */
export function WellnessTeam({ teamId, tz }: { teamId: string; tz: string }) {
  const t = useTranslations("wellness");
  const [info, setInfo] = useState<Info | null>(null);
  const [time, setTime] = useState("08:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loading = useSectionLoad();
  const load = () => api<Info>(`/teams/${teamId}/wellness`).then(setInfo).catch((e) => { setInfo(null); loading.fail(e); });
  useEffect(() => { setInfo(null); loading.clear(); load(); }, [teamId]);
  if (loading.error) return <SectionLoadError title={t("teamTitel")} load={loading} retry={load} />;
  if (!info) return null;

  async function setup() {
    setBusy(true); setError("");
    try { await api(`/teams/${teamId}/wellness`, { method: "POST", body: { timeLocal: time } }); await load(); }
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
            <Field label={t("uhrzeit")} type="time" value={time} onChange={(e) => setTime(e.target.value)} hint={t("uhrzeitHinweis")} />
            <Actions><Button variant="primary" onPress={setup} isDisabled={busy || !time}><HeartPulse size={18} aria-hidden />{t("einrichten")}</Button></Actions>
          </div>
        ) : <Notice>{t("nochNicht")}</Notice>
      ) : (
        <GroupedList>
          {info.canView && <Row href={`/umfragen/wellness/${teamId}`} sub={t("tagesuebersichtSub")}>{t("tagesuebersicht")}</Row>}
          <Row href={info.canView && info.survey.lastRoundId ? `/umfragen/runde/${info.survey.lastRoundId}` : undefined}
            sub={<>{t("taeglichUm", { zeit: info.survey.timeLocal })}{info.survey.lastOpensAt ? `, ${t("zuletzt", { zeit: fmt(info.survey.lastOpensAt, tz) })}` : ""}</>}
            value={<StatusPill tone={info.consented ? "success" : "neutral"}>{t("eingewilligt", { n: info.consented, gesamt: info.players })}</StatusPill>}>
            {t("checkIn")}
          </Row>
        </GroupedList>
      )}
      {!info.minorsAllowed && <p className={u.hint}>{t("minderjaehrigeAus")}</p>}
    </>
  );
}
