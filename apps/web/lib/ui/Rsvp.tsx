"use client";
import { Check, CircleHelp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, type KeyboardEvent } from "react";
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
 * Segment, damit die Wahl nicht allein an der Farbe hängt. Als Radiogruppe (Plan-Design-Review D11): Pfeiltasten wechseln den
 * Fokus, Leertaste oder Eingabe wählt (und speichert), nur das gewählte Segment liegt in der Tab-Reihenfolge.
 */
export function RsvpButtons({ label, status, onAnswer, disabled, compact }: { label: string; status: string; onAnswer: (s: RsvpStatus) => void; disabled?: boolean; compact?: boolean }) {
  const t = useTranslations("ui.zusage");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (compact) {
    const current = OPTIONS.findIndex((o) => o.id === status);
    const move = (e: KeyboardEvent, i: number) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      refs.current[(i + step + OPTIONS.length) % OPTIONS.length]?.focus();
    };
    return (
      <div role="radiogroup" aria-label={label} className={s.rsvpCompact}>
        {OPTIONS.map(({ id, Icon }, i) => (
          <button key={id} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={status === id}
            tabIndex={i === (current < 0 ? 0 : current) ? 0 : -1} className={`${s.rsvpSegment} ${s[`rsvp-${id}`]}`} disabled={disabled}
            onKeyDown={(e) => move(e, i)} onClick={() => { if (status !== id) onAnswer(id); }}>
            {status === id && <Icon size={16} aria-hidden strokeWidth={2.5} />}{t(id)}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div role="group" aria-label={label} className={s.rsvp}>
      {OPTIONS.map(({ id, Icon }) => (
        <button key={id} type="button" className={`${s.rsvpButton} ${s[`rsvp-${id}`]}`} aria-pressed={status === id} disabled={disabled}
          onClick={() => { if (status !== id) onAnswer(id); }}>
          <Icon size={20} aria-hidden strokeWidth={2.5} />{t(id)}
        </button>
      ))}
    </div>
  );
}
