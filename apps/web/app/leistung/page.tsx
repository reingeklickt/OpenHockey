"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Activity, ClipboardList, Film, Gauge, HeartPulse, MessageSquareText, Smile, UsersRound } from "lucide-react";
import { useMe } from "../../lib/api";
import { setParams } from "../../lib/views";
import { EmptyState, GroupedList, Loading, Row, SelectField, Shell, WhoSees } from "../../lib/ui";
import { TeamOptions } from "../../lib/TeamOptions";
import { isCoachDesk } from "../../lib/shell/nav";
import { WellnessTeam } from "../umfragen/WellnessTeam";
import { LoadTeam } from "../umfragen/LoadTeam";
import a from "../ansichten.module.css";
import l from "./leistung.module.css";

/**
 * „Leistung“ (Vereinfachung 21.12.2026): Wellness, Belastung, Tests, Gesundheit und Video an einer Stelle, je Team.
 * Die Einrichtung von Wellness-Check-in und Belastung stand vorher unter „Fragebögen“ und gehört hierher.
 * Jede Zeile führt auf die bestehende Seite; was der Verein nicht eingeschaltet hat oder die Person nicht sehen darf, fehlt.
 */
export default function Leistung() {
  const t = useTranslations("leistung");
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = (me?.teams ?? []).filter((x) => !x.archived && (x.canViewWellness || x.canViewLoad || x.canViewTests || x.canViewHealthStatus || x.canViewVideo || x.canViewSurveys || x.canManageAssessments));
  const [teamId, setTeamId] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("team");
    if (!teamId && teams[0]) setTeamId(q && teams.some((x) => x.id === q) ? q : teams[0].id);
  }, [teams, teamId]);
  useEffect(() => { if (teamId) setParams({ team: teamId }); }, [teamId]);
  if (!me) return <Shell title={t("titel")} area="leistung"><Loading lines={5} /></Shell>;
  const team = teams.find((x) => x.id === teamId);
  const on = (m: string) => me.modules.includes(m);
  const staff = isCoachDesk(me);
  const q = teamId ? `?team=${encodeURIComponent(teamId)}` : "";
  // Wie der Server: einrichten darf, wer Fragebögen verwaltet; den Stand sieht, wer die Werte sieht (QA 22.12., ISSUE-005).
  const setupWellness = !!team && staff && on("wellness") && !!(team.canManageSurveys || team.canViewWellness);
  const setupLoad = !!team && staff && on("load") && !!(team.canManageSurveys || team.canViewLoad);
  // „Heute im Team“ lohnt sich erst, wenn neben der Verfügbarkeit mindestens eine weitere Spalte da ist.
  const today = !!team && ((on("wellness") && team.canViewWellness) || (on("load") && team.canViewLoad) || (on("health") && team.canViewHealthStatus));
  const rows = team ? [
    today && <Row key="h" href={`/leistung/heute${q}`} leading={<UsersRound size={20} aria-hidden />} sub={t("heuteSub")}>{t("heute")}</Row>,
    on("wellness") && team.canViewWellness && <Row key="w" href={`/umfragen/wellness/${team.id}`} leading={<Smile size={20} aria-hidden />} sub={t("wellnessSub")}>{t("wellness")}</Row>,
    on("load") && team.canViewLoad && <Row key="l" href={`/umfragen/belastung/${team.id}`} leading={<Gauge size={20} aria-hidden />} sub={t("belastungSub")}>{t("belastung")}</Row>,
    on("tests") && staff && team.canViewTests && <Row key="t" href={`/tests${q}`} leading={<ClipboardList size={20} aria-hidden />} sub={t("testsSub")}>{t("tests")}</Row>,
    on("assessments") && team.canManageAssessments && <Row key="e" href={`/einschaetzungen${q}`} leading={<MessageSquareText size={20} aria-hidden />} sub={t("einschaetzungenSub")}>{t("einschaetzungen")}</Row>,
    on("health") && team.canViewHealthStatus && <Row key="g" href={`/gesundheit${q}`} leading={<HeartPulse size={20} aria-hidden />} sub={t("gesundheitSub")}>{t("gesundheit")}</Row>,
    on("video") && staff && team.canViewVideo && <Row key="v" href={`/video${q}`} leading={<Film size={20} aria-hidden />} sub={t("videoSub")}>{t("video")}</Row>,
  ].filter(Boolean) : [];
  return (
    <Shell title={t("titel")} area="leistung">
      {teams.length > 1 && <SelectField label={t("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}><TeamOptions teams={teams} /></SelectField>}
      {teams.length === 1 && team && <p className={a.lead}>{team.name}</p>}
      {!team || rows.length === 0 ? <EmptyState icon={Activity}>{t("leer")}</EmptyState> : <GroupedList>{rows}</GroupedList>}
      {team && (setupWellness || setupLoad) && (
        <>
          <h2 className={l.setupTitle}>{t("einrichten")}</h2>
          {setupWellness && <WellnessTeam key={`w-${team.id}`} teamId={team.id} tz={tz} />}
          {setupLoad && <LoadTeam key={`l-${team.id}`} teamId={team.id} />}
        </>
      )}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}
