"use client";
import { useEffect, useState } from "react";
import { api } from "./api";
import { card } from "./ui";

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
  const [msg, setMsg] = useState("");
  const load = () => api<Info>("/me/parent-access").then(setInfo).catch(() => setInfo(null));
  useEffect(() => { load(); }, []);
  if (!info?.player) return null;
  const p = info.player;

  async function toggle(linkId: string, optIn: boolean) {
    setMsg("");
    // Sofort anzeigen, bei einem Fehler wieder den Stand des Servers laden.
    setInfo((cur) => cur && { ...cur, parents: cur.parents.map((x) => (x.linkId === linkId ? { ...x, optIn } : x)) });
    try { await api(`/me/parent-access/${linkId}`, { method: "PATCH", body: { optIn } }); setMsg("Gespeichert."); }
    catch (e: any) { setMsg(e?.message ?? "Das hat nicht geklappt."); await load(); }
  }

  return (
    <section style={{ ...card, marginTop: 24 }} aria-label="Eltern-Zugriff">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>Eltern-Zugriff</h2>
      <p style={{ marginTop: 0 }}>
        {p.overLimit
          ? `Du bist ${p.limit} oder älter. Deine Eltern sehen deine Termine und sagen für dich zu, nur wenn du es hier erlaubst.`
          : `Bis zum ${deDate(p.limitDate)} können deine Eltern für dich zusagen. Ab dann entscheidest du hier. Wenn du schon jetzt zustimmst, ändert sich an deinem Geburtstag nichts.`}
      </p>
      {info.parents.length === 0 ? <p style={{ margin: 0 }}>Mit deinem Konto ist kein Elternteil verknüpft.</p> : info.parents.map((x) => (
        <label key={x.linkId} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
          <input type="checkbox" style={{ width: 24, height: 24 }} checked={x.optIn} onChange={(e) => toggle(x.linkId, e.target.checked)} />
          {x.name} darf meine Termine sehen und für mich antworten
        </label>
      ))}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
