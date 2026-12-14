import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import s from "./ui.module.css";

/** Leerer Zustand: Symbol, freundlicher Satz, nächster sinnvoller Schritt. */
export function EmptyState({ icon: Icon, children, action }: { icon: LucideIcon; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={s.empty} role="status">
      <Icon size={28} aria-hidden />
      <p>{children}</p>
      {action}
    </div>
  );
}
