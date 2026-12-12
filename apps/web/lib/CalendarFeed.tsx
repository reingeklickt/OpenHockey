"use client";
import { useEffect, useState } from "react";
import { api, fmt } from "./api";
import { btn, card, field } from "./ui";

interface FeedInfo { enabled: boolean; canEditClub: boolean; exists: boolean; createdAt: string | null; lastFetchedAt: string | null }

/**
 * Kalender-Abo (M6): geheimer Link für Google, Apple oder Outlook. Der Link wird nur direkt nach dem Erzeugen gezeigt
 * (der Server kennt nur einen Hash). Wer ihn verliert, erzeugt einen neuen; der alte gilt dann nicht mehr.
 */
export function CalendarFeed({ tz }: { tz: string }) {
  const [info, setInfo] = useState<FeedInfo | null>(null);
  const [link, setLink] = useState<{ url: string; webcalUrl: string } | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => api<FeedInfo>("/me/calendar-feed").then(setInfo).catch(() => setInfo(null));
  useEffect(() => { load(); }, []);
  if (!info) return null;

  const run = async (fn: () => Promise<void>) => { setMsg(""); try { await fn(); await load(); } catch (e: any) { setMsg(e?.message ?? "Das hat nicht geklappt."); } };
  const create = () => run(async () => { setLink(await api("/me/calendar-feed", { method: "POST" })); });
  const revoke = () => run(async () => { await api("/me/calendar-feed", { method: "DELETE" }); setLink(null); setMsg("Der Link gilt nicht mehr. Entferne das Abo auch in deiner Kalender-App."); });

  return (
    <section style={{ ...card, marginTop: 24 }} aria-label="Kalender-Abo">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>Kalender-Abo</h2>
      {!info.enabled ? (
        <>
          <p style={{ margin: 0 }}>Dein Verein hat das Kalender-Abo nicht freigegeben.{info.canEditClub && " Einschalten kannst du es in der Verwaltung."}</p>
          {/* Auch bei abgeschaltetem Abo muss man einen alten Link beenden können. */}
          {info.exists && <button style={{ ...btn, marginTop: 8 }} onClick={revoke}>Abo beenden</button>}
        </>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            Die Termine deiner Teams in Google, Apple oder Outlook. Wer diesen Link hat, sieht Zeit, Ort und Hinweis der Termine
            (keine Namen von Kindern, keine Zusagen, Helfer oder Fahrer). Gib ihn nicht weiter. Änderungen kommen je nach
            Kalender-App mit bis zu einem Tag Verzögerung an.
          </p>
          {link && (
            <div style={{ display: "grid", gap: 8, marginBottom: 8 }}>
              <strong>Dein Link (wird nur jetzt angezeigt):</strong>
              <input style={field} readOnly value={link.url} aria-label="Abo-Link" onFocus={(e) => e.currentTarget.select()} />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button style={btn} onClick={() => navigator.clipboard?.writeText(link.url).then(() => setMsg("Link kopiert."), () => setMsg("Bitte den Link markieren und kopieren."))}>Link kopieren</button>
                <a style={{ ...btn, textDecoration: "none", color: "inherit", display: "inline-flex", alignItems: "center" }} href={link.webcalUrl}>In Kalender-App öffnen</a>
              </div>
              <small>Google Kalender: „Weitere Kalender“ → „Per URL“ und den Link einfügen. iPhone: „In Kalender-App öffnen“ antippen.</small>
            </div>
          )}
          {info.exists && !link && (
            <p style={{ marginTop: 0 }}>
              Abo eingerichtet am {fmt(info.createdAt!, tz)} Uhr. {info.lastFetchedAt ? `Zuletzt abgerufen: ${fmt(info.lastFetchedAt, tz)} Uhr.` : "Noch nicht abgerufen."}
            </p>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button style={btn} onClick={create}>{info.exists ? "Neuen Link erzeugen (alter gilt nicht mehr)" : "Link erzeugen"}</button>
            {info.exists && <button style={btn} onClick={revoke}>Abo beenden</button>}
          </div>
        </>
      )}
      {msg && <p role="status" style={{ marginBottom: 0 }}>{msg}</p>}
    </section>
  );
}

/** Vereinsschalter (nur Admin, M6 D1): Standard aus. Abschalten lässt bestehende Links bestehen, sie liefern dann nichts mehr. */
export function CalendarClubSetting() {
  const [info, setInfo] = useState<FeedInfo | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { api<FeedInfo>("/me/calendar-feed").then(setInfo).catch(() => {}); }, []);
  if (!info || !info.canEditClub) return null;
  const toggle = async (enabled: boolean) => {
    setMsg("");
    try { await api("/club/calendar-feeds", { method: "PUT", body: { enabled } }); setInfo({ ...info, enabled }); setMsg("Gespeichert."); }
    catch (e: any) { setMsg(e?.message ?? "Das hat nicht geklappt."); }
  };
  return (
    <section style={{ ...card, marginTop: 24 }} aria-label="Kalender-Abo im Verein">
      <h2 style={{ margin: 0 }}>Kalender-Abo</h2>
      <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <input style={{ width: 24, height: 24 }} type="checkbox" checked={info.enabled} onChange={(e) => toggle(e.target.checked)} />
        Mitglieder dürfen ihre Termine als Kalender-Abo abrufen
      </label>
      <small>Jede Person bekommt einen eigenen geheimen Link. Im Kalender stehen Zeit, Ort und Hinweis der Termine, keine Namen von Kindern und keine Zusagen; den Hinweis schreiben die Trainer frei. Erst nach eurer Datenschutzprüfung einschalten. Abschalten stoppt alle Abrufe sofort.</small>
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
