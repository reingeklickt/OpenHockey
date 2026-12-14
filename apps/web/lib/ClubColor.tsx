"use client";
import { useEffect, useState } from "react";
import { api } from "./api";
import { applyTint } from "./shell/AppShell";
import { Button, Notice, Section, Surface, useToast } from "./ui";
import s from "./ClubColor.module.css";

interface Tint { tint: string; onTint: string; tintText: string; tintTextDark: string }
interface Appearance { color: string | null; tint: Tint; canEdit: boolean }
const HEX = /^#[0-9A-Fa-f]{6}$/;

/** M9: Vereinsfarbe in der Verwaltung. Die Kontrastrechnung macht die API; hier gibt es Vorschau und Rückgängig. */
export function ClubColorSetting() {
  const [info, setInfo] = useState<Appearance | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const toast = useToast();
  useEffect(() => { api<Appearance>("/club/appearance").then((a) => { setInfo(a); setDraft(a.tint.tint); }).catch(() => {}); }, []);
  if (!info || !info.canEdit) return null;

  async function save(color: string | null, undoTo?: string | null) {
    setError("");
    try {
      const a = await api<Appearance>("/club/appearance", { method: "PUT", body: { color } });
      setInfo(a); setDraft(a.tint.tint); applyTint(a.tint);
      if (undoTo !== undefined) toast.show(color ? "Vereinsfarbe gespeichert" : "Standardfarbe wiederhergestellt", () => save(undoTo));
    } catch (e: any) { setError(e?.message ?? "Das hat nicht geklappt."); }
  }

  const valid = HEX.test(draft);
  const adjusted = info.tint.tintText !== info.tint.tint;
  return (
    <Section title="Vereinsfarbe">
      <Surface>
      <p className={s.text}>Die Farbe eures Vereins für Knöpfe, Links und die Auswahl in der Navigation. Alle im Verein sehen sie.</p>
      <div className={s.row}>
        <input type="color" aria-label="Farbe wählen" value={valid ? draft.toLowerCase() : info.tint.tint.toLowerCase()} onChange={(e) => setDraft(e.target.value.toUpperCase())} className={s.picker} />
        <label className={s.hex}>
          <span>Farbwert</span>
          <input value={draft} onChange={(e) => setDraft(e.target.value.trim())} maxLength={7} spellCheck={false} aria-invalid={!valid || undefined} aria-describedby="club-color-hint" />
        </label>
      </div>
      <span id="club-color-hint" className={valid ? s.hint : s.error}>{valid ? "Format #RRGGBB, z. B. #0B5CAD" : "Bitte eine Farbe im Format #RRGGBB angeben, z. B. #0B5CAD."}</span>
      {adjusted && <p className={s.hint}>Für Text und Links wird die Farbe automatisch etwas dunkler, damit sie gut lesbar bleibt.</p>}
      <div className={s.actions}>
        <Button variant="primary" isDisabled={!valid || draft.toUpperCase() === (info.color ?? "")} onPress={() => save(draft.toUpperCase(), info.color)}>Farbe speichern</Button>
        {info.color && <Button variant="plain" onPress={() => save(null, info.color)}>Standardfarbe</Button>}
      </div>
      {error && <div className={s.actions}><Notice tone="error">{error}</Notice></div>}
      </Surface>
    </Section>
  );
}
