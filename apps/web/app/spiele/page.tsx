"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Trophy } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { readText } from "../../lib/readFile";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, Notice, Row, Section, SelectField, Shell, StatusPill, useToast, WhoSees, TableScroll } from "../../lib/ui";
import { getParam, setParams } from "../../lib/views";
import { scoreText } from "./events";
import u from "./uebersicht.module.css";
import { GameProposals } from "../../lib/GameProposals";
import { CsvErrors } from "../../lib/CsvErrors";
import { localizedAt } from "../../lib/labels";
import { tx } from "../../lib/locale";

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

const KIND_DE = localizedAt("spiele.kindDe", ["league", "cup", "tournament", "friendly"] as const) as Readonly<Record<string, string>>;
const STATUS_DE = localizedAt("spiele.statusDe", ["scheduled", "live", "final", "cancelled"] as const);
const ROW_DE = localizedAt("spiele.rowDe", ["new", "exists", "error"] as const);

/**
 * M15 Teil C: alle Spiele eines Teams auf einen Blick, Wettbewerbe umbenennen und archivieren, Spielplan per CSV.
 * Für den Trainerstab; Rechte prüft der Server.
 */
export default function Spiele() {
  const tq = useTranslations("spiele");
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

  if (me && !me.modules.includes("games")) return <Shell title={tq("spiele")}><Notice tone="info">{tq("dasModulSpieleUnd")}</Notice></Shell>;
  const now = Date.now();
  const upcoming = data?.games.filter((g) => g.status !== "final" && Date.parse(g.startsAt) >= now - 3 * 3600_000) ?? [];
  const past = data?.games.filter((g) => !upcoming.includes(g)).reverse() ?? [];

  const row = (g: GameRow) => (
    <Row key={g.id} href={g.status === "final" || Date.parse(g.startsAt) < now ? `/spiele/${g.id}` : `/events/${g.eventId}`}
      sub={[fmt(g.startsAt, tz), g.location, g.competition?.name].filter(Boolean).join(", ")}
      value={g.eventCancelled || g.status === "cancelled" ? <StatusPill tone="error">{tq("ausgefallen")}</StatusPill>
        : g.score ? <span>{scoreText(g.score)}</span> : <StatusPill tone={g.status === "live" ? "warning" : "neutral"}>{STATUS_DE[g.status]}</StatusPill>}>
      {g.home === null ? g.opponent : tq(g.home ? "gegenGegner" : "beiGegner", { gegner: g.opponent })}
    </Row>
  );

  return (
    <Shell title={tq("spiele")} area="spiele">
      {me && teams.length === 0 ? <EmptyState icon={Trophy}>{tq("duPflegstInKeinem")}</EmptyState>
        : !me || !team ? <Loading lines={4} /> : (
          <>
            {teams.length > 1 && (
              <div className={u.toolbar}>
                <SelectField label={tq("team")} value={team} onChange={(e) => setTeam(e.target.value)}>
                  {teams.map((x) => <option key={x.id} value={x.id}>{x.name}{x.archived ? tx()("allgemein.fruehereSaison") : ""}</option>)}
                </SelectField>
              </div>
            )}
            {me.modules.includes("connections") && teams.find((x) => x.id === team)?.canManageGames && <GameProposals key={team} teamId={team} tz={tz} onChange={() => setReload((n) => n + 1)} />}
            {error && <Notice tone="error">{error}</Notice>}
            {!data ? (!error && <Loading lines={5} />) : (
              <>
                {data.games.length === 0 ? <EmptyState icon={Trophy}>{tq("nochKeineSpieleSpiele")}</EmptyState> : <>
                  <GroupedList title={tq("kommendeSpiele")}>{upcoming.length ? upcoming.map(row) : <Row>{tq("keineKommendenSpiele")}</Row>}</GroupedList>
                  <GroupedList title={tq("vergangeneSpiele")}>{past.length ? past.map(row) : <Row>{tq("nochKeineVergangenenSpiele")}</Row>}</GroupedList>
                </>}
                {data.canManage && <Competitions teamId={team} onChange={() => setReload((n) => n + 1)} />}
                {data.canImport && <FixtureImport teamId={team} tz={tz} onDone={() => setReload((n) => n + 1)} />}
                <WhoSees>{tq("dieUebersichtSiehtDer")}</WhoSees>
              </>
            )}
          </>
        )}
    </Shell>
  );
}

function Competitions({ teamId, onChange }: { teamId: string; onChange: () => void }) {
  const tq = useTranslations("spiele");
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
    <Section title={tq("wettbewerbe")}>
      {error && <Notice tone="error">{error}</Notice>}
      {list.length === 0 ? <p className={u.hint}>{tq("nochKeineWettbewerbeDu")}</p> : (
        <GroupedList>
          {list.map((c) => (
            <Row key={c.id} sub={`${KIND_DE[c.kind] ?? c.kind}, ${tq("spiele2", { count: c.games })}${c.archived ? tq("archiviert") : ""}`}>
              <div className={u.compRow}>
                <div className={u.grow}><Field label={tq("nameVon", { name: c.name })} value={names[c.id] ?? ""} maxLength={80} onChange={(e) => setNames({ ...names, [c.id]: e.target.value })} /></div>
                <Actions>
                  <Button aria-label={tq("umbenennen2", { name: c.name })} isDisabled={!names[c.id]?.trim() || names[c.id]!.trim() === c.name} onPress={() => patch(c, { name: names[c.id]!.trim() }, tq("wettbewerbUmbenannt"))}>{tq("umbenennen")}</Button>
                  <Button variant="plain" aria-label={tq(c.archived ? "wiederAktivierenName" : "archivierenName", { name: c.name })} onPress={() => patch(c, { archived: !c.archived }, c.archived ? tq("wettbewerbWiederAktiv") : tq("wettbewerbArchiviert"))}>{c.archived ? tq("wiederAktiv") : tq("archivieren")}</Button>
                </Actions>
              </div>
            </Row>
          ))}
        </GroupedList>
      )}
      <p className={u.hint}>{tq("archivierteWettbewerbeStehenBeim")}</p>
    </Section>
  );
}

function FixtureImport({ teamId, tz, onDone }: { teamId: string; tz: string; onDone: () => void }) {
  const tq = useTranslations("spiele");
  const toast = useToast();
  const [csv, setCsv] = useState("");
  const [pv, setPv] = useState<ImportResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setErr(""); setBusy(true); try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  /** Nur die zuletzt gewählte Datei zählt, eine späte Antwort zur vorigen nicht mehr. */
  const latest = useRef(0);
  async function pick(file: File | undefined) {
    const mine = ++latest.current;
    setPv(null); setErr("");
    if (!file) return;
    if (file.size > 1024 * 1024) { setErr(tq("dieDateiIstGroesser")); return; }
    try {
      const text = await readText(file);
      const r = await api<ImportResult>(`/teams/${teamId}/games/import`, { method: "POST", body: { csv: text, dryRun: true } });
      if (mine === latest.current) { setCsv(text); setPv(r); }
    } catch (e) { if (mine === latest.current) setErr((e as Error).message); }
  }
  return (
    <section className={u.csv} aria-label={tq("spielplanPerCsv")}>
      <h2>{tq("spielplanPerCsv")}</h2>
      <p className={u.hint}>{tq("spaltenDatumTtMm")}</p>
      <label className={u.file}>
        <FileUp size={18} aria-hidden /><span>{tq("csvDateiWaehlen")}</span>
        <input type="file" accept=".csv,text/csv" aria-label={tq("spielplanAlsCsvWaehlen")} onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => void pick(e.target.files?.[0])} />
      </label>
      {err && <Notice tone="error">{err}</Notice>}
      {pv && (<>
        <p role="status">{pv.new ?? 0}{" "}{tq("neuSchonVorhandenBleiben", { exists: pv.exists })}{pv.errors.length ? tq("fehler", { length: pv.errors.length }) : ""}.</p>
        <CsvErrors errors={pv.errors} />
        {pv.rows.length > 0 && (
          <TableScroll className={u.tableWrap}>
            <table className={u.table}>
              <thead><tr><th scope="col">{tq("zeile2")}</th><th scope="col">{tq("anwurf")}</th><th scope="col">{tq("gegner")}</th><th scope="col">{tq("ort")}</th><th scope="col">{tq("wettbewerb")}</th><th scope="col">{tq("stand")}</th></tr></thead>
              <tbody>
                {pv.rows.slice(0, 100).map((r) => (
                  <tr key={r.line}><td>{r.line}</td><td>{fmt(r.startsAt, tz)}</td><td>{r.home === false ? tq("beiGegner", { gegner: r.opponent }) : r.opponent}</td><td>{r.location}</td><td>{r.competition ?? <span className={u.muted}>–</span>}</td><td>{ROW_DE[r.status]}</td></tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
        {pv.errors.length === 0 && (pv.new ?? 0) > 0 && (
          <Button variant="primary" isDisabled={busy} onPress={() => run(async () => {
            const r = await api<ImportResult>(`/teams/${teamId}/games/import`, { method: "POST", body: { csv, dryRun: false } });
            setPv(null); setCsv("");
            toast.show(tq("spieleAngelegt", { created: r.created ?? 0 }));
            onDone();
          })}>{tq("spieleAnlegen")}</Button>
        )}
        {pv.errors.length > 0 && <p className={u.hint}>{tq("bitteDieDateiKorrigieren")}</p>}
      </>)}
    </section>
  );
}
