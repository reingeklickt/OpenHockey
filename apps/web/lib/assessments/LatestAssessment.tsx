"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { SectionLoadError, useSectionLoad } from "../section-load";
import { GroupedList, Row } from "../ui";
import { numericDay } from "../views";
import type { PlayerAssessments } from "./types";

/** Zeile im Spielerprofil: letzte Einschätzung und der Weg zu allen. Ohne Recht oder ohne freigegebene fehlt sie. */
export function LatestAssessment({ playerId }: { playerId: string }) {
  const t = useTranslations("einschaetzungen");
  const [data, setData] = useState<PlayerAssessments | null>(null);
  const loading = useSectionLoad();
  const load = useCallback(() => api<PlayerAssessments>(`/players/${playerId}/assessments`).then(setData).catch((e) => { setData(null); loading.fail(e); }), [playerId]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!data || (!data.canManage && data.items.length === 0)) return null;
  const last = data.items[0];
  return (
    <GroupedList title={t("titel")}>
      <Row href={`/einschaetzungen/spieler/${playerId}`} sub={last ? t("zuletzt", { datum: numericDay(last.heldOn), anzahl: data.items.length }) : t("nochKeine")}>{data.canManage ? t("ansehenUndSchreiben") : t("ansehen")}</Row>
    </GroupedList>
  );
}
