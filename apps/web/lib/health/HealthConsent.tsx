"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { CONSENT_TEXT_VERSIONS, HEALTH_PURPOSE } from "@openhockey/shared";
import { api } from "../api";
import { Notice, Section, Surface, Toggle, useConfirm, WhoSees } from "../ui";
import { HealthDetail } from "./HealthDetail";
import { SectionLoadError, useSectionLoad } from "../section-load";
import s from "../settings.module.css";

type State = "ok" | "needs_own" | "needs_parent" | "needs_account" | "minors_off";
interface Info { players: { playerId: string; firstName: string; self: boolean; state?: State; mine: boolean; canGrant: boolean; revokeOnly?: boolean }[] }

/**
 * v0.9.0 Teil J: Einwilligung „Gesundheit“ für mich und meine Kinder, dazu je Spieler die eigenen Einträge, die Spielfähigkeit und
 * das Protokoll, wer wann gelesen hat. Der Widerruf löscht Einträge und Behandlungen sofort.
 */
export function HealthConsent() {
  const t = useTranslations("gesundheit");
  const te = useTranslations("einwilligung");
  const confirm = useConfirm();
  const [info, setInfo] = useState<Info | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const loading = useSectionLoad();
  const load = () => api<Info>("/me/health").then(setInfo).catch((e) => { setInfo({ players: [] }); loading.fail(e); });
  useEffect(() => { load(); }, []);
  if (loading.error) return <SectionLoadError title={t("einwilligungTitel")} load={loading} retry={load} />;
  if (!info) return null;
  if (!info.players.length) return <>{msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}<Notice>{t("nichtsZuTun")}</Notice></>;

  async function change(playerId: string, name: string, on: boolean, only = false) {
    setMsg(null);
    if (!on && !(await confirm({ title: t("widerrufenTitel", { name }), message: only ? te("widerrufenText") : t("widerrufenText"), confirm: only ? te("widerrufenKnopf") : t("widerrufen"), danger: true }))) return;
    try {
      const r = await api<{ deleted?: number }>(`/me/health-consents/${playerId}`, on ? { method: "PUT", body: { textVersion: CONSENT_TEXT_VERSIONS[HEALTH_PURPOSE] } } : { method: "DELETE" });
      setMsg({ ok: true, text: on ? t("gespeichert") : only ? te("widerrufen") : t("widerrufenFertig", { count: r.deleted ?? 0 }) });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("fehler") }); }
    await load();
    setVersion((v) => v + 1);
  }

  return (
    <>
      <Section title={t("einwilligungTitel")}>
        <Surface><p className={s.text}>{t("einwilligungText")}</p></Surface>
        <div className={`${s.list} ${s.gapTop}`}>
          {info.players.map((p) => {
            const name = p.self ? t("ich") : p.firstName;
            return <Toggle key={p.playerId} label={t("einwilligenFuer", { name })} hint={p.revokeOnly ? te("nurWiderruf") : t(`stand.${p.state!}`)} checked={p.mine} disabled={!p.mine && !p.canGrant} onChange={(v) => change(p.playerId, name, v, p.revokeOnly)} />;
          })}
        </div>
        <WhoSees>{t("werSiehtEintraege")}</WhoSees>
      </Section>
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      {info.players.filter((p) => !p.revokeOnly).map((p) => <HealthDetail key={`${p.playerId}-${version}`} playerId={p.playerId} heading={p.self ? t("eigene") : t("vonName", { name: p.firstName })} />)}
    </>
  );
}
