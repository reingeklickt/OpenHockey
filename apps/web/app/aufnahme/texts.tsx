"use client";
import { useTranslations } from "next-intl";
import s from "./aufnahme.module.css";

/** Satzung und Datenschutzhinweise im Wortlaut des Vereins. Sie werden nicht übersetzt. */
export function ClubTexts({ statutes, privacy }: { statutes: string; privacy: string }) {
  const t = useTranslations("aufnahme");
  return (
    <div>
      {([["satzung", statutes], ["datenschutz", privacy]] as const).map(([k, text]) => <details key={k} className={s.text}><summary>{t(k)}</summary><p>{text}</p></details>)}
    </div>
  );
}
