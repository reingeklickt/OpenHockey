"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "../../lib/api";
import { Actions, Button, GroupedList, Notice, Row, SelectField } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { serverText } from "../../lib/locale";

interface Overview {
  roles: { id: string; scope: "club" | "team"; label: string; description: string; actions: { action: string; label: string }[] }[];
  rules: { id: string; label: string; description: string }[];
}

/** „Wer darf was“: kommt aus demselben Rollenkatalog, mit dem der Server jede Anfrage prüft, kann also nicht veralten. */
export function PermissionOverview() {
  const t = useTranslations("verwaltung.rechte");
  const [data, setData] = useState<Overview | null>(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [roleId, setRoleId] = useState("admin");

  async function show() {
    setOpen(true);
    if (data) return;
    try { setData(await api<Overview>("/admin/permissions")); } catch (e: any) { setErr(e.message); }
  }

  if (!open) return <Actions><Button onPress={show} aria-expanded={false}>{t("rechteUebersichtAnzeigen")}</Button></Actions>;
  return (
    <div className={s.panel}>
      {err && <Notice tone="error">{err}</Notice>}
      {data && (() => {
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
      {data && (
        <GroupedList title={t("ohneRolle")}>
          {data.rules.map((r) => <Row key={r.id} sub={serverText(r.description)}>{serverText(r.label)}</Row>)}
        </GroupedList>
      )}
      <Actions><Button variant="plain" onPress={() => setOpen(false)} aria-expanded>{t("uebersichtSchliessen")}</Button></Actions>
    </div>
  );
}
