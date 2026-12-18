"use client";
import { useEffect, useState } from "react";
import { api } from "./api";
import { Notice, Section, Surface, Toggle } from "./ui";
import s from "./settings.module.css";

interface Info {
  player: { firstName: string; limit: number; limitDate: string; overLimit: boolean } | null;
  parents: { linkId: string; name: string; optIn: boolean }[];
}
const deDate = (d: string) => d.split("-").reverse().join(".");

/**
 * M7: Eltern-Zugriff aus Sicht des Spielers. Ab der Altersgrenze sehen und antworten Eltern nur mit Zustimmung.
 * Schon vorher zustimmen geht, dann ändert sich am Geburtstag nichts. Nur für Konten mit eigenem Spieler.
 */
export function ParentAccess() {
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<Info>("/me/parent-access").then(setInfo).catch(() => setInfo(null)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, []);
  // QA 18.12. ISSUE-002: /konto/eltern direkt aufgerufen (Link, Lesezeichen) ohne eigenen Spieler war eine leere Seite.
  if (!info?.player) return loaded ? <Notice>Den Eltern-Zugriff gibt es nur für Spieler mit eigenem Konto.</Notice> : null;
  const p = info.player;

  async function toggle(linkId: string, optIn: boolean) {
    setMsg(null);
    // Sofort anzeigen, bei einem Fehler wieder den Stand des Servers laden.
    setInfo((cur) => cur && { ...cur, parents: cur.parents.map((x) => (x.linkId === linkId ? { ...x, optIn } : x)) });
    try { await api(`/me/parent-access/${linkId}`, { method: "PATCH", body: { optIn } }); setMsg({ ok: true, text: "Gespeichert." }); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? "Das hat nicht geklappt." }); await load(); }
  }

  return (
    <Section title="Eltern-Zugriff">
      <Surface>
        <p className={s.text}>
          {p.overLimit
            ? `Du bist ${p.limit} oder älter. Deine Eltern sehen deine Termine und sagen für dich zu, nur wenn du es hier erlaubst.`
            : `Bis zum ${deDate(p.limitDate)} können deine Eltern für dich zusagen. Ab dann entscheidest du hier. Wenn du schon jetzt zustimmst, ändert sich an deinem Geburtstag nichts.`}
        </p>
        {info.parents.length === 0 && <p className={s.text}>Mit deinem Konto ist kein Elternteil verknüpft.</p>}
      </Surface>
      {info.parents.length > 0 && (
        <div className={`${s.list} ${s.gapTop}`}>
          {info.parents.map((x) => <Toggle key={x.linkId} label={`${x.name} darf meine Termine sehen und für mich antworten`} checked={x.optIn} onChange={(v) => toggle(x.linkId, v)} />)}
        </div>
      )}
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
