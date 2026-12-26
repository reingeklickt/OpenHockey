"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { CONSENT_TEXT_VERSIONS, VIDEO_PURPOSE } from "@openhockey/shared";
import { api } from "../api";
import { Notice, Section, Surface, Toggle, useConfirm, WhoSees } from "../ui";
import { SectionLoadError, useSectionLoad } from "../section-load";
import s from "../settings.module.css";

type State = "ok" | "needs_own" | "needs_parent" | "needs_account" | "minors_off";
interface Info { players: { playerId: string; firstName: string; self: boolean; state?: State; mine: boolean; canGrant: boolean; revokeOnly?: boolean }[] }

/**
 * v0.9.0 Teil K–M: Einwilligung „Video“ für mich und meine Kinder. Ohne sie wird niemand in Videos markiert und nichts
 * persönlich geteilt; Teamvideos sieht der Trainerstab trotzdem (Spielanalyse). Widerruf löscht die Markierungen sofort.
 */
export function VideoConsent() {
  const t = useTranslations("video");
  const te = useTranslations("einwilligung");
  const confirm = useConfirm();
  const [info, setInfo] = useState<Info | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loading = useSectionLoad();
  const load = () => api<Info>("/me/video-consents").then(setInfo).catch((e) => { setInfo({ players: [] }); loading.fail(e); });
  useEffect(() => { load(); }, []);
  if (loading.error) return <SectionLoadError title={t("einwilligungTitel")} load={loading} retry={load} />;
  if (!info) return null;
  if (!info.players.length) return <>{msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}<Notice>{t("einwilligungNichts")}</Notice></>;

  async function change(playerId: string, name: string, on: boolean, only = false) {
    setMsg(null);
    if (!on && !(await confirm({ title: t("einwilligungWiderrufenTitel", { name }), message: only ? te("widerrufenText") : t("einwilligungWiderrufenText"), confirm: t("einwilligungWiderrufen"), danger: true }))) return;
    try {
      const r = await api<{ markers?: number }>(`/me/video-consents/${playerId}`, on ? { method: "PUT", body: { textVersion: CONSENT_TEXT_VERSIONS[VIDEO_PURPOSE] } } : { method: "DELETE" });
      setMsg({ ok: true, text: on ? t("gespeichert") : only ? te("widerrufen") : t("einwilligungWiderrufenFertig", { count: r.markers ?? 0 }) });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("fehler") }); }
    await load();
  }

  return (
    <Section title={t("einwilligungTitel")}>
      <Surface><p className={s.text}>{t("einwilligungText")}</p></Surface>
      <div className={`${s.list} ${s.gapTop}`}>
        {info.players.map((p) => {
          const name = p.self ? t("ich") : p.firstName;
          return <Toggle key={p.playerId} label={t("einwilligenFuer", { name })} hint={p.revokeOnly ? te("nurWiderruf") : t(`stand.${p.state!}`)} checked={p.mine} disabled={!p.mine && !p.canGrant} onChange={(v) => change(p.playerId, name, v, p.revokeOnly)} />;
        })}
      </div>
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      <WhoSees>{t("werSiehtEinwilligung")}</WhoSees>
    </Section>
  );
}
