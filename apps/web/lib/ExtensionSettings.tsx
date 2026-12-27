"use client";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { toLocale, type ExtensionAudience, type ExtensionScope } from "@openhockey/shared";
import { api } from "./api";
import { Actions, Button, Notice, Section, Toggle, useConfirm } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./settings.module.css";

type Text = { de: string; en: string };
interface Known {
  key: string; installed: true; version: string; name: Text; description: Text; license: string; source: string; audience: ExtensionAudience | null;
  scopes: ExtensionScope[]; newScopes: ExtensionScope[]; privacy: { stores: Text; retentionDays: number }; enabledAt: string | null; undelivered: number;
}
type Entry = Known | { key: string; installed: false; enabledAt: string };

/** #56: Erweiterungen, die der Betreiber installiert hat. Der Admin sieht Lizenz, Datenzugriff und Löschfrist und schaltet je Verein ein. */
export function ExtensionSettings({ onShown }: { onShown: (shown: boolean) => void }) {
  const t = useTranslations("erweiterungen");
  const locale = toLocale(useLocale());
  const confirm = useConfirm();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<{ extensions: Entry[] }>("/club/extensions").then((r) => setRows(r.extensions)).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  const shown = !!rows?.length || !!loading.error;
  useEffect(() => { onShown(shown); }, [shown, onShown]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!rows?.length) return null;
  const list = (scopes: ExtensionScope[]) => scopes.map((x) => t(`recht.${x.replace(":", "_") as "teams_read"}`)).join("; ");
  const reads = (e: Known) => (e.scopes.length ? `${t("liest", { liste: list(e.scopes) })}.` : t("liestNichts"));

  async function set(key: string, body: { enabled: true; scopes: ExtensionScope[] } | { enabled: false }) {
    setBusy(true); setMsg(null);
    try { setRows((await api<{ extensions: Entry[] }>(`/club/extensions/${key}`, { method: "PUT", body })).extensions); setMsg({ ok: true, text: t("gespeichert") }); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); await load(); }
    setBusy(false);
  }
  async function toggle(e: Entry, on: boolean) {
    const name = e.installed ? e.name[locale] : e.key;
    if (on && e.installed) {
      if (await confirm({ title: t("einTitel", { name }), message: t("einText", { liest: reads(e) }), confirm: t("einKnopf") })) await set(e.key, { enabled: true, scopes: e.scopes });
    } else if (await confirm({ title: t("ausTitel", { name }), message: t("ausText"), confirm: t("ausKnopf"), danger: true })) await set(e.key, { enabled: false });
  }
  return (
    <Section title={t("titel")}>
      <p className={s.hint}>{t("einstellungenText")}</p>
      {rows.map((e) => (
        <div key={e.key} className={s.gapTop}>
          <div className={s.list}>
            {e.installed ? <Toggle label={e.name[locale]} hint={e.description[locale]} checked={!!e.enabledAt} disabled={busy} onChange={(on) => toggle(e, on)} />
              : <Toggle label={t("fehlt", { key: e.key })} hint={t("fehltText")} checked disabled={busy} onChange={() => toggle(e, false)} />}
          </div>
          {e.installed && (
            <>
              <p className={s.hint}>{t("stand", { version: e.version, lizenz: e.license })}. <a href={e.source} target="_blank" rel="noopener noreferrer">{t("quellcode")}</a></p>
              <p className={s.hint}>{reads(e)}</p>
              <p className={s.hint}>{t(`wer.${e.audience ?? "none"}`)}</p>
              <p className={s.hint}>{t("speichert", { text: e.privacy.stores[locale] })} {t("frist", { tage: e.privacy.retentionDays })}</p>
              {e.newScopes.length > 0 && <><div className={s.after}><Notice tone="warning">{t("neueRechte", { liste: list(e.newScopes) })}</Notice></div><Actions><Button isDisabled={busy} onPress={() => toggle(e, true)}>{t("zustimmen")}</Button></Actions></>}
              {e.undelivered > 0 && <div className={s.after}><Notice tone="warning">{t("unzugestellt", { n: e.undelivered })}</Notice></div>}
            </>
          )}
        </div>
      ))}
      {msg && <div className={s.after}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </Section>
  );
}
