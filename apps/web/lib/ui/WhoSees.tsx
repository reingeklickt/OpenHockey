"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import s from "./ui.module.css";

/**
 * „Wer sieht das?“: kleine Zeile unter Listen und Feldern mit persönlichen Daten.
 * Vereinfachung 21.12. (N8): lange Texte zeigen zwei Zeilen und „Mehr“; der ganze Text bleibt für Screenreader lesbar.
 */
export function WhoSees({ children }: { children: ReactNode }) {
  const t = useTranslations("allgemein");
  const text = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = text.current;
    if (!el || open) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [children, open]);
  return (
    <p className={s.whoSees}>
      <Info size={14} aria-hidden />
      <span className={s.whoSeesBody}>
        <span ref={text} className={open ? undefined : s.whoSeesClamp}>{children}</span>
        {(long || open) && (
          <button type="button" className={s.whoSeesMore} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? t("weniger") : t("mehr")}</button>
        )}
      </span>
    </p>
  );
}
