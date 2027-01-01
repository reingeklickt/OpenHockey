"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { GroupedList, Loading, LoadError, Row, SelectField } from "../../../lib/ui";
import s from "../../verwaltung.module.css";
import { serverText } from "../../../lib/locale";

interface Overview {
  roles: { id: string; scope: "club" | "team"; label: string; description: string; actions: { action: string; label: string }[] }[];
  rules: { id: string; label: string; description: string }[];
}

/** „Wer darf was“: kommt aus demselben Rollenkatalog, mit dem der Server jede Anfrage prüft, kann also nicht veralten. */
export function PermissionOverview() {
  const t = useTranslations("verwaltung.rechte");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [roleId, setRoleId] = useState("admin");
  const load = () => api<Overview>("/admin/permissions").then((r) => { setData(r); setError(""); }).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);

  if (error) return <LoadError onRetry={load}>{error}</LoadError>;
  if (!data) return <Loading lines={6} />;
  return (
    <div className={s.panel}>
      {(() => {
        // Eine Rolle auf einmal: fünf lange Listen untereinander wären vor allem am Handy kaum lesbar.
        const r = data.roles.find((x) => x.id === roleId) ?? data.roles[0]!;
        return (<>
          <SelectField label={t("rolleWaehlen")} value={r.id} onChange={(e) => setRoleId(e.target.value)}>
            {data.roles.map((x) => <option key={x.id} value={x.id}>{serverText(x.label)} ({x.scope === "club" ? t("ganzerVerein") : t("eigenesTeam")})</option>)}
          </SelectField>
          <GroupedList title={`${serverText(r.label)} (${r.scope === "club" ? t("ganzerVerein") : t("eigenesTeam")})`} footer={<p className={s.hint}>{serverText(r.description)}</p>}>
            {r.actions.map((a) => <Row key={a.action}>{serverText(a.label)}</Row>)}
          </GroupedList>
        </>);
      })()}
      <GroupedList title={t("ohneRolle")}>
        {data.rules.map((r) => <Row key={r.id} sub={serverText(r.description)}>{serverText(r.label)}</Row>)}
      </GroupedList>
    </div>
  );
}
