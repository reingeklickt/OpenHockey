"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type RefObject } from "react";
import { serverText } from "./locale";
import { Actions, Button } from "./ui";
import f from "./fitness.module.css";
import s from "./settings.module.css";

/** So viele Zeilenfehler zeigt eine Vorschau zuerst; „Mehr anzeigen“ legt jeweils ebenso viele nach. */
export const PREVIEW_ERRORS = 20;

/**
 * Ausschnitt einer langen Liste. Nach „Mehr anzeigen“ springt der Fokus auf den ersten neuen Eintrag, weil der Knopf am Ende
 * der Liste verschwindet und Tastatur und Screenreader sonst ihre Stelle verlieren.
 */
export function useMore(step: number) {
  const [count, setCount] = useState(step);
  const first = useRef<HTMLElement>(null);
  useEffect(() => { if (count > step) first.current?.focus(); }, [count]);
  return {
    count, more: () => setCount((n) => n + step),
    /** Für den Eintrag `i`: der erste neue Eintrag nimmt den Fokus an. */
    entry: <E extends HTMLElement>(i: number) => (count > step && i === count - step ? { ref: first as unknown as RefObject<E>, tabIndex: -1 } : {}),
  };
}

export function More({ shown, total, text, onMore }: { shown: number; total: number; text: string; onMore: () => void }) {
  const t = useTranslations("csvVorschau");
  if (total <= shown) return null;
  return <><p className={s.text}>{text}</p><Actions><Button onPress={onMore}>{t("mehrAnzeigen")}</Button></Actions></>;
}

/**
 * Zeilenfehler einer CSV-Vorschau, in der Sprache der Seite. Steht neben der Meldung, nicht darin: eine Liste mit Knopf gehört
 * nicht in einen Absatz, und „Mehr anzeigen“ ließe den Screenreader sonst die ganze Meldung neu vorlesen.
 * Je Datei neu einhängen (`key`), damit der Ausschnitt wieder vorn beginnt.
 */
export function CsvErrors({ errors }: { errors: { line: number; message: string }[] }) {
  const t = useTranslations("csvVorschau");
  const list = useMore(PREVIEW_ERRORS);
  if (!errors.length) return null;
  return (
    <>
      <ul className={f.lineErrors}>
        {errors.slice(0, list.count).map((e, i) => <li key={i} {...list.entry<HTMLLIElement>(i)}>{e.line ? t("zeile", { line: e.line, message: serverText(e.message) }) : serverText(e.message)}</li>)}
      </ul>
      <More shown={list.count} total={errors.length} text={t("fehlerSichtbar", { sichtbar: list.count, gesamt: errors.length })} onMore={list.more} />
    </>
  );
}
