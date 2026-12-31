"use client";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, Dumbbell, Image as ImageIcon, Plus, Printer } from "lucide-react";
import { api, fmt, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, LoadError, Loading, Notice, Row, Section, SelectField, Segmented, Shell, Stat, Stats, StatusPill, WhoSees, TableScroll } from "../../lib/ui";
import { numericDay, getParam, setParams, todayIn, trainingTeams } from "../../lib/views";
import { useExercises } from "../../lib/exercises";
import t from "./training.module.css";
import { appLocale, tx } from "../../lib/locale";
import { TYPE_L } from "../../lib/labels";

type Tab = "plaene" | "uebungen" | "bericht";

interface PlanRow { id: string; title: string; isTemplate: boolean; clubTemplate: boolean; eventId: string | null; startsAt: string | null; eventType: string | null; eventStatus: string | null; totalMinutes: number; playerCount: number; visibleToPlayers: boolean }
interface PlanList { plans: PlanRow[]; total: { templates: number; plans: number } }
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
  const tq = useTranslations("training");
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
    ...(current?.canPlanTraining ? [{ id: "plaene" as const, label: tq("plaene") }] : []),
    ...(anyPlan ? [{ id: "uebungen" as const, label: tq("uebungen") }] : []),
    ...(current?.canViewAttendance ? [{ id: "bericht" as const, label: tq("bericht") }] : []),
  ], [current, anyPlan]);
  const shown: Tab | undefined = tabs.find((x) => x.id === tab)?.id ?? tabs[0]?.id;

  useEffect(() => { if (team) setParams({ team, ansicht: shown ?? null }); }, [team, shown]);

  if (me && !me.modules.includes("training")) return <Shell title={tq("training")}><Notice tone="info">{tq("dasModulTrainingIst")}</Notice></Shell>;

  return (
    <Shell title={tq("training")}>
      {me && teams.length === 0 ? (
        <EmptyState icon={Dumbbell}>{tq("duBistInKeinem")}</EmptyState>
      ) : !me || !team ? <Loading lines={4} /> : (
        <>
          <div className={t.toolbar} data-no-print>
            {teams.length > 1 && (
              <SelectField label={tq("team")} value={team} onChange={(e) => setTeam(e.target.value)}>
                {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </SelectField>
            )}
            {tabs.length > 1 && <Segmented label={tq("ansicht")} options={tabs} value={shown!} onChange={setTab} />}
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
  const tq = useTranslations("training");
  const [data, setData] = useState<PlanList | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [moreError, setMoreError] = useState("");
  const [busy, setBusy] = useState(false);
  const team = useRef(teamId);
  team.current = teamId;
  useEffect(() => {
    let stale = false;
    setData(null); setError(""); setMoreError("");
    api<PlanList>(`/teams/${teamId}/training-plans`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [teamId, again]);
  /** Fortsetzung einer der beiden Listen (#375). */
  async function more(kind: "templates" | "plans", offset: number) {
    setBusy(true); setMoreError("");
    try {
      const next = await api<PlanList>(`/teams/${teamId}/training-plans?kind=${kind}&offset=${offset}`);
      if (team.current !== teamId) return;
      setData((d) => { const have = new Set(d?.plans.map((p) => p.id)); return d && { total: next.total, plans: [...d.plans, ...next.plans.filter((p) => !have.has(p.id))] }; });
    } catch (e) { if (team.current === teamId) setMoreError((e as Error).message); } finally { setBusy(false); }
  }
  const rest = (kind: "templates" | "plans", shown: number) => !!data && shown < data.total[kind] && (
    <>
      <p className={t.hint}>{tq("sichtbar", { sichtbar: shown, gesamt: data.total[kind] })}</p>
      <Actions><Button isDisabled={busy} onPress={() => more(kind, shown)}>{kind === "templates" ? tq("weitereVorlagen") : tq("weiterePlaene")}</Button></Actions>
    </>
  );
  const templates = data?.plans.filter((p) => p.isTemplate) ?? [];
  const plans = data?.plans.filter((p) => !p.isTemplate) ?? [];
  const sub = (p: PlanRow) => [
    p.totalMinutes ? tx()("allgemein.minuten", { n: p.totalMinutes }) : null,
    p.clubTemplate ? tx()("training.fuerAlleTeams") : p.playerCount ? tx()("training.fuerSpielerAnzahl", { count: p.playerCount }) : tx()("allgemein.ganzesTeam"),
    p.visibleToPlayers ? tx()("allgemein.fuerSpielerSichtbar") : null,
  ].filter(Boolean).join(", ");

  return (
    <>
      <p className={t.lead}>{tq("plaeneHaengenAnEinem")}</p>
      <Actions>
        <Button variant="primary" onPress={() => { window.location.href = `/training/plan/neu?team=${encodeURIComponent(teamId)}`; }}><Plus size={18} aria-hidden />{tq("neuerPlan")}</Button>
        <Button onPress={() => { window.location.href = `/training/plan/neu?team=${encodeURIComponent(teamId)}&vorlage=1`; }}><Plus size={18} aria-hidden />{tq("neueVorlage")}</Button>
      </Actions>
      {error && <LoadError onRetry={() => setAgain((n) => n + 1)}>{error}</LoadError>}
      {moreError && <Notice tone="error">{moreError}</Notice>}
      {!data ? (!error && <Loading lines={4} />) : (
        <>
          <GroupedList title={tq("vorlagen")}>
            {templates.length === 0 ? <Row>{tq("nochKeineVorlagen")}</Row> : templates.map((p) => <Row key={p.id} href={`/training/plan/${p.id}`} sub={sub(p)}>{p.title}</Row>)}
          </GroupedList>
          {rest("templates", templates.length)}
          {plans.length === 0 ? <EmptyState icon={ClipboardList}>{tq("nochKeinePlaeneAn")}</EmptyState> : (
            <GroupedList title={tq("plaeneAnTerminen")}>
              {plans.map((p) => (
                <Row key={p.id} href={`/training/plan/${p.id}`}
                  sub={<>{p.startsAt ? `${TYPE_L[p.eventType ?? ""] ?? tq("termin")} ${fmt(p.startsAt, tz)}` : tq("ohneTermin")}{sub(p) ? `, ${sub(p)}` : ""}</>}
                  value={p.eventStatus === "cancelled" ? <StatusPill tone="error">{tq("faelltAus")}</StatusPill> : undefined}>
                  {p.title}
                </Row>
              ))}
            </GroupedList>
          )}
          {rest("plans", plans.length)}
        </>
      )}
      <WhoSees>{tq("plaeneSiehtDerTrainerstab")}</WhoSees>
    </>
  );
}

function Exercises() {
  const tq = useTranslations("training");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [archived, setArchived] = useState(false);
  const { data, error, retry, more, moreError, loadingMore } = useExercises({ q, tag, archived });
  // Ein gewähltes Schlagwort bleibt immer abwählbar, auch wenn es (noch) nicht in der Liste steht (#373).
  const tags: { tag: string; n?: number }[] = data?.tags ?? [];
  const chips = tag && !tags.some((x) => x.tag === tag) ? [{ tag }, ...tags] : tags;

  return (
    <>
      <p className={t.lead}>{tq("derUebungskatalogDesVereins")}</p>
      <Actions><Button variant="primary" onPress={() => { window.location.href = "/training/uebung/neu"; }}><Plus size={18} aria-hidden />{tq("neueUebung")}</Button></Actions>
      <div className={t.toolbar}>
        <div className={t.grow}><Field label={tq("suchen")} type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} /></div>
        <Segmented label={tq("bestand")} options={[{ id: "aktiv", label: tq("aktuell") }, { id: "archiv", label: tq("archiv") }]} value={archived ? "archiv" : "aktiv"} onChange={(v) => { setArchived(v === "archiv"); setTag(""); }} />
      </div>
      {chips.length > 0 && (
        <ul className={t.tags} aria-label={tq("nachSchlagwortFiltern")}>
          {chips.map((x) => (
            <li key={x.tag}>
              <button type="button" className={t.tagButton} aria-pressed={tag === x.tag} onClick={() => setTag(tag === x.tag ? "" : x.tag)}>
                <span>{x.tag}{x.n === undefined ? "" : ` (${x.n})`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <LoadError onRetry={retry}>{error}</LoadError>}
      {!data ? (!error && <Loading lines={4} />) : data.items.length === 0 ? (
        <EmptyState icon={Dumbbell}>{q || tag ? tq("keinePassendeUebung") : archived ? tq("keineArchiviertenUebungen") : tq("nochKeineUebungenIm")}</EmptyState>
      ) : (
        <GroupedList title={archived ? tq("archiv") : tq("uebungen")}>
          {data.items.map((x) => (
            <Row key={x.id} href={`/training/uebung/${x.id}`}
              sub={[x.durationMin ? tx()("allgemein.minuten", { n: x.durationMin }) : null, x.tags.join(", ") || null, x.mine ? tx()("allgemein.vonDir") : tx()("allgemein.vonPerson", { name: x.authorName }), x.visibility === "private" ? tx()("training.nurFuerMich") : null].filter(Boolean).join("; ")}
              value={x.hasImage ? <ImageIcon size={18} aria-label={tq("mitBild")} /> : undefined}>
              {x.title}
            </Row>
          ))}
        </GroupedList>
      )}
      {data && data.items.length < data.total && (
        <>
          <p className={t.hint}>{tq("sichtbar", { sichtbar: data.items.length, gesamt: data.total })}</p>
          <Actions><Button isDisabled={loadingMore} onPress={more}>{tq("weitereUebungen")}</Button></Actions>
        </>
      )}
      {moreError && <Notice tone="error">{moreError}</Notice>}
    </>
  );
}

function ReportView({ teamId, tz }: { teamId: string; tz: string }) {
  const tq = useTranslations("training");
  const today = todayIn(tz);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!from || !to) return;
    if (from > to) { setError(tq("vonMussVorBis")); setData(null); return; }
    let stale = false;
    setError("");
    api<Report>(`/teams/${teamId}/training-report?from=${from}&to=${to}`).then((d) => { if (!stale) setData(d); }).catch((e) => { if (!stale) { setError(e.message); setData(null); } });
    return () => { stale = true; };
  }, [teamId, from, to]);
  const hours = data ? Math.round((data.summary.plannedMinutes / 60) * 10) / 10 : 0;

  return (
    <>
      <div className={t.toolbar} data-no-print>
        <Field label={tq("von")} type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={to} />
        <Field label={tq("bis")} type="date" value={to} onChange={(e) => setTo(e.target.value)} min={from} />
        <Button onPress={() => window.print()}><Printer size={18} aria-hidden />{tq("druckenOderAlsPdf")}</Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (!error && <Loading lines={5} />) : (
        <>
          <p className={t.meta}>{tq("bis2", { name: data.team.name, v2: numericDay(data.from), v3: numericDay(data.to) })}</p>
          <Stats label={tq("ueberblick")}>
            <Stat value={data.summary.trainings} label={data.summary.trainings === 1 ? tq("training") : tq("trainings")} sub={data.summary.cancelled ? tq("abgesagt", { cancelled: data.summary.cancelled }) : undefined} />
            <Stat value={data.summary.recorded} label={tq("termineMitAnwesenheit")} sub={data.summary.notRecorded ? tq("nochNichtErfasst", { notRecorded: data.summary.notRecorded }) : undefined} />
            <Stat value={hours.toLocaleString(appLocale())} label={tq("stundenGeplant")} sub={tq("lautTrainingsplaenen")} />
          </Stats>
          <Section title={tq("spieler")}>
            {data.players.length === 0 ? <EmptyState icon={ClipboardList}>{tq("imZeitraumGibtEs")}</EmptyState> : (
              <>
              {/* Vor der Tabelle und ohne „Mehr“: So steht die Erklärung auch im Ausdruck (#381). */}
              <p id="quote-erklaerung" className={`${t.hint} ${t.hintAbove}`}>{tq("quoteErklaerung")}</p>
              <TableScroll className={t.tableWrap}>
                <table className={t.table} aria-describedby="quote-erklaerung">
                  <thead><tr><th scope="col">{tq("name")}</th><th scope="col">{tq("anwesend")}</th><th scope="col">{tq("entschuldigt")}</th><th scope="col">{tq("unentschuldigt")}</th><th scope="col">{tq("nichtErfasst")}</th><th scope="col">{tq("quote")}</th><th scope="col">{tq("alsGast")}</th></tr></thead>
                  <tbody>
                    {data.players.map((p) => (
                      <tr key={p.playerId}>
                        <th scope="row">{p.name}</th><td>{p.present}</td><td>{p.excused}</td><td>{p.unexcused}</td><td>{p.notRecorded || "–"}</td>
                        <td>{p.rate === null ? "–" : `${p.rate}\u00a0%`}</td><td>{p.asGuest || "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
              </>
            )}
          </Section>
          <Section title={tq("termine")}>
            {data.events.length === 0 ? <EmptyState icon={ClipboardList}>{tq("keineTermineImZeitraum")}</EmptyState> : (
              <TableScroll className={t.tableWrap}>
                <table className={t.table}>
                  <thead><tr><th scope="col">{tq("termin")}</th><th scope="col">{tq("anwesend")}</th><th scope="col">{tq("geplant")}</th></tr></thead>
                  <tbody>
                    {data.events.map((e) => (
                      <tr key={e.id}>
                        <th scope="row" className={e.cancelled ? t.cancelled : undefined}><a href={`/events/${e.id}`}>{TYPE_L[e.type] ?? e.type} {fmt(e.startsAt, tz)}</a>{e.cancelled ? tx()("allgemein.abgesagtSuffix") : ""}</th>
                        <td>{e.cancelled ? "–" : e.total === null ? tq("nichtErfasst2") : tq("von2", { present: e.present ?? 0, total: e.total })}</td>
                        <td>{e.plannedMinutes ? tq("min", { plannedMinutes: e.plannedMinutes }) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Section>
          <WhoSees>{tq("denBerichtSehenDer")}</WhoSees>
        </>
      )}
    </>
  );
}
