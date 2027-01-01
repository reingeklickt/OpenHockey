"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { CalendarSync, Copy } from "lucide-react";
import { api, fmt, type Me } from "./api";
import { PasswordOnly } from "./OfficeLink";
import { Actions, Button, Notice, Section, Surface, WhoSees } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import ui from "./ui/ui.module.css";
import s from "./settings.module.css";

interface FeedInfo { enabled: boolean; canEditClub: boolean; exists: boolean; createdAt: string | null; lastFetchedAt: string | null }

/**
 * Kalender-Abo (M6): geheimer Link für Google, Apple oder Outlook. Der Link wird nur direkt nach dem Erzeugen gezeigt
 * (der Server kennt nur einen Hash). Wer ihn verliert, erzeugt einen neuen; der alte gilt dann nicht mehr.
 */
export function CalendarFeed({ me, tz }: { me: Me; tz: string }) {
  const t = useTranslations("kalenderAbo");
  const [info, setInfo] = useState<FeedInfo | null>(null);
  const [link, setLink] = useState<{ url: string; webcalUrl: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loading = useSectionLoad();
  const load = () => api<FeedInfo>("/me/calendar-feed").then(setInfo).catch(loading.fail);
  useEffect(() => { load(); }, []);
  if (loading.error) return <SectionLoadError title={t("kalenderAbo")} load={loading} retry={load} />;
  if (!info) return null;

  const run = async (fn: () => Promise<void>) => { setMsg(null); try { await fn(); await load(); } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("dasHatNichtGeklappt") }); } };
  const create = () => run(async () => { setLink(await api("/me/calendar-feed", { method: "POST" })); });
  const revoke = () => run(async () => { await api("/me/calendar-feed", { method: "DELETE" }); setLink(null); setMsg({ ok: true, text: t("derLinkGiltNicht") }); });

  return (
    <Section title={t("kalenderAbo")}>
      <Surface>
        {!info.enabled ? (
          <>
            <p className={s.text}>{t("deinVereinHatDas")}{info.canEditClub && ` ${t("einschaltenUnterEinstellungen")}`}</p>
            {/* Auch bei abgeschaltetem Abo muss man einen alten Link beenden können. */}
            {info.exists && <Button onPress={revoke}>{t("aboBeenden")}</Button>}
          </>
        ) : (
          <>
            <p className={s.text}>{t("dieTermineDeinerTeams")}</p>
            <PasswordOnly me={me} />
            {link && (
              <div className={s.part}>
                <div className={ui.field}>
                  <label htmlFor="abo-link" className={ui.fieldLabel}>{t("aboLink")}</label>
                  <input id="abo-link" readOnly value={link.url} aria-describedby="abo-link-hint" onFocus={(e) => e.currentTarget.select()} />
                  <span id="abo-link-hint" className={ui.fieldHint}>{t("wirdNurJetztAngezeigt")}</span>
                </div>
                <Actions>
                  <Button onPress={() => { navigator.clipboard?.writeText(link.url).then(() => setMsg({ ok: true, text: t("linkKopiert") }), () => setMsg({ ok: false, text: t("bitteDenLinkMarkieren") })); }}><Copy size={18} aria-hidden />{t("linkKopieren")}</Button>
                  <a className={s.linkButton} href={link.webcalUrl}>{t("inKalenderAppOeffnen")}</a>
                </Actions>
              </div>
            )}
            {info.exists && !link && (
              <p className={s.text}>{t("aboEingerichtetAmUhr", { v1: fmt(info.createdAt!, tz) })}{" "}{info.lastFetchedAt ? t("zuletztAbgerufenUhr", { v1: fmt(info.lastFetchedAt, tz) }) : t("nochNichtAbgerufen")}
              </p>
            )}
            <Actions>
              {!me.office && <Button variant={info.exists ? "secondary" : "primary"} onPress={create}><CalendarSync size={18} aria-hidden />{info.exists ? t("neuenLinkErzeugenAlter") : t("linkErzeugen")}</Button>}
              {info.exists && <Button variant="danger" onPress={revoke}>{t("aboBeenden")}</Button>}
            </Actions>
          </>
        )}
      </Surface>
      {info.enabled && <WhoSees>{t("werDenLinkHat")}</WhoSees>}
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
