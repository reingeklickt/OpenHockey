"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { Button, Field, GroupedList, Loading, Notice, Section, Shell, Surface, Toggle, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { bytesToGb, VIDEO_MAX_RETENTION_MONTHS } from "@openhockey/shared";
import type { VideoButton } from "../../../lib/video/VideoTools";
import s from "../../../lib/video/video.module.css";

interface Settings { quotaGb: number; retentionMonths: number; usedBytes: number; analysis: boolean; analysisAvailable: boolean; canEdit: boolean; canButtons: boolean; buttons: VideoButton[] }

/** v0.9.0 Teil K/L: Speicher und Löschfrist (Admin) und die Knopfleiste des Vereins (wer Videos verwaltet). */
export default function VideoSettings() {
  const t = useTranslations("video");
  const te = useTranslations("video.erkennung");
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [quota, setQuota] = useState("");
  const [months, setMonths] = useState("");
  const [nb, setNb] = useState({ label: "", color: "#0b5cad", leadS: "5", lagS: "5" });
  const load = useCallback(() => api<Settings>("/video-settings").then((d) => { setData(d); setQuota(String(d.quotaGb)); setMonths(String(d.retentionMonths)); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (error) return <Shell title={t("einstellungenTitel")}><Notice tone="error">{error}</Notice></Shell>;
  if (!data) return <Shell title={t("einstellungenTitel")}><Loading lines={4} /></Shell>;

  async function run(fn: () => Promise<unknown>) {
    try { await fn(); toast.show(t("gespeichert")); load(); } catch (e: any) { toast.show(e?.message ?? t("fehler")); }
  }
  /** Vor- und Nachlauf beim Verlassen des Felds: nur eine echte Änderung speichern; leer oder unlesbar stellt den alten Wert wieder her (QA 24.12.). */
  function saveSeconds(b: VideoButton, key: "leadMs" | "lagMs", input: { value: string }) {
    const value = Math.round(Number(input.value) * 1000);
    if (!input.value.trim() || !Number.isFinite(value)) input.value = String(b[key] / 1000);
    else if (value !== b[key]) void patch(b, { [key]: value });
  }
  /** #55: gilt mit den gespeicherten Werten für Speicher und Frist, nicht mit halb getippten. */
  async function allowAnalysis(on: boolean) {
    if (!data || (!on && !(await confirm({ title: te("ausTitel"), message: te("ausText"), confirm: te("ausKnopf"), danger: true })))) return;
    await run(() => api("/video-settings", { method: "PUT", body: { quotaGb: data.quotaGb, retentionMonths: data.retentionMonths, analysis: on } }));
  }
  const patch = (b: VideoButton, body: object) => run(() => api(`/video-buttons/${b.id}`, { method: "PATCH", body }));

  return (
    <Shell title={t("einstellungenTitel")} back={{ href: "/video", label: t("titel") }}>
      <Section title={t("speicherTitel")}>
        <Surface>
          <p className={s.quota}>{t("speicher", { used: bytesToGb(data.usedBytes), quota: data.quotaGb })}</p>
          <div className={s.row2}>
            <Field label={t("kontingentFeld")} type="number" min={1} max={10000} value={quota} disabled={!data.canEdit} onChange={(e) => setQuota(e.target.value)} />
            <Field label={t("fristFeld")} hint={t("fristHinweis")} type="number" min={1} max={VIDEO_MAX_RETENTION_MONTHS} value={months} disabled={!data.canEdit} onChange={(e) => setMonths(e.target.value)} />
          </div>
          {data.canEdit && <div className={s.controls}><Button variant="primary" onPress={() => run(() => api("/video-settings", { method: "PUT", body: { quotaGb: Number(quota), retentionMonths: Number(months) } }))}>{t("speichern")}</Button></div>}
          <WhoSees>{t("werAendertSpeicher")}</WhoSees>
        </Surface>
      </Section>
      {data.analysisAvailable && data.canEdit && (
        <Section title={te("titel")}>
          <Surface>
            <Toggle label={te("erlauben")} hint={te("erlaubenHinweis")} checked={data.analysis} onChange={(on) => void allowAnalysis(on)} />
            <WhoSees>{te("werSieht")}</WhoSees>
          </Surface>
        </Section>
      )}
      {data.canButtons && (
        <>
          <GroupedList title={t("knopfleiste")}>
            {data.buttons.map((b) => (
              <li key={b.id}>
                <Surface>
                  <div className={s.inline}>
                    <Field label={t("beschriftung")} defaultValue={b.label} maxLength={40} onBlur={(e) => { if (e.target.value.trim() && e.target.value !== b.label) void patch(b, { label: e.target.value.trim() }); }} />
                    <div className={s.field}>
                      <label className={s.label} htmlFor={`col-${b.id}`}>{t("farbe")}</label>
                      <input id={`col-${b.id}`} type="color" className={s.swatch} defaultValue={b.color} onBlur={(e) => { if (e.target.value !== b.color) void patch(b, { color: e.target.value }); }} />
                    </div>
                    <Field label={t("vorlauf")} type="number" min={0} max={60} defaultValue={String(b.leadMs / 1000)} onBlur={(e) => saveSeconds(b, "leadMs", e.target)} />
                    <Field label={t("nachlauf")} type="number" min={0} max={60} defaultValue={String(b.lagMs / 1000)} onBlur={(e) => saveSeconds(b, "lagMs", e.target)} />
                  </div>
                  <Toggle label={t("knopfAktiv")} checked={!b.archived} onChange={(on) => void patch(b, { archived: !on })} />
                </Surface>
              </li>
            ))}
          </GroupedList>
          <Section title={t("neuerKnopf")}>
            <Surface>
              <div className={s.inline}>
                <Field label={t("beschriftung")} value={nb.label} maxLength={40} onChange={(e) => setNb({ ...nb, label: e.target.value })} />
                <div className={s.field}>
                  <label className={s.label} htmlFor="col-new">{t("farbe")}</label>
                  <input id="col-new" type="color" className={s.swatch} value={nb.color} onChange={(e) => setNb({ ...nb, color: e.target.value })} />
                </div>
                <Field label={t("vorlauf")} type="number" min={0} max={60} value={nb.leadS} onChange={(e) => setNb({ ...nb, leadS: e.target.value })} />
                <Field label={t("nachlauf")} type="number" min={0} max={60} value={nb.lagS} onChange={(e) => setNb({ ...nb, lagS: e.target.value })} />
              </div>
              <div className={s.controls}>
                <Button variant="primary" isDisabled={!nb.label.trim() || !nb.leadS.trim() || !nb.lagS.trim()} onPress={() => run(async () => {
                  await api("/video-buttons", { method: "POST", body: { label: nb.label.trim(), color: nb.color, leadMs: Math.round(Number(nb.leadS) * 1000), lagMs: Math.round(Number(nb.lagS) * 1000) } });
                  setNb({ ...nb, label: "" });
                })}>{t("knopfAnlegen")}</Button>
              </div>
            </Surface>
          </Section>
        </>
      )}
    </Shell>
  );
}
