"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ListChecks, UserCheck } from "lucide-react";

import { api } from "../../../lib/api";
import { Actions, Button, Notice, Section, useConfirm, useToast, WhoSees } from "../../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../../lib/section-load";
import t from "../../training/training.module.css";
import { MEMBERSHIP_KIND_L } from "../../../lib/labels";
import { audienceBody, NOMINATED } from "../../../lib/Subgroups";

interface Nominee { playerId: string; firstName: string; lastName: string; kind: "primary" | "secondary" | "guest"; eventsScope: "all" | "nominated"; invitedAnyway: boolean; nominated: boolean }

/**
 * M14: Nominieren am Termin (Trainerstab). Wer ohnehin eingeladen ist (alle Termine, ggf. in der Teilgruppe), steht als „eingeladen“ da;
 * alle anderen im Team (Zweitteam, Gast, andere Teilgruppe) lassen sich dazuholen. Neu Nominierte bekommen eine Einladung.
 * Lädt der Termin nur Nominierte ein, steht hier das ganze Team zur Auswahl. Bei kommenden Spielen und Turnieren (`match`), zu denen
 * alle eingeladen sind, bietet der Abschnitt das Umstellen an.
 */
export function Nominations({ eventId, nominatedOnly, match, cancelled, onChange }: { eventId: string; nominatedOnly: boolean; match: boolean; cancelled: boolean; onChange: () => void }) {
  const tr = useTranslations("termin.nominieren");
  const toast = useToast();
  const confirm = useConfirm();
  const [list, setList] = useState<Nominee[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const loading = useSectionLoad();
  const load = useCallback(() => {
    api<Nominee[]>(`/events/${eventId}/nominations`).then((l) => { setList(l); setChosen(new Set(l.filter((p) => p.nominated).map((p) => p.playerId))); }).catch((e) => { setList(null); loading.fail(e); });
  }, [eventId, nominatedOnly]);
  useEffect(() => { load(); }, [load]);
  // Nach dem Anlegen führt der Link hierher; der Abschnitt entsteht erst mit den Daten, der Browser springt dann nicht mehr selbst.
  const loaded = list !== null;
  // Der Anker gilt nur einmal: Nach „Termin ändern“ entsteht der Abschnitt neu und spränge sonst wieder hierher.
  useEffect(() => {
    if (!loaded || window.location.hash !== "#nominieren") return;
    document.getElementById("nominieren")?.scrollIntoView();
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [loaded]);
  if (loading.error) return <SectionLoadError title={tr("nominieren")} load={loading} retry={load} />;
  if (!list) return null;
  const nobodyToAdd = list.every((p) => p.invitedAnyway && !p.nominated);
  const canRestrict = match && !nominatedOnly && !cancelled && list.length > 0;
  // Nur zeigen, wenn es jemanden gibt, der erst durch eine Nominierung eingeladen wäre, oder ein Kader für ein Spiel zu wählen ist.
  if (!nominatedOnly && nobodyToAdd && !canRestrict) return null;
  const others = list.filter((p) => !p.invitedAnyway || p.nominated);
  const invited = list.filter((p) => p.invitedAnyway).length;
  const dirty = others.some((p) => p.nominated !== chosen.has(p.playerId));

  async function save() {
    setSaving(true); setError("");
    try {
      const r = await api<{ added: number; removed: number }>(`/events/${eventId}/nominations`, { method: "PUT", body: { playerIds: [...chosen], expected: (list ?? []).filter((p) => p.nominated).map((p) => p.playerId) } });
      toast.show(r.added && !r.removed ? tr("nominiertDieElternBekommen", { v1: tr("spieler", { count: r.added }) }) : tr("nominierungGespeichert"));
      load(); onChange();
    } catch (e: any) { setError(e.message); if (e.status === 409) load(); } finally { setSaving(false); }
  }

  async function restrict() {
    if (!await confirm({ title: tr("umstellenFrage"), message: tr("umstellenText"), confirm: tr("umstellen") })) return;
    setSaving(true); setError("");
    try { await api(`/events/${eventId}`, { method: "PATCH", body: audienceBody(NOMINATED) }); onChange(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  }
  const restrictButton = canRestrict && <Button onPress={restrict} isDisabled={saving}><ListChecks size={18} aria-hidden />{tr("umstellen")}</Button>;

  if (!nominatedOnly && nobodyToAdd) return (
    <Section anchor="nominieren" title={tr("nominieren")}>
      <p className={`${t.hint} ${t.hintAbove}`}>{tr("alleEingeladen")}</p>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>{restrictButton}</Actions>
    </Section>
  );

  return (
    <Section anchor="nominieren" title={tr("nominieren")}>
      {nominatedOnly
        ? <p className={`${t.hint} ${t.hintAbove}`} role="status">{tr("nurNominierteZaehler", { count: chosen.size, total: others.length })}</p>
        : <p className={t.hint}>{tr("spielerSind", { count: invited })}{" "}{tr("ohnehinEingeladenHierHolst")}</p>}
      {nominatedOnly && !cancelled && others.length > 0 && (
        <Actions>
          <Button onPress={() => setChosen(new Set(others.map((p) => p.playerId)))} isDisabled={chosen.size === others.length}>{tr("alleWaehlen")}</Button>
          <Button onPress={() => setChosen(new Set())} isDisabled={chosen.size === 0}>{tr("keinenWaehlen")}</Button>
        </Actions>
      )}
      <ul className={t.checkList}>
        {others.map((p) => (
          <li key={p.playerId}>
            <label className={t.check}>
              <input type="checkbox" disabled={cancelled} checked={chosen.has(p.playerId)}
                onChange={(e) => setChosen((cur) => { const n = new Set(cur); if (e.target.checked) n.add(p.playerId); else n.delete(p.playerId); return n; })} />
              {p.firstName} {p.lastName}
              <span className={t.checkSub}>{p.kind !== "primary" ? MEMBERSHIP_KIND_L[p.kind] : p.eventsScope === "nominated" ? tr("nurNominierteTermine") : nominatedOnly ? "" : tr("andereTeilgruppe")}</span>
            </label>
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
      {!cancelled && <Actions><Button variant="primary" onPress={save} isDisabled={!dirty || saving}><UserCheck size={18} aria-hidden />{tr("nominierungSpeichern")}</Button>{restrictButton}</Actions>}
      <WhoSees>{tr("nominierteSehenDenTermin")}</WhoSees>
    </Section>
  );
}
