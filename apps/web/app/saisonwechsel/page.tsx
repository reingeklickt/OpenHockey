"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api, useMe } from "../../lib/api";
import { Eye, RefreshCw, Save, Trash2 } from "lucide-react";
import { StaffPlan, dropKey, type StaffAdd, type StaffNow } from "./StaffPlan";
import { Actions, Button, EmptyState, Field, Notice, Section, SelectField, Shell, Surface, Toggle, useConfirm } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { appLocale, tx } from "../../lib/locale";
import { numericDay } from "../../lib/views";

interface Season { id: string; name: string; startDate: string; endDate: string }
interface Team { id: string; name: string; ageGroup: string; archived: boolean; playerCount: number; staff?: StaffNow[]; staffPlanned?: StaffNow[] }
interface TeamPlan { fromTeamId: string; name: string; ageGroup: string; copyStaff: boolean; copySubgroups: boolean; skip: boolean }
interface Plan {
  data: { teams: TeamPlan[]; moves: { playerId: string; fromTeamId: string; toFromTeamId: string | null }[]; staffDrop: { fromTeamId: string; userId: string; role: string }[]; staffAdd: StaffAdd[] };
  updatedAt: string; updatedByName: string | null; appliedAt: string | null; names: Record<string, string>; dropped: { teams: number; moves: number; staff: number };
}
interface Result {
  effectiveAt: string; staff?: { fromTeamId: string; userId: string; name: string; role: string }[]; moved: number; left: number; closedRequests: number; freed: { rsvps: number; helpers: number; rides: number };
  players: { playerId: string; firstName: string; lastName: string; fromTeamId: string; fromName: string; toName: string | null }[];
}


/** Saisonwechsel als Assistent: Teams fortführen, Aufrücken und Austritte festlegen, Vorschau, dann ausführen. */
export default function Saisonwechsel() {
  const tr = useTranslations("saisonwechsel");
  const ta = useTranslations("anschluesse");
  const me = useMe();
  const confirm = useConfirm();
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [teams, setTeams] = useState<Team[]>([]);
  const [plans, setPlans] = useState<TeamPlan[]>([]);
  const [moves, setMoves] = useState<Record<string, string>>({}); // key playerId|fromTeamId -> fromTeamId des Ziels oder "leave"
  const [preview, setPreview] = useState<Result | null>(null);
  // #94 Kaderplanung: Trainerstab planen und den ganzen Entwurf über Wochen speichern.
  const [staffDrop, setStaffDrop] = useState<Set<string>>(new Set());
  const [staffAdd, setStaffAdd] = useState<StaffAdd[]>([]);
  const [saved, setSaved] = useState<Plan | null>(null);
  const [savedNote, setSavedNote] = useState("");
  const [done, setDone] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const allowed = me === null ? null : me.canManagePlayers;
  // Zeitpunkt in der Zeitzone des Vereins, nicht des Geräts (der Wechsel gilt ab Saisonstart im Verein).
  const when = (iso: string) => tx()("allgemein.uhrSuffix", { time: new Date(iso).toLocaleString(appLocale(), { timeZone: me?.club?.timezone ?? "Europe/Berlin", dateStyle: "medium", timeStyle: "short" }) });

  useEffect(() => {
    if (!allowed) { if (allowed === false) setError(tr("nurFuerAdminsUnd")); return; }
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
      setMoves({}); setPreview(null); setStaffDrop(new Set()); setStaffAdd([]); setSaved(null);
    }).catch((e) => setError(e.message));
  }, [from]);

  // Gespeicherten Entwurf für das Saisonpaar laden und gleich die Vorschau zeigen (Spielerliste mit den geplanten Zielen).
  useEffect(() => {
    if (!from || !to || teams.length === 0) return;
    let stop = false;
    api<{ plan: Plan | null }>(`/seasons/${from}/rollover/plan?targetSeasonId=${to}`).then(async ({ plan }) => {
      if (stop) return;
      setSaved(plan); setSavedNote("");
      if (!plan) return;
      const byTeam = new Map(plan.data.teams.map((p) => [p.fromTeamId, p]));
      const nextPlans = teams.filter((x) => !x.archived).map((x) => byTeam.get(x.id) ?? { fromTeamId: x.id, name: x.name, ageGroup: x.ageGroup, copyStaff: true, copySubgroups: true, skip: false });
      const nextMoves = Object.fromEntries(plan.data.moves.map((m) => [`${m.playerId}|${m.fromTeamId}`, m.toFromTeamId ?? "leave"]));
      const nextAdd = plan.data.staffAdd.map((x) => ({ ...x, name: plan.names[x.userId] }));
      setPlans(nextPlans); setMoves(nextMoves);
      setStaffDrop(new Set(plan.data.staffDrop.map((x) => dropKey(x.fromTeamId, x.userId, x.role)))); setStaffAdd(nextAdd);
      try {
        const pv = await api<Result>(`/seasons/${from}/rollover/preview`, { method: "POST", body: { targetSeasonId: to, teams: nextPlans, moves: plan.data.moves, staffDrop: plan.data.staffDrop, staffAdd: plan.data.staffAdd } });
        if (!stop) setPreview(pv);
      } catch (e: any) { if (!stop) setError(e.message); }
    }).catch((e) => setError(e.message));
    return () => { stop = true; };
  }, [from, to, teams]);

  const body = useCallback(() => ({
    targetSeasonId: to,
    teams: plans,
    moves: Object.entries(moves).map(([k, v]) => { const [playerId, fromTeamId] = k.split("|"); return { playerId, fromTeamId, toFromTeamId: v === "leave" ? null : v }; }),
    staffDrop: [...staffDrop].map((k) => { const [fromTeamId, userId, role] = k.split("|"); return { fromTeamId, userId, role }; }),
    staffAdd: staffAdd.map(({ name: _n, ...x }) => x),
  }), [to, plans, moves, staffDrop, staffAdd]);

  const savePlan = () => run(async () => {
    await api(`/seasons/${from}/rollover/plan`, { method: "PUT", body: body() });
    setSavedNote(tr("plan.gespeichert"));
    const r = await api<{ plan: Plan | null }>(`/seasons/${from}/rollover/plan?targetSeasonId=${to}`);
    setSaved(r.plan);
  });
  async function discardPlan() {
    const ok = await confirm({ title: tr("plan.verwerfenFrage"), message: tr("plan.verwerfenText"), confirm: tr("plan.verwerfen"), danger: true });
    if (!ok) return;
    await run(async () => {
      await api(`/seasons/${from}/rollover/plan?targetSeasonId=${to}`, { method: "DELETE" });
      setSaved(null); setSavedNote(""); setMoves({}); setStaffDrop(new Set()); setStaffAdd([]); setPreview(null);
      setPlans(teams.filter((x) => !x.archived).map((x) => ({ fromTeamId: x.id, name: x.name, ageGroup: x.ageGroup, copyStaff: true, copySubgroups: true, skip: false })));
    });
  }

  const run = async (fn: () => Promise<void>) => { setError(""); try { await fn(); } catch (e: any) { setError(e.message); } };
  const setPlan = (i: number, patch: Partial<TeamPlan>) => { setPlans((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p))); setPreview(null); };

  const previewNow = () => run(async () => setPreview(await api<Result>(`/seasons/${from}/rollover/preview`, { method: "POST", body: body() })));
  async function execute() {
    const ok = await confirm({ title: tr("saisonwechselJetztAusfuehren"), danger: true, confirm: tr("ausfuehren"), message: tr("kaderWerdenUebernommenUnd") });
    if (ok) await run(async () => setDone(await api<Result>(`/seasons/${from}/rollover`, { method: "POST", body: body() })));
  }

  if (me && !me.canManagePlayers) return <Shell title={tr("saisonwechsel")}><Notice tone="error">{tr("nurFuerAdminsUnd")}</Notice></Shell>;
  if (done) return (
    <Shell title={tr("saisonwechsel")}>
      <Notice tone="success">{tr("saisonwechselDurchgefuehrtGueltigAb", { v1: when(done.effectiveAt), moved: done.moved, left: done.left })} {done.left === 1 ? tr("austritt") : tr("austritte")}{tr("offeneWechselantraegeErledigt", { closedRequests: done.closedRequests })}</Notice>
      {me?.modules.includes("connections") && <Notice tone="info">{ta("titel")}: {ta("jeSaison")}</Notice>}
      <p><a href="/stammdaten">{tr("zuDenStammdaten")}</a></p>
    </Shell>
  );
  return (
    <Shell title={tr("saisonwechsel")}>
      {error && <Notice tone="error">{error}</Notice>}
      <p className={s.lead}>{tr("uebernimmtDieKaderIn")}</p>
      <Section title={tr("n1SaisonsWaehlen")}>
        <Surface className={s.two}>
          <SelectField label={tr("vonSaison")} value={from} onChange={(e) => setFrom(e.target.value)}>{seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>
          <SelectField label={tr("inSaison")} value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }}>
            <option value="">{tr("bitteWaehlen")}</option>
            {seasons.filter((x) => x.id !== from).map((x) => <option key={x.id} value={x.id}>{tr("ab", { name: x.name, v2: numericDay(x.startDate) })}</option>)}
          </SelectField>
        </Surface>
        {seasons.length > 0 && seasons.every((x) => x.id === from) && (
          <Notice tone="info">{tr("esGibtNochKeine")}{" "}{me?.canManageTeams ? <>{tr("legeSieUnter")}{" "}<a href="/stammdaten">{tr("stammdaten")}</a>{" "}{tr("imBereichSaisonsAn")}</> : tr("derAdminLegtSie")}</Notice>
        )}
      </Section>

      {/* Vereinfachung 21.12. (N5): Schritt für Schritt, Teams und Spieler erst nach der Zielsaison. */}
      {!to ? (seasons.some((x) => x.id !== from) && <p className={s.inlineHint}>{tr("erstEineZielsaisonWaehlen")}</p>) : <>
      {saved && (
        <Notice tone={saved.appliedAt ? "success" : "info"}>
          {saved.appliedAt ? tr("plan.umgesetzt", { at: when(saved.appliedAt) }) : tr("plan.geladen", { at: when(saved.updatedAt), name: saved.updatedByName ?? "" })}
          {saved.dropped.teams + saved.dropped.moves + saved.dropped.staff > 0 && <> {tr("plan.veraltet", { n: saved.dropped.teams + saved.dropped.moves + saved.dropped.staff })}</>}
        </Notice>
      )}
      {savedNote && <Notice tone="success">{savedNote}</Notice>}
      <p className={s.lead}>{tr("plan.hinweis")}</p>
      <Section title={tr("n2TeamsFortfuehren")}>
        {plans.length === 0 ? <EmptyState icon={RefreshCw}>{tr("keineAktivenTeamsIn")}</EmptyState> : (
          <ul className={s.list}>
            {plans.map((p, i) => {
              const name = teams.find((t) => t.id === p.fromTeamId)?.name ?? "";
              return (
                <li key={p.fromTeamId} className={s.block}>
                  <Toggle label={tr("fortfuehren", { name })} checked={!p.skip} onChange={(v) => setPlan(i, { skip: !v })} />
                  {!p.skip && (
                    <div className={s.blockBody}>
                      <div className={s.two}>
                        <Field label={tr("nameInDerNeuen")} value={p.name} onChange={(e) => setPlan(i, { name: e.target.value })} />
                        <Field label={tr("altersklasseInDerNeuen")} value={p.ageGroup} onChange={(e) => setPlan(i, { ageGroup: e.target.value })} />
                      </div>
                    </div>
                  )}
                  {!p.skip && <Toggle label={tr("trainerstabUebernehmen")} hint={me?.modules.includes("groups") ? tr("gruppenDesTeamsZ") : undefined} checked={p.copyStaff} onChange={(v) => setPlan(i, { copyStaff: v })} />}
                  {!p.skip && (
                    <StaffPlan teamId={p.fromTeamId} copy={p.copyStaff} current={[...(teams.find((t) => t.id === p.fromTeamId)?.staff ?? []), ...(teams.find((t) => t.id === p.fromTeamId)?.staffPlanned ?? [])]}
                      drop={staffDrop} add={staffAdd} canAdd={!!me?.canManageTeams}
                      onDrop={(key, dropped) => { setStaffDrop((d) => { const n = new Set(d); if (dropped) n.add(key); else n.delete(key); return n; }); setPreview(null); }}
                      onAdd={(x) => { setStaffAdd((xs) => [...xs.filter((y) => dropKey(y.fromTeamId, y.userId, y.role) !== dropKey(x.fromTeamId, x.userId, x.role)), x]); setPreview(null); }}
                      onRemove={(x) => { setStaffAdd((xs) => xs.filter((y) => y !== x)); setPreview(null); }} />
                  )}
                  {!p.skip && <Toggle label={tr("teilgruppenUebernehmen")} hint={tr("mitDenSpielernDie")} checked={p.copySubgroups} onChange={(v) => setPlan(i, { copySubgroups: v })} />}
                </li>
              );
            })}
          </ul>
        )}
        <div className={s.gapTop}>
          <Actions>
            <Button variant="primary" onPress={previewNow}><Eye size={18} aria-hidden />{tr("vorschau")}</Button>
            <Button onPress={savePlan}><Save size={18} aria-hidden />{tr("plan.speichern")}</Button>
            {saved && <Button variant="danger" onPress={discardPlan}><Trash2 size={18} aria-hidden />{tr("plan.verwerfen")}</Button>}
          </Actions>
        </div>
      </Section>

      {preview && (
        <Section title={tr("spielerAufrueckenUndAustritte")}>
          {preview.staff && preview.staff.length > 0 && (
            <p className={s.lead}>{tr("plan.stabVorschau")}{" "}{plans.filter((p) => !p.skip).map((p) => `${p.name}: ${preview.staff!.filter((x) => x.fromTeamId === p.fromTeamId).map((x) => x.name).join(", ") || "–"}`).join("; ")}</p>
          )}
          <p className={s.lead}>{tr("gueltigAbFreiWerden", { v1: when(preview.effectiveAt), rsvps: preview.freed.rsvps, helpers: preview.freed.helpers, rides: preview.freed.rides, closedRequests: preview.closedRequests })}</p>
          <ul className={s.list}>
            {preview.players.map((x) => {
              const key = `${x.playerId}|${x.fromTeamId}`;
              return (
                <li key={key} className={s.item}>
                  <div className={s.itemMain}><span className={s.itemTitle}>{x.firstName} {x.lastName}</span><span className={s.sub}>{x.fromName}</span></div>
                  <select aria-label={tr("zielFuer", { firstName: x.firstName })} value={moves[key] ?? ""} onChange={(e) => { setMoves((m) => { const n = { ...m }; if (e.target.value) n[key] = e.target.value; else delete n[key]; return n; }); }}>
                    <option value="">{tr("standard")}{" "}{x.toName ?? tr("austritt")}</option>
                    {plans.filter((p) => !p.skip).map((p) => <option key={p.fromTeamId} value={p.fromTeamId}>{tr("nach", { name: p.name })}</option>)}
                    <option value="leave">{tr("austritt")}</option>
                  </select>
                </li>
              );
            })}
          </ul>
          <div className={s.gapTop}>
            <Actions>
              <Button onPress={previewNow}>{tr("vorschauAktualisieren")}</Button>
              <Button onPress={savePlan}><Save size={18} aria-hidden />{tr("plan.speichern")}</Button>
              <Button variant="dangerSolid" onPress={execute}>{tr("saisonwechselAusfuehren")}</Button>
            </Actions>
          </div>
        </Section>
      )}
      </>}
    </Shell>
  );
}
