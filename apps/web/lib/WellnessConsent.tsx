"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "./api";
import { Notice, Section, Surface, Toggle, useConfirm, WhoSees } from "./ui";
import { WellnessHistory } from "./WellnessHistory";
import s from "./settings.module.css";

type State = "ok" | "minors_off" | "needs_own" | "needs_parent" | "needs_account";
interface Entry { state: State; mine: boolean; canGrant: boolean }
interface Info { purposes: string[]; minorsAllowed: boolean; players: ({ playerId: string; firstName: string; self: boolean } & Record<string, Entry | unknown>)[] }

/**
 * v0.9.0 Teil E: Einwilligung in Wellness-Werte (Gesundheitsdaten) für mich und meine Kinder. Zustimmen ist freiwillig und
 * jederzeit widerrufbar; der Widerruf löscht die Werte sofort. Ob die Einwilligung gilt, entscheidet der Server.
 */
export function WellnessConsent() {
  const t = useTranslations("wellness");
  const confirm = useConfirm();
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<Info>("/me/wellness-consents").then(setInfo).catch(() => setInfo(null)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, []);
  if (!loaded) return null;
  if (!info?.purposes.includes("wellness") || !info.players.length) return <Notice>{t("nichtsZuTun")}</Notice>;

  async function change(playerId: string, name: string, on: boolean) {
    setMsg(null);
    if (!on && !(await confirm({ title: t("widerrufenTitel", { name }), message: t("widerrufenText"), confirm: t("widerrufen"), danger: true }))) return;
    try {
      const r = await api<{ deleted?: number }>(`/me/wellness-consents/${playerId}/wellness`, { method: on ? "PUT" : "DELETE" });
      setMsg({ ok: true, text: on ? t("gespeichert") : t("widerrufenFertig", { count: r.deleted ?? 0 }) });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("fehler") }); }
    await load();
  }

  return (
    <Section title={t("einwilligungTitel")}>
      <Surface><p className={s.text}>{t("einwilligungText")}</p></Surface>
      <div className={`${s.list} ${s.gapTop}`}>
        {info.players.map((p) => {
          const e = p.wellness as Entry;
          const name = p.self ? t("ich") : p.firstName;
          const hint = e.state === "ok" ? t("stand.ok") : t(`stand.${e.state}`);
          return <Toggle key={p.playerId} label={t("einwilligenFuer", { name })} hint={hint} checked={e.mine} disabled={!e.mine && !e.canGrant} onChange={(v) => change(p.playerId, name, v)} />;
        })}
      </div>
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      <WhoSees>{t("werSieht")}</WhoSees>
      {info.players.filter((p) => (p.wellness as Entry).state === "ok").map((p) => <WellnessHistory key={p.playerId} playerId={p.playerId} name={p.self ? t("ich") : p.firstName} />)}
    </Section>
  );
}
