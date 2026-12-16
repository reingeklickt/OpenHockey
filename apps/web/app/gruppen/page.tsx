"use client";
import { useCallback, useEffect, useState } from "react";
import { Layers, Users, UsersRound } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, WhoSees, useConfirm, useToast } from "../../lib/ui";
import { GroupCard, VISIBILITY_DE, type Group, type Grantable } from "./GroupCard";
import s from "../verwaltung.module.css";

interface Template { id: string; label: string; scope: "club" | "team"; visibility: string; description: string; functions: string[]; actions: string[] }
interface Data { groups: Group[]; grantable: Grantable[]; templates: Template[] }

/**
 * M11 Teil B: Gruppen und Ämter des Vereins (nur Admin). Vorstand, Jugendleitung, Elternrat, Kampfgericht oder eigene Gruppen,
 * mit Funktionen, Amtszeiten und einem Rechtebündel aus dem festen Katalog. Heikle Rechte (Rollen, Löschen, Einstellungen) gibt es hier nicht.
 */
export default function Gruppen() {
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

  const load = useCallback(async () => {
    try {
      const [d, ar] = await Promise.all([api<Data>("/groups"), api<{ id: string; name: string; archived: boolean }[]>("/areas")]);
      setData(d); setAreas(ar.filter((x) => !x.archived)); setError("");
    } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { if (me?.canManageGroups) void load(); }, [me, load]);

  if (me && !me.canManageGroups) {
    return <Shell title="Gruppen"><Notice tone="error">{me.modules.includes("groups") ? "Nur für Admins." : "Gruppen sind im Verein ausgeschaltet (Einstellungen, Bereiche)."}</Notice></Shell>;
  }

  const teams = me?.teams.filter((t) => !t.archived) ?? [];
  const tpl = data?.templates.find((t) => t.id === template);
  const pickTemplate = (id: string) => {
    setTemplate(id);
    const t = data?.templates.find((x) => x.id === id);
    // Vereinsvorlagen gehen auch für eine Abteilung (z. B. Jugendleitung Nachwuchs), nicht für ein Team.
    if (t) { setName(t.label); setVisibility(t.visibility); if (t.scope === "club" && !teamId.startsWith("area:")) setTeamId(""); }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      // „Gilt für“ trägt Team-ID oder „area:<ID>“ (Abteilungsgruppe).
      const areaId = teamId.startsWith("area:") ? teamId.slice(5) : null;
      await api("/groups", { method: "POST", body: { name: name.trim(), teamId: areaId ? null : teamId || null, areaId, visibility, ...(template ? { template } : {}) } });
      toast.show(`Gruppe „${name.trim()}“ angelegt.`);
      setName(""); setTemplate(""); setTeamId(""); setVisibility("group");
      await load();
    } catch (err: any) { setError(err.message); }
    setBusy(false);
  };

  const remove = async (g: Group) => {
    const ok = await confirm({
      title: `Gruppe „${g.name}“ löschen?`,
      message: <>Funktionen, Amtszeiten (auch beendete) und Rechte der Gruppe werden gelöscht. Wer nur über diese Gruppe Rechte hatte, verliert sie sofort. Zum Beenden einzelner Amtszeiten gibt es „Beenden“.</>,
      confirm: "Gruppe löschen", danger: true,
    });
    if (!ok) return;
    try { await api(`/groups/${g.id}`, { method: "DELETE" }); toast.show("Gruppe gelöscht."); await load(); } catch (err: any) { setError(err.message); }
  };

  const club = data?.groups.filter((g) => !g.teamId && !g.areaId) ?? [];
  const byArea = data?.groups.filter((g) => g.areaId) ?? [];
  const forTeam = !!teamId && !teamId.startsWith("area:");
  const byTeam = data?.groups.filter((g) => g.teamId) ?? [];

  return (
    <Shell title="Gruppen">
      <p className={s.lead}>Ämter und Gruppen des Vereins, zum Beispiel Vorstand, Jugendleitung oder Elternrat. Rechte gibt es nur aus einer festen Liste; Rollen vergeben, Daten löschen und Einstellungen bleiben bei den Admins. Wer was sieht, steht unter <a href="/verein">Wer ist wer</a>.</p>
      {error && <Notice tone="error">{error}</Notice>}


      {!data ? (!error && <Loading lines={4} />) : data.groups.length === 0 ? (
        <EmptyState icon={UsersRound}>Noch keine Gruppen. Lege unten zum Beispiel den Vorstand aus der Vorlage an.</EmptyState>
      ) : (
        <>
          {club.length > 0 && (
            <Section title="Verein">
              {club.map((g) => <GroupCard key={g.id} group={g} grantable={data.grantable} onChange={load} onDelete={() => remove(g)} />)}
            </Section>
          )}
          {byArea.length > 0 && (
            <Section title="Abteilungen">
              {byArea.map((g) => <GroupCard key={g.id} group={g} grantable={data.grantable} onChange={load} onDelete={() => remove(g)}
                badge={<StatusPill tone="info" icon={Layers}>{g.areaName}</StatusPill>} />)}
            </Section>
          )}
          {byTeam.length > 0 && (
            <Section title="Teams">
              {byTeam.map((g) => <GroupCard key={g.id} group={g} grantable={data.grantable} onChange={load} onDelete={() => remove(g)}
                badge={<StatusPill tone={g.teamArchived ? "neutral" : "info"} icon={Users}>{g.teamName}{g.teamArchived ? " (alte Saison)" : ""}</StatusPill>} />)}
            </Section>
          )}
        </>
      )}

      <Section title="Neue Gruppe" label="Neue Gruppe anlegen">
        <Surface as="form" className={s.form} onSubmit={create}>
          <div className={s.two}>
            <SelectField label="Vorlage" hint={tpl ? tpl.description : "Vorlagen bringen Funktionen und passende Rechte mit; alles bleibt änderbar."} value={template} onChange={(e) => pickTemplate(e.target.value)}>
              <option value="">Ohne Vorlage</option>
              {data?.templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </SelectField>
            <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          </div>
          <div className={s.two}>
            <SelectField label="Gilt für" hint={teamId.startsWith("area:") ? "Rechte gelten in allen Teams dieser Abteilung, auch in später zugeordneten." : undefined} value={teamId}
              onChange={(e) => { const v = e.target.value; setTeamId(v); if ((!v || v.startsWith("area:")) && visibility === "team") setVisibility("group"); }}>
              <option value="">Ganzer Verein</option>
              {areas.length > 0 && tpl?.scope !== "team" && <optgroup label="Abteilung">{areas.map((x) => <option key={x.id} value={`area:${x.id}`}>{x.name}</option>)}</optgroup>}
              {tpl?.scope !== "club" && <optgroup label="Team">{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
            </SelectField>
            <SelectField label="Wer sieht die Gruppe in „Wer ist wer“" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
              <option value="group">{VISIBILITY_DE.group}</option>
              {forTeam && <option value="team">{VISIBILITY_DE.team}</option>}
              <option value="club">{VISIBILITY_DE.club}</option>
            </SelectField>
          </div>
          {tpl && (tpl.functions.length > 0 || tpl.actions.length > 0) && (
            <p className={s.hint}>
              {tpl.functions.length > 0 && <>Funktionen: {tpl.functions.join(", ")}. </>}
              {tpl.actions.length > 0 ? <>Bringt {tpl.actions.length} Rechte mit, die du danach prüfen kannst.</> : <>Bringt keine Rechte mit.</>}
            </p>
          )}
          <Actions><Button variant="primary" type="submit" isDisabled={busy || !name.trim()}>Gruppe anlegen</Button></Actions>
        </Surface>
      </Section>
      {data && data.groups.length > 0 && <WhoSees>Gruppen pflegen nur Admins. Mitglieder bekommen die Rechte der Gruppe (und ihrer Funktion) nur während ihrer Amtszeit. Kontaktdaten erscheinen in „Wer ist wer“ nur, wenn die Person sie dafür selbst freigibt.</WhoSees>}
    </Shell>
  );
}
