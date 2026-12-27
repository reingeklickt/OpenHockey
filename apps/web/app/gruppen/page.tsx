"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Layers, Users, UsersRound } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, WhoSees, useConfirm, useToast } from "../../lib/ui";
import { GroupCard, VISIBILITY_DE, type Group, type Grantable } from "./GroupCard";
import { partnerIdOf, PartnerSelect, usePartnerOptions } from "../partner/parts";
import s from "../verwaltung.module.css";
import { tx, serverText } from "../../lib/locale";

interface Template { id: string; label: string; scope: "club" | "team"; visibility: string; description: string; functions: string[]; actions: string[] }
interface Data { groups: Group[]; grantable: Grantable[]; templates: Template[] }

/**
 * M11 Teil B: Gruppen und Ämter des Vereins (nur Admin). Vorstand, Jugendleitung, Elternrat, Kampfgericht oder eigene Gruppen,
 * mit Funktionen, Amtszeiten und einem Rechtebündel aus dem festen Katalog. Heikle Rechte (Rollen, Löschen, Einstellungen) gibt es hier nicht.
 */
export default function Gruppen() {
  const tq = useTranslations("gruppen");
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [template, setTemplate] = useState("");
  const [teamId, setTeamId] = useState("");
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState("group");
  const [busy, setBusy] = useState(false);
  /** M14: Abteilungen (im Code `areas`) für „Gilt für“ (Abteilungsgruppe). */
  const [areas, setAreas] = useState<{ id: string; name: string; archived: boolean }[]>([]);

  const partners = usePartnerOptions(me);

  const load = useCallback(async () => {
    try {
      const [d, ar] = await Promise.all([api<Data>("/groups"), api<{ id: string; name: string; archived: boolean }[]>("/areas")]);
      setData(d); setAreas(ar.filter((x) => !x.archived)); setError("");
    } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { if (me?.canManageGroups) void load(); }, [me, load]);

  if (me && !me.canManageGroups) {
    return <Shell title={tq("gruppen")}><Notice tone="error">{me.modules.includes("groups") ? tq("nurFuerAdmins") : tq("gruppenSindImVerein")}</Notice></Shell>;
  }

  const teams = me?.teams.filter((t) => !t.archived) ?? [];
  const tpl = data?.templates.find((t) => t.id === template);
  const pickTemplate = (id: string) => {
    setTemplate(id);
    const t = data?.templates.find((x) => x.id === id);
    // Vereinsvorlagen gehen auch für eine Abteilung (z. B. Jugendleitung Nachwuchs), nicht für ein Team.
    if (t) { setName(serverText(t.label)); setVisibility(t.visibility); if (t.scope === "club" && !teamId.startsWith("area:")) setTeamId(""); }
  };

  const create = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const partner = partnerIdOf(new FormData(e.currentTarget));
    setBusy(true);
    try {
      // „Gilt für“ trägt Team-ID oder „area:<ID>“ (Abteilungsgruppe).
      const areaId = teamId.startsWith("area:") ? teamId.slice(5) : null;
      await api("/groups", { method: "POST", body: { name: name.trim(), teamId: areaId ? null : teamId || null, areaId, visibility, ...(template ? { template } : {}), ...partner } });
      toast.show(tq("gruppeAngelegt", { v1: name.trim() }));
      setName(""); setTemplate(""); setTeamId(""); setVisibility("group");
      await load();
    } catch (err: any) { setError(err.message); }
    setBusy(false);
  };

  const remove = async (g: Group) => {
    const ok = await confirm({
      title: tq("gruppeLoeschen", { name: g.name }),
      message: <>{tq("funktionenAmtszeitenAuchBeendete")}</>,
      confirm: tq("gruppeLoeschen2"), danger: true,
    });
    if (!ok) return;
    try { await api(`/groups/${g.id}`, { method: "DELETE" }); toast.show(tq("gruppeGeloescht")); await load(); } catch (err: any) { setError(err.message); }
  };

  const club = data?.groups.filter((g) => !g.teamId && !g.areaId) ?? [];
  const byArea = data?.groups.filter((g) => g.areaId) ?? [];
  const forTeam = !!teamId && !teamId.startsWith("area:");
  const byTeam = data?.groups.filter((g) => g.teamId) ?? [];

  return (
    <Shell title={tq("gruppen")}>
      <p className={s.lead}>{tq("aemterUndGruppenDes")}{" "}<a href="/verein">{tq("werIstWer")}</a>.</p>
      {error && <Notice tone="error">{error}</Notice>}


      {!data ? (!error && <Loading lines={4} />) : data.groups.length === 0 ? (
        <EmptyState icon={UsersRound}>{tq("nochKeineGruppenLege")}</EmptyState>
      ) : (
        <>
          {club.length > 0 && (
            <Section title={tq("verein")}>
              {club.map((g) => <GroupCard key={g.id} group={g} grantable={data.grantable} onChange={load} onDelete={() => remove(g)} partners={partners} />)}
            </Section>
          )}
          {byArea.length > 0 && (
            <Section title={tq("abteilungen")}>
              {byArea.map((g) => <GroupCard key={g.id} group={g} grantable={data.grantable} onChange={load} onDelete={() => remove(g)} partners={partners}
                badge={<StatusPill tone="info" icon={Layers}>{g.areaName}</StatusPill>} />)}
            </Section>
          )}
          {byTeam.length > 0 && (
            <Section title={tq("teams")}>
              {byTeam.map((g) => <GroupCard key={g.id} group={g} grantable={data.grantable} onChange={load} onDelete={() => remove(g)} partners={partners}
                badge={<StatusPill tone={g.teamArchived ? "neutral" : "info"} icon={Users}>{g.teamName}{g.teamArchived ? tx()("allgemein.alteSaison") : ""}</StatusPill>} />)}
            </Section>
          )}
        </>
      )}

      {/* Erst mit den Daten: Beschriftungen aus lib/labels kennt der Server nur auf Deutsch (QA 22.12., ISSUE-004). */}
      {data && <Section title={tq("neueGruppe")} label={tq("neueGruppeAnlegen")}>
        <Surface as="form" className={s.form} onSubmit={create}>
          <div className={s.two}>
            <SelectField label={tq("vorlage")} hint={tpl ? serverText(tpl.description) : tq("vorlagenBringenFunktionenUnd")} value={template} onChange={(e) => pickTemplate(e.target.value)}>
              <option value="">{tq("ohneVorlage")}</option>
              {data?.templates.map((t) => <option key={t.id} value={t.id}>{serverText(t.label)}</option>)}
            </SelectField>
            <Field label={tq("name")} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          </div>
          <div className={s.two}>
            <SelectField label={tq("giltFuer")} hint={teamId.startsWith("area:") ? tq("rechteGeltenInAllen") : undefined} value={teamId}
              onChange={(e) => { const v = e.target.value; setTeamId(v); if ((!v || v.startsWith("area:")) && visibility === "team") setVisibility("group"); }}>
              <option value="">{tq("ganzerVerein")}</option>
              {areas.length > 0 && tpl?.scope !== "team" && <optgroup label={tq("abteilung")}>{areas.map((x) => <option key={x.id} value={`area:${x.id}`}>{x.name}</option>)}</optgroup>}
              {tpl?.scope !== "club" && <optgroup label={tq("team")}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
            </SelectField>
            <SelectField label={tq("werSiehtDieGruppe")} value={visibility} onChange={(e) => setVisibility(e.target.value)}>
              <option value="group">{VISIBILITY_DE.group}</option>
              {forTeam && <option value="team">{VISIBILITY_DE.team}</option>}
              <option value="club">{VISIBILITY_DE.club}</option>
            </SelectField>
          </div>
          {/* Nach dem Anlegen wieder leer, damit die nächste Gruppe nicht aus Versehen am Partner hängt. */}
          <PartnerSelect key={data.groups.length} options={partners} />
          {tpl && (tpl.functions.length > 0 || tpl.actions.length > 0) && (
            <p className={s.hint}>
              {tpl.functions.length > 0 && <>{tq("funktionen")}{" "}{tpl.functions.join(", ")}. </>}
              {tpl.actions.length > 0 ? <>{tq("bringtRechteMitDie", { length: tpl.actions.length })}</> : <>{tq("bringtKeineRechteMit")}</>}
            </p>
          )}
          <Actions><Button variant="primary" type="submit" isDisabled={busy || !name.trim()}>{tq("gruppeAnlegen")}</Button></Actions>
        </Surface>
      </Section>}
      {data && data.groups.length > 0 && <WhoSees>{tq("gruppenPflegenNurAdmins")}</WhoSees>}
    </Shell>
  );
}
