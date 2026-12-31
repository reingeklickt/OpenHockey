"use client";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { ACCENT_COLORS_MAX } from "@openhockey/shared";
import { api, type Me } from "./api";
import { changeClubLook, ClubStripe } from "./club-brand";
import { Button, Notice, Section, Surface, useToast } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./ClubColor.module.css";

type Tint = NonNullable<NonNullable<Me["club"]>["tint"]>;
/** `color: null` = Standardfarbe. */
interface Colors { color: string | null; accents: string[] }
interface Appearance extends Colors { tint: Tint; canEdit: boolean }
const HEX = /^#[0-9A-Fa-f]{6}$/;
const NEW_ACCENT = "#FFFFFF";

/** M9, 31.12.: Hauptfarbe und bis zu zwei Akzentfarben. Die Kontrastrechnung macht die API; hier gibt es Vorschau und Rückgängig. */
export function ClubColorSetting() {
  const t = useTranslations("vereinsfarbe");
  const [info, setInfo] = useState<Appearance | null>(null);
  const [main, setMain] = useState("");
  const [accents, setAccents] = useState<string[]>([]);
  const [error, setError] = useState("");
  const toast = useToast();
  const loading = useSectionLoad();
  const show = (a: Appearance) => { setInfo(a); setMain(a.tint.tint); setAccents(a.accents); };
  const load = () => api<Appearance>("/club/appearance").then(show).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={t("vereinsfarbe")} load={loading} retry={load} />;
  if (!info || !info.canEdit) return null;

  async function save({ color, accents }: Colors, undoTo?: Colors, done = t("vereinsfarbeGespeichert")) {
    setError("");
    try {
      const a = await api<Appearance>("/club/appearance", { method: "PUT", body: { color, accents } });
      show(a); changeClubLook({ tint: a.tint, accents: a.accents });
      if (undoTo) toast.show(done, () => save(undoTo));
    } catch (e) { setError(e instanceof Error ? e.message : t("dasHatNichtGeklappt")); }
  }

  const draft = [main, ...accents];
  const valid = draft.every((c) => HEX.test(c));
  // Ohne eigene Hauptfarbe zeigt das Feld die Standardfarbe. Unverändert gespeichert bleibt sie „Standard“.
  const color = !info.color && main.toUpperCase() === info.tint.tint ? null : main.toUpperCase();
  const next: Colors = { color, accents: accents.map((c) => c.toUpperCase()) };
  const before: Colors = { color: info.color, accents: info.accents };
  const same = JSON.stringify(next) === JSON.stringify(before);
  // Betrifft nur die Hauptfarbe: Eingetippte, noch nicht gespeicherte Akzente bleiben im Formular stehen.
  const toDefault = async () => { await save({ ...before, color: null }, before, t("standardfarbeWiederhergestellt")); setAccents(accents); };
  const adjusted = info.tint.tintText !== info.tint.tint;
  return (
    <Section title={t("vereinsfarbe")}>
      <Surface>
      <p className={s.text}>{t("dieFarbeEuresVereins")}</p>
      <div className={s.colors}>
        <ColorField label={t("hauptfarbe")} value={main} saved={info.tint.tint} onChange={setMain} />
        {accents.map((c, i) => (
          <ColorField key={i} label={t("weitereFarbe", { n: i + 2 })} value={c} saved={info.accents[i] ?? NEW_ACCENT}
            onChange={(v) => setAccents(accents.map((x, j) => (j === i ? v : x)))} onRemove={() => setAccents(accents.filter((_, j) => j !== i))} />
        ))}
      </div>
      {accents.length < ACCENT_COLORS_MAX && (
        <div className={s.actions}><Button onPress={() => setAccents([...accents, NEW_ACCENT])}><Plus size={18} aria-hidden />{t("farbeHinzufuegen")}</Button></div>
      )}
      <p className={s.hint}>{t("weitereFarbenHinweis")}</p>
      {valid && accents.length > 0 && <p className={s.preview}><span>{t("vorschau")}</span><ClubStripe colors={draft} /></p>}
      {adjusted && <p className={s.hint}>{t("fuerTextUndLinks")}</p>}
      <div className={s.actions}>
        <Button variant="primary" isDisabled={!valid || same} onPress={() => save(next, before)}>{t("farbeSpeichern")}</Button>
        {info.color && <Button variant="plain" onPress={toDefault}>{t("standardfarbe")}</Button>}
      </div>
      {error && <div className={s.actions}><Notice tone="error">{error}</Notice></div>}
      </Surface>
    </Section>
  );
}

function ColorField({ label, value, saved, onChange, onRemove }: { label: string; value: string; saved: string; onChange: (v: string) => void; onRemove?: () => void }) {
  const t = useTranslations("vereinsfarbe");
  const hint = useId();
  const valid = HEX.test(value);
  return (
    <div>
      <div className={s.row}>
        <input type="color" aria-label={t("farbeWaehlen", { farbe: label })} value={(valid ? value : saved).toLowerCase()} onChange={(e) => onChange(e.target.value.toUpperCase())} className={s.picker} />
        <label className={s.hex}>
          <span>{label}</span>
          <input value={value} onChange={(e) => onChange(e.target.value.trim())} maxLength={7} spellCheck={false} aria-invalid={!valid || undefined} aria-describedby={valid && onRemove ? undefined : hint} />
        </label>
        {onRemove && <Button variant="plain" aria-label={t("farbeEntfernen", { farbe: label })} onPress={onRemove}><X size={18} aria-hidden /></Button>}
      </div>
      {/* Das Format steht einmal bei der Hauptfarbe, der Fehler bei jedem Feld. */}
      {valid ? !onRemove && <span id={hint} className={s.hint}>{t("formatRrggbbZB")}</span> : <span id={hint} className={s.error}>{t("bitteEineFarbeIm")}</span>}
    </div>
  );
}
