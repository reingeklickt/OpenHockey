"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ClipboardList, Plus } from "lucide-react";
import { TEST_GROUPS, TEST_MAX_ATTEMPTS, TEST_PICKS, TEST_VALUE_TYPES, fitsAgeClass, type AgeClass, type TestGroup, type TestPick } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Notice, Row, Section, SelectField, Shell, Surface, Toggle, useToast, WhoSees } from "../../lib/ui";
import { getParam, setParams, todayIn } from "../../lib/views";
import { dayLabel } from "./testday";
import { TargetsEditor, targetSummary, useTargetDrafts, type CatalogOf, type Target } from "./Targets";
import { Programs, type Program } from "./Programs";
import { AgeClassSelect, ageRangeLabel, type AgeRange } from "./age";
import st from "./tests.module.css";
import { appLocale, tx } from "../../lib/locale";
import { TEST_GROUP_L, TEST_PICK_L, TEST_VALUE_TYPE_L, TYPE_L } from "../../lib/labels";

interface Test extends AgeRange {
  key: string; name: string; short: string; unit: string | null; valueType: string; better: "higher" | "lower";
  attempts: number; pick: TestPick; min: number | null; max: number | null; decimals: number; group: TestGroup | null;
  standard: boolean; archived: boolean; prescribed: boolean; targets: Target[];
}
interface Edit { name: string; short: string; attempts: number; prescribed: boolean; ageFrom: string; ageTo: string }
const ageOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
type Catalog = CatalogOf<Test>;

/** Schlüssel aus dem Namen (wie im Wertekatalog der Statistik), ohne die reservierten Präfixe test_ und body_. */
function keyFrom(name: string) {
  const k = name.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `eigen_${k}`.slice(0, 40).replace(/_+$/, "");
}

const describe = (t: Test) => [
  t.prescribed ? tx()("leistungstests.verband.kennzeichen") : "", ageRangeLabel(t),
  t.short, t.unit ?? "", t.better === "lower" ? tx()("leistungstests.uebersicht.wenigerBesser") : tx()("leistungstests.uebersicht.mehrBesser"),
  t.attempts > 1 ? tx()("leistungstests.uebersicht.versucheZaehlt", { n: t.attempts, pick: TEST_PICK_L[t.pick] }) : tx()("leistungstests.uebersicht.einVersuch"),
  t.standard ? tx()("leistungstests.uebersicht.vorlage") : tx()("leistungstests.uebersicht.eigenerTest"), t.archived ? tx()("leistungstests.uebersicht.ausgeblendet") : "",
].filter(Boolean).join(", ");

/**
 * M16: Testtage je Team (Teil B) und Testkatalog (Teil A), Plan docs/M16-Plan.md. Testtage sieht der Trainerstab des Teams;
 * den Katalog pflegt, wer den Wertekatalog pflegt (Admin oder Gruppe mit diesem Recht). Einheit, Richtung und Zählregel stehen fest.
 */
export default function Tests() {
  const tr = useTranslations("leistungstests.uebersicht");
  const toast = useToast();
  const tl = useTranslations("leistungstests");
  const me = useMe();
  const [targetsOf, setTargetsOf] = useState<string | null>(null);
  const drafts = useTargetDrafts();
  /** Zählt Änderungen an den Testsets, damit das Formular „Neuer Testtag“ sie ohne Neuladen anbietet (#366). */
  const [programsVersion, setProgramsVersion] = useState(0);
  const [data, setData] = useState<Catalog | null>(null);
  const [edit, setEdit] = useState<Record<string, Edit>>({});
  const [error, setError] = useState("");
  /** Fehler beim Ändern eines Tests: steht in seiner Zeile, der Seitenanfang ist im langen Katalog nicht zu sehen (QA 25.12.). */
  const [rowError, setRowError] = useState<{ key: string; text: string } | null>(null);
  const [ageClass, setAgeClass] = useState("");
  const [onlyPrescribed, setOnlyPrescribed] = useState(false);
  const load = useCallback(() => { setError(""); return api<Catalog>("/tests/catalog").then(setData).catch((e) => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);

  async function patch(t: Test, body: object, done: string) {
    setRowError(null);
    try { await api(`/tests/catalog/${t.key}`, { method: "PATCH", body }); toast.show(done); setEdit((x) => { const n = { ...x }; delete n[t.key]; return n; }); await load(); }
    catch (e: any) { setRowError({ key: t.key, text: e.message }); }
  }

  const cls = data?.settings.ageClasses.find((c) => c.name === ageClass);
  const shown = (data?.tests ?? []).filter((t) => (!cls || fitsAgeClass(t, cls)) && (!onlyPrescribed || t.prescribed));

  return (
    <Shell title={tr("leistungstests")} area="leistung">
      <p className={st.lead}>{tr("testtageJeTeamMit")}</p>
      <p className={st.links}>
        <Link className={st.back} href="/tests/vergleich">{tl("vergleich.titel")}</Link>
        <Link className={st.back} href="/tests/richtwerte">{tl("uebersichtRichtwerte.titel")}</Link>
        {(me?.teams ?? []).some((x) => x.canViewTests) && <Link className={st.back} href="/tests/soll-ist">{tl("sollIst.titel")}</Link>}
      </p>
      {error && data && <Notice tone="error">{error}</Notice>}
      <TestDays tests={data?.tests.filter((t) => !t.archived) ?? []} ageClasses={data?.settings.ageClasses ?? []} programsVersion={programsVersion} />
      <h2 className={st.catalogTitle}>{tr("testkatalog")}</h2>
      {data && (
        <div className={st.filter}>
          <AgeClassSelect classes={data.settings.ageClasses} value={ageClass} onChange={setAgeClass} />
          <Toggle label={tl("verband.nurVorgaben")} checked={onlyPrescribed} onChange={setOnlyPrescribed} />
        </div>
      )}
      {data && !shown.length && <p className={st.hint}>{tl("verband.keineTests")}</p>}
      {!data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={6} />) : TEST_GROUPS.map((g) => {
        const list = shown.filter((t) => t.group === g);
        if (!list.length) return null;
        return (
          <GroupedList key={g} title={TEST_GROUP_L[g]}>
            {list.map((t) => {
              const e = edit[t.key];
              const problem = rowError?.key === t.key && <Notice tone="error">{rowError.text}</Notice>;
              return (
                <Row key={t.key} sub={[drafts.has(t.key) ? tl("richtwerte.entwurf") : "", describe(t), targetSummary(t.targets, t.decimals, (von, bis) => tl("richtwerte.spanne", { von, bis }), (wert) => tl("richtwerte.mindestKurz", { wert }))].filter(Boolean).join(", ")} value={data.canManage && !e && targetsOf !== t.key ? (
                  <Actions>
                    <Button variant="plain" aria-label={tl("richtwerte.knopfFuer", { test: t.name })} onPress={() => setTargetsOf(t.key)}>{tl("richtwerte.knopf")}</Button>
                    <Button variant="plain" aria-label={tr("bearbeiten2", { name: t.name })} onPress={() => setEdit({ ...edit, [t.key]: { name: t.name, short: t.short, attempts: t.attempts, prescribed: t.prescribed, ageFrom: String(t.ageFrom ?? ""), ageTo: String(t.ageTo ?? "") } })}>{tr("bearbeiten")}</Button>
                    <Button variant="plain" aria-label={t.archived ? tr("testEinblenden", { name: t.name }) : tr("testAusblenden", { name: t.name })} onPress={() => patch(t, { archived: !t.archived }, t.archived ? tr("testWiederEingeblendet") : tr("testAusgeblendet"))}>{t.archived ? tr("einblenden") : tr("ausblenden")}</Button>
                  </Actions>
                ) : undefined}>
                  {targetsOf === t.key ? (
                    <TargetsEditor test={t} ageClasses={data.settings.ageClasses} areas={data.areas} {...drafts.of(t.key)} onCancel={() => setTargetsOf(null)} onDone={() => { setTargetsOf((now) => (now === t.key ? null : now)); void load(); }} />
                  ) : e ? (
                    <>
                    <div className={st.inlineForm}>
                      <Field label={tr("name")} value={e.name} maxLength={80} onChange={(x) => setEdit({ ...edit, [t.key]: { ...e, name: x.target.value } })} />
                      <Field label={tr("kuerzel")} value={e.short} maxLength={8} onChange={(x) => setEdit({ ...edit, [t.key]: { ...e, short: x.target.value } })} />
                      <SelectField label={tr("versuche")} value={e.attempts} onChange={(x) => setEdit({ ...edit, [t.key]: { ...e, attempts: Number(x.target.value) } })}>
                        {Array.from({ length: TEST_MAX_ATTEMPTS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                      </SelectField>
                      <Field label={tl("programme.alterVon")} type="number" inputMode="numeric" min={4} max={99} hint={tl("verband.alterLeer")} value={e.ageFrom} onChange={(x) => setEdit({ ...edit, [t.key]: { ...e, ageFrom: x.target.value } })} />
                      <Field label={tl("programme.alterBis")} type="number" inputMode="numeric" min={4} max={99} hint={tl("verband.alterLeer")} value={e.ageTo} onChange={(x) => setEdit({ ...edit, [t.key]: { ...e, ageTo: x.target.value } })} />
                      <Toggle label={tl("verband.vorgegeben")} checked={e.prescribed} onChange={(on) => setEdit({ ...edit, [t.key]: { ...e, prescribed: on } })} />
                    </div>
                    {problem}
                    <Actions>
                        <Button variant="primary" isDisabled={!e.name.trim() || !e.short.trim()} onPress={() => patch(t, { name: e.name.trim(), short: e.short.trim(), attempts: e.attempts, prescribed: e.prescribed, ageFrom: ageOrNull(e.ageFrom), ageTo: ageOrNull(e.ageTo) }, tr("gespeichert"))}>{tr("speichern")}</Button>
                        <Button variant="plain" onPress={() => { setRowError(null); setEdit((x) => { const n = { ...x }; delete n[t.key]; return n; }); }}>{tr("abbrechen")}</Button>
                    </Actions>
                    </>
                  ) : <>{t.name}{problem}</>}
                </Row>
              );
            })}
          </GroupedList>
        );
      })}
      {data?.canManage && <NewTest onCreated={load} />}
      {data?.canManage && <Programs tests={data.tests} onChanged={() => setProgramsVersion((n) => n + 1)} />}
      <WhoSees>{tr("testtageSiehtDerTrainerstab")}</WhoSees>
    </Shell>
  );
}

/** #382: Woraus der neue Testtag seine Teilnehmer nimmt. `day`: Kalendertag des Termins in Vereinszeit. */
interface Sources { subgroups: { id: string; name: string }[]; events: { id: string; type: string; startsAt: string; day: string; subgroupName: string | null }[] }
const NO_SOURCES: Sources = { subgroups: [], events: [] };
interface DayRow { id: string; name: string; heldOn: string; closed: boolean; tests: number; values: number }

/** Testtage des gewählten Teams und „Neuer Testtag“ (mit test:manage). */
function TestDays({ tests, ageClasses, programsVersion }: { tests: Test[]; ageClasses: AgeClass[]; programsVersion: number }) {
  const tl = useTranslations("leistungstests");
  const tr = useTranslations("leistungstests.uebersicht");
  const me = useMe();
  const toast = useToast();
  const teams = useMemo(() => (me?.teams ?? []).filter((t) => t.canViewTests), [me]);
  const [team, setTeam] = useState<string | null>(null);
  const [days, setDays] = useState<DayRow[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [programId, setProgramId] = useState("");
  /** Altersklasse, nach der Testsets und Tests gefiltert sind. null = noch nicht gewählt, dann gilt die des Teams. */
  const [ageClass, setAgeClass] = useState<string | null>(null);
  const [teamClass, setTeamClass] = useState("");
  const [sources, setSources] = useState(NO_SOURCES);
  /** Genau eine Quelle: "" = Kader, sonst die ID einer Teilgruppe oder eines Termins. */
  const [source, setSource] = useState("");
  /** Selbst gewähltes Datum, null = heute. Mit Termin gilt dessen Tag. */
  const [date, setDate] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState("");
  /** Vom Server vorgeschlagenes Programm der Altersklasse: gilt beim Laden und nach „Abbrechen“ wieder. */
  const [suggested, setSuggested] = useState<Program | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const closeForm = () => { touched.current = false; setAdding(false); setFormError(""); setSource(""); setDate(null); setAgeClass(null); setProgramId(suggested?.id ?? ""); setPicked(suggested?.keys ?? []); addButton.current?.focus(); };

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((x) => x.id === wanted)?.id ?? teams.find((x) => !x.archived)?.id ?? teams[0]?.id ?? "");
  }, [me, team, teams]);
  const request = useRef(0);
  /** Im offenen Formular bewusst gewählt (Testset oder einzelne Tests): Ein neues Laden darf das nicht überschreiben. */
  const touched = useRef(false);
  const chosen = useRef("");
  chosen.current = programId;
  /** `quiet`: nach einer Änderung an den Testsets nachladen, die Liste der Testtage bleibt dabei stehen. */
  const load = useCallback((quiet = false) => {
    if (!team) return;
    setParams({ team });
    if (!quiet) setDays(null);
    setError("");
    const n = ++request.current; // Antwort eines vorher gewählten Teams nicht mehr zeigen
    api<{ days: DayRow[]; programs: Program[]; suggestedProgramId: string | null; sources?: Sources; ageGroup: string }>(`/teams/${team}/test-days`).then((r) => {
      if (n !== request.current) return;
      setDays(r.days);
      setPrograms(r.programs);
      setSources(r.sources ?? NO_SOURCES);
      setTeamClass(r.ageGroup);
      // M21 Teil B: Programm der Altersklasse vorwählen; die freie Auswahl bleibt.
      const p = r.programs.find((x) => x.id === r.suggestedProgramId);
      setSuggested(p ?? null);
      if (touched.current) {
        // Gewähltes Testset: neue Zusammenstellung übernehmen. Ist es gelöscht, bleiben seine Tests als eigene Auswahl stehen.
        const own = r.programs.find((x) => x.id === chosen.current);
        if (own) setPicked(own.keys); else setProgramId("");
        return;
      }
      setProgramId(p?.id ?? "");
      setPicked(p?.keys ?? []);
    }).catch((e) => { if (n === request.current) setError(e.message); });
  }, [team]);
  // Anderes Team: Auswahl des vorigen Teams verwerfen, dann laden.
  useEffect(() => { touched.current = false; setProgramId(""); setPicked([]); setAgeClass(null); setSources(NO_SOURCES); setSource(""); load(); }, [load]);
  const loadedVersion = useRef(programsVersion);
  useEffect(() => {
    if (loadedVersion.current === programsVersion) return;
    loadedVersion.current = programsVersion;
    load(true);
  }, [programsVersion, load]);

  if (!me || team === null) return <Loading lines={3} />;
  if (!teams.length) return null;
  const canManage = teams.find((t) => t.id === team)?.canManageTests ?? false;
  const cls = ageClasses.find((c) => c.name.toLowerCase() === (ageClass ?? teamClass).toLowerCase());
  // Gewähltes bleibt sichtbar, auch wenn es nicht zur Altersklasse passt: sonst liefe ein Test unbemerkt mit.
  // Testsets, deren Tests alle ausgeblendet sind, ergäben einen leeren Testtag (#369).
  const usable = programs.filter((p) => p.keys.some((k) => tests.some((x) => x.key === k)));
  const fitting = usable.filter((p) => !cls || fitsAgeClass(p, cls) || p.id === programId);
  const visible = tests.filter((t) => !cls || fitsAgeClass(t, cls) || picked.includes(t.key));
  const option = (p: Program) => <option key={p.id} value={p.id}>{tr("programmOption", { name: p.name, von: p.ageFrom, bis: p.ageTo })}</option>;

  const tz = me.club?.timezone ?? "Europe/Berlin";
  const event = sources.events.find((e) => e.id === source);
  const subgroup = sources.subgroups.find((g) => g.id === source);
  const heldOn = event?.day ?? date ?? todayIn(tz);
  const eventLabel = (e: Sources["events"][number]) => [
    TYPE_L[e.type], dayLabel(e.day), new Date(e.startsAt).toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit", timeZone: tz }), e.subgroupName,
  ].filter(Boolean).join(", ");

  return (
    <Section title={tr("testtage")}>
      {teams.length > 1 && (
        <SelectField label={tr("team")} value={team} onChange={(e) => setTeam(e.target.value)}>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.archived ? tx()("allgemein.archiviertSuffix") : ""}</option>)}
        </SelectField>
      )}
      {!days ? (error ? <LoadError onRetry={() => load()}>{error}</LoadError> : <Loading lines={3} />) : days.length === 0 ? (
        <EmptyState icon={ClipboardList}>{tr("nochKeinTesttagFuer")}</EmptyState>
      ) : (
        <GroupedList>
          {days.map((d) => (
            <Row key={d.id} href={`/tests/${d.id}`} sub={`${dayLabel(d.heldOn)}, ${d.tests} ${d.tests === 1 ? tr("test") : tr("tests")}, ${tx()("leistungstests.uebersicht.werte", { count: d.values })}${d.closed ? tr("abgeschlossen") : ""}`}>{d.name}</Row>
          ))}
        </GroupedList>
      )}
      {/* Vereinfachung 21.12. (N4): das Formular öffnet erst der Knopf. */}
      {days && error && <LoadError onRetry={() => load(true)}>{error}</LoadError>}
      {canManage && (
        <Actions><Button ref={addButton} variant={adding ? "secondary" : "primary"} aria-expanded={adding} onPress={() => (adding ? closeForm() : setAdding(true))}><Plus size={18} aria-hidden />{tr("neuerTesttag")}</Button></Actions>
      )}
      {canManage && adding && (
        <Surface as="form" aria-label={tr("neuerTesttag")} onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          const keys = picked.filter((k) => tests.some((x) => x.key === k));
          if (!keys.length) { setFormError(tr("bitteMindestensEinenTest")); return; }
          setSaving(true); setFormError("");
          try {
            const r = await api<{ id: string }>("/test-days", { method: "POST", body: { teamId: team, name: String(f.get("name") ?? "").trim(), heldOn, subgroupId: subgroup?.id ?? null, eventId: event?.id ?? null, metricKeys: keys } });
            toast.show(tr("testtagAngelegt"));
            window.location.href = `/tests/${r.id}`;
          } catch (e: any) {
            setFormError(e.message); setSaving(false);
            // Der Termin kann inzwischen verschoben sein: neues Datum zeigen, die Auswahl bleibt.
            if (event) { touched.current = true; load(true); }
          }
        }}>
          <h3 className={st.formTitle}>{tr("neuerTesttag")}</h3>
          <div className={st.grid}>
            <Field label={tr("name")} name="name" maxLength={80} required defaultValue={tr("nameVorschlag")} />
            <Field label={tr("datum")} name="heldOn" type="date" required readOnly={!!event} value={heldOn} onChange={(e) => setDate(e.target.value)} hint={event ? tr("datumVomTermin") : undefined} />
          </div>
          <SelectField label={tr("quelle")} value={event?.id ?? subgroup?.id ?? ""} onChange={(e) => setSource(e.target.value)}
            hint={event ? tr("quelleTerminHinweis") : subgroup ? tr("quelleTeilgruppeHinweis") : tr("quelleKaderHinweis")}>
            <option value="">{tr("quelleKader")}</option>
            {sources.subgroups.length > 0 && <optgroup label={tr("quelleTeilgruppen")}>{sources.subgroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</optgroup>}
            {sources.events.length > 0 && <optgroup label={tr("quelleTermine")}>{sources.events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}</optgroup>}
          </SelectField>
          <p className={st.hint}>{tr("testReihenfolge")}</p>
          <AgeClassSelect classes={ageClasses} value={cls?.name ?? ""} onChange={setAgeClass} />
          {usable.length > 0 && (
            <SelectField label={tr("programm")} value={fitting.some((p) => p.id === programId) ? programId : ""} onChange={(e) => {
              touched.current = true;
              setProgramId(e.target.value);
              // „Eigene Auswahl“ beginnt leer, ein Programm setzt seine Tests.
              setPicked(programs.find((x) => x.id === e.target.value)?.keys ?? []);
            }} hint={tr("programmHinweis")}>
              <option value="">{tr("eigeneAuswahl")}</option>
              {fitting.some((p) => p.prescribed) && <optgroup label={tl("verband.vorgegeben")}>{fitting.filter((p) => p.prescribed).map(option)}</optgroup>}
              {fitting.some((p) => !p.prescribed) && <optgroup label={tl("verband.vomVerein")}>{fitting.filter((p) => !p.prescribed).map(option)}</optgroup>}
            </SelectField>
          )}
          <div className={st.picker}>
            {visible.map((t) => (
              <Toggle key={t.key} label={t.name} hint={[t.prescribed ? tl("verband.kennzeichen") : "", t.attempts > 1 ? tr("versuche2", { attempts: t.attempts }) : ""].filter(Boolean).join(", ") || undefined} checked={picked.includes(t.key)}
                onChange={(on) => { touched.current = true; setProgramId(""); setPicked((p) => (on ? [...p, t.key] : p.filter((k) => k !== t.key))); }} />
            ))}
          </div>
          {formError && <Notice tone="error">{formError}</Notice>}
          <Actions><Button type="submit" variant="primary" isDisabled={saving}><Plus size={18} aria-hidden />{tr("anlegen")}</Button><Button type="button" onPress={closeForm}>{tx()("allgemein.abbrechen")}</Button></Actions>
        </Surface>
      )}
    </Section>
  );
}

function NewTest({ onCreated }: { onCreated: () => void }) {
  const tl = useTranslations("leistungstests");
  const [prescribed, setPrescribed] = useState(false);
  const tr = useTranslations("leistungstests.uebersicht");
  const toast = useToast();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [valueType, setValueType] = useState<(typeof TEST_VALUE_TYPES)[number]>("time");
  const [attempts, setAttempts] = useState(1);

  return (
    <Section title={tr("eigenenTestAnlegen")}>
      <Surface as="form" aria-label={tr("eigenenTestAnlegen")} onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        const name = String(f.get("name") ?? "").trim();
        const key = keyFrom(name);
        if (key.length < 7) { setError(tr("bitteEinenNamenMit")); return; }
        const num = (k: string) => { const v = String(f.get(k) ?? "").trim().replace(",", "."); return v === "" ? null : Number(v); };
        setSaving(true); setError("");
        try {
          await api("/tests/catalog", { method: "POST", body: {
            key, name, short: String(f.get("short") ?? "").trim(), unit: String(f.get("unit") ?? "").trim(), valueType, better: f.get("better"),
            attempts, pick: attempts > 1 ? f.get("pick") : "best", decimals: valueType === "count" ? 0 : Number(f.get("decimals")),
            min: num("min"), max: num("max"), group: f.get("group"),
            prescribed, ageFrom: num("ageFrom"), ageTo: num("ageTo"),
          } });
          toast.show(tr("testAngelegt"));
          (ev.target as HTMLFormElement).reset();
          setAttempts(1);
          setPrescribed(false);
          onCreated();
        } catch (e: any) { setError(e.message); } finally { setSaving(false); }
      }}>
        <p className={st.hint}>{tr("einheitBesserIstUnd")}</p>
        <div className={st.grid}>
          <Field label={tr("name")} name="name" maxLength={80} required />
          <Field label={tr("kuerzel")} name="short" maxLength={8} hint={tr("hoechstens8Zeichen")} required />
          <SelectField label={tr("bereich")} name="group" defaultValue="athletic">
            {TEST_GROUPS.map((g) => <option key={g} value={g}>{TEST_GROUP_L[g]}</option>)}
          </SelectField>
          <SelectField label={tr("art")} value={valueType} onChange={(e) => setValueType(e.target.value as typeof valueType)}>
            {TEST_VALUE_TYPES.map((v) => <option key={v} value={v}>{TEST_VALUE_TYPE_L[v]}</option>)}
          </SelectField>
          <Field label={tr("einheit")} name="unit" maxLength={20} required defaultValue={valueType === "time" ? "s" : valueType === "count" ? tr("anzahl") : ""} key={valueType} />
          <SelectField label={tr("besserIst")} name="better" defaultValue={valueType === "time" ? "lower" : "higher"} key={`b-${valueType}`}>
            <option value="lower">{tr("wenigerZBZeit")}</option><option value="higher">{tr("mehrZBWeite")}</option>
          </SelectField>
          <SelectField label={tr("versuche")} value={attempts} onChange={(e) => setAttempts(Number(e.target.value))}>
            {Array.from({ length: TEST_MAX_ATTEMPTS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </SelectField>
          {attempts > 1 && (
            <SelectField label={tr("esZaehlt")} name="pick" defaultValue="best">
              {TEST_PICKS.map((p) => <option key={p} value={p}>{TEST_PICK_L[p]}</option>)}
            </SelectField>
          )}
          {valueType !== "count" && (
            <SelectField label={tr("nachkommastellen")} name="decimals" defaultValue={valueType === "time" ? "2" : "0"} key={`d-${valueType}`}>
              {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
            </SelectField>
          )}
          <Field label={tr("kleinsterSinnvollerWert")} name="min" inputMode="decimal" hint={tr("gegenTippfehlerOptional")} />
          <Field label={tr("groessterSinnvollerWert")} name="max" inputMode="decimal" hint={tr("optional")} />
          <Field label={tl("programme.alterVon")} name="ageFrom" type="number" inputMode="numeric" min={4} max={99} hint={tl("verband.alterLeer")} />
          <Field label={tl("programme.alterBis")} name="ageTo" type="number" inputMode="numeric" min={4} max={99} hint={tl("verband.alterLeer")} />
        </div>
        <Toggle label={tl("verband.vorgegeben")} hint={tl("verband.vorgegebenHinweis")} checked={prescribed} onChange={setPrescribed} />
        {error && <Notice tone="error">{error}</Notice>}
        <Actions><Button type="submit" variant="primary" isDisabled={saving}><Plus size={18} aria-hidden />{tr("anlegen")}</Button></Actions>
      </Surface>
    </Section>
  );
}
