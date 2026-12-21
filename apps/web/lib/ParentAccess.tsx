"use client";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("elternzugang");
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState("");
  // Netz- oder Serverfehler ist etwas anderes als „kein eigener Spieler“: dann die Fehlermeldung zeigen, nicht den Hinweis.
  const load = () => api<Info>("/me/parent-access").then((x) => { setInfo(x); setLoadError(""); })
    .catch((e: any) => { setInfo(null); setLoadError(e?.message || t("dasHatNichtGeklappt")); }).finally(() => setLoaded(true));
  useEffect(() => { load(); }, []);
  // QA 18.12. ISSUE-002: /konto/eltern direkt aufgerufen (Link, Lesezeichen) ohne eigenen Spieler war eine leere Seite.
  if (!info?.player) return loaded ? (loadError ? <Notice tone="error">{loadError}</Notice> : <Notice>{t("denElternZugriffGibt")}</Notice>) : null;
  const p = info.player;

  async function toggle(linkId: string, optIn: boolean) {
    setMsg(null);
    // Sofort anzeigen, bei einem Fehler wieder den Stand des Servers laden.
    setInfo((cur) => cur && { ...cur, parents: cur.parents.map((x) => (x.linkId === linkId ? { ...x, optIn } : x)) });
    try { await api(`/me/parent-access/${linkId}`, { method: "PATCH", body: { optIn } }); setMsg({ ok: true, text: t("gespeichert") }); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("dasHatNichtGeklappt") }); await load(); }
  }

  return (
    <Section title={t("elternZugriff")}>
      <Surface>
        <p className={s.text}>
          {p.overLimit
            ? t("duBistOderAelter", { limit: p.limit })
            : t("bisZumKoennenDeine", { v1: deDate(p.limitDate) })}
        </p>
        {info.parents.length === 0 && <p className={s.text}>{t("mitDeinemKontoIst")}</p>}
      </Surface>
      {info.parents.length > 0 && (
        <div className={`${s.list} ${s.gapTop}`}>
          {info.parents.map((x) => <Toggle key={x.linkId} label={t("darfMeineTermineSehen", { name: x.name })} checked={x.optIn} onChange={(v) => toggle(x.linkId, v)} />)}
        </div>
      )}
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
