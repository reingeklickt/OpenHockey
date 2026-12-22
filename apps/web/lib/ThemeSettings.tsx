"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Section, Segmented } from "./ui";
import { readContrast, readScheme, saveTheme, type Contrast, type Scheme } from "./theme";

/** „Mein Konto“ → Darstellung (Theme 22.12.): Farbschema und Kontrast, gespeichert nur auf diesem Gerät, wirkt sofort. */
export function ThemeSettings() {
  const t = useTranslations("darstellung");
  const [scheme, setScheme] = useState<Scheme>("system");
  const [contrast, setContrast] = useState<Contrast>("system");
  useEffect(() => { setScheme(readScheme()); setContrast(readContrast()); }, []);
  return (
    <>
      <Section title={t("schema")}>
        <Segmented label={t("schema")} fill value={scheme} onChange={(v) => { setScheme(v); saveTheme(v, contrast); }}
          options={[{ id: "system", label: t("system") }, { id: "light", label: t("hell") }, { id: "dark", label: t("dunkel") }]} />
        <p>{t("schemaHinweis")}</p>
      </Section>
      <Section title={t("kontrast")}>
        <Segmented label={t("kontrast")} fill value={contrast} onChange={(v) => { setContrast(v); saveTheme(scheme, v); }}
          options={[{ id: "system", label: t("system") }, { id: "more", label: t("hoch") }]} />
        <p>{t("kontrastHinweis")}</p>
      </Section>
      <p>{t("geraet")}</p>
    </>
  );
}
