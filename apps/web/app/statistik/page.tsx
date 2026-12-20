"use client";
import { useEffect, useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { formatStat, LIVE_BUTTONS, shownColumns, type StatSettings } from "@openhockey/shared";
import { api, fmt, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Loading, Notice, Section, SelectField, Segmented, Shell, Stat, Stats, Toggle, useToast, WhoSees } from "../../lib/ui";
import { getParam, setParams } from "../../lib/views";
import { periodLabel, scoreText } from "../spiele/events";
import st from "./statistik.module.css";
import { LIVE_BUTTON_L } from "../../lib/labels";

type View = "feld" | "tor" | "team" | "einstellungen";
type Values = Record<string, number | null>;
interface Metric { key: string; name: string; short: string; unit: string | null; valueType: string; better: string; scope: string; positions: string[]; standard: boolean; archived: boolean }
interface PlayerRow { playerId: string; name: string; number: number | null; position: string | null; mine: boolean; goalie: boolean; values: Values }
interface StatsResponse {
  team: { id: string; name: string }; complete: boolean; canManage: boolean; settings: StatSettings;
  competitions: { id: string; name: string; archived: boolean }[]; metrics: Metric[];
  skaters: PlayerRow[]; goalies: PlayerRow[]; teamValues: Values; periods: { period: number; for: number; against: number }[]; regularPeriods: number | null;
  games: { id: string; startsAt: string; opponent: string; home: boolean | null; competition: string | null; score: { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null } | null; result: string | null; values: Values }[];
}
interface SettingsResponse { canManage: boolean; settings: StatSettings; metrics: Metric[]; tallies: { key: string; name: string; short: string; tallyKey: string }[] }

const RESULT_DE: Record<string, string> = { win: "Sieg", tie: "Unentschieden", loss: "Niederlage", otl: "Niederlage n. V./n. P." };
const show = (m: Metric, v: number | null | undefined) => (m.key.endsWith("plus_minus") && v ? (v > 0 ? `+${v}` : `−${-v}`) : formatStat(v, m.valueType));

/**
 * M15 Teil C: Statistik je Team aus den beendeten Spielen (Feldspieler, Torhüter, Team) und Einstellungen je Team.
 * Was jemand sieht, entscheidet der Server (D4: Spieler und Eltern je nach Schalter nur die eigenen Zeilen).
 */
export default function Statistik() {
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = useMemo(() => me?.teams ?? [], [me]);
  const [team, setTeam] = useState<string | null>(null);
  const [competition, setCompetition] = useState("");
  const [view, setView] = useState<View>("feld");
  const [data, setData] = useState<StatsResponse | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((x) => x.id === wanted)?.id ?? teams.find((x) => !x.archived)?.id ?? teams[0]?.id ?? "");
    const v = getParam("ansicht") as View | null;
    if (v && ["feld", "tor", "team", "einstellungen"].includes(v)) setView(v);
  }, [me, team, teams]);

  useEffect(() => {
    if (team) setParams({ team, ansicht: view });
  }, [team, view]);

  useEffect(() => {
    if (!team) return;
    let stale = false;
    setData(null); setError("");
    api<StatsResponse>(`/teams/${team}/stats${competition ? `?competition=${competition}` : ""}`)
      .then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [team, competition, reload]);

  if (me && !me.modules.includes("games")) return <Shell title="Statistik"><Notice tone="info">Das Modul Spiele und Statistik ist im Verein ausgeschaltet.</Notice></Shell>;

  const views = [
    { id: "feld" as const, label: "Feldspieler" }, { id: "tor" as const, label: "Torhüter" }, { id: "team" as const, label: "Team" },
    ...(data?.canManage ? [{ id: "einstellungen" as const, label: "Einstellungen" }] : []),
  ];
  const shown = views.find((v) => v.id === view)?.id ?? "feld";

  return (
    <Shell title="Statistik" area="spiele">
      {me && teams.length === 0 ? <EmptyState icon={BarChart3}>Du gehörst zu keinem Team, darum gibt es hier keine Statistik.</EmptyState>
        : !me || !team ? <Loading lines={4} /> : (
          <>
            <div className={st.toolbar}>
              {teams.length > 1 && (
                <SelectField label="Team" value={team} onChange={(e) => { setTeam(e.target.value); setCompetition(""); }}>
                  {teams.map((x) => <option key={x.id} value={x.id}>{x.name}{x.archived ? " (frühere Saison)" : ""}</option>)}
                </SelectField>
              )}
              {data && data.competitions.length > 0 && shown !== "einstellungen" && (
                <SelectField label="Wettbewerb" value={competition} onChange={(e) => setCompetition(e.target.value)}>
                  <option value="">Alle Spiele</option>
                  {data.competitions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </SelectField>
              )}
            </div>
            <div className={st.toolbar}><Segmented label="Ansicht" fill options={views} value={shown} onChange={setView} /></div>
            {error && <Notice tone="error">{error}</Notice>}
            {!data ? (!error && <Loading lines={5} />) : shown === "einstellungen" ? <>
                <SettingsView teamId={team} onSaved={() => setReload((n) => n + 1)} />
                {me.canManageMetrics && <p className={st.hint}><a href="/statistik/katalog">Werte des Vereins pflegen</a> (umbenennen, ausblenden, eigene Knöpfe anlegen)</p>}
              </>
              : data.games.length === 0 ? <EmptyState icon={BarChart3}>Noch keine beendeten Spiele{competition ? " in diesem Wettbewerb" : ""}. Die Statistik rechnet nur mit Spielen, die als beendet markiert sind.</EmptyState>
              : shown === "team" ? <TeamView data={data} tz={tz} />
              : <PlayerTable key={shown} data={data} scope={shown === "tor" ? "goalie" : "player"} />}
            {data && shown !== "einstellungen" && (
              <WhoSees>
                {data.complete
                  ? "Alle Namen sehen der Trainerstab, wer Spiele erfasst und, wenn das Team es freigibt, auch Spieler und Eltern im Team."
                  : "Du siehst nur deine eigenen Werte bzw. die deines Kindes. Teamwerte ohne Namen sehen alle im Team."}
                {" "}Gerechnet wird aus den erfassten Ereignissen der beendeten Spiele, nach den im Eishockey üblichen Regeln.
              </WhoSees>
            )}
          </>
        )}
    </Shell>
  );
}

function PlayerTable({ data, scope }: { data: StatsResponse; scope: "player" | "goalie" }) {
  const cols = shownColumns(data.metrics, data.settings.shownMetrics, scope);
  const rows = scope === "goalie" ? data.goalies : data.skaters;
  const [sort, setSort] = useState<string | null>(null);
  const key = sort ?? (scope === "goalie" ? "g_sv_pct" : "points");
  const dir = cols.find((c) => c.key === key)?.better === "lower" ? 1 : -1;
  const sorted = [...rows].sort((a, b) => {
    const x = a.values[key] ?? null; const y = b.values[key] ?? null;
    if (x === y) return a.name.localeCompare(b.name, "de");
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * dir;
  });
  if (rows.length === 0) return <EmptyState icon={BarChart3}>{scope === "goalie" ? "Keine Torhüter in den Spielen." : "Keine Feldspieler in den Spielen."}</EmptyState>;
  return (
    <>
      <div className={st.tableWrap}>
        <table className={st.table}>
          <caption className={st.srOnly}>{scope === "goalie" ? "Torhüter" : "Feldspieler"}, sortiert nach {cols.find((c) => c.key === key)?.name ?? "Name"}</caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              {cols.map((c) => (
                <th key={c.key} scope="col" aria-sort={c.key === key ? (dir === -1 ? "descending" : "ascending") : undefined}>
                  <button type="button" className={st.sort} title={c.name} aria-label={`Nach ${c.name} sortieren`} aria-pressed={c.key === key} onClick={() => setSort(c.key)}>{c.short}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.playerId} className={r.mine ? st.mine : undefined}>
                <th scope="row"><a href={`/spieler/${r.playerId}`}>{r.number !== null && <span className={st.number}>{r.number}</span>}{r.name}</a></th>
                {cols.map((c) => <td key={c.key}>{show(c, r.values[c.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={st.legend} aria-label="Abkürzungen">
        {cols.map((c) => <li key={c.key}><b>{c.short}</b> {c.name}</li>)}
      </ul>
    </>
  );
}

function TeamView({ data, tz }: { data: StatsResponse; tz: string }) {
  const cols = shownColumns(data.metrics, data.settings.shownMetrics, "team");
  const v = data.teamValues;
  const record = [v.t_w, v.t_t, v.t_l, v.t_otl].map((x) => x ?? 0).join("-");
  return (
    <>
      <Stats label="Überblick">
        <Stat value={v.t_gp ?? 0} label={v.t_gp === 1 ? "Spiel" : "Spiele"} sub={`S-U-N-NV ${record}`} />
        <Stat value={`${v.t_gf ?? 0}:${v.t_ga ?? 0}`} label="Tore" />
        <Stat value={formatStat(v.t_pp_pct, "percent")} label="Überzahlquote" />
        <Stat value={formatStat(v.t_pk_pct, "percent")} label="Unterzahlquote" />
      </Stats>
      <Section title="Werte">
        <div className={st.tableWrap}>
          <table className={`${st.table} ${st.wrapFirst}`}>
            <thead><tr><th scope="col">Wert</th><th scope="col">Gesamt</th></tr></thead>
            <tbody>{cols.map((c) => <tr key={c.key}><th scope="row">{c.name} ({c.short})</th><td>{show(c, v[c.key])}</td></tr>)}</tbody>
          </table>
        </div>
      </Section>
      {data.periods.length > 0 && (
        <Section title="Tore je Abschnitt">
          <div className={st.tableWrap}>
            <table className={st.table}>
              <thead><tr><th scope="col">Abschnitt</th><th scope="col">Tore</th><th scope="col">Gegentore</th></tr></thead>
              <tbody>{data.periods.map((p) => <tr key={p.period}><th scope="row">{data.regularPeriods ? periodLabel(p.period, data.regularPeriods) : p.period}</th><td>{p.for}</td><td>{p.against}</td></tr>)}</tbody>
            </table>
          </div>
        </Section>
      )}
      <Section title="Spiele">
        <div className={st.tableWrap}>
          <table className={`${st.table} ${st.wrapFirst}`}>
            <thead><tr><th scope="col">Spiel</th><th scope="col">Ergebnis</th><th scope="col">Schüsse</th><th scope="col">Strafminuten</th></tr></thead>
            <tbody>
              {data.games.map((g) => (
                <tr key={g.id}>
                  <th scope="row"><a href={`/spiele/${g.id}`}>{g.home === false ? "bei " : "gegen "}{g.opponent}</a> <span className={st.number}>{fmt(g.startsAt, tz)}{g.competition ? `, ${g.competition}` : ""}</span></th>
                  <td>{scoreText(g.score)}{g.result ? ` ${RESULT_DE[g.result] ?? ""}` : ""}</td>
                  <td>{g.values.t_sf ?? "–"}:{g.values.t_sa ?? "–"}</td>
                  <td>{g.values.t_pim ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

function SettingsView({ teamId, onSaved }: { teamId: string; onSaved: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [form, setForm] = useState<StatSettings | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let stale = false;
    api<SettingsResponse>(`/teams/${teamId}/stat-settings`).then((d) => { if (!stale) { setData(d); setForm(d.settings); } }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [teamId]);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data || !form) return <Loading lines={4} />;

  const ownMetrics = form.shownMetrics.length > 0;
  const ownButtons = form.captured.length > 0;
  const defaultsOf = (scope: "player" | "goalie" | "team") => shownColumns(data.metrics, [], scope).map((m) => m.key);
  const flip = (list: string[], key: string, on: boolean) => (on ? [...list, key] : list.filter((k) => k !== key));
  const buttons = [...LIVE_BUTTONS.map((b) => ({ id: b as string, label: LIVE_BUTTON_L[b] })), ...data.tallies.map((t) => ({ id: `tally:${t.tallyKey}`, label: t.name }))];

  async function save() {
    setSaving(true); setError("");
    try {
      await api(`/teams/${teamId}/stat-settings`, { method: "PUT", body: form });
      toast.show("Einstellungen gespeichert.");
      onSaved();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <>
      <Section title="Wer sieht Namen">
        <p className={st.hint}>Der Trainerstab sieht immer alle Werte. Spieler und Eltern sehen sonst nur die eigenen bzw. die ihres Kindes.</p>
        <Segmented label="Wer sieht Namen" fill value={form.playerVisibility} onChange={(v) => setForm({ ...form, playerVisibility: v })}
          options={[{ id: "own", label: "Nur eigene Werte" }, { id: "team", label: "Ganzes Team" }]} />
      </Section>
      <Section title="Knöpfe bei der Live-Erfassung">
        <Toggle label="Eigene Auswahl" hint="Aus: Tor, Schuss, Bully, Strafe und Torhüterwechsel. Weniger Knöpfe heißt weniger Arbeit an der Bande."
          checked={ownButtons} onChange={(on) => setForm({ ...form, captured: on ? ["goal", "shot", "faceoff", "penalty", "goalie_change"] : [] })} />
        {ownButtons && (
          <fieldset className={st.fieldset}>
            <legend className={st.legendTitle}>Erfasst werden</legend>
            <ul className={st.checks}>
              {buttons.map((b) => (
                <li key={b.id}><label className={st.check}>
                  <input type="checkbox" checked={form.captured.includes(b.id)} onChange={(e) => setForm({ ...form, captured: flip(form.captured, b.id, e.target.checked) })} />
                  <span>{b.label}</span>
                </label></li>
              ))}
            </ul>
          </fieldset>
        )}
      </Section>
      <Section title="Angezeigte Werte">
        <Toggle label="Eigene Auswahl" hint="Aus: die üblichen Werte im Eishockey. Die Definitionen bleiben immer gleich."
          checked={ownMetrics} onChange={(on) => setForm({ ...form, shownMetrics: on ? [...defaultsOf("player"), ...defaultsOf("goalie"), ...defaultsOf("team")] : [] })} />
        {ownMetrics && (["player", "goalie", "team"] as const).map((scope) => (
          <fieldset key={scope} className={st.fieldset}>
            <legend className={st.legendTitle}>{scope === "player" ? "Feldspieler" : scope === "goalie" ? "Torhüter" : "Team"}</legend>
            <ul className={st.checks}>
              {data.metrics.filter((m) => m.scope === scope).map((m) => (
                <li key={m.key}><label className={st.check}>
                  <input type="checkbox" checked={form.shownMetrics.includes(m.key)} onChange={(e) => setForm({ ...form, shownMetrics: flip(form.shownMetrics, m.key, e.target.checked) })} />
                  <span>{m.name}</span><span className={st.checkShort}>{m.short}</span>
                </label></li>
              ))}
            </ul>
          </fieldset>
        ))}
      </Section>
      {error && <Notice tone="error">{error}</Notice>}
      <Actions><Button variant="primary" isDisabled={saving} onPress={save}>Speichern</Button></Actions>
      <WhoSees>Die Einstellungen gelten für dieses Team und ändern nur, was angezeigt und erfasst wird. Bereits erfasste Ereignisse bleiben erhalten.</WhoSees>
    </>
  );
}
