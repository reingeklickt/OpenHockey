"use client";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, ArrowRight } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, useConfirm, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";

interface Req { id: string; playerName: string; fromTeamName: string; toTeamName: string; status: string; requestedBy: string; note: string | null; createdAt: string }
interface Options { teams: { id: string; name: string }[]; fromTeams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string; teamId: string }[] }
const STATUS: Record<string, string> = { requested: "Offen", approved: "Genehmigt", rejected: "Abgelehnt" };
const TONE = { requested: "warning", approved: "success", rejected: "error" } as const;
const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

export default function Transfers() {
  const me = useMe();
  const confirm = useConfirm();
  const [list, setList] = useState<{ canDecide: boolean; requests: Req[] } | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [from, setFrom] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const allowed = me === null ? null : me.canTransfer;
  const load = useCallback(async () => {
    if (!allowed) { if (allowed === false) setError("Nur für Trainer und Kaderverantwortliche."); return; }
    try {
      setList(await api("/transfer-requests"));
      setOpts(await api<Options>("/transfer-requests/options").catch(() => null));
    } catch (e: any) { setError(e.status === 403 ? "Nur für Trainer und Kaderverantwortliche." : e.message); }
  }, [allowed]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { setError(""); setInfo(""); try { await fn(); await load(); } catch (e: any) { setError(e.message); } };
  const fromId = from || opts?.fromTeams[0]?.id || "";

  async function approve(r: Req) {
    const ok = await confirm({
      title: `Wechsel von ${r.playerName} genehmigen?`, confirm: "Genehmigen",
      message: `Zusagen, Helferdienste und Mitfahrten für künftige Termine von ${r.fromTeamName} werden zurückgesetzt, die Eltern bekommen eine Mail.`,
    });
    if (!ok) return;
    await act(async () => {
      const res = await api<{ freed?: { rsvps: number; helpers: number; rides: number } }>(`/transfer-requests/${r.id}/decide`, { method: "POST", body: { approve: true } });
      if (res.freed) setInfo(`Wechsel durchgeführt. Zurückgesetzt: ${n(res.freed.rsvps, "Zusage", "Zusagen")}, ${n(res.freed.helpers, "Helferdienst", "Helferdienste")}, ${n(res.freed.rides, "Mitfahrt", "Mitfahrten")}.`);
    });
  }

  return (
    <Shell title="Teamwechsel">
      {error && <Notice tone="error">{error}</Notice>}
      {info && <Notice tone="success">{info}</Notice>}
      {opts && opts.fromTeams.length > 0 && (
        <Section title="Wechsel beantragen">
          <Surface as="form" className={s.form} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            act(() => api("/transfer-requests", { method: "POST", body: { playerId: f.get("player"), fromTeamId: fromId, toTeamId: f.get("to"), note: String(f.get("note") || "") || undefined } }).then(() => setInfo("Antrag gestellt. Die Kaderverantwortlichen entscheiden.")));
          }}>
            <div className={s.three}>
              <SelectField label="Aus Team" value={fromId} onChange={(e) => setFrom(e.target.value)}>{opts.fromTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
              <SelectField label="Spieler" name="player" required>{opts.players.filter((p) => p.teamId === fromId).map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</SelectField>
              <SelectField label="In Team" name="to" required>{opts.teams.filter((t) => t.id !== fromId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
            </div>
            <Field label="Begründung (optional)" name="note" maxLength={300} hint="Bitte keine Gesundheitsdaten." />
            <Actions><Button variant="primary" type="submit"><ArrowLeftRight size={18} aria-hidden />Beantragen</Button></Actions>
          </Surface>
        </Section>
      )}
      <Section title="Anträge">
        {list === null ? (error ? null : <Loading />) : list.requests.length === 0 ? <EmptyState icon={ArrowLeftRight}>Keine Anträge.</EmptyState> : (
          <ul className={s.list}>
            {list.requests.map((r) => (
              <li key={r.id} className={s.item}>
                <div className={s.itemMain}>
                  <span><b>{r.playerName}</b>: {r.fromTeamName} → {r.toTeamName}</span>
                  {r.note && <span className={s.sub}>{r.note}</span>}
                </div>
                <StatusPill tone={TONE[r.status as keyof typeof TONE] ?? "neutral"}>{STATUS[r.status]}</StatusPill>
                {list.canDecide && r.status === "requested" && (
                  <Actions>
                    {r.requestedBy !== me?.user.id && <Button variant="primary" onPress={() => approve(r)}><ArrowRight size={18} aria-hidden />Genehmigen</Button>}
                    <Button onPress={() => act(() => api(`/transfer-requests/${r.id}/decide`, { method: "POST", body: { approve: false } }))}>Ablehnen</Button>
                  </Actions>
                )}
              </li>
            ))}
          </ul>
        )}
        <WhoSees>Anträge sehen Trainer der beteiligten Teams und die Kaderverantwortlichen.</WhoSees>
      </Section>
    </Shell>
  );
}
