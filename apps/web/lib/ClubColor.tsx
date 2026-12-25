"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "./api";
import { applyTint } from "./shell/AppShell";
import { Button, Notice, Section, Surface, useToast } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./ClubColor.module.css";

interface Tint { tint: string; onTint: string; tintText: string; tintTextDark: string }
interface Appearance { color: string | null; tint: Tint; canEdit: boolean }
const HEX = /^#[0-9A-Fa-f]{6}$/;

/** M9: Vereinsfarbe in der Verwaltung. Die Kontrastrechnung macht die API; hier gibt es Vorschau und Rückgängig. */
export function ClubColorSetting() {
  const t = useTranslations("vereinsfarbe");
  const [info, setInfo] = useState<Appearance | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const toast = useToast();
  const loading = useSectionLoad();
  const load = () => api<Appearance>("/club/appearance").then((a) => { setInfo(a); setDraft(a.tint.tint); }).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={t("vereinsfarbe")} load={loading} retry={load} />;
  if (!info || !info.canEdit) return null;

  async function save(color: string | null, undoTo?: string | null) {
    setError("");
    try {
      const a = await api<Appearance>("/club/appearance", { method: "PUT", body: { color } });
      setInfo(a); setDraft(a.tint.tint); applyTint(a.tint);
      if (undoTo !== undefined) toast.show(color ? t("vereinsfarbeGespeichert") : t("standardfarbeWiederhergestellt"), () => save(undoTo));
    } catch (e: any) { setError(e?.message ?? t("dasHatNichtGeklappt")); }
  }

  const valid = HEX.test(draft);
  const adjusted = info.tint.tintText !== info.tint.tint;
  return (
    <Section title={t("vereinsfarbe")}>
      <Surface>
      <p className={s.text}>{t("dieFarbeEuresVereins")}</p>
      <div className={s.row}>
        <input type="color" aria-label={t("farbeWaehlen")} value={valid ? draft.toLowerCase() : info.tint.tint.toLowerCase()} onChange={(e) => setDraft(e.target.value.toUpperCase())} className={s.picker} />
        <label className={s.hex}>
          <span>{t("farbwert")}</span>
          <input value={draft} onChange={(e) => setDraft(e.target.value.trim())} maxLength={7} spellCheck={false} aria-invalid={!valid || undefined} aria-describedby="club-color-hint" />
        </label>
      </div>
      <span id="club-color-hint" className={valid ? s.hint : s.error}>{valid ? t("formatRrggbbZB") : t("bitteEineFarbeIm")}</span>
      {adjusted && <p className={s.hint}>{t("fuerTextUndLinks")}</p>}
      <div className={s.actions}>
        <Button variant="primary" isDisabled={!valid || draft.toUpperCase() === (info.color ?? "")} onPress={() => save(draft.toUpperCase(), info.color)}>{t("farbeSpeichern")}</Button>
        {info.color && <Button variant="plain" onPress={() => save(null, info.color)}>{t("standardfarbe")}</Button>}
      </div>
      {error && <div className={s.actions}><Notice tone="error">{error}</Notice></div>}
      </Surface>
    </Section>
  );
}
