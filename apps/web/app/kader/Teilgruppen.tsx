"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { useSubgroups, type Subgroup } from "../../lib/Subgroups";
import { Actions, Button, Field, GroupedList, Notice, Row, Surface, useConfirm, useToast, WhoSees } from "../../lib/ui";
import t from "../training/training.module.css";
import v from "../verwaltung.module.css";

type Player = { id: string; firstName: string; lastName: string };

/**
 * M14 Teil C: Teilgruppen im Team (z. B. Torhüter, Gruppe A). Ziel für Termine und Mitteilungen.
 * Pflegen darf, wer im Team Training plant oder Termine anlegt; Mitglieder nur aus dem Kader.
 */
export function Teilgruppen({ teamId, players }: { teamId: string; players: Player[] }) {
  const tr = useTranslations("kader.teilgruppen");
  const { list, reload } = useSubgroups(teamId);
  const [editing, setEditing] = useState<Subgroup | "new" | null>(null);
  if (!list || (!list.canManage && list.subgroups.length === 0)) return null;
  return (
    <div>
      <GroupedList title={tr("teilgruppen")}
        footer={<WhoSees>{tr("termineUndMitteilungenLassen")}</WhoSees>}>
        {list.subgroups.length === 0 ? <Row>{tr("nochKeineTeilgruppen")}</Row> : list.subgroups.map((g) => (
          <Row key={g.id} sub={g.members?.length ? g.members.map((m) => m.firstName).join(", ") : tr("nochNiemand")}
            value={list.canManage ? <Button variant="plain" aria-label={tr("teilgruppeBearbeiten", { name: g.name })} onPress={() => setEditing(g)}><Pencil size={18} aria-hidden /></Button> : undefined}>
            {g.name}
          </Row>
        ))}
      </GroupedList>
      {list.canManage && !editing && <Actions><Button onPress={() => setEditing("new")}><Plus size={18} aria-hidden />{tr("neueTeilgruppe")}</Button></Actions>}
      {editing && <Editor teamId={teamId} players={players} group={editing === "new" ? null : editing} onDone={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function Editor({ teamId, players, group, onDone }: { teamId: string; players: Player[]; group: Subgroup | null; onDone: () => void }) {
  const tr = useTranslations("kader.teilgruppen");
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(group?.name ?? "");
  const [chosen, setChosen] = useState<Set<string>>(new Set(group?.members?.map((m) => m.playerId) ?? []));
  const [error, setError] = useState("");
  // Frühere Mitglieder, die nicht mehr im Kader sind, bleiben wählbar (sonst fielen sie beim Speichern still heraus).
  const former = (group?.members ?? []).filter((m) => !players.some((p) => p.id === m.playerId)).map((m) => ({ id: m.playerId, firstName: m.firstName, lastName: m.lastName }));
  const all = [...players, ...former];

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try {
      const body = { name: name.trim(), playerIds: [...chosen] };
      if (group) await api(`/subgroups/${group.id}`, { method: "PATCH", body });
      else await api(`/teams/${teamId}/subgroups`, { method: "POST", body });
      toast.show(tr("teilgruppeGespeichert", { v1: name.trim() }));
      onDone();
    } catch (err: any) { setError(err.message); }
  }
  async function remove() {
    if (!group || !(await confirm({ title: tr("teilgruppeLoeschen", { name: group.name }), confirm: tr("loeschen"), danger: true, message: tr("mitteilungenDieNurAn") }))) return;
    try { await api(`/subgroups/${group.id}`, { method: "DELETE" }); toast.show(tr("teilgruppeGeloescht", { name: group.name })); onDone(); }
    catch (err: any) { setError(err.message); }
  }

  return (
    <Surface as="form" aria-label={group ? tr("teilgruppeBearbeiten", { name: group.name }) : tr("neueTeilgruppe")} className={v.form} onSubmit={save}>
      <Field label={tr("name")} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} hint={tr("zumBeispielTorhueterGruppe")} />
      <fieldset className={t.fieldset}>
        <legend className={t.legend}>{tr("spieler", { size: chosen.size })}</legend>
        {all.length === 0 ? <p className={t.hint}>{tr("nochKeineSpielerIm")}</p> : (
          <ul className={t.checkList}>
            {all.map((p) => (
              <li key={p.id}>
                <label className={t.check}>
                  <input type="checkbox" checked={chosen.has(p.id)} onChange={(e) => setChosen((cur) => { const n = new Set(cur); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })} />
                  {p.firstName} {p.lastName}
                  {former.some((f) => f.id === p.id) && <span className={t.checkSub}>{tr("nichtMehrImTeam")}</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" type="submit">{tr("speichern")}</Button>
        <Button type="button" onPress={onDone}>{tr("abbrechen")}</Button>
        {group && <Button type="button" variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />{tr("loeschen")}</Button>}
      </Actions>
    </Surface>
  );
}
