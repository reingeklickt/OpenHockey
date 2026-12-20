"use client";
import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Dumbbell, Image as ImageIcon, Plus, Printer } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, Notice, Row, Section, SelectField, Segmented, Shell, Stat, Stats, StatusPill, WhoSees } from "../../lib/ui";
import { deDay, getParam, setParams, todayIn, trainingTeams } from "../../lib/views";
import t from "./training.module.css";
import { appLocale } from "../../lib/locale";
import { TYPE_L } from "../../lib/labels";

type Tab = "plaene" | "uebungen" | "bericht";

interface PlanRow { id: string; title: string; isTemplate: boolean; clubTemplate: boolean; eventId: string | null; startsAt: string | null; eventType: string | null; eventStatus: string | null; totalMinutes: number; playerCount: number; visibleToPlayers: boolean }
interface ExerciseRow { id: string; title: string; durationMin: number | null; tags: string[]; visibility: string; hasImage: boolean; authorName: string; mine: boolean; archived: boolean }
interface Report {
  team: { id: string; name: string }; from: string; to: string;
  summary: { trainings: number; recorded: number; notRecorded: number; plannedMinutes: number; cancelled: number };
  events: { id: string; type: string; startsAt: string; present: number | null; total: number | null; plannedMinutes: number; cancelled: boolean }[];
  players: { playerId: string; name: string; present: number; excused: number; unexcused: number; notRecorded: number; asGuest: number; rate: number | null }[];
}

/**
 * M13 Training: Pläne und Vorlagen je Team, Übungskatalog des Vereins, Bericht über Anwesenheit und Trainingszeit.
 * Rechte prüft der Server; die Seite blendet nur aus, was ohnehin nicht ginge.
 */
export default function Training() {
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const teams = trainingTeams(me);
  const [team, setTeam] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const current = teams.find((x) => x.id === team);
  const anyPlan = teams.some((x) => x.canPlanTraining);

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((x) => x.id === wanted)?.id ?? teams[0]?.id ?? "");
    const w = getParam("ansicht") as Tab | null;
    setTab(w && ["plaene", "uebungen", "bericht"].includes(w) ? w : null);
  }, [me, team, teams]);

  const tabs = useMemo(() => [
    ...(current?.canPlanTraining ? [{ id: "plaene" as const, label: "Pläne" }] : []),
    ...(anyPlan ? [{ id: "uebungen" as const, label: "Übungen" }] : []),
    ...(current?.canViewAttendance ? [{ id: "bericht" as const, label: "Bericht" }] : []),
  ], [current, anyPlan]);
  const shown: Tab | undefined = tabs.find((x) => x.id === tab)?.id ?? tabs[0]?.id;

  useEffect(() => { if (team) setParams({ team, ansicht: shown ?? null }); }, [team, shown]);

  if (me && !me.modules.includes("training")) return <Shell title="Training"><Notice tone="info">Das Modul Training ist im Verein ausgeschaltet.</Notice></Shell>;

  return (
    <Shell title="Training">
      {me && teams.length === 0 ? (
        <EmptyState icon={Dumbbell}>Du bist in keinem Team Trainer oder Betreuer, darum gibt es hier nichts zu planen.</EmptyState>
      ) : !me || !team ? <Loading lines={4} /> : (
        <>
          <div className={t.toolbar} data-no-print>
            {teams.length > 1 && (
              <SelectField label="Team" value={team} onChange={(e) => setTeam(e.target.value)}>
                {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </SelectField>
            )}
            {tabs.length > 1 && <Segmented label="Ansicht" options={tabs} value={shown!} onChange={setTab} />}
          </div>
          {shown === "plaene" && <Plans teamId={team} tz={tz} />}
          {shown === "uebungen" && <Exercises />}
          {shown === "bericht" && <ReportView teamId={team} tz={tz} />}
        </>
      )}
    </Shell>
  );
}

function Plans({ teamId, tz }: { teamId: string; tz: string }) {
  const [data, setData] = useState<{ plans: PlanRow[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stale = false;
    setData(null); setError("");
    api<{ plans: PlanRow[] }>(`/teams/${teamId}/training-plans`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [teamId]);
  const templates = data?.plans.filter((p) => p.isTemplate) ?? [];
  const plans = data?.plans.filter((p) => !p.isTemplate) ?? [];
  const sub = (p: PlanRow) => [
    p.totalMinutes ? `${p.totalMinutes} Min.` : null,
    p.clubTemplate ? "für alle Teams im Verein" : p.playerCount ? (p.playerCount === 1 ? "für 1 Spieler" : `für ${p.playerCount} Spieler`) : "ganzes Team",
    p.visibleToPlayers ? "für Spieler sichtbar" : null,
  ].filter(Boolean).join(", ");

  return (
    <>
      <p className={t.lead}>Pläne hängen an einem Termin; Vorlagen lassen sich für jeden Termin kopieren. Einen Plan legst du auch direkt am Termin an.</p>
      <Actions>
        <Button variant="primary" onPress={() => { window.location.href = `/training/plan/neu?team=${teamId}`; }}><Plus size={18} aria-hidden />Neuer Plan</Button>
        <Button onPress={() => { window.location.href = `/training/plan/neu?team=${teamId}&vorlage=1`; }}><Plus size={18} aria-hidden />Neue Vorlage</Button>
      </Actions>
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (!error && <Loading lines={4} />) : (
        <>
          <GroupedList title="Vorlagen">
            {templates.length === 0 ? <Row>Noch keine Vorlagen.</Row> : templates.map((p) => <Row key={p.id} href={`/training/plan/${p.id}`} sub={sub(p)}>{p.title}</Row>)}
          </GroupedList>
          {plans.length === 0 ? <EmptyState icon={ClipboardList}>Noch keine Pläne an Terminen.</EmptyState> : (
            <GroupedList title="Pläne an Terminen">
              {plans.map((p) => (
                <Row key={p.id} href={`/training/plan/${p.id}`}
                  sub={<>{p.startsAt ? `${TYPE_L[p.eventType ?? ""] ?? "Termin"} ${fmt(p.startsAt, tz)}` : "ohne Termin"}{sub(p) ? `, ${sub(p)}` : ""}</>}
                  value={p.eventStatus === "cancelled" ? <StatusPill tone="error">Fällt aus</StatusPill> : undefined}>
                  {p.title}
                </Row>
              ))}
            </GroupedList>
          )}
        </>
      )}
      <WhoSees>Pläne sieht der Trainerstab des Teams. Spieler und Eltern sehen einen Plan nur am Termin, wenn „Für Spieler sichtbar“ an ist, und nur, wenn er für sie gilt.</WhoSees>
    </>
  );
}

function Exercises() {
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [archived, setArchived] = useState(false);
  const [data, setData] = useState<{ items: ExerciseRow[]; tags: { tag: string; n: number }[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stale = false;
    const h = setTimeout(() => {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (tag) p.set("tag", tag);
      if (archived) p.set("archived", "1");
      api<typeof data>(`/exercises?${p}`).then((d) => { if (!stale) { setData(d); setError(""); } }).catch((e) => { if (!stale) setError(e.message); });
    }, 250);
    return () => { stale = true; clearTimeout(h); };
  }, [q, tag, archived]);

  return (
    <>
      <p className={t.lead}>Der Übungskatalog des Vereins. Übungen mit „nur für mich“ sieht nur, wer sie angelegt hat.</p>
      <Actions><Button variant="primary" onPress={() => { window.location.href = "/training/uebung/neu"; }}><Plus size={18} aria-hidden />Neue Übung</Button></Actions>
      <div className={t.toolbar}>
        <div className={t.grow}><Field label="Suchen" type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} /></div>
        <Segmented label="Bestand" options={[{ id: "aktiv", label: "Aktuell" }, { id: "archiv", label: "Archiv" }]} value={archived ? "archiv" : "aktiv"} onChange={(v) => setArchived(v === "archiv")} />
      </div>
      {data && data.tags.length > 0 && (
        <ul className={t.tags} aria-label="Nach Schlagwort filtern">
          {data.tags.map((x) => (
            <li key={x.tag}>
              <button type="button" className={t.tagButton} aria-pressed={tag === x.tag} onClick={() => setTag(tag === x.tag ? "" : x.tag)}>
                <span>{x.tag} ({x.n})</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (!error && <Loading lines={4} />) : data.items.length === 0 ? (
        <EmptyState icon={Dumbbell}>{q || tag ? "Keine passende Übung." : archived ? "Keine archivierten Übungen." : "Noch keine Übungen im Katalog."}</EmptyState>
      ) : (
        <GroupedList title={archived ? "Archiv" : "Übungen"}>
          {data.items.map((x) => (
            <Row key={x.id} href={`/training/uebung/${x.id}`}
              sub={[x.durationMin ? `${x.durationMin} Min.` : null, x.tags.join(", ") || null, x.mine ? "von dir" : `von ${x.authorName}`, x.visibility === "private" ? "nur für mich" : null].filter(Boolean).join("; ")}
              value={x.hasImage ? <ImageIcon size={18} aria-label="mit Bild" /> : undefined}>
              {x.title}
            </Row>
          ))}
        </GroupedList>
      )}
    </>
  );
}

function ReportView({ teamId, tz }: { teamId: string; tz: string }) {
  const today = todayIn(tz);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!from || !to) return;
    if (from > to) { setError("„Von“ muss vor „Bis“ liegen."); setData(null); return; }
    let stale = false;
    setError("");
    api<Report>(`/teams/${teamId}/training-report?from=${from}&to=${to}`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) { setError(e.message); setData(null); } });
    return () => { stale = true; };
  }, [teamId, from, to]);
  const hours = data ? Math.round((data.summary.plannedMinutes / 60) * 10) / 10 : 0;

  return (
    <>
      <div className={t.toolbar} data-no-print>
        <Field label="Von" type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to} />
        <Field label="Bis" type="date" value={to} onChange={(e) => setTo(e.target.value)} min={from} />
        <Button onPress={() => window.print()}><Printer size={18} aria-hidden />Drucken oder als PDF sichern</Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (!error && <Loading lines={5} />) : (
        <>
          <p className={t.meta}>{data.team.name}, {deDay(data.from)} bis {deDay(data.to)}</p>
          <Stats label="Überblick">
            <Stat value={data.summary.trainings} label={data.summary.trainings === 1 ? "Training" : "Trainings"} sub={data.summary.cancelled ? `${data.summary.cancelled} abgesagt` : undefined} />
            <Stat value={data.summary.recorded} label="Termine mit Anwesenheit" sub={data.summary.notRecorded ? `${data.summary.notRecorded} noch nicht erfasst` : undefined} />
            <Stat value={hours.toLocaleString(appLocale())} label="Stunden geplant" sub="laut Trainingsplänen" />
          </Stats>
          <Section title="Spieler">
            {data.players.length === 0 ? <EmptyState icon={ClipboardList}>Im Zeitraum gibt es keine vergangenen Termine mit Spielern.</EmptyState> : (
              <div className={t.tableWrap}>
                <table className={t.table}>
                  <thead><tr><th scope="col">Name</th><th scope="col">Anwesend</th><th scope="col">Entschuldigt</th><th scope="col">Unentschuldigt</th><th scope="col">Nicht erfasst</th><th scope="col">Quote</th><th scope="col">Als Gast</th></tr></thead>
                  <tbody>
                    {data.players.map((p) => (
                      <tr key={p.playerId}>
                        <th scope="row">{p.name}</th><td>{p.present}</td><td>{p.excused}</td><td>{p.unexcused}</td><td>{p.notRecorded || "–"}</td>
                        <td>{p.rate === null ? "–" : `${p.rate} %`}</td><td>{p.asGuest || "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <Section title="Termine">
            {data.events.length === 0 ? <EmptyState icon={ClipboardList}>Keine Termine im Zeitraum.</EmptyState> : (
              <div className={t.tableWrap}>
                <table className={t.table}>
                  <thead><tr><th scope="col">Termin</th><th scope="col">Anwesend</th><th scope="col">Geplant</th></tr></thead>
                  <tbody>
                    {data.events.map((e) => (
                      <tr key={e.id}>
                        <th scope="row" className={e.cancelled ? t.cancelled : undefined}><a href={`/events/${e.id}`}>{TYPE_L[e.type] ?? e.type} {fmt(e.startsAt, tz)}</a>{e.cancelled ? " (abgesagt)" : ""}</th>
                        <td>{e.cancelled ? "–" : e.total === null ? "nicht erfasst" : `${e.present} von ${e.total}`}</td>
                        <td>{e.plannedMinutes ? `${e.plannedMinutes} Min.` : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <WhoSees>Den Bericht sehen der Trainerstab des Teams und der Verein. Anwesenheit mit Namen wird nach 24 Monaten gelöscht, danach bleiben nur die Zahlen am Termin. Quote = anwesend von allen bestätigten Terminen; „nicht erfasst“ = Termin im Kader ohne bestätigte Anwesenheit, zählt nicht als Fehlen. Gäste zählen nicht mit.</WhoSees>
        </>
      )}
    </>
  );
}
