"use client";
import { Check, CircleHelp, X } from "lucide-react";
import s from "./ui.module.css";

export type RsvpStatus = "yes" | "maybe" | "no";
const OPTIONS: { id: RsvpStatus; label: string; Icon: typeof Check }[] = [
  { id: "yes", label: "Ja", Icon: Check },
  { id: "maybe", label: "Vielleicht", Icon: CircleHelp },
  { id: "no", label: "Nein", Icon: X },
];

/**
 * Zusage-Knöpfe (DESIGN.md „Zusage-Knöpfe“): 54 px hoch, gewählt = volle Statusfarbe mit weißem Text, ein Tipp speichert.
 * `label` benennt die Gruppe für Screenreader („Zusage für Anna“).
 */
export function RsvpButtons({ label, status, onAnswer, disabled }: { label: string; status: string; onAnswer: (s: RsvpStatus) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label={label} className={s.rsvp}>
      {OPTIONS.map(({ id, label: l, Icon }) => (
        <button key={id} type="button" className={`${s.rsvpButton} ${s[`rsvp-${id}`]}`} aria-pressed={status === id} disabled={disabled}
          onClick={() => { if (status !== id) onAnswer(id); }}>
          <Icon size={20} aria-hidden strokeWidth={2.5} />{l}
        </button>
      ))}
    </div>
  );
}
