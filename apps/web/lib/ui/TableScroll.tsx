"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import s from "./ui.module.css";

/**
 * Rahmen für breite Tabellen. Passt die Tabelle nicht, ist er mit der Tastatur erreichbar und benannt, damit man auch ohne Maus
 * oder Touch seitlich scrollen kann; passt sie, bleibt er unauffällig.
 */
export function TableScroll({ className, children }: { className?: string; children: ReactNode }) {
  const t = useTranslations("ui");
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setScrolls(el.scrollWidth > el.clientWidth);
    const o = new ResizeObserver(check);
    o.observe(el);
    if (el.firstElementChild) o.observe(el.firstElementChild);
    return () => o.disconnect();
  }, []);
  return <div ref={ref} className={[s.tableScroll, className].filter(Boolean).join(" ")} {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": t("tabelleWischen") } : {})}>{children}</div>;
}
