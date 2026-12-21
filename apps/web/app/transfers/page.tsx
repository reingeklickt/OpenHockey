"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, ArrowRight } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, useConfirm, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { localizedAt } from "../../lib/labels";

interface Req { id: string; playerName: string; fromTeamName: string; toTeamName: string; status: string; requestedBy: string; note: string | null; createdAt: string }
interface Options { teams: { id: string; name: string }[]; fromTeams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string; teamId: string }[] }
const STATUS = localizedAt("transfers.status", ["requested", "approved", "rejected"] as const) as Readonly<Record<string, string>>;
const TONE = { requested: "warning", approved: "success", rejected: "error" } as const;
const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

export default function Transfers() {
  const tr = useTranslations("transfers");
  const ta = useTranslations("allgemein");
  const me = useMe();
  const confirm = useConfirm();
  const [list, setList] = useState<{ canDecide: boolean; requests: Req[] } | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [from, setFrom] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const allowed = me === null ? null : me.canTransfer;
  const load = useCallback(async () => {
    if (!allowed) { if (allowed === false) setError(tr("nurFuerTrainerUnd")); return; }
    try {
      setList(await api("/transfer-requests"));
      setOpts(await api<Options>("/transfer-requests/options").catch(() => null));
    } catch (e: any) { setError(e.status === 403 ? tr("nurFuerTrainerUnd") : e.message); }
  }, [allowed]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { setError(""); setInfo(""); try { await fn(); await load(); } catch (e: any) { setError(e.message); } };
  const fromId = from || opts?.fromTeams[0]?.id || "";

  async function approve(r: Req) {
    const ok = await confirm({
      title: tr("wechselVonGenehmigen", { playerName: r.playerName }), confirm: tr("genehmigen"),
      message: tr("zusagenHelferdiensteUndMitfahrten", { fromTeamName: r.fromTeamName }),
    });
    if (!ok) return;
    await act(async () => {
      const res = await api<{ freed?: { rsvps: number; helpers: number; rides: number } }>(`/transfer-requests/${r.id}/decide`, { method: "POST", body: { approve: true } });
      if (res.freed) setInfo(tr("wechselDurchgefuehrtZurueckgesetzt", { v1: n(res.freed.rsvps, tr("zusage"), tr("zusagen")), v2: n(res.freed.helpers, tr("helferdienst"), tr("helferdienste")), v3: n(res.freed.rides, tr("mitfahrt"), tr("mitfahrten")) }));
    });
  }

  return (
    <Shell title={tr("teamwechsel")}>
      {error && <Notice tone="error">{error}</Notice>}
      {info && <Notice tone="success">{info}</Notice>}
      <Section title={tr("antraege")}>
        {list === null ? (error ? null : <Loading />) : list.requests.length === 0 ? <EmptyState icon={ArrowLeftRight}>{tr("keineAntraege")}</EmptyState> : (
          <ul className={s.list}>
            {list.requests.map((r) => (
              <li key={r.id} className={s.item}>
                <div className={s.itemMain}>
                  <span><b>{r.playerName}</b>: {r.fromTeamName} → {r.toTeamName}</span>
                  {r.note && <span className={s.sub}>{r.note}</span>}
                  {list.canDecide && r.status === "requested" && r.requestedBy === me?.user.id && <span className={s.sub}>{tr("eigenerAntragAnderePerson")}</span>}
                </div>
                <StatusPill tone={TONE[r.status as keyof typeof TONE] ?? "neutral"}>{STATUS[r.status]}</StatusPill>
                {list.canDecide && r.status === "requested" && (
                  <Actions>
                    {r.requestedBy !== me?.user.id && <Button variant="primary" onPress={() => approve(r)}><ArrowRight size={18} aria-hidden />{tr("genehmigen")}</Button>}
                    <Button onPress={() => act(() => api(`/transfer-requests/${r.id}/decide`, { method: "POST", body: { approve: false } }))}>{tr("ablehnen")}</Button>
                  </Actions>
                )}
              </li>
            ))}
          </ul>
        )}
        <WhoSees>{tr("antraegeSehenTrainerDer")}</WhoSees>
      </Section>
      {/* Vereinfachung 21.12. (N4): erst die Anträge, das Formular öffnet der Knopf. */}
      {opts && opts.fromTeams.length > 0 && (
        <Section title={tr("wechselBeantragen")}>
          {!asking ? <Actions><Button variant="primary" onPress={() => setAsking(true)}><ArrowLeftRight size={18} aria-hidden />{tr("wechselBeantragen")}</Button></Actions> : <Surface as="form" className={s.form} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            act(() => api("/transfer-requests", { method: "POST", body: { playerId: f.get("player"), fromTeamId: fromId, toTeamId: f.get("to"), note: String(f.get("note") || "") || undefined } }).then(() => { setInfo(tr("antragGestelltDieKaderverantwortlichen")); setAsking(false); }));
          }}>
            <div className={s.three}>
              <SelectField label={tr("ausTeam")} value={fromId} onChange={(e) => setFrom(e.target.value)}>{opts.fromTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
              <SelectField label={tr("spieler")} name="player" required>{opts.players.filter((p) => p.teamId === fromId).map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</SelectField>
              <SelectField label={tr("inTeam")} name="to" required>{opts.teams.filter((t) => t.id !== fromId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
            </div>
            <Field label={tr("begruendungOptional")} name="note" maxLength={300} hint={tr("bitteKeineGesundheitsdaten")} />
            <Actions><Button variant="primary" type="submit"><ArrowLeftRight size={18} aria-hidden />{tr("beantragen")}</Button><Button type="button" onPress={() => setAsking(false)}>{ta("abbrechen")}</Button></Actions>
          </Surface>}
        </Section>
      )}
    </Shell>
  );
}
