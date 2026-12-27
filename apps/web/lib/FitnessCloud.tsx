"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import type { FitnessCloudId } from "@openhockey/shared";
import { api } from "./api";
import { appLocale } from "./locale";
import { Actions, Button, Notice, Section, Surface } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./settings.module.css";

interface Cloud { name: string; connectedAt: string | null; lastSyncAt: string | null; error: "reauth" | "unavailable" | null }
interface Status { adapters: { id: string; state: string; values: number; cloud?: Cloud }[] }

/**
 * #171: Konto beim Fitness-Anbieter verbinden und Stand der Verbindung (Spieler selbst oder Eltern, mit gültiger Einwilligung).
 * Beendet wird die Verbindung über den Widerruf der Einwilligung, dafür gibt es hier nur den Hinweis.
 */
export function FitnessCloud({ cloud, playerId, name }: { cloud: FitnessCloudId; playerId: string; name?: string }) {
  const t = useTranslations("fitness.cloud");
  const [st, setSt] = useState<Status | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Status>(`/players/${playerId}/fitness`).then((r) => { setSt(r); return r; }).catch((e) => { setSt(null); fail(e); return null; }), [playerId, fail]);
  useEffect(() => { void load(); }, [load]);
  const entry = st?.adapters.find((a) => a.id === cloud);
  if (loading.error) return <SectionLoadError title={t("einstellungenTitel")} load={loading} retry={load} />;
  if (!entry?.cloud) return null;
  const c = entry.cloud;
  const day = (iso: string) => new Date(iso).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });
  const title = name ? t("titel", { anbieter: c.name, name }) : t("titelEigen", { anbieter: c.name });

  async function connect() {
    setBusy(true); setMsg(null);
    try { window.location.assign((await api<{ url: string }>(`/players/${playerId}/fitness/${cloud}/connect`, { method: "POST" })).url); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); setBusy(false); }
  }
  async function syncNow() {
    setBusy(true); setMsg(null);
    let result: typeof msg;
    try { result = { ok: true, text: t("fertig", { n: (await api<{ values: number }>(`/players/${playerId}/fitness/${cloud}/sync`, { method: "POST" })).values }) }; }
    catch (e) { result = { ok: false, text: (e as Error).message }; }
    const now = await load();
    // Erloschene Freigabe: Der Hinweis steht schon beim Stand der Verbindung, eine zweite Meldung wäre doppelt.
    if (now?.adapters.find((a) => a.id === cloud)?.cloud?.error !== "reauth") setMsg(result);
    setBusy(false);
  }
  const again = c.error === "reauth";
  return (
    <Section title={title}>
      <Surface>
        {!c.connectedAt ? <p className={s.text}>{t("nichtVerbunden")}</p> : (
          <>
            <p className={s.text}>{t("verbundenSeit", { datum: day(c.connectedAt) })}</p>
            <p className={s.text}>{c.lastSyncAt ? t("stand", { n: entry.values, anbieter: c.name, datum: day(c.lastSyncAt) }) : t("nochNichtAbgerufen")}</p>
            {c.error && <Notice tone="error">{t(c.error)}</Notice>}
            <p className={s.text}>{t("beenden")}</p>
          </>
        )}
        <Actions>
          {(!c.connectedAt || again) && <Button variant="primary" isDisabled={busy} onPress={connect}>{again ? t("neuVerbinden") : t("verbinden", { anbieter: c.name })}</Button>}
          {c.connectedAt && !again && <Button isDisabled={busy} onPress={syncNow}>{t("jetzt")}</Button>}
        </Actions>
        {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      </Surface>
    </Section>
  );
}
