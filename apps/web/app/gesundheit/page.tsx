"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { HeartPulse } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { getParam, setParams } from "../../lib/views";
import { EmptyState, GroupedList, Loading, Notice, Row, SelectField, Shell, WhoSees } from "../../lib/ui";
import { TeamOptions } from "../../lib/TeamOptions";
import { StatusBadge } from "../../lib/health/HealthDetail";
import type { FitnessStatus } from "@openhockey/shared";

interface TeamHealth {
  canRecord: boolean;
  players: { playerId: string; name: string; status: FitnessStatus | null; until: string | null; consent?: boolean; open?: { id: string; title: string; datesConflict: boolean }[] }[];
}

/**
 * v0.9.0 Teil J: Gesundheit im Team. Der Trainerstab sieht nur die Spielfähigkeit; wer `health:record` hat, sieht zusätzlich die
 * offenen Einträge (der Server protokolliert das) und öffnet einen Spieler zum Bearbeiten.
 */
export default function Gesundheit() {
  const t = useTranslations("gesundheit");
  const me = useMe();
  const teams = (me?.teams ?? []).filter((x) => x.canViewHealthStatus && !x.archived);
  const [teamId, setTeamId] = useState("");
  const [data, setData] = useState<TeamHealth | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { if (!teamId && teams[0]) setTeamId((teams.find((x) => x.id === getParam("team")) ?? teams[0]).id); }, [teams, teamId]);
  useEffect(() => {
    if (!teamId) return;
    setParams({ team: teamId });
    let stale = false;
    setData(null); setError("");
    api<TeamHealth>(`/teams/${teamId}/health`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [teamId]);

  return (
    <Shell title={t("titel")} area="leistung">
      {me && teams.length === 0 && <EmptyState icon={HeartPulse}>{t("keinTeam")}</EmptyState>}
      {teams.length > 1 && <SelectField label={t("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}><TeamOptions teams={teams} /></SelectField>}
      {error && <Notice tone="error">{error}</Notice>}
      {teamId && !data && !error && <Loading lines={4} />}
      {data && (
        // Vereinfachung 21.12. (N6): „nicht angegeben“ nur als Zahl im Titel, nicht in jeder Zeile.
        <GroupedList title={data.players.some((p) => !p.status) ? t("spielfaehigkeitOhneAngabe", { count: data.players.filter((p) => !p.status).length }) : t("spielfaehigkeitImTeam")} footer={<WhoSees>{data.canRecord ? t("werSiehtTeamDetails") : t("werSiehtTeamStatus")}</WhoSees>}>
          {data.players.map((p) => (
            <Row key={p.playerId} href={data.canRecord ? `/gesundheit/spieler/${p.playerId}` : undefined} value={p.status ? <StatusBadge status={p.status} until={p.until} /> : undefined}
              sub={data.canRecord ? (p.open?.length ? p.open.map((r) => r.datesConflict ? t("eintragPruefen", { titel: r.title }) : r.title).join(", ") : p.consent ? t("keineOffenen") : t("ohneEinwilligungKurz")) : undefined}>
              {p.name}
            </Row>
          ))}
        </GroupedList>
      )}
    </Shell>
  );
}
