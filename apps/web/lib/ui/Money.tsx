"use client";
import { useId, useState, type ReactNode } from "react";
import { formatAmount, formatMoney, parseMoney } from "@openhockey/shared";
import { appLocale } from "../locale";
import { Field } from "./Field";
import s from "./ui.module.css";

/** Betrag in Cent: immer zwei Nachkommastellen und €, gleich breite Ziffern, kein Umbruch, Minus als eigenes Zeichen (DESIGN.md „Money“). */
export function Money({ cents, strong }: { cents: number; strong?: boolean }) {
  return <span className={strong ? `${s.money} ${s.moneyStrong}` : s.money}>{formatMoney(cents, appLocale())}</span>;
}

/**
 * Betrag eingeben: nimmt „1234,5“, „1.234,50“ und „1234.50“, zeigt beim Verlassen „1.234,50“ und liefert Cent. `null` heißt leer oder nicht
 * lesbar. Bei „1.234“ steht die Lesart darunter, weil der Punkt auch ein Komma meinen kann.
 */
export function MoneyField({ label, value, onChange, hint, error, unreadable, required, id, max, negative }: {
  label: string; value: number | null; onChange: (cents: number | null) => void; hint?: string; error?: string;
  /** Text, wenn die Eingabe kein Betrag ist. */
  unreadable: string; required?: boolean; id?: string; max?: number;
  /** Text, wenn der Betrag nicht negativ sein darf. Ohne ihn sind negative Beträge erlaubt. */
  negative?: string;
}) {
  const [text, setText] = useState(value === null ? "" : formatAmount(value, appLocale()));
  const [shown, setShown] = useState(value);
  // Von außen gesetzt (z. B. Kategorie mit Vorgabe): Text nachziehen, aber nicht beim eigenen Tippen.
  if (value !== shown) { setShown(value); setText(value === null ? "" : formatAmount(value, appLocale())); }
  const [left, setLeft] = useState(false);
  /** Was an der Eingabe nicht stimmt; leer ist sie in Ordnung. */
  const wrong = (v: string, r = parseMoney(v)) => !v.trim() ? "" : r && negative && r.cents < 0 ? negative : !r || (max !== undefined && r.cents > max) ? unreadable : "";
  const read = parseMoney(text), bad = wrong(text);
  return (
    <Field label={label} inputMode="decimal" autoComplete="off" className={s.moneyInput} id={id} required={required} value={text}
      error={bad && left ? bad : error} hint={read?.ambiguous && !left ? formatMoney(read.cents, appLocale()) : hint}
      onChange={(e) => {
        const not = wrong(e.target.value), cents = not ? null : parseMoney(e.target.value)?.cents ?? null;
        setText(e.target.value); setLeft(false); setShown(cents); onChange(cents);
        e.target.setCustomValidity(not);
      }}
      onBlur={() => { setLeft(true); if (read && !bad) setText(formatAmount(read.cents, appLocale())); }} />
  );
}

/** Beschriftete Beträge mit einer Summe darunter (Rechnung, später Beitragslauf und Abschluss). */
export function SumPanel({ title, rows, total, note }: { title: string; rows: { label: string; cents: number }[]; total: { label: string; cents: number }; note?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={s.section}>
      <div className={s.sectionHead}><h2 id={id} className={s.sectionTitle}>{title}</h2></div>
      <div className={s.surface}>
        <dl className={s.sums}>
          {rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd><Money cents={r.cents} /></dd></div>)}
          <div className={s.sumTotal}><dt>{total.label}</dt><dd><Money cents={total.cents} strong /></dd></div>
        </dl>
        {note && <p className={s.fieldHint}>{note}</p>}
      </div>
    </section>
  );
}
