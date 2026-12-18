"use client";
import { useEffect, useState } from "react";
import { formatStat } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { GroupedList, Row, WhoSees } from "../../../lib/ui";

interface Metric { key: string; name: string; short: string; valueType: string }
interface TeamStats { teamId: string; teamName: string; season: string; goalie: boolean; values: Record<string, number | null> }

const SKATER = ["gp", "goals", "assists", "points", "plus_minus", "pim"];
const GOALIE = ["g_gp", "g_sv_pct", "g_gaa", "g_so"];

/** M15 Teil C: Spielwerte im Spielerprofil, je Team und Saison (gerechnet aus den beendeten Spielen, Rechte prüft der Server). */
export function PlayerStats({ playerId }: { playerId: string }) {
  const [data, setData] = useState<{ metrics?: Metric[]; teams: TeamStats[] } | null>(null);
  useEffect(() => {
    let stale = false;
    api<{ metrics?: Metric[]; teams: TeamStats[] }>(`/players/${playerId}/stats`).then((d) => { if (!stale) setData(d); }).catch(() => { if (!stale) setData(null); });
    return () => { stale = true; };
  }, [playerId]);
  if (!data || data.teams.length === 0 || !data.metrics) return null;
  const byKey = new Map(data.metrics.map((m) => [m.key, m]));
  const value = (key: string, v: number | null | undefined) => {
    const m = byKey.get(key);
    if (!m) return "–";
    if (key === "plus_minus" && v) return v > 0 ? `+${v}` : `−${-v}`;
    return formatStat(v, m.valueType);
  };
  return (
    <GroupedList title="Spielwerte" footer={<WhoSees>Aus den beendeten Spielen. Mehr unter <a href="/statistik">Statistik</a>.</WhoSees>}>
      {data.teams.map((t) => (
        <Row key={t.teamId} sub={(t.goalie ? GOALIE : SKATER).filter((k) => byKey.has(k)).map((k) => `${byKey.get(k)!.short} ${value(k, t.values[k])}`).join(" · ")}>
          {t.teamName} <span>({t.season})</span>
        </Row>
      ))}
    </GroupedList>
  );
}
