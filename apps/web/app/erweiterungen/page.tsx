"use client";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Blocks, ExternalLink } from "lucide-react";
import { toLocale } from "@openhockey/shared";
import { api } from "../../lib/api";
import { Actions, Button, EmptyState, LoadError, Loading, Notice, Section, Shell, Surface, WhoSees } from "../../lib/ui";
import a from "../ansichten.module.css";
import s from "../../lib/settings.module.css";

interface Entry { key: string; name: { de: string; en: string }; description: { de: string; en: string } }

/** #56: Seiten der eingeschalteten Erweiterungen. Jede ist ein eigenes Programm und öffnet sich in einem neuen Tab, nie eingebettet. */
export default function Erweiterungen() {
  const t = useTranslations("erweiterungen");
  const locale = toLocale(useLocale());
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => { setLoadError(""); api<{ extensions: Entry[] }>("/extensions").then((r) => setRows(r.extensions)).catch((e) => setLoadError((e as Error).message)); }, []);
  useEffect(() => load(), [load]);

  async function open(key: string) {
    setError("");
    // Das Fenster muss noch im Klick entstehen, sonst blockt der Browser es; ohne Rückverweis auf OpenHockey.
    const w = window.open("", "_blank");
    if (w) w.opener = null;
    try {
      const { url } = await api<{ url: string }>(`/extensions/${key}/open`, { method: "POST" });
      if (w) w.location.replace(url); else window.location.assign(url);
    } catch (e) { w?.close(); setError((e as Error).message); }
  }
  return (
    <Shell title={t("titel")}>
      <p className={a.lead}>{t("lead")}</p>
      {loadError ? <LoadError onRetry={load}>{loadError}</LoadError> : !rows ? <Loading /> : !rows.length ? <EmptyState icon={Blocks}>{t("leer")}</EmptyState> : (
        <>
          {rows.map((e) => (
            <Section key={e.key} title={e.name[locale]}>
              <Surface>
                <p className={s.text}>{e.description[locale]}</p>
                <Actions><Button onPress={() => open(e.key)}><ExternalLink size={18} aria-hidden />{t("oeffnen", { name: e.name[locale] })}</Button></Actions>
              </Surface>
            </Section>
          ))}
          <WhoSees>{t("weitergabe")}</WhoSees>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Shell>
  );
}
