import type { ReactNode } from "react";
import { Check, CircleHelp, Clock, Info, X, type LucideIcon } from "lucide-react";
import s from "./ui.module.css";

type Tone = "success" | "error" | "warning" | "info" | "neutral";
const ICON = { success: Check, error: X, warning: Clock, info: Info, neutral: CircleHelp } as const;

/** Status nie nur über Farbe: Pille immer mit Symbol und Wort. */
export function StatusPill({ tone, icon, children }: { tone: Tone; icon?: LucideIcon; children: ReactNode }) {
  const Icon = icon ?? ICON[tone];
  return <span className={`${s.pill} ${s[`pill-${tone}`]}`}><Icon size={14} aria-hidden strokeWidth={2.5} />{children}</span>;
}
