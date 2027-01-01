"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import type { OfficeProviderId } from "@openhockey/shared";
import { api } from "./api";
import { appLocale } from "./locale";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Actions, Button, Notice, Section, Surface, useConfirm } from "./ui";
import s from "../app/verwaltung.module.css";

interface Calendar { account: string; connectedAt: string; lastSyncAt: string | null; error: "reauth" | "unavailable" | "gone" | null; written: number; pending: number }
interface Provider { id: OfficeProviderId; name: string; calendar: Calendar | null }
interface Info { providers: Provider[] }

const GUIDE = "https://github.com/reingeklickt/OpenHockey/blob/main/docs/Vereinskonto.md#5-vereinskalender";

/** M26 Teil B: eigener Kalender beim Anbieter des Vereins, den OpenHockey aktuell hält (nur Admins). */
export function OfficeCalendar() {
  const t = useTranslations("vereinskonto.kalender");
  const [info, setInfo] = useState<Info | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Info>("/club/office/calendar").then(setInfo).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!info) return null;
  return (
    <Section title={t("titel")}>
      <p className={s.lead}>{t("text")} <a href={GUIDE} target="_blank" rel="noreferrer">{t("anleitung")}</a></p>
      <p className={s.hint}>{t("inhalt")}</p>
      {info.providers.length === 0 && <div className={s.gapTop}><Notice tone="info">{t("ohneZugang")} <Link href="/verwaltung/module/office">{t("zumZugang")}</Link></Notice></div>}
      {info.providers.map((p) => <ProviderCalendar key={p.id} provider={p} onChange={setInfo} />)}
    </Section>
  );
}

function ProviderCalendar({ provider: p, onChange }: { provider: Provider; onChange: (i: Info) => void }) {
  const t = useTranslations("vereinskonto.kalender");
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const c = p.calendar;
  const path = `/club/office/${p.id}/calendar`;
  const time = (d: string) => new Date(d).toLocaleString(appLocale(), { dateStyle: "short", timeStyle: "short" });

  async function connect() {
    setBusy(true); setMsg(null);
    try { window.location.assign((await api<{ url: string }>(`${path}/connect`, { method: "POST" })).url); }
    catch (e) { setMsg({ tone: "error", text: (e as Error).message }); setBusy(false); }
  }
  async function run(call: () => Promise<Info>, done: string | null) {
    setBusy(true); setMsg(null);
    try { onChange(await call()); if (done) setMsg({ tone: "success", text: done }); } catch (e) { setMsg({ tone: "error", text: (e as Error).message }); }
    setBusy(false);
  }
  async function disconnect(keepEvents: boolean) {
    const ok = await confirm({ title: t("trennenTitel", { anbieter: p.name }), message: t(keepEvents ? "trennenBehalten" : "trennenLoeschen"), confirm: t(keepEvents ? "trennen" : "loeschen"), danger: true });
    if (ok) await run(() => api<Info>(path, { method: "DELETE", body: { keepEvents } }), t("getrennt"));
  }
  return (
    <div className={s.gapTop}>
      <Surface role="group" aria-label={p.name} className={s.form}>
        <p className={s.label}>{p.name}</p>
        {!c ? <p className={s.hint}>{t("nichtVerbunden")}</p> : (
          <>
            <p className={s.hint}>{t("verbunden", { konto: c.account || t("ohneAdresse"), datum: new Date(c.connectedAt).toLocaleDateString(appLocale()) })}</p>
            {c.error !== "gone" && <p className={s.hint}>{c.lastSyncAt ? t("stand", { zeit: time(c.lastSyncAt), n: c.written }) : t("nochNie")}{c.pending > 0 && c.error !== "reauth" && ` ${t("offen", { n: c.pending })}`}</p>}
            {c.error && <div className={s.gapTop}><Notice tone="warning">{t(`stoerung.${c.error}`, { anbieter: p.name })}</Notice></div>}
          </>
        )}
        <div className={s.gapTop}><Actions>
          {(!c || (c.error && c.error !== "unavailable")) && <Button variant="primary" isDisabled={busy} onPress={connect}>{t(c ? "neuVerbinden" : "verbinden")}</Button>}
          {c && <Button isDisabled={busy} onPress={() => run(() => api<Info>(`${path}/sync`, { method: "POST" }), null)}>{t("jetzt")}</Button>}
          {c && <Button variant="plain" isDisabled={busy} onPress={() => disconnect(true)}>{t("trennen")}</Button>}
          {c && <Button variant="danger" isDisabled={busy} onPress={() => disconnect(false)}>{t("loeschen")}</Button>}
        </Actions></div>
      </Surface>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </div>
  );
}
