"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { UserCheck } from "lucide-react";

import { api } from "../../../lib/api";
import { Actions, Button, Notice, Section, useToast, WhoSees } from "../../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../../lib/section-load";
import t from "../../training/training.module.css";
import { MEMBERSHIP_KIND_L } from "../../../lib/labels";

interface Nominee { playerId: string; firstName: string; lastName: string; kind: "primary" | "secondary" | "guest"; eventsScope: "all" | "nominated"; invitedAnyway: boolean; nominated: boolean }

/**
 * M14: Nominieren am Termin (Trainerstab). Wer ohnehin eingeladen ist (alle Termine, ggf. in der Teilgruppe), steht als „eingeladen“ da;
 * alle anderen im Team (Zweitteam, Gast, andere Teilgruppe) lassen sich dazuholen. Neu Nominierte bekommen eine Einladung.
 */
export function Nominations({ eventId, cancelled, onChange }: { eventId: string; cancelled: boolean; onChange: () => void }) {
  const tr = useTranslations("termin.nominieren");
  const toast = useToast();
  const [list, setList] = useState<Nominee[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const loading = useSectionLoad();
  const load = useCallback(() => {
    api<Nominee[]>(`/events/${eventId}/nominations`).then((l) => { setList(l); setChosen(new Set(l.filter((p) => p.nominated).map((p) => p.playerId))); }).catch((e) => { setList(null); loading.fail(e); });
  }, [eventId]);
  useEffect(() => { load(); }, [load]);
  if (loading.error) return <SectionLoadError title={tr("nominieren")} load={loading} retry={load} />;
  // Nur zeigen, wenn es jemanden gibt, der erst durch eine Nominierung eingeladen wäre.
  if (!list || list.every((p) => p.invitedAnyway && !p.nominated)) return null;
  const others = list.filter((p) => !p.invitedAnyway || p.nominated);
  const invited = list.filter((p) => p.invitedAnyway).length;
  const dirty = others.some((p) => p.nominated !== chosen.has(p.playerId));

  async function save() {
    setSaving(true); setError("");
    try {
      const r = await api<{ added: number; removed: number }>(`/events/${eventId}/nominations`, { method: "PUT", body: { playerIds: [...chosen] } });
      toast.show(r.added && !r.removed ? tr("nominiertDieElternBekommen", { v1: tr("spieler", { count: r.added }) }) : tr("nominierungGespeichert"));
      load(); onChange();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <Section title={tr("nominieren")}>
      <p className={t.hint}>{tr("spielerSind", { count: invited })}{" "}{tr("ohnehinEingeladenHierHolst")}</p>
      <ul className={t.checkList}>
        {others.map((p) => (
          <li key={p.playerId}>
            <label className={t.check}>
              <input type="checkbox" disabled={cancelled} checked={chosen.has(p.playerId)}
                onChange={(e) => setChosen((cur) => { const n = new Set(cur); if (e.target.checked) n.add(p.playerId); else n.delete(p.playerId); return n; })} />
              {p.firstName} {p.lastName}
              <span className={t.checkSub}>{p.kind !== "primary" ? MEMBERSHIP_KIND_L[p.kind] : p.eventsScope === "nominated" ? tr("nurNominierteTermine") : tr("andereTeilgruppe")}</span>
            </label>
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
      {!cancelled && <Actions><Button variant="primary" onPress={save} isDisabled={!dirty || saving}><UserCheck size={18} aria-hidden />{tr("nominierungSpeichern")}</Button></Actions>}
      <WhoSees>{tr("nominierteSehenDenTermin")}</WhoSees>
    </Section>
  );
}
