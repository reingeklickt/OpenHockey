"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { cloudOfPurpose, CONSENT_TEXT_VERSIONS, type ConsentPurpose } from "@openhockey/shared";
import { api } from "./api";
import { Notice, Section, Surface, Toggle, useConfirm, WhoSees } from "./ui";
import { LoadHistory, WellnessHistory } from "./WellnessHistory";
import { FitnessCloud } from "./FitnessCloud";
import { FitnessImport } from "./FitnessImport";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./settings.module.css";

type State = "ok" | "minors_off" | "needs_own" | "needs_parent" | "needs_account" | "too_young";
interface Entry { state: State; mine: boolean; canGrant: boolean }
interface Info { purposes: string[]; minorsAllowed: boolean; players: ({ playerId: string; firstName: string; self: boolean; revokeOnly?: boolean } & Record<string, Entry | unknown>)[] }

/**
 * v0.9.0 Teile E und G, M21 Teil B: Einwilligung in Wellness-, Belastungs- und Vitalwerte (Gesundheitsdaten) für mich und meine Kinder. Zustimmen ist freiwillig und
 * jederzeit widerrufbar; der Widerruf löscht die Werte sofort. Ob die Einwilligung gilt, entscheidet der Server.
 */
/** Schlüssel in den Sprachdateien: `fitness:csv` → `fitness_csv` (der Punkt trennt dort Ebenen, der Doppelpunkt stört). */
const key = (purpose: string) => purpose.replace(":", "_") as "wellness";

/** Nur zu Wellness und Belastung kommen Fragen; Dateien, Anbieter und Vitalwerte trägt jemand selbst ein oder sie kommen von allein. */
const asked = (purpose: string) => purpose === "wellness" || purpose === "load";

export function WellnessConsent() {
  const t = useTranslations("wellness");
  const te = useTranslations("einwilligung");
  const confirm = useConfirm();
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const loading = useSectionLoad();
  const load = () => api<Info>("/me/wellness-consents").then(setInfo).catch((e) => { setInfo(null); loading.fail(e); }).finally(() => setLoaded(true));
  useEffect(() => { load(); }, []);
  if (loading.error) return <SectionLoadError title={te("titel")} load={loading} retry={load} />;
  if (!loaded) return null;
  if (!info?.purposes.length || !info.players.length) return <>{msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}<Notice>{t("nichtsZuTun")}</Notice></>;

  async function change(purpose: string, playerId: string, name: string, on: boolean, only = false) {
    setMsg(null);
    if (!on && !(await confirm({ title: t("widerrufenTitel", { name }), message: only ? te("widerrufenText") : t(`zweck.${key(purpose)}.widerrufenText`), confirm: only ? te("widerrufenKnopf") : t("widerrufen"), danger: true }))) return;
    try {
      const r = await api<{ deleted?: number }>(`/me/wellness-consents/${playerId}/${encodeURIComponent(purpose)}`, on ? { method: "PUT", body: { textVersion: CONSENT_TEXT_VERSIONS[purpose as ConsentPurpose] } } : { method: "DELETE" });
      setMsg({ ok: true, text: on ? t("gespeichert") : only ? te("widerrufen") : t("widerrufenFertig", { count: r.deleted ?? 0 }) });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("fehler") }); }
    await load();
    setVersion((v) => v + 1);
  }

  const ok = (purpose: string) => info!.players.filter((p) => !p.revokeOnly && (p[purpose] as Entry | undefined)?.state === "ok");
  return (
    <>
      {info.purposes.filter((purpose) => info.players.some((p) => p[purpose])).map((purpose) => (
        <Section key={purpose} title={t(`zweck.${key(purpose)}.titel`)}>
          <Surface><p className={s.text}>{t(`zweck.${key(purpose)}.text`)}</p></Surface>
          <div className={`${s.list} ${s.gapTop}`}>
            {info.players.filter((p) => p[purpose]).map((p) => {
              const e = p[purpose] as Entry;
              const name = p.self ? t("ich") : p.firstName;
              return <Toggle key={p.playerId} label={t("einwilligenFuer", { name })} hint={p.revokeOnly ? te("nurWiderruf") : t(`stand.${e.state === "ok" && !asked(purpose) ? "okOhneFragen" : e.state}`)} checked={e.mine} disabled={!e.mine && !e.canGrant} onChange={(v) => change(purpose, p.playerId, name, v, p.revokeOnly)} />;
            })}
          </div>
          <WhoSees>{t(`zweck.${key(purpose)}.werSieht`)}</WhoSees>
        </Section>
      ))}
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      {info.purposes.includes("wellness") && ok("wellness").map((p) => <WellnessHistory key={p.playerId} playerId={p.playerId} name={p.self ? undefined : p.firstName} />)}
      {info.purposes.includes("load") && ok("load").map((p) => <LoadHistory key={p.playerId} playerId={p.playerId} name={p.self ? undefined : p.firstName} />)}
      {info.purposes.includes("fitness:csv") && ok("fitness:csv").map((p) => <FitnessImport key={`${p.playerId}-${version}`} playerId={p.playerId} name={p.self ? undefined : p.firstName} />)}
      {info.purposes.filter(cloudOfPurpose).flatMap((purpose) => ok(purpose).map((p) => <FitnessCloud key={`${purpose}-${p.playerId}-${version}`} cloud={cloudOfPurpose(purpose)!} playerId={p.playerId} name={p.self ? undefined : p.firstName} />))}
    </>
  );
}
