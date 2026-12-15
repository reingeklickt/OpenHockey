"use client";
import { useEffect, useState } from "react";
import { CalendarSync, Copy } from "lucide-react";
import { api, fmt } from "./api";
import { Actions, Button, Notice, Section, Surface, Toggle, WhoSees } from "./ui";
import ui from "./ui/ui.module.css";
import s from "./settings.module.css";

interface FeedInfo { enabled: boolean; canEditClub: boolean; exists: boolean; createdAt: string | null; lastFetchedAt: string | null }

/**
 * Kalender-Abo (M6): geheimer Link für Google, Apple oder Outlook. Der Link wird nur direkt nach dem Erzeugen gezeigt
 * (der Server kennt nur einen Hash). Wer ihn verliert, erzeugt einen neuen; der alte gilt dann nicht mehr.
 */
export function CalendarFeed({ tz }: { tz: string }) {
  const [info, setInfo] = useState<FeedInfo | null>(null);
  const [link, setLink] = useState<{ url: string; webcalUrl: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<FeedInfo>("/me/calendar-feed").then(setInfo).catch(() => setInfo(null));
  useEffect(() => { load(); }, []);
  if (!info) return null;

  const run = async (fn: () => Promise<void>) => { setMsg(null); try { await fn(); await load(); } catch (e: any) { setMsg({ ok: false, text: e?.message ?? "Das hat nicht geklappt." }); } };
  const create = () => run(async () => { setLink(await api("/me/calendar-feed", { method: "POST" })); });
  const revoke = () => run(async () => { await api("/me/calendar-feed", { method: "DELETE" }); setLink(null); setMsg({ ok: true, text: "Der Link gilt nicht mehr. Entferne das Abo auch in deiner Kalender-App." }); });

  return (
    <Section title="Kalender-Abo">
      <Surface>
        {!info.enabled ? (
          <>
            <p className={s.text}>Dein Verein hat das Kalender-Abo nicht freigegeben.{info.canEditClub && " Einschalten kannst du es unter Einstellungen."}</p>
            {/* Auch bei abgeschaltetem Abo muss man einen alten Link beenden können. */}
            {info.exists && <Button onPress={revoke}>Abo beenden</Button>}
          </>
        ) : (
          <>
            <p className={s.text}>
              Die Termine deiner Teams in Google, Apple oder Outlook. Änderungen kommen je nach Kalender-App mit bis zu einem Tag Verzögerung an.
            </p>
            {link && (
              <div className={s.part}>
                <div className={ui.field}>
                  <label htmlFor="abo-link" className={ui.fieldLabel}>Abo-Link</label>
                  <input id="abo-link" readOnly value={link.url} aria-describedby="abo-link-hint" onFocus={(e) => e.currentTarget.select()} />
                  <span id="abo-link-hint" className={ui.fieldHint}>Wird nur jetzt angezeigt. Google Kalender: „Weitere Kalender“ → „Per URL“ und den Link einfügen. iPhone: „In Kalender-App öffnen“ antippen.</span>
                </div>
                <Actions>
                  <Button onPress={() => { navigator.clipboard?.writeText(link.url).then(() => setMsg({ ok: true, text: "Link kopiert." }), () => setMsg({ ok: false, text: "Bitte den Link markieren und kopieren." })); }}><Copy size={18} aria-hidden />Link kopieren</Button>
                  <a className={s.linkButton} href={link.webcalUrl}>In Kalender-App öffnen</a>
                </Actions>
              </div>
            )}
            {info.exists && !link && (
              <p className={s.text}>
                Abo eingerichtet am {fmt(info.createdAt!, tz)} Uhr. {info.lastFetchedAt ? `Zuletzt abgerufen: ${fmt(info.lastFetchedAt, tz)} Uhr.` : "Noch nicht abgerufen."}
              </p>
            )}
            <Actions>
              <Button variant={info.exists ? "secondary" : "primary"} onPress={create}><CalendarSync size={18} aria-hidden />{info.exists ? "Neuen Link erzeugen (alter gilt nicht mehr)" : "Link erzeugen"}</Button>
              {info.exists && <Button variant="danger" onPress={revoke}>Abo beenden</Button>}
            </Actions>
          </>
        )}
      </Surface>
      {info.enabled && <WhoSees>Wer den Link hat, sieht Zeit, Ort und Hinweis der Termine (keine Namen von Kindern, keine Zusagen, Helfer oder Fahrer). Gib ihn nicht weiter.</WhoSees>}
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}

/** Vereinsschalter (nur Admin, M6 D1): Standard aus. Abschalten lässt bestehende Links bestehen, sie liefern dann nichts mehr. */
export function CalendarClubSetting() {
  const [info, setInfo] = useState<FeedInfo | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { api<FeedInfo>("/me/calendar-feed").then(setInfo).catch(() => {}); }, []);
  if (!info || !info.canEditClub) return null;
  const toggle = async (enabled: boolean) => {
    setMsg(null);
    try { await api("/club/modules/calendar_feed", { method: "PUT", body: { enabled } }); setInfo({ ...info, enabled }); setMsg({ ok: true, text: "Gespeichert." }); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? "Das hat nicht geklappt." }); }
  };
  return (
    <Section title="Kalender-Abo" label="Kalender-Abo im Verein">
      <div className={s.list}>
        <Toggle label="Mitglieder dürfen ihre Termine als Kalender-Abo abrufen" checked={info.enabled} onChange={toggle}
          hint="Erst nach eurer Datenschutzprüfung einschalten. Abschalten stoppt alle Abrufe sofort." />
      </div>
      <WhoSees>Jede Person bekommt einen eigenen geheimen Link. Im Kalender stehen Zeit, Ort und Hinweis der Termine, keine Namen von Kindern und keine Zusagen; den Hinweis schreiben die Trainer frei.</WhoSees>
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
