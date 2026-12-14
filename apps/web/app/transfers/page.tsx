"use client";
import { useCallback, useEffect, useState } from "react";
import { api, useMe } from "../../lib/api";
import { btn, card, field, Shell } from "../../lib/ui";

interface Req { id: string; playerName: string; fromTeamName: string; toTeamName: string; status: string; requestedBy: string; note: string | null; createdAt: string }
interface Options { teams: { id: string; name: string }[]; fromTeams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string; teamId: string }[] }
const STATUS: Record<string, string> = { requested: "Offen", approved: "Genehmigt", rejected: "Abgelehnt" };

export default function Transfers() {
  const me = useMe();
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

  return (
    <Shell title="Teamwechsel">
      {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      {info && <p role="status">{info}</p>}
      {opts && opts.fromTeams.length > 0 && (
        <form style={{ ...card, display: "grid", gap: 8 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act(() => api("/transfer-requests", { method: "POST", body: { playerId: f.get("player"), fromTeamId: fromId, toTeamId: f.get("to"), note: String(f.get("note") || "") || undefined } }).then(() => setInfo("Antrag gestellt. Die Kaderverantwortlichen entscheiden.")));
        }}>
          <b>Wechsel beantragen</b>
          <label>Aus Team <select style={field} value={fromId} onChange={(e) => setFrom(e.target.value)}>{opts.fromTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>Spieler <select style={field} name="player" required>{opts.players.filter((p) => p.teamId === fromId).map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select></label>
          <label>In Team <select style={field} name="to" required>{opts.teams.filter((t) => t.id !== fromId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>Begründung (ohne Gesundheitsdaten) <input style={field} name="note" maxLength={300} /></label>
          <button style={btn} type="submit">Beantragen</button>
        </form>
      )}
      <h2>Anträge</h2>
      {list === null ? (error ? null : <p>Lade ...</p>) : list.requests.length === 0 ? <p>Keine Anträge.</p> : list.requests.map((r) => (
        <div key={r.id} style={card}>
          <b>{r.playerName}</b>: {r.fromTeamName} → {r.toTeamName} · {STATUS[r.status]}
          {r.note && <div style={{ fontSize: 14 }}>{r.note}</div>}
          {list.canDecide && r.status === "requested" && (
            <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              {r.requestedBy !== me?.user.id && <button style={btn} onClick={() => confirm(`Wechsel von ${r.playerName} genehmigen? Zusagen, Helferdienste und Mitfahrten für künftige Termine von ${r.fromTeamName} werden zurückgesetzt, die Eltern bekommen eine Mail.`) &&
                act(async () => { const res = await api<{ freed?: { rsvps: number; helpers: number; rides: number } }>(`/transfer-requests/${r.id}/decide`, { method: "POST", body: { approve: true } }); if (res.freed) setInfo(`Wechsel durchgeführt. Zurückgesetzt: ${res.freed.rsvps} ${res.freed.rsvps === 1 ? "Zusage" : "Zusagen"}, ${res.freed.helpers} ${res.freed.helpers === 1 ? "Helferdienst" : "Helferdienste"}, ${res.freed.rides} ${res.freed.rides === 1 ? "Mitfahrt" : "Mitfahrten"}.`); })}>Genehmigen</button>}
              <button style={btn} onClick={() => act(() => api(`/transfer-requests/${r.id}/decide`, { method: "POST", body: { approve: false } }))}>Ablehnen</button>
            </div>
          )}
        </div>
      ))}
    </Shell>
  );
}
