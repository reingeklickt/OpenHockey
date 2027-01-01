"use client";
import { useId, type InputHTMLAttributes, type Ref } from "react";
import s from "./ui.module.css";

/** Eingabefeld mit sichtbarem Label (nie nur Platzhalter), Hinweis und Fehler am Feld. */
export function Field({ label, hint, error, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string; ref?: Ref<HTMLInputElement> }) {
  const own = useId(), id = input.id ?? own;
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={s.field}>
      <label htmlFor={id} className={s.fieldLabel}>{label}</label>
      <input aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} id={id} />
      {hint && <span id={`${id}-hint`} className={s.fieldHint}>{hint}</span>}
      {error && <span id={`${id}-error`} className={s.fieldError}>{error}</span>}
    </div>
  );
}
