"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { isModuleId, MODULES } from "@openhockey/shared";
import { api } from "../../lib/api";
import { serverText } from "../../lib/locale";
import { SectionLoadError, useSectionLoad } from "../../lib/section-load";
import { GroupedList, LoadError, Loading, Row, StatusPill, WhoSees } from "../../lib/ui";
import { ConsentText, FormerReview } from "./einstellungen";
import type { AdminStatus } from "./status";

/** Seite „Datenschutz und Sicherheit“: Nach dem Speichern eines Formulars lädt nur der Stand neu, Eingaben im anderen Formular bleiben. */
export function PrivacyArea() {
  const [saves, setSaves] = useState(0);
  const onSaved = () => setSaves((n) => n + 1);
  return <><PrivacyStatus saves={saves} /><ConsentText onSaved={onSaved} /><FormerReview onSaved={onSaved} /></>;
}

/** Stand von Datenschutz und Sicherheit: was eingestellt ist. Bewusst kein Urteil über die Rechtslage. */
function PrivacyStatus({ saves }: { saves: number }) {
  const t = useTranslations("datenschutzStand");
  const [p, setP] = useState<AdminStatus["privacy"] | null>(null);
  const loading = useSectionLoad();
  // Nur die jüngste Anfrage zählt: Eine ältere Antwort kann nach einer neueren eintreffen.
  const latest = useRef(0);
  const load = () => {
    const mine = ++latest.current;
    return api<AdminStatus>("/admin/status").then((r) => { if (mine === latest.current) { setP(r.privacy); loading.clear(); } })
      .catch((e: unknown) => { if (mine === latest.current) loading.fail(e); });
  };
  useEffect(() => { void load(); }, [saves]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading.error && !p) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!p) return <Loading lines={4} />;
  const pill = (ok: boolean, yes: string, no: string) => <StatusPill tone={ok ? "success" : "warning"}>{ok ? yes : no}</StatusPill>;
  return (
    <>
    {loading.error && <LoadError onRetry={() => { loading.clear(); void load(); }}>{t("nichtAktualisiert")}</LoadError>}
    <GroupedList title={t("titel")} footer={<WhoSees>{t("hinweis")}</WhoSees>}>
      <Row href="/admin?role=admin" sub={t(p.twoFactorRequired ? "faktorPflicht" : "faktorFreiwillig")} value={pill(p.adminsWithoutTwoFactor === 0, t("alleAdmins"), t("adminsOhne", { ohne: p.adminsWithoutTwoFactor, alle: p.admins }))}>{t("faktor")}</Row>
      <Row href="/verwaltung/module" sub={p.sensitiveModules.length ? t("sensibelText") : t("sensibelKeine")}
        value={p.sensitiveModules.length ? <StatusPill tone="info">{p.sensitiveModules.map((m) => (isModuleId(m) ? serverText(MODULES[m].name) : m)).join(", ")}</StatusPill> : undefined}>{t("sensibel")}</Row>
      <Row sub={t("einwilligungText")} value={pill(p.consentText, t("hinterlegt"), t("fehlt"))}>{t("einwilligung")}</Row>
      <Row sub={t("ehemaligeText")} value={pill(p.formerReviewMonths !== null, t("monate", { n: p.formerReviewMonths ?? 0 }), t("keineFrist"))}>{t("ehemalige")}</Row>
      <Row href="/verwaltung/protokoll" sub={t("protokollText", { jahre: p.auditProofYears })} value={t("inDerRegelTage", { n: p.auditDays })}>{t("protokoll")}</Row>
    </GroupedList>
    </>
  );
}
