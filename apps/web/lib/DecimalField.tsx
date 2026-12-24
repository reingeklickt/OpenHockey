"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { parseDecimal } from "./decimal";
import { Field } from "./ui";

/**
 * Zahlenfeld für Formulare: nimmt „5,5“ wie „5.5“. `type="number"` verliert das Komma in Browsern mit englischer Sprache
 * (QA 24.12.: 5,5 % Körperfett wurden als 55 gespeichert). Ungültige Eingaben und Werte außerhalb von min/max hält der Browser
 * mit einer Meldung auf; den Wert beim Absenden mit `parseDecimal` lesen.
 */
export function DecimalField({ label, name, min, max, hint, required }: { label: string; name: string; min: number; max: number; hint?: string; required?: boolean }) {
  const t = useTranslations("umfragen.runde");
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const n = parseDecimal(text);
  const error = n === null ? "" : Number.isNaN(n) ? t("zahlUngueltig") : n < min || n > max ? t("zahlBereich", { min, max }) : "";
  useEffect(() => { ref.current?.setCustomValidity(error); }, [error]);
  return <Field ref={ref} label={label} name={name} inputMode="decimal" autoComplete="off" value={text} required={required} hint={hint} onChange={(e) => setText(e.target.value)} />;
}
