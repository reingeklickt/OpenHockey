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

/** Auswahl „Für wen“ am Termin: leer = ganzes Team, dieser Wert = nur nominierte Spieler, sonst die ID einer Teilgruppe. */
export const NOMINATED = "nominated";
export const audienceOf = (ev: { subgroupId: string | null; nominatedOnly: boolean }) => (ev.nominatedOnly ? NOMINATED : ev.subgroupId ?? "");
/** Felder für die Anfrage. Beide gehören zusammen: ein Termin hat eine Teilgruppe oder lädt nur Nominierte ein. */
export const audienceBody = (v: string) => (v === NOMINATED ? { nominatedOnly: true, subgroupId: null } : { nominatedOnly: false, subgroupId: v || null });
