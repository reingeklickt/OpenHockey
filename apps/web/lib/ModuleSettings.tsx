"use client";
import { useEffect, useState } from "react";
import { api } from "./api";
import { Notice, Section, Toggle, WhoSees } from "./ui";
import s from "./settings.module.css";

interface ModuleRow { id: string; name: string; description: string; state: "always" | "switchable" | "planned"; enabled: boolean }

/**
 * M11: Bereiche (Module) des Vereins ein- und ausschalten (nur Admin). Ausschalten löscht nichts: Seiten verschwinden,
 * die Daten bleiben und sind nach dem Einschalten wieder da. Kernbereiche sind immer an, geplante kommen später.
 */
export function ModuleSettings() {
  const [rows, setRows] = useState<ModuleRow[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { api<{ canEdit: boolean; modules: ModuleRow[] }>("/club/modules").then((r) => { setRows(r.modules); setCanEdit(r.canEdit); }).catch(() => {}); }, []);
  if (!rows || !canEdit) return null;
  const toggle = async (id: string, enabled: boolean) => {
    setMsg(null);
    try {
      await api(`/club/modules/${id}`, { method: "PUT", body: { enabled } });
      setRows(rows.map((r) => (r.id === id ? { ...r, enabled } : r)));
      setMsg({ ok: true, text: "Gespeichert. Die Navigation passt sich beim nächsten Seitenaufruf an." });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? "Das hat nicht geklappt." }); }
  };
  const switchable = rows.filter((r) => r.state === "switchable");
  const always = rows.filter((r) => r.state === "always").map((r) => r.name).join(", ");
  const planned = rows.filter((r) => r.state === "planned").map((r) => r.name).join(", ");
  return (
    <Section title="Bereiche" label="Bereiche des Vereins">
      <div className={s.list}>
        {switchable.map((r) => (
          <Toggle key={r.id} label={r.name} hint={r.description} checked={r.enabled} onChange={(v) => toggle(r.id, v)} />
        ))}
      </div>
      <p className={s.hint}>Immer an: {always}. Kommt später: {planned}. Ausschalten löscht keine Daten, nach dem Einschalten ist alles wieder da.</p>
      <WhoSees>Kalender-Abo: Jede Person bekommt einen eigenen geheimen Link. Im Kalender stehen Zeit, Ort und Hinweis der Termine, keine Namen von Kindern und keine Zusagen; den Hinweis schreiben die Trainer frei.</WhoSees>
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
