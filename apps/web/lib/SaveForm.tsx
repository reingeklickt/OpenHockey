"use client";
import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";
import { Actions, Button, Notice, Surface } from "./ui";
import v from "../app/verwaltung.module.css";

/** Formular mit Speichern und Abbrechen; schließt nur, wenn das Speichern geklappt hat. `save` liefert `null` oder die Fehlermeldung. */
export function SaveForm({ label, save, onCancel, submit, children }: { label: string; save: (f: FormData) => Promise<string | null>; onCancel: () => void; submit?: string; children: ReactNode }) {
  const t = useTranslations("allgemein");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const error = await save(f);
    setBusy(false);
    setFailed(error);
    if (error === null) onCancel();
  }
  return (
    <Surface as="form" className={`${v.form} ${v.formGap}`} onSubmit={onSubmit} aria-label={label}>
      {children}
      {failed && <Notice tone="error">{failed}</Notice>}
      <Actions>
        <Button variant="primary" type="submit" isDisabled={busy}>{submit ?? t("speichern")}</Button>
        <Button onPress={onCancel}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}
