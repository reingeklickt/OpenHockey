"use client";
import { useTranslations } from "next-intl";
import type { AgeClass } from "@openhockey/shared";
import { tx } from "../../lib/locale";
import { SelectField } from "../../lib/ui";

/** Altersangabe eines Tests; beide leer = für jedes Alter. */
export interface AgeRange { ageFrom: number | null; ageTo: number | null }
/** „11–12 Jahre“ oder leer. */
export const ageRangeLabel = (t: AgeRange) => (t.ageFrom === null || t.ageTo === null ? "" : tx()("leistungstests.verband.alter", { von: t.ageFrom, bis: t.ageTo }));

/** Tests und Testsets nach Altersklasse des Vereins filtern (leer = alle). */
export function AgeClassSelect({ classes, value, onChange }: { classes: AgeClass[]; value: string; onChange: (name: string) => void }) {
  const t = useTranslations("leistungstests.verband");
  return (
    <SelectField label={t("altersklasse")} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("alleAltersklassen")}</option>
      {classes.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
    </SelectField>
  );
}
