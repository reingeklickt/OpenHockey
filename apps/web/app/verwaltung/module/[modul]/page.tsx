"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { isModuleId, MODULES, toLocale, translateServerText, type ModuleId } from "@openhockey/shared";
import type { Me } from "../../../../lib/api";
import { ModuleLine, useModules } from "../../../../lib/ModuleSettings";
import { SectionLoadError } from "../../../../lib/section-load";
import { GroupedList, Loading, Notice, Row } from "../../../../lib/ui";
import { AdminPage } from "../../AdminPage";
import { MODULE_ADMIN } from "../../module";
import s from "../../../../lib/settings.module.css";

/** Ein Modul: Schalter, Untermodule, seine Einstellungen und die Seiten, die es mitbringt. */
export default function ModulSeite() {
  const { modul } = useParams<{ modul: string }>();
  const t = useTranslations("module");
  const tn = useTranslations("nav.eintrag");
  const locale = toLocale(useLocale()); // nicht serverText(): Die Überschrift entsteht schon auf dem Server, und der kennt dort nur Deutsch.
  const known = isModuleId(modul);
  return (
    <AdminPage title={known ? translateServerText(MODULES[modul].name, locale) : tn("module")} back={{ href: "/verwaltung/module", label: tn("module") }}>
      {(me) => (known ? <Detail id={modul} me={me} /> : <Notice tone="error">{t("gibtEsNicht")}</Notice>)}
    </AdminPage>
  );
}

function Detail({ id, me }: { id: ModuleId; me: Me }) {
  const t = useTranslations("module");
  const tn = useTranslations("nav.eintrag");
  const modules = useModules();
  const { rows, loading, load } = modules;
  if (loading.error) return <SectionLoadError title={t("bereiche")} load={loading} retry={load} />;
  const row = rows?.find((r) => r.id === id);
  if (!rows || !row) return <Loading />;
  const subs = rows.filter((r) => r.parent === id);
  const place = MODULE_ADMIN[id];
  const pages = (place.pages ?? []).filter((p) => !p.show || p.show(me));
  return (
    <>
      <div className={s.list}><ModuleLine row={row} modules={modules} /></div>
      {row.needsTwoFactor && !row.enabled && <Notice tone="info">{t("sensibleBereiche")} <Link href="/konto/sicherheit">{t("zweitenFaktorEinrichten")}</Link></Notice>}
      {subs.length > 0 && (
        <section aria-label={t("untermodule")} className={s.gapTop}>
          <h2>{t("untermodule")}</h2>
          <div className={s.list}>{subs.map((r) => <ModuleLine key={r.id} row={r} modules={modules} link />)}</div>
        </section>
      )}
      {row.enabled && place.settings?.((m) => !!rows.find((r) => r.id === m)?.enabled)}
      {row.enabled && pages.length > 0 && <GroupedList title={t("seiten")}>{pages.map((p) => <Row key={p.href} href={p.href}>{tn(p.label)}</Row>)}</GroupedList>}
    </>
  );
}
