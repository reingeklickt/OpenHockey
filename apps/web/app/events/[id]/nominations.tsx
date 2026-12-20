"use client";
import { useCallback, useEffect, useState } from "react";
import { UserCheck } from "lucide-react";

import { api } from "../../../lib/api";
import { Actions, Button, Notice, Section, useToast, WhoSees } from "../../../lib/ui";
import t from "../../training/training.module.css";
import { MEMBERSHIP_KIND_L } from "../../../lib/labels";

interface Nominee { playerId: string; firstName: string; lastName: string; kind: "primary" | "secondary" | "guest"; eventsScope: "all" | "nominated"; invitedAnyway: boolean; nominated: boolean }

/**
 * M14: Nominieren am Termin (Trainerstab). Wer ohnehin eingeladen ist (alle Termine, ggf. in der Teilgruppe), steht als „eingeladen“ da;
 * alle anderen im Team (Zweitteam, Gast, andere Teilgruppe) lassen sich dazuholen. Neu Nominierte bekommen eine Einladung.
 */
export function Nominations({ eventId, cancelled, onChange }: { eventId: string; cancelled: boolean; onChange: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<Nominee[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => {
    api<Nominee[]>(`/events/${eventId}/nominations`).then((l) => { setList(l); setChosen(new Set(l.filter((p) => p.nominated).map((p) => p.playerId))); }).catch(() => setList(null));
  }, [eventId]);
  useEffect(() => { load(); }, [load]);
  // Nur zeigen, wenn es jemanden gibt, der erst durch eine Nominierung eingeladen wäre.
  if (!list || list.every((p) => p.invitedAnyway && !p.nominated)) return null;
  const others = list.filter((p) => !p.invitedAnyway || p.nominated);
  const invited = list.filter((p) => p.invitedAnyway).length;
  const dirty = others.some((p) => p.nominated !== chosen.has(p.playerId));

  async function save() {
    setSaving(true); setError("");
    try {
      const r = await api<{ added: number; removed: number }>(`/events/${eventId}/nominations`, { method: "PUT", body: { playerIds: [...chosen] } });
      toast.show(r.added && !r.removed ? `${r.added === 1 ? "1 Spieler" : `${r.added} Spieler`} nominiert, die Eltern bekommen eine Einladung.` : "Nominierung gespeichert.");
      load(); onChange();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <Section title="Nominieren">
      <p className={t.hint}>{invited === 1 ? "1 Spieler ist" : `${invited} Spieler sind`} ohnehin eingeladen. Hier holst du weitere Spieler aus dem Team dazu.</p>
      <ul className={t.checkList}>
        {others.map((p) => (
          <li key={p.playerId}>
            <label className={t.check}>
              <input type="checkbox" disabled={cancelled} checked={chosen.has(p.playerId)}
                onChange={(e) => setChosen((cur) => { const n = new Set(cur); if (e.target.checked) n.add(p.playerId); else n.delete(p.playerId); return n; })} />
              {p.firstName} {p.lastName}
              <span className={t.checkSub}>{p.kind !== "primary" ? MEMBERSHIP_KIND_L[p.kind] : p.eventsScope === "nominated" ? "nur nominierte Termine" : "andere Teilgruppe"}</span>
            </label>
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
      {!cancelled && <Actions><Button variant="primary" onPress={save} isDisabled={!dirty || saving}><UserCheck size={18} aria-hidden />Nominierung speichern</Button></Actions>}
      <WhoSees>Nominierte sehen den Termin und können zusagen. Nimmst du jemanden heraus, fallen seine Zusage und Mitfahrt weg.</WhoSees>
    </Section>
  );
}
