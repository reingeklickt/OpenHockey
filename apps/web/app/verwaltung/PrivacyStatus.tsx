"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { isModuleId, MODULES } from "@openhockey/shared";
import { api } from "../../lib/api";
import { serverText } from "../../lib/locale";
import { SectionLoadError, useSectionLoad } from "../../lib/section-load";
import { GroupedList, Loading, Row, StatusPill, WhoSees } from "../../lib/ui";
import type { AdminStatus } from "./status";

/** Stand von Datenschutz und Sicherheit: was eingestellt ist. Bewusst kein Urteil über die Rechtslage. */
export function PrivacyStatus() {
  const t = useTranslations("datenschutzStand");
  const [p, setP] = useState<AdminStatus["privacy"] | null>(null);
  const loading = useSectionLoad();
  const load = () => api<AdminStatus>("/admin/status").then((r) => setP(r.privacy)).catch(loading.fail);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!p) return <Loading lines={4} />;
  const pill = (ok: boolean, yes: string, no: string) => <StatusPill tone={ok ? "success" : "warning"}>{ok ? yes : no}</StatusPill>;
  return (
    <GroupedList title={t("titel")} footer={<WhoSees>{t("hinweis")}</WhoSees>}>
      <Row href="/admin?role=admin" sub={t(p.twoFactorRequired ? "faktorPflicht" : "faktorFreiwillig")} value={pill(p.adminsWithoutTwoFactor === 0, t("alleAdmins"), t("adminsOhne", { ohne: p.adminsWithoutTwoFactor, alle: p.admins }))}>{t("faktor")}</Row>
      <Row href="/verwaltung/module" sub={p.sensitiveModules.length ? t("sensibelText") : t("sensibelKeine")}
        value={p.sensitiveModules.length ? <StatusPill tone="info">{p.sensitiveModules.map((m) => (isModuleId(m) ? serverText(MODULES[m].name) : m)).join(", ")}</StatusPill> : undefined}>{t("sensibel")}</Row>
      <Row sub={t("einwilligungText")} value={pill(p.consentText, t("hinterlegt"), t("fehlt"))}>{t("einwilligung")}</Row>
      <Row sub={t("ehemaligeText")} value={pill(p.formerReviewMonths !== null, t("monate", { n: p.formerReviewMonths ?? 0 }), t("keineFrist"))}>{t("ehemalige")}</Row>
      <Row href="/verwaltung/protokoll" sub={t("protokollText")} value={t("tage", { n: p.auditDays })}>{t("protokoll")}</Row>
    </GroupedList>
  );
}
