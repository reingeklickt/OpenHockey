"use client";
import { useId, type TextareaHTMLAttributes } from "react";
import s from "./ui.module.css";

/** Mehrzeiliges Eingabefeld mit sichtbarem Label und Hinweis, wie `Field`. */
export function TextArea({ label, hint, className, ...area }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className={s.field}>
      <label htmlFor={id} className={s.fieldLabel}>{label}</label>
      <textarea id={id} aria-describedby={hint ? `${id}-hint` : undefined} className={[s.textarea, className].filter(Boolean).join(" ")} {...area} />
      {hint && <span id={`${id}-hint`} className={s.fieldHint}>{hint}</span>}
    </div>
  );
}
