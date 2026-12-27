"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { MessageSquareText } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { Criteria } from "../../lib/assessments/Criteria";
import { EmptyState, GroupedList, Loading, LoadError, Row, SelectField, Shell, StatusPill, WhoSees } from "../../lib/ui";
import { TeamOptions } from "../../lib/TeamOptions";
import { getParam, numericDay, setParams } from "../../lib/views";

interface TeamAssessments { players: { id: string; name: string; count: number; last: { heldOn: string; shared: boolean } | null }[] }

/** Einschätzungen je Team: wer wann zuletzt eine bekam, sortiert nach Namen, ohne Punkte. Darunter die Kriterien des Vereins. */
export default function Einschaetzungen() {
  const t = useTranslations("einschaetzungen");
  const me = useMe();
  const teams = (me?.teams ?? []).filter((x) => x.canManageAssessments && !x.archived);
  const mayCriteria = !!me?.modules.includes("assessments") && (teams.length > 0 || me.isAdmin);
  const [teamId, setTeamId] = useState("");
  const [data, setData] = useState<TeamAssessments | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => { if (!teamId && teams[0]) setTeamId((teams.find((x) => x.id === getParam("team")) ?? teams[0]).id); }, [teams, teamId]);
  useEffect(() => {
    if (!teamId) return;
    setParams({ team: teamId });
    let stale = false;
    setData(null); setError("");
    api<TeamAssessments>(`/teams/${teamId}/assessments`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [teamId, again]);
  const team = teams.find((x) => x.id === teamId);
  // Wie bei Gesundheit: Fehlendes als eine Zahl im Titel, nicht in jeder Zeile.
  const without = data?.players.filter((p) => !p.last).length ?? 0;

  return (
    <Shell title={t("titel")} area="leistung">
      {!me && <Loading lines={5} />}
      {me && !mayCriteria && <EmptyState icon={MessageSquareText}>{t("keinTeam")}</EmptyState>}
      {teams.length > 1 && <SelectField label={t("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}><TeamOptions teams={teams} /></SelectField>}
      {error && <LoadError onRetry={() => setAgain((n) => n + 1)}>{error}</LoadError>}
      {teamId && !data && !error && <Loading lines={5} />}
      {data && data.players.length === 0 && <EmptyState icon={MessageSquareText}>{t("keineSpieler")}</EmptyState>}
      {data && data.players.length > 0 && (
        <GroupedList title={without ? t("teamOhne", { team: team?.name ?? "", anzahl: without }) : team?.name} footer={<WhoSees>{t("werSiehtTeam")}</WhoSees>}>
          {data.players.map((p) => (
            <Row key={p.id} href={`/einschaetzungen/spieler/${p.id}?team=${encodeURIComponent(teamId)}`} sub={p.last ? t("zuletzt", { datum: numericDay(p.last.heldOn), anzahl: p.count }) : undefined}
              value={p.last ? <StatusPill tone={p.last.shared ? "success" : "neutral"}>{p.last.shared ? t("freigegeben") : t("nurTrainerstab")}</StatusPill> : undefined}>
              {p.name}
            </Row>
          ))}
        </GroupedList>
      )}
      {mayCriteria && <Criteria />}
    </Shell>
  );
}
