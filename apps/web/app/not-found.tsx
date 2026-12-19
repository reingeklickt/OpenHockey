import { getTranslations } from "next-intl/server";
import { Plain } from "../lib/ui";
import s from "../lib/shell/plain.module.css";

export default async function NotFound() {
  const t = await getTranslations("nichtGefunden");
  return (
    <Plain title={t("titel")}>
      <p>{t("text")}</p>
      <p className={s.links}><a href="/me">{t("link")}</a></p>
    </Plain>
  );
}
