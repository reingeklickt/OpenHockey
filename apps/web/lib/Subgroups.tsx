"use client";
import { useEffect, useState } from "react";
import { api } from "./api";

/** M14: Teilgruppe im Team (z. B. Torhüter). Mitglieder nur für den Trainerstab und wer das Team über Rechte sieht. */
export interface Subgroup { id: string; name: string; sort: number; memberCount: number; members?: { playerId: string; firstName: string; lastName: string }[] }
export interface SubgroupList { canManage: boolean; subgroups: Subgroup[] }

/** Teilgruppen eines Teams laden; ohne Team oder bei Fehler eine leere Liste. */
export function useSubgroups(teamId: string | null | undefined) {
  const [list, setList] = useState<SubgroupList | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!teamId) { setList(null); return; }
    let stale = false;
    api<SubgroupList>(`/teams/${teamId}/subgroups`).then((l) => { if (!stale) setList(l); }).catch(() => { if (!stale) setList({ canManage: false, subgroups: [] }); });
    return () => { stale = true; };
  }, [teamId, n]);
  return { list, reload: () => setN((x) => x + 1) };
}
