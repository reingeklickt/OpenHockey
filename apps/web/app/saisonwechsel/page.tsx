"use client";
import { useCallback, useEffect, useState } from "react";
import { api, useMe } from "../../lib/api";
import { Eye, RefreshCw } from "lucide-react";
import { Actions, Button, EmptyState, Field, Notice, Section, SelectField, Shell, Surface, Toggle, useConfirm } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { appLocale } from "../../lib/locale";

interface Season { id: string; name: string; startDate: string; endDate: string }
interface Team { id: string; name: string; ageGroup: string; archived: boolean; playerCount: number }
interface TeamPlan { fromTeamId: string; name: string; ageGroup: string; copyStaff: boolean; copySubgroups: boolean; skip: boolean }
interface Result {
  effectiveAt: string; moved: number; left: number; closedRequests: number; freed: { rsvps: number; helpers: number; rides: number };
  players: { playerId: string; firstName: string; lastName: string; fromTeamId: string; fromName: string; toName: string | null }[];
}

const deDate = (d: string) => d.split("-").reverse().join(".");

/** Saisonwechsel als Assistent: Teams fortführen, Aufrücken und Austritte festlegen, Vorschau, dann ausführen. */
export default function Saisonwechsel() {
  const me = useMe();
  const confirm = useConfirm();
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
  const when = (iso: string) => new Date(iso).toLocaleString(appLocale(), { timeZone: me?.club?.timezone ?? "Europe/Berlin", dateStyle: "medium", timeStyle: "short" }) + " Uhr";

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
      setPlans(ts.filter((t) => !t.archived).map((t) => ({ fromTeamId: t.id, name: t.name, ageGroup: t.ageGroup, copyStaff: true, copySubgroups: true, skip: false })));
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

  const previewNow = () => run(async () => setPreview(await api<Result>(`/seasons/${from}/rollover/preview`, { method: "POST", body: body() })));
  async function execute() {
    const ok = await confirm({ title: "Saisonwechsel jetzt ausführen?", danger: true, confirm: "Ausführen", message: "Kader werden übernommen und alte Teams archiviert. Das lässt sich nicht automatisch rückgängig machen." });
    if (ok) await run(async () => setDone(await api<Result>(`/seasons/${from}/rollover`, { method: "POST", body: body() })));
  }

  if (me && !me.canManagePlayers) return <Shell title="Saisonwechsel"><Notice tone="error">Nur für Admins und Kaderverantwortliche.</Notice></Shell>;
  if (done) return (
    <Shell title="Saisonwechsel">
      <Notice tone="success">Saisonwechsel durchgeführt, gültig ab {when(done.effectiveAt)}. {done.moved} Kaderplätze übernommen, {done.left} {done.left === 1 ? "Austritt" : "Austritte"}, {done.closedRequests} offene Wechselanträge erledigt.</Notice>
      <p><a href="/stammdaten">Zu den Stammdaten</a></p>
    </Shell>
  );
  return (
    <Shell title="Saisonwechsel">
      {error && <Notice tone="error">{error}</Notice>}
      <p className={s.lead}>Übernimmt die Kader in die neue Saison. Alte Teams werden ab Saisonstart archiviert, Termine werden nicht kopiert. Eine neue Saison legt der Admin unter Stammdaten an.</p>
      <Section title="1. Saisons wählen">
        <Surface className={s.two}>
          <SelectField label="Von Saison" value={from} onChange={(e) => setFrom(e.target.value)}>{seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
          <SelectField label="In Saison" value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }}>
            <option value="">bitte wählen</option>
            {seasons.filter((x) => x.id !== from).map((x) => <option key={x.id} value={x.id}>{x.name} (ab {deDate(x.startDate)})</option>)}
          </SelectField>
        </Surface>
        {seasons.length > 0 && seasons.every((x) => x.id === from) && (
          <Notice tone="info">Es gibt noch keine weitere Saison. {me?.canManageTeams ? <>Lege sie unter <a href="/stammdaten">Stammdaten</a> im Bereich „Saisons“ an.</> : "Der Admin legt sie unter Stammdaten an."}</Notice>
        )}
      </Section>

      <Section title="2. Teams fortführen">
        {plans.length === 0 ? <EmptyState icon={RefreshCw}>Keine aktiven Teams in dieser Saison.</EmptyState> : (
          <ul className={s.list}>
            {plans.map((p, i) => {
              const name = teams.find((t) => t.id === p.fromTeamId)?.name ?? "";
              return (
                <li key={p.fromTeamId} className={s.block}>
                  <Toggle label={`${name} fortführen`} checked={!p.skip} onChange={(v) => setPlan(i, { skip: !v })} />
                  {!p.skip && (
                    <div className={s.blockBody}>
                      <div className={s.two}>
                        <Field label="Name in der neuen Saison" value={p.name} onChange={(e) => setPlan(i, { name: e.target.value })} />
                        <Field label="Altersklasse in der neuen Saison" value={p.ageGroup} onChange={(e) => setPlan(i, { ageGroup: e.target.value })} />
                      </div>
                    </div>
                  )}
                  {!p.skip && <Toggle label="Trainerstab übernehmen" hint={me?.modules.includes("groups") ? "Gruppen des Teams (z. B. Betreuer) wandern mit. Ohne Haken bleiben sie bei der alten Saison." : undefined} checked={p.copyStaff} onChange={(v) => setPlan(i, { copyStaff: v })} />}
                  {!p.skip && <Toggle label="Teilgruppen übernehmen" hint="Mit den Spielern, die ins neue Team wechseln." checked={p.copySubgroups} onChange={(v) => setPlan(i, { copySubgroups: v })} />}
                </li>
              );
            })}
          </ul>
        )}
        <div className={s.gapTop}>
          <Actions><Button variant="primary" isDisabled={!to} onPress={previewNow}><Eye size={18} aria-hidden />Vorschau</Button>{!to && <span className={s.inlineHint}>Erst eine Zielsaison wählen.</span>}</Actions>
        </div>
      </Section>

      {preview && (
        <Section title="Spieler (Aufrücken und Austritte)">
          <p className={s.lead}>Gültig ab {when(preview.effectiveAt)}. Frei werden {preview.freed.rsvps} Zusagen, {preview.freed.helpers} Dienste und {preview.freed.rides} Mitfahrten nach diesem Zeitpunkt. {preview.closedRequests} offene Wechselanträge werden erledigt.</p>
          <ul className={s.list}>
            {preview.players.map((x) => {
              const key = `${x.playerId}|${x.fromTeamId}`;
              return (
                <li key={key} className={s.item}>
                  <div className={s.itemMain}><span className={s.itemTitle}>{x.firstName} {x.lastName}</span><span className={s.sub}>{x.fromName}</span></div>
                  <select aria-label={`Ziel für ${x.firstName}`} value={moves[key] ?? ""} onChange={(e) => { setMoves((m) => { const n = { ...m }; if (e.target.value) n[key] = e.target.value; else delete n[key]; return n; }); }}>
                    <option value="">Standard: {x.toName ?? "Austritt"}</option>
                    {plans.filter((p) => !p.skip).map((p) => <option key={p.fromTeamId} value={p.fromTeamId}>nach {p.name}</option>)}
                    <option value="leave">Austritt</option>
                  </select>
                </li>
              );
            })}
          </ul>
          <div className={s.gapTop}>
            <Actions>
              <Button onPress={previewNow}>Vorschau aktualisieren</Button>
              <Button variant="dangerSolid" onPress={execute}>Saisonwechsel ausführen</Button>
            </Actions>
          </div>
        </Section>
      )}
    </Shell>
  );
}
