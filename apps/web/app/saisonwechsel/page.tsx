"use client";
import { useCallback, useEffect, useState } from "react";
import { api, useMe } from "../../lib/api";
import { btn, card, field, Shell } from "../../lib/ui";

interface Season { id: string; name: string; startDate: string; endDate: string }
interface Team { id: string; name: string; ageGroup: string; archived: boolean; playerCount: number }
interface TeamPlan { fromTeamId: string; name: string; ageGroup: string; copyStaff: boolean; skip: boolean }
interface Result {
  effectiveAt: string; moved: number; left: number; closedRequests: number; freed: { rsvps: number; helpers: number; rides: number };
  players: { playerId: string; firstName: string; lastName: string; fromTeamId: string; fromName: string; toName: string | null }[];
}

const deDate = (d: string) => d.split("-").reverse().join(".");

/** Saisonwechsel als Assistent: Teams fortführen, Aufrücken und Austritte festlegen, Vorschau, dann ausführen. */
export default function Saisonwechsel() {
  const me = useMe();
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [teams, setTeams] = useState<Team[]>([]);
  const [plans, setPlans] = useState<TeamPlan[]>([]);
  const [moves, setMoves] = useState<Record<string, string>>({}); // key playerId|fromTeamId -> fromTeamId des Ziels oder "leave"
  const [preview, setPreview] = useState<Result | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const allowed = me === null ? null : me.canManagePlayers;
  // Zeitpunkt in der Zeitzone des Vereins, nicht des Geräts (der Wechsel gilt ab Saisonstart im Verein).
  const when = (iso: string) => new Date(iso).toLocaleString("de-DE", { timeZone: me?.club?.timezone ?? "Europe/Berlin", dateStyle: "medium", timeStyle: "short" }) + " Uhr";

  useEffect(() => {
    if (!allowed) { if (allowed === false) setError("Nur für Admins und Kaderverantwortliche."); return; }
    api<Season[]>("/seasons").then((ss) => {
      setSeasons(ss);
      const today = new Date().toISOString().slice(0, 10);
      const cur = ss.find((x) => x.startDate <= today && today <= x.endDate) ?? ss[0];
      setFrom(cur?.id ?? "");
      setTo(ss.find((x) => cur && x.startDate > cur.startDate)?.id ?? "");
    }).catch((e) => setError(e.message));
  }, [allowed]);

  useEffect(() => {
    if (!from) return;
    api<Team[]>(`/teams?seasonId=${from}`).then((ts) => {
      setTeams(ts);
      setPlans(ts.filter((t) => !t.archived).map((t) => ({ fromTeamId: t.id, name: t.name, ageGroup: t.ageGroup, copyStaff: true, skip: false })));
      setMoves({}); setPreview(null);
    }).catch((e) => setError(e.message));
  }, [from]);

  const body = useCallback(() => ({
    targetSeasonId: to,
    teams: plans,
    moves: Object.entries(moves).map(([k, v]) => { const [playerId, fromTeamId] = k.split("|"); return { playerId, fromTeamId, toFromTeamId: v === "leave" ? null : v }; }),
  }), [to, plans, moves]);

  const run = async (fn: () => Promise<void>) => { setError(""); try { await fn(); } catch (e: any) { setError(e.message); } };
  const setPlan = (i: number, patch: Partial<TeamPlan>) => { setPlans((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p))); setPreview(null); };

  if (me && !me.canManagePlayers) return <Shell title="Saisonwechsel"><p role="alert">Nur für Admins und Kaderverantwortliche.</p></Shell>;
  if (done) return (
    <Shell title="Saisonwechsel">
      <p role="status">Saisonwechsel durchgeführt, gültig ab {when(done.effectiveAt)}. {done.moved} Kaderplätze übernommen, {done.left} {done.left === 1 ? "Austritt" : "Austritte"}, {done.closedRequests} offene Wechselanträge erledigt.</p>
      <p><a href="/stammdaten">Zu den Stammdaten</a></p>
    </Shell>
  );
  return (
    <Shell title="Saisonwechsel">
      {error && <p role="alert" style={{ color: "var(--c-error)" }}>{error}</p>}
      <p>Übernimmt die Kader in die neue Saison. Alte Teams werden ab Saisonstart archiviert, Termine werden nicht kopiert. Eine neue Saison legt der Admin unter Stammdaten an.</p>
      <label>Von Saison <select style={field} value={from} onChange={(e) => setFrom(e.target.value)}>{seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>In Saison <select style={field} value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }}>
        <option value="">bitte wählen</option>
        {seasons.filter((x) => x.id !== from).map((x) => <option key={x.id} value={x.id}>{x.name} (ab {deDate(x.startDate)})</option>)}
      </select></label>

      <h2>Teams fortführen</h2>
      {plans.length === 0 && <p>Keine aktiven Teams in dieser Saison.</p>}
      {plans.map((p, i) => (
        <div key={p.fromTeamId} style={{ ...card, display: "grid", gap: 6 }}>
          <b>{teams.find((t) => t.id === p.fromTeamId)?.name}</b>
          <label style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 44 }}><input type="checkbox" checked={!p.skip} onChange={(e) => setPlan(i, { skip: !e.target.checked })} /> fortführen</label>
          {!p.skip && (<>
            <input style={field} value={p.name} aria-label="Name in der neuen Saison" onChange={(e) => setPlan(i, { name: e.target.value })} />
            <input style={field} value={p.ageGroup} aria-label="Altersklasse in der neuen Saison" onChange={(e) => setPlan(i, { ageGroup: e.target.value })} />
            <label style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 44 }}><input type="checkbox" checked={p.copyStaff} onChange={(e) => setPlan(i, { copyStaff: e.target.checked })} /> Trainerstab übernehmen</label>
          </>)}
        </div>
      ))}

      <button style={btn} disabled={!to} onClick={() => run(async () => setPreview(await api<Result>(`/seasons/${from}/rollover/preview`, { method: "POST", body: body() })))}>Vorschau</button>

      {preview && (<>
        <h2>Spieler (Aufrücken und Austritte)</h2>
        <p>Gültig ab {when(preview.effectiveAt)}. Frei werden {preview.freed.rsvps} Zusagen, {preview.freed.helpers} Dienste und {preview.freed.rides} Mitfahrten nach diesem Zeitpunkt. {preview.closedRequests} offene Wechselanträge werden erledigt.</p>
        {preview.players.map((x) => {
          const key = `${x.playerId}|${x.fromTeamId}`;
          return (
            <div key={key} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", borderBottom: "1px solid var(--c-separator)", padding: "4px 0" }}>
              <span style={{ minWidth: 180 }}>{x.firstName} {x.lastName} ({x.fromName})</span>
              <select style={{ ...field, width: "auto" }} aria-label={`Ziel für ${x.firstName}`} value={moves[key] ?? ""} onChange={(e) => { setMoves((m) => { const n = { ...m }; if (e.target.value) n[key] = e.target.value; else delete n[key]; return n; }); }}>
                <option value="">Standard: {x.toName ?? "Austritt"}</option>
                {plans.filter((p) => !p.skip).map((p) => <option key={p.fromTeamId} value={p.fromTeamId}>nach {p.name}</option>)}
                <option value="leave">Austritt</option>
              </select>
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button style={btn} onClick={() => run(async () => setPreview(await api<Result>(`/seasons/${from}/rollover/preview`, { method: "POST", body: body() })))}>Vorschau aktualisieren</button>
          <button style={btn} onClick={() => confirm("Saisonwechsel jetzt ausführen? Das lässt sich nicht automatisch rückgängig machen.") &&
            run(async () => setDone(await api<Result>(`/seasons/${from}/rollover`, { method: "POST", body: body() })))}>Saisonwechsel ausführen</button>
        </div>
      </>)}
    </Shell>
  );
}
