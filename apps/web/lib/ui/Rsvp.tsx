"use client";
import { Check, CircleHelp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import s from "./ui.module.css";

export type RsvpStatus = "yes" | "maybe" | "no";
const OPTIONS: { id: RsvpStatus; Icon: typeof Check }[] = [
  { id: "yes", Icon: Check },
  { id: "maybe", Icon: CircleHelp },
  { id: "no", Icon: X },
];

/**
 * Zusage-Knöpfe (DESIGN.md „Zusage-Knöpfe“): 54 px hoch, gewählt = volle Statusfarbe mit weißem Text, ein Tipp speichert.
 * `label` benennt die Gruppe für Screenreader („Zusage für Anna“).
 * `compact` (Vereinfachung 21.12., Teil B): Segmentschalter in der Terminliste, 44 px hoch; das Symbol steht nur im gewählten
 * Segment, damit die Wahl nicht allein an der Farbe hängt.
 */
export function RsvpButtons({ label, status, onAnswer, disabled, compact }: { label: string; status: string; onAnswer: (s: RsvpStatus) => void; disabled?: boolean; compact?: boolean }) {
  const t = useTranslations("ui.zusage");
  return (
    <div role="group" aria-label={label} className={compact ? s.rsvpCompact : s.rsvp}>
      {OPTIONS.map(({ id, Icon }) => (
        <button key={id} type="button" className={`${compact ? s.rsvpSegment : s.rsvpButton} ${s[`rsvp-${id}`]}`} aria-pressed={status === id} disabled={disabled}
          onClick={() => { if (status !== id) onAnswer(id); }}>
          {(!compact || status === id) && <Icon size={compact ? 16 : 20} aria-hidden strokeWidth={2.5} />}{t(id)}
        </button>
      ))}
    </div>
  );
}
