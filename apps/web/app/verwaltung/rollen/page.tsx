"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "../../../lib/api";
import { GroupedList, LoadError, Row, Section } from "../../../lib/ui";
import { AdminPage } from "../AdminPage";
import s from "../../verwaltung.module.css";
import { PermissionOverview } from "./PermissionOverview";

const ROLES = ["admin", "squad_manager", "staff", "parent", "player", "member"] as const;

/** Wie viele Personen welche Rolle haben und was sie damit dürfen. */
export default function Rollen() {
  const t = useTranslations("nav.eintrag");
  return <AdminPage title={t("rollen")}>{(me) => <Roles memberArea={me.modules.includes("member_area")} />}</AdminPage>;
}

function Roles({ memberArea }: { memberArea: boolean }) {
  const t = useTranslations("verwaltungszentrale");
  const tr = useTranslations("verwaltung");
  const [byRole, setByRole] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState("");
  const load = () => api<{ byRole: Record<string, number> }>("/admin/users/summary").then((r) => { setByRole(r.byRole); setError(""); }).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);
  return (
    <>
      {error && <LoadError onRetry={load}>{error}</LoadError>}
      <GroupedList title={t("rollenImVerein")}>
        {ROLES.filter((r) => r !== "member" || memberArea).map((r) => <Row key={r} href={`/admin?role=${r}`} value={byRole?.[r] ?? "–"} sub={t(`rolleText.${r}`)}>{t(`rolle.${r}`)}</Row>)}
      </GroupedList>
      <Section title={tr("werDarfWas")}>
        <p className={s.lead}>{tr("wasJedeRolleIm")}</p>
        <PermissionOverview />
      </Section>
    </>
  );
}
