"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, Clock, Lock } from "lucide-react";
import { MODULE_AREAS, type ModuleArea, type ModuleId } from "@openhockey/shared";
import { api } from "./api";
import { Loading, Notice, StatusPill, Toggle, useConfirm, WhoSees } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./settings.module.css";
import m from "./modules.module.css";
import { serverText } from "./locale";

export interface ModuleRow { id: ModuleId; name: string; description: string; state: "always" | "switchable" | "planned"; enabled: boolean; parent: ModuleId | null; area: ModuleArea; needsTwoFactor?: boolean;
  /** Nur bei „Mitglieder“, solange es aus ist: wer danach erst den zweiten Faktor einrichten muss. */
  withoutTwoFactor?: string[] }

/** Module des Vereins mit Schalter. Die Meldung gehört zu einem Modul, damit sie in der langen Liste dort steht, wo getippt wurde. */
export function useModules() {
  const t = useTranslations("module");
  const [rows, setRows] = useState<ModuleRow[] | null>(null);
  const [msg, setMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const loading = useSectionLoad();
  const confirm = useConfirm();
  const latest = useRef(0);
  // Nur die jüngste Anfrage zählt, sonst stellt eine späte ältere Antwort einen Schalter zurück.
  const fetchRows = async () => {
    const mine = ++latest.current;
    const r = await api<{ modules: ModuleRow[] }>("/club/modules");
    if (mine === latest.current) setRows(r.modules);
  };
  const load = () => fetchRows().catch(loading.fail);
  const busy = useRef(new Set<ModuleId>());
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (id: ModuleId, enabled: boolean) => {
    if (busy.current.has(id)) return;
    busy.current.add(id);
    setMsg(null);
    // Ohne zweiten Faktor ruhen danach Rechte. Wen das trifft, soll vorher klar sein.
    const names = rows?.find((r) => r.id === id)?.withoutTwoFactor ?? [];
    if (enabled && names.length && !(await confirm({ title: t("ohneFaktorTitel"), confirm: t("einschalten"), message: t("ohneFaktorText", { n: names.length, names: names.join(", ") }) }))) { busy.current.delete(id); return; }
    try {
      await api(`/club/modules/${id}`, { method: "PUT", body: { enabled } });
      // Neu laden statt selbst rechnen: Mit dem Hauptmodul kommen auch Untermodule zurück, deren Schalter an geblieben ist.
      // Scheitert nur das, bleibt die Liste stehen: Gespeichert ist die Änderung trotzdem.
      const fresh = await fetchRows().then(() => true, () => false);
      if (!fresh) setRows((old) => old && old.map((r) => (r.id === id ? { ...r, enabled } : r)));
      setMsg({ id, ok: true, text: t(fresh ? "gespeichertDieNavigationPasst" : "gespeichertListeAlt") });
    } catch (e) { setMsg({ id, ok: false, text: e instanceof Error ? e.message : t("dasHatNichtGeklappt") }); }
    finally { busy.current.delete(id); }
  };
  return { rows, msg, toggle, loading, load };
}
type Modules = ReturnType<typeof useModules>;

/** Eine Zeile: Name mit Schalter, daneben der Weg zur Seite des Moduls. */
export function ModuleLine({ row, modules, link, sub }: { row: ModuleRow; modules: Modules; link?: boolean; sub?: boolean }) {
  const t = useTranslations("module");
  const name = serverText(row.name);
  const parent = row.parent && modules.rows?.find((r) => r.id === row.parent);
  const blocked = !!parent && !parent.enabled;
  const msg = modules.msg?.id === row.id ? modules.msg : null;
  return (
    <>
      <div className={m.line} data-sub={sub || undefined}>
        {row.state === "switchable"
          ? <Toggle label={name} hint={blocked ? `${serverText(row.description)} ${t("erstHauptmodul", { name: serverText(parent.name) })}` : serverText(row.description)} checked={row.enabled}
              disabled={(row.needsTwoFactor || blocked) && !row.enabled} onChange={(v) => modules.toggle(row.id, v)} />
          : <div className={m.fixed}><span className={m.main}>{name}<span className={m.text}>{serverText(row.description)}</span></span><StatusPill tone="neutral" icon={row.state === "always" ? Lock : Clock}>{t(row.state === "always" ? "immerAn" : "kommtSpaeter")}</StatusPill></div>}
        {link && row.state !== "planned" && <Link href={`/verwaltung/module/${row.id}`} className={m.open} aria-label={t("oeffnen", { name })}><ChevronRight size={18} aria-hidden /></Link>}
      </div>
      {msg && <div className={m.msg}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </>
  );
}

/**
 * Alle Module nach Bereich, Untermodule eingerückt unter ihrem Hauptmodul (nur Admin). Ausschalten löscht nichts: Seiten
 * verschwinden, die Daten bleiben und sind nach dem Einschalten wieder da.
 */
export function ModuleSettings() {
  const t = useTranslations("module");
  const modules = useModules();
  const { rows, loading, load } = modules;
  if (loading.error) return <SectionLoadError title={t("bereiche")} label={t("bereicheDesVereins")} load={loading} retry={load} />;
  if (!rows) return <Loading lines={8} />;
  return (
    <section aria-label={t("bereicheDesVereins")}>
      <p className={m.lead}>{t("ausschaltenLoeschtNichts")}</p>
      {rows.some((r) => r.needsTwoFactor && !r.enabled) && <Notice tone="info">{t("sensibleBereiche")} <Link href="/konto/sicherheit">{t("zweitenFaktorEinrichten")}</Link></Notice>}
      {MODULE_AREAS.map((area) => (
        <div key={area} className={m.area}>
          <h2 className={m.title}>{t(`bereich.${area}`)}</h2>
          <div className={s.list}>
            {rows.filter((r) => r.area === area && !r.parent).map((r) => (
              <div key={r.id} className={m.module}>
                <ModuleLine row={r} modules={modules} link />
                {rows.filter((x) => x.parent === r.id).map((x) => <ModuleLine key={x.id} row={x} modules={modules} link sub />)}
              </div>
            ))}
          </div>
        </div>
      ))}
      <WhoSees>{t("kalenderAboJedePerson")}</WhoSees>
    </section>
  );
}
