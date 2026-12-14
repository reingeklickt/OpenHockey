import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import s from "./ui.module.css";

/** Gruppierte Liste: Titel klein über einer Fläche, Zeilen mit Trennlinie ab Textbeginn. */
export function GroupedList({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.group}>
      {title && <h2 className={s.groupTitle}>{title}</h2>}
      <ul className={s.list}>{children}</ul>
      {footer}
    </section>
  );
}

/** Zeile: links Inhalt (mit optionaler Unterzeile), rechts Wert oder Pfeil, wenn `href` gesetzt ist. */
export function Row({ children, sub, value, href, leading }: { children: ReactNode; sub?: ReactNode; value?: ReactNode; href?: string; leading?: ReactNode }) {
  const inner = (
    <>
      {leading}
      <span className={s.rowMain}>{children}{sub && <span className={s.rowSub}>{sub}</span>}</span>
      {value !== undefined && <span className={s.rowValue}>{value}</span>}
      {href && <ChevronRight className={s.chevron} size={18} aria-hidden />}
    </>
  );
  return href
    ? <li><a href={href} className={`${s.row} ${s.rowLink}`}>{inner}</a></li>
    : <li className={s.row}>{inner}</li>;
}
