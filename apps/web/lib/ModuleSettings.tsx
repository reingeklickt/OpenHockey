"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "./api";
import { Notice, Section, Toggle, WhoSees } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./settings.module.css";
import { serverText } from "./locale";

interface ModuleRow { id: string; name: string; description: string; state: "always" | "switchable" | "planned"; enabled: boolean; needsTwoFactor?: boolean }

/**
 * M11: Bereiche (Module) des Vereins ein- und ausschalten (nur Admin). Ausschalten löscht nichts: Seiten verschwinden,
 * die Daten bleiben und sind nach dem Einschalten wieder da. Kernbereiche sind immer an, geplante kommen später.
 */
export function ModuleSettings() {
  const t = useTranslations("module");
  const [rows, setRows] = useState<ModuleRow[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loading = useSectionLoad();
  const load = () => api<{ canEdit: boolean; modules: ModuleRow[] }>("/club/modules").then((r) => { setRows(r.modules); setCanEdit(r.canEdit); }).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={t("bereiche")} label={t("bereicheDesVereins")} load={loading} retry={load} />;
  if (!rows || !canEdit) return null;
  const toggle = async (id: string, enabled: boolean) => {
    setMsg(null);
    try {
      await api(`/club/modules/${id}`, { method: "PUT", body: { enabled } });
      setRows(rows.map((r) => (r.id === id ? { ...r, enabled } : r)));
      setMsg({ ok: true, text: t("gespeichertDieNavigationPasst") });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? t("dasHatNichtGeklappt") }); }
  };
  const switchable = rows.filter((r) => r.state === "switchable");
  const always = rows.filter((r) => r.state === "always").map((r) => serverText(r.name)).join(", ");
  const planned = rows.filter((r) => r.state === "planned").map((r) => serverText(r.name)).join(", ");
  return (
    <Section title={t("bereiche")} label={t("bereicheDesVereins")}>
      {switchable.some((r) => r.needsTwoFactor && !r.enabled) && <Notice tone="info">{t("sensibleBereiche")} <Link href="/konto/sicherheit">{t("zweitenFaktorEinrichten")}</Link></Notice>}
      <div className={s.list}>
        {switchable.map((r) => (
          <Toggle key={r.id} label={serverText(r.name)} hint={serverText(r.description)} checked={r.enabled} disabled={r.needsTwoFactor && !r.enabled} onChange={(v) => toggle(r.id, v)} />
        ))}
      </div>
      <p className={s.hint}>{t("immerAnKommtSpaeter", { always, planned })}</p>
      <WhoSees>{t("kalenderAboJedePerson")}</WhoSees>
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
