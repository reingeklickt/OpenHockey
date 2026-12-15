import type { ReactNode } from "react";
import { Info } from "lucide-react";
import s from "./ui.module.css";

/** „Wer sieht das?“: kleine Zeile unter Listen und Feldern mit persönlichen Daten. */
export function WhoSees({ children }: { children: ReactNode }) {
  return <p className={s.whoSees}><Info size={14} aria-hidden /><span>{children}</span></p>;
}
