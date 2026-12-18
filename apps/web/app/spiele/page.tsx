"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FileUp, Trophy } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, Notice, Row, Section, SelectField, Shell, StatusPill, useToast, WhoSees } from "../../lib/ui";
import { getParam, setParams } from "../../lib/views";
import { scoreText } from "./events";
import u from "./uebersicht.module.css";

interface GameRow {
  id: string; eventId: string; opponent: string; home: boolean | null; startsAt: string; location: string; status: "scheduled" | "live" | "final" | "cancelled";
  eventCancelled: boolean; imported: boolean; competition: { id: string; name: string } | null;
  score: { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null } | null;
}
interface Competition { id: string; name: string; kind: string; archived: boolean; games: number }
interface ImportResult {
  dryRun: boolean; new?: number; created?: number; exists: number; errors: { line: number; message: string }[];
  rows: { line: number; startsAt: string; opponent: string; home: boolean | null; location: string; competition: string | null; status: "new" | "exists" | "error" }[];
}

const KIND_DE: Record<string, string> = { league: "Liga", cup: "Pokal", tournament: "Turnier", friendly: "Freundschaftsspiel" };
const STATUS_DE = { scheduled: "Geplant", live: "Läuft", final: "Beendet", cancelled: "Ausgefallen" } as const;
const ROW_DE = { new: "neu", exists: "schon da", error: "Fehler" } as const;

/**
 * M15 Teil C: alle Spiele eines Teams auf einen Blick, Wettbewerbe umbenennen und archivieren, Spielplan per CSV.
 * Für den Trainerstab; Rechte prüft der Server.
 */
export default function Spiele() {
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = useMemo(() => me?.teams.filter((t) => t.canManageGames || t.canRecordGames) ?? [], [me]);
  const [team, setTeam] = useState<string | null>(null);
  const [data, setData] = useState<{ canManage: boolean; canImport: boolean; games: GameRow[] } | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((x) => x.id === wanted)?.id ?? teams.find((x) => !x.archived)?.id ?? teams[0]?.id ?? "");
  }, [me, team, teams]);

  useEffect(() => {
    if (!team) return;
    setParams({ team });
    let stale = false;
    setData(null); setError("");
    api<typeof data>(`/teams/${team}/games`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [team, reload]);

  if (me && !me.modules.includes("games")) return <Shell title="Spiele"><Notice tone="info">Das Modul Spiele und Statistik ist im Verein ausgeschaltet.</Notice></Shell>;
  const now = Date.now();
  const upcoming = data?.games.filter((g) => g.status !== "final" && Date.parse(g.startsAt) >= now - 3 * 3600_000) ?? [];
  const past = data?.games.filter((g) => !upcoming.includes(g)).reverse() ?? [];

  const row = (g: GameRow) => (
    <Row key={g.id} href={g.status === "final" || Date.parse(g.startsAt) < now ? `/spiele/${g.id}` : `/events/${g.eventId}`}
      sub={[fmt(g.startsAt, tz), g.location, g.competition?.name].filter(Boolean).join(" · ")}
      value={g.eventCancelled || g.status === "cancelled" ? <StatusPill tone="error">Ausgefallen</StatusPill>
        : g.score ? <span>{scoreText(g.score)}</span> : <StatusPill tone={g.status === "live" ? "warning" : "neutral"}>{STATUS_DE[g.status]}</StatusPill>}>
      {g.home === false ? "bei " : g.home === true ? "gegen " : ""}{g.opponent}
    </Row>
  );

  return (
    <Shell title="Spiele" area="spiele">
      {me && teams.length === 0 ? <EmptyState icon={Trophy}>Du pflegst in keinem Team Spiele.</EmptyState>
        : !me || !team ? <Loading lines={4} /> : (
          <>
            {teams.length > 1 && (
              <div className={u.toolbar}>
                <SelectField label="Team" value={team} onChange={(e) => setTeam(e.target.value)}>
                  {teams.map((x) => <option key={x.id} value={x.id}>{x.name}{x.archived ? " (frühere Saison)" : ""}</option>)}
                </SelectField>
              </div>
            )}
            {error && <Notice tone="error">{error}</Notice>}
            {!data ? (!error && <Loading lines={5} />) : (
              <>
                {data.games.length === 0 ? <EmptyState icon={Trophy}>Noch keine Spiele. Spiele entstehen an einem Spiel-Termin oder über den Spielplan unten.</EmptyState> : <>
                  <GroupedList title="Kommende Spiele">{upcoming.length ? upcoming.map(row) : <Row>Keine kommenden Spiele.</Row>}</GroupedList>
                  <GroupedList title="Vergangene Spiele">{past.length ? past.map(row) : <Row>Noch keine vergangenen Spiele.</Row>}</GroupedList>
                </>}
                {data.canManage && <Competitions teamId={team} onChange={() => setReload((n) => n + 1)} />}
                {data.canImport && <FixtureImport teamId={team} tz={tz} onDone={() => setReload((n) => n + 1)} />}
                <WhoSees>Die Übersicht sieht der Trainerstab des Teams. Ergebnisse sehen alle, die den Termin sehen; Namen in Statistik und Spielbericht nach der Einstellung des Teams.</WhoSees>
              </>
            )}
          </>
        )}
    </Shell>
  );
}

function Competitions({ teamId, onChange }: { teamId: string; onChange: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<Competition[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ competitions: Competition[] }>(`/teams/${teamId}/competitions`)
    .then((d) => { setList(d.competitions); setNames(Object.fromEntries(d.competitions.map((c) => [c.id, c.name]))); }).catch((e) => setError(e.message)), [teamId]);
  useEffect(() => { void load(); }, [load]);

  async function patch(c: Competition, body: object, done: string) {
    setError("");
    try { await api(`/competitions/${c.id}`, { method: "PATCH", body }); toast.show(done); await load(); onChange(); } catch (e: any) { setError(e.message); }
  }

  if (!list) return error ? <Notice tone="error">{error}</Notice> : null;
  return (
    <Section title="Wettbewerbe">
      {error && <Notice tone="error">{error}</Notice>}
      {list.length === 0 ? <p className={u.hint}>Noch keine Wettbewerbe. Du legst sie beim Spiel am Termin oder über den Spielplan an.</p> : (
        <GroupedList>
          {list.map((c) => (
            <Row key={c.id} sub={`${KIND_DE[c.kind] ?? c.kind} · ${c.games === 1 ? "1 Spiel" : `${c.games} Spiele`}${c.archived ? " · archiviert" : ""}`}>
              <div className={u.compRow}>
                <div className={u.grow}><Field label={`Name von ${c.name}`} value={names[c.id] ?? ""} maxLength={80} onChange={(e) => setNames({ ...names, [c.id]: e.target.value })} /></div>
                <Actions>
                  <Button aria-label={`${c.name} umbenennen`} isDisabled={!names[c.id]?.trim() || names[c.id]!.trim() === c.name} onPress={() => patch(c, { name: names[c.id]!.trim() }, "Wettbewerb umbenannt.")}>Umbenennen</Button>
                  <Button variant="plain" aria-label={`${c.name} ${c.archived ? "wieder aktivieren" : "archivieren"}`} onPress={() => patch(c, { archived: !c.archived }, c.archived ? "Wettbewerb wieder aktiv." : "Wettbewerb archiviert.")}>{c.archived ? "Wieder aktiv" : "Archivieren"}</Button>
                </Actions>
              </div>
            </Row>
          ))}
        </GroupedList>
      )}
      <p className={u.hint}>Archivierte Wettbewerbe stehen beim neuen Spiel nicht mehr zur Wahl; ihre Spiele bleiben in der Statistik.</p>
    </Section>
  );
}

function FixtureImport({ teamId, tz, onDone }: { teamId: string; tz: string; onDone: () => void }) {
  const toast = useToast();
  const [csv, setCsv] = useState("");
  const [pv, setPv] = useState<ImportResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setErr(""); setBusy(true); try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return (
    <section className={u.csv} aria-label="Spielplan per CSV">
      <h2>Spielplan per CSV</h2>
      <p className={u.hint}>Spalten: datum (TT.MM.JJJJ); uhrzeit (HH:MM); gegner; heim (heim oder auswärts); halle; optional ende, wettbewerb, spielnummer. In Excel als „CSV UTF-8“ speichern, höchstens 500 Zeilen. Je Zeile entsteht ein Spiel-Termin; was schon importiert ist, bleibt unverändert.</p>
      <label className={u.file}>
        <FileUp size={18} aria-hidden /><span>CSV-Datei wählen</span>
        <input type="file" accept=".csv,text/csv" aria-label="Spielplan als CSV wählen" onChange={async (e) => {
          const file = e.target.files?.[0];
          setPv(null);
          if (!file) return;
          if (file.size > 1024 * 1024) { setErr("Die Datei ist größer als 1 MB. Bitte in mehrere Dateien aufteilen."); return; }
          const text = await file.text();
          setCsv(text);
          void run(async () => setPv(await api<ImportResult>(`/teams/${teamId}/games/import`, { method: "POST", body: { csv: text, dryRun: true } })));
        }} />
      </label>
      {err && <Notice tone="error">{err}</Notice>}
      {pv && (<>
        <p role="status">{pv.new ?? 0} neu, {pv.exists} schon vorhanden (bleiben unverändert){pv.errors.length ? `, ${pv.errors.length} Fehler` : ""}.</p>
        {pv.errors.length > 0 && <ul className={u.errors}>{pv.errors.slice(0, 30).map((x, i) => <li key={i}>Zeile {x.line}: {x.message}</li>)}</ul>}
        {pv.rows.length > 0 && (
          <div className={u.tableWrap}>
            <table className={u.table}>
              <thead><tr><th scope="col">Zeile</th><th scope="col">Anwurf</th><th scope="col">Gegner</th><th scope="col">Ort</th><th scope="col">Wettbewerb</th><th scope="col">Stand</th></tr></thead>
              <tbody>
                {pv.rows.slice(0, 100).map((r) => (
                  <tr key={r.line}><td>{r.line}</td><td>{fmt(r.startsAt, tz)}</td><td>{r.home === false ? "bei " : ""}{r.opponent}</td><td>{r.location}</td><td>{r.competition ?? <span className={u.muted}>–</span>}</td><td>{ROW_DE[r.status]}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pv.errors.length === 0 && (pv.new ?? 0) > 0 && (
          <Button variant="primary" isDisabled={busy} onPress={() => run(async () => {
            const r = await api<ImportResult>(`/teams/${teamId}/games/import`, { method: "POST", body: { csv, dryRun: false } });
            setPv(null); setCsv("");
            toast.show(`${r.created} Spiele angelegt.`);
            onDone();
          })}>Spiele anlegen</Button>
        )}
        {pv.errors.length > 0 && <p className={u.hint}>Bitte die Datei korrigieren und erneut wählen; importiert wird erst ohne Fehler.</p>}
      </>)}
    </section>
  );
}
