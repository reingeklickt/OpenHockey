import type { ReactNode } from "react";
import s from "./plain.module.css";

/** Seiten ohne Anmeldung (Anmelden, Passwort, Einladung, 404): schmale Spalte, Name der App klein über dem Titel, Inhalt auf einer Fläche. */
export function Plain({ title, intro, children, bare }: { title: string; intro?: ReactNode; children: ReactNode; bare?: boolean }) {
  return (
    <main className={s.plain}>
      <p className={s.brand}>OpenHockey</p>
      <h1>{title}</h1>
      {intro && <p className={s.intro}>{intro}</p>}
      {bare ? children : <div className={s.surface}>{children}</div>}
    </main>
  );
}
