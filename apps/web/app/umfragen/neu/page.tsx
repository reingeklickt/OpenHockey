"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { QUESTION_TYPES, SURVEY_EVENT_TYPES, SURVEY_MAX_QUESTIONS, SURVEY_SCHEDULES, type QuestionType, type SurveySchedule } from "@openhockey/shared";
import { api, useMe } from "../../../lib/api";
import { Actions, Button, Field, Notice, Section, SelectField, Shell, Surface, Toggle, useToast } from "../../../lib/ui";
import { TeamOptions } from "../../../lib/TeamOptions";
import { appLocale } from "../../../lib/locale";
import u from "../umfragen.module.css";

interface Draft { type: QuestionType; label: string; min: string; max: string; minLabel: string; maxLabel: string; options: string; required: boolean }
const blank = (type: QuestionType = "scale"): Draft => ({ type, label: "", min: "1", max: "5", minLabel: "", maxLabel: "", options: "", required: false });
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Wochentag-Kurzname in der App-Sprache (1 = Montag); 2024-01-01 war ein Montag. */
const weekdayName = (d: number, locale: string) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, d)));

/** v0.9.0 Teil D: neuer Fragebogen. Zeitplan und Fragen sind danach fest (vergleichbare Durchgänge); Titel und Ende bleiben änderbar. */
export default function NeuerFragebogen() {
  const t = useTranslations("umfragen.neu");
  const tl = useTranslations("umfragen");
  const me = useMe();
  const toast = useToast();
  const teams = (me?.teams ?? []).filter((x) => x.canManageSurveys && !x.archived);
  const [teamId, setTeamId] = useState("");
  const [subgroups, setSubgroups] = useState<{ id: string; name: string }[]>([]);
  const [subgroupId, setSubgroupId] = useState("");
  const [title, setTitle] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [teamResults, setTeamResults] = useState(false);
  const [schedule, setSchedule] = useState<SurveySchedule>("once");
  const [weekdays, setWeekdays] = useState<number[]>([1]);
  const [timeLocal, setTimeLocal] = useState("18:00");
  const [openHours, setOpenHours] = useState("48");
  const [startsOn, setStartsOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [endsOn, setEndsOn] = useState("");
  const [eventTypes, setEventTypes] = useState<string[]>(["training", "game"]);
  const [questions, setQuestions] = useState<Draft[]>([blank()]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("team");
    if (!teamId && teams.length) setTeamId(teams.find((x) => x.id === fromUrl)?.id ?? teams[0]!.id);
  }, [teams, teamId]);
  useEffect(() => {
    setSubgroupId("");
    if (!teamId) return;
    api<{ subgroups: { id: string; name: string }[] }>(`/teams/${teamId}/subgroups`).then((r) => setSubgroups(r.subgroups)).catch(() => setSubgroups([]));
  }, [teamId]);

  const setQ = (i: number, patch: Partial<Draft>) => setQuestions((cur) => cur.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await api<{ id: string }>("/surveys", { method: "POST", body: {
        teamId, subgroupId: subgroupId || null, title: title.trim(), anonymous, results: teamResults ? "staff_and_team" : "staff", schedule,
        ...(schedule === "weekly" ? { weekdays } : {}), ...(schedule === "after_event" ? { eventTypes } : { timeLocal }),
        openHours: Number(openHours), startsOn, endsOn: endsOn || null,
        questions: questions.map((q) => ({
          type: q.type, label: q.label.trim(), required: q.required,
          ...(q.type === "scale" || q.type === "number" ? { min: num(q.min), max: num(q.max) } : {}),
          ...(q.type === "scale" ? { minLabel: q.minLabel.trim() || null, maxLabel: q.maxLabel.trim() || null } : {}),
          ...(q.type === "choice" ? { options: q.options.split("\n").map((o) => o.trim()).filter(Boolean) } : {}),
        })),
      } });
      toast.show(t("angelegt"));
      window.location.href = `/umfragen/${r.id}`;
    } catch (err: any) { setError(err.message); setBusy(false); }
  };

  if (me && !teams.length) return <Shell title={t("titel")}><Notice tone="info">{t("keinRecht")}</Notice></Shell>;
  const locale = appLocale();

  return (
    <Shell title={t("titel")}>
      <p><a href="/umfragen" className={u.back}><ArrowLeft size={18} aria-hidden />{" "}{tl("alle")}</a></p>
      <Surface as="form" className={u.form} onSubmit={submit} aria-label={t("titel")}>
        {error && <Notice tone="error">{error}</Notice>}
        <Section title={t("abschnittAllgemein")}>
          {teams.length > 1 && <SelectField label={tl("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}><TeamOptions teams={teams} /></SelectField>}
          {subgroups.length > 0 && (
            <SelectField label={t("teilgruppe")} value={subgroupId} onChange={(e) => setSubgroupId(e.target.value)}>
              <option value="">{t("ganzesTeam")}</option>
              {subgroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </SelectField>
          )}
          <Field label={t("titelFeld")} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} />
          <Toggle label={tl("anonym")} hint={t("anonymHinweis")} checked={anonymous} onChange={setAnonymous} />
          <Toggle label={t("ergebnisFuerTeam")} hint={t("ergebnisFuerTeamHinweis")} checked={teamResults} onChange={setTeamResults} />
        </Section>

        <Section title={t("abschnittZeitplan")}>
          <SelectField label={t("wann")} value={schedule} onChange={(e) => setSchedule(e.target.value as SurveySchedule)}>
            {SURVEY_SCHEDULES.map((s) => <option key={s} value={s}>{tl(`zeitplan.${s}`)}</option>)}
          </SelectField>
          {schedule === "weekly" && (
            <fieldset className={u.fieldset}>
              <legend className={u.legend}>{t("wochentage")}</legend>
              <div className={u.checks}>
                {WEEKDAYS.map((d) => (
                  <label key={d} className={u.check}>
                    <input type="checkbox" checked={weekdays.includes(d)} onChange={(e) => setWeekdays((cur) => (e.target.checked ? [...cur, d] : cur.filter((x) => x !== d)))} />
                    {weekdayName(d, locale)}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {schedule === "after_event" ? (
            <fieldset className={u.fieldset}>
              <legend className={u.legend}>{t("nachTerminart")}</legend>
              <div className={u.checks}>
                {SURVEY_EVENT_TYPES.map((x) => (
                  <label key={x} className={u.check}>
                    <input type="checkbox" checked={eventTypes.includes(x)} onChange={(e) => setEventTypes((cur) => (e.target.checked ? [...cur, x] : cur.filter((y) => y !== x)))} />
                    {tl(`terminart.${x}`)}
                  </label>
                ))}
              </div>
              <p className={u.hint}>{t("nachTerminHinweis")}</p>
            </fieldset>
          ) : (
            <Field label={t("uhrzeit")} type="time" value={timeLocal} onChange={(e) => setTimeLocal(e.target.value)} required hint={t("uhrzeitHinweis")} />
          )}
          <div className={u.row2}>
            <Field label={t("offenStunden")} type="number" min={1} max={168} value={openHours} onChange={(e) => setOpenHours(e.target.value)} required />
            <Field label={schedule === "once" ? t("am") : t("ab")} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />
            {schedule !== "once" && <Field label={t("bisOptional")} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />}
          </div>
        </Section>

        <Section title={t("abschnittFragen")}>
          {questions.map((q, i) => (
            <div key={i} className={u.question}>
              <p className={u.questionHead}>
                <span>{t("frageNr", { nr: i + 1 })}</span>
                {questions.length > 1 && <Button variant="plain" aria-label={t("frageEntfernen", { nr: i + 1 })} onPress={() => setQuestions((cur) => cur.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>}
              </p>
              <SelectField label={t("art")} value={q.type} onChange={(e) => setQ(i, { type: e.target.value as QuestionType })}>
                {QUESTION_TYPES.map((x) => <option key={x} value={x}>{tl(`fragetyp.${x}`)}</option>)}
              </SelectField>
              <Field label={t("frage")} value={q.label} onChange={(e) => setQ(i, { label: e.target.value })} required maxLength={200} />
              {(q.type === "scale" || q.type === "number") && (
                <div className={u.row2}>
                  <Field label={t("von")} type="number" value={q.min} onChange={(e) => setQ(i, { min: e.target.value })} required={q.type === "scale"} />
                  <Field label={t("bis")} type="number" value={q.max} onChange={(e) => setQ(i, { max: e.target.value })} required={q.type === "scale"} />
                </div>
              )}
              {q.type === "scale" && (
                <div className={u.row2}>
                  <Field label={t("beschriftungAnfang")} value={q.minLabel} onChange={(e) => setQ(i, { minLabel: e.target.value })} maxLength={60} />
                  <Field label={t("beschriftungEnde")} value={q.maxLabel} onChange={(e) => setQ(i, { maxLabel: e.target.value })} maxLength={60} />
                </div>
              )}
              {q.type === "choice" && (
                <div className={u.field}>
                  <label htmlFor={`opt-${i}`} className={u.label}>{t("antworten")}</label>
                  <textarea id={`opt-${i}`} className={u.textarea} value={q.options} onChange={(e) => setQ(i, { options: e.target.value })} required aria-describedby={`opt-${i}-hint`} />
                  <span id={`opt-${i}-hint`} className={u.hint}>{t("antwortenHinweis")}</span>
                </div>
              )}
              <Toggle label={t("pflicht")} checked={q.required} onChange={(v) => setQ(i, { required: v })} />
            </div>
          ))}
          {questions.length < SURVEY_MAX_QUESTIONS && <Actions><Button onPress={() => setQuestions((cur) => [...cur, blank()])}><Plus size={18} aria-hidden />{t("frageHinzufuegen")}</Button></Actions>}
        </Section>

        <Actions>
          <Button variant="primary" type="submit" isDisabled={busy || !teamId || !title.trim()}>{t("anlegen")}</Button>
          <Button onPress={() => { window.location.href = "/umfragen"; }}>{t("abbrechen")}</Button>
        </Actions>
      </Surface>
    </Shell>
  );
}
