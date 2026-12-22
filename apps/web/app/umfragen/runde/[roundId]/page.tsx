"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, fmt, useMe } from "../../../../lib/api";
import { parseDecimal } from "../../../../lib/decimal";
import { appLocale } from "../../../../lib/locale";
import { Actions, Button, Field, Loading, Notice, Section, Shell, Surface, useToast, WhoSees } from "../../../../lib/ui";
import type { Question, Results, RoundDetail } from "../../types";
import u from "../../umfragen.module.css";

type Value = number | string | boolean | null;

/** v0.9.0 Teil D: einen Durchgang beantworten (je Spieler, Eltern stellvertretend) und, wer darf, das Ergebnis sehen. */
export default function Durchgang() {
  const t = useTranslations("umfragen.runde");
  const tl = useTranslations("umfragen");
  const { roundId } = useParams<{ roundId: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [d, setD] = useState<RoundDetail | null>(null);
  const [res, setRes] = useState<Results | null>(null);
  const [resNote, setResNote] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<RoundDetail>(`/survey-rounds/${roundId}`);
      setD(r); setError("");
      if (r.canSeeResults) {
        api<Results>(`/survey-rounds/${roundId}/results`).then((x) => { setRes(x); setResNote(""); }).catch((e) => { setRes(null); setResNote(e.message); });
      }
    } catch (e: any) { setError(e.status === 404 || e.status === 400 ? t("nichtGefunden") : e.message); }
  }, [roundId]);
  useEffect(() => { void load(); }, [load]);

  const back = <p><a href={d ? (d.canSeeResults && !d.players.length ? `/umfragen/${d.surveyId}` : "/umfragen") : "/umfragen"} className={u.back}><ArrowLeft size={18} aria-hidden />{" "}{tl("alle")}</a></p>;
  if (error && !d) return <Shell title={tl("titel")}><Notice tone="error">{error}</Notice>{back}</Shell>;
  if (!d) return <Shell title={tl("titel")}><Loading lines={5} /></Shell>;

  return (
    <Shell title={d.title} back={{ href: d.canSeeResults && !d.players.length ? `/umfragen/${d.surveyId}` : "/umfragen", label: tl("alle") }}>
      {d.event && <p className={u.meta}>{tl("zumTermin", { art: tl(`terminart.${d.event.type as "training"}`), zeit: fmt(d.event.startsAt, tz) })}</p>}
      <p className={u.meta}>{d.open ? tl("offenBis", { zeit: fmt(d.closesAt, tz) }) : t("geschlossenSeit", { zeit: fmt(d.closesAt, tz) })}{d.anonymous && `, ${t("anonymHinweis")}`}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {d.players.length > 0 && (
        <Section title={t("antworten")}>
          <Surface>
            {d.players.map((p) => (
              <div key={p.id} className={u.player}>
                {(d.players.length > 1 || !p.self) && <p className={u.playerName}>{p.self ? t("deineAntwort") : t("fuer", { name: p.firstName })}</p>}
                {p.answered ? <p className={u.hint}>{t("schonBeantwortet")}</p>
                  : !d.open ? <p className={u.hint}>{t("nichtMehrOffen")}</p>
                  : <AnswerForm round={d} playerId={p.id} onDone={load} onError={setError} />}
              </div>
            ))}
          </Surface>
        </Section>
      )}
      {d.canSeeResults && (
        <Section title={t("ergebnis")}>
          {res ? <ResultView r={res} /> : resNote ? <p className={u.hint}>{resNote}</p> : <Loading lines={3} />}
        </Section>
      )}
      <WhoSees>{d.anonymous ? t("werSiehtAnonym") : d.results === "staff_and_team" ? t("werSiehtTeam") : t("werSieht")}</WhoSees>
    </Shell>
  );
}

function AnswerForm({ round, playerId, onDone, onError }: { round: RoundDetail; playerId: string; onDone: () => void; onError: (m: string) => void }) {
  const t = useTranslations("umfragen.runde");
  const tl = useTranslations("umfragen");
  const toast = useToast();
  const [values, setValues] = useState<Record<string, Value>>(() => ({ ...(round.defaults ?? {}) }));
  const [busy, setBusy] = useState(false);
  const set = (id: string, v: Value) => setValues((cur) => ({ ...cur, [id]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/survey-rounds/${round.id}/answers`, { method: "POST", body: {
        playerId, answers: round.questions.map((q) => ({ questionId: q.id, value: values[q.id] ?? null })),
      } });
      toast.show(t("gesendet"));
      onDone();
    } catch (err: any) { onError(err.message); }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className={u.form} aria-label={t("antworten")}>
      {round.questions.map((q) => <QuestionInput key={q.id} q={q} name={`${playerId}-${q.id}`} value={values[q.id] ?? null} onChange={(v) => set(q.id, v)} />)}
      {round.anonymous && <p className={u.hint}>{t("anonymEndgueltig")}</p>}
      <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("absenden")}</Button></Actions>
      <span className={u.hint}>{tl("pflichtHinweis")}</span>
    </form>
  );
}

function QuestionInput({ q, name, value, onChange }: { q: Question; name: string; value: Value; onChange: (v: Value) => void }) {
  const tl = useTranslations("umfragen");
  const label = `${q.label}${q.required ? " *" : ""}`;
  if (q.type === "number") return <NumberAnswer q={q} label={label} value={value} onChange={onChange} />;
  if (q.type === "text") {
    return (
      <div className={u.field}>
        <label htmlFor={name} className={u.label}>{label}</label>
        <textarea id={name} className={u.textarea} maxLength={1000} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} required={q.required} />
      </div>
    );
  }
  const choices: { v: Value; label: string }[] = q.type === "scale"
    ? Array.from({ length: (q.max ?? 5) - (q.min ?? 1) + 1 }, (_, i) => ({ v: (q.min ?? 1) + i, label: String((q.min ?? 1) + i) }))
    : q.type === "yesno" ? [{ v: true, label: tl("ja") }, { v: false, label: tl("nein") }]
    : q.options.map((o) => ({ v: o, label: o }));
  return (
    <fieldset className={u.fieldset}>
      <legend className={u.ask}>{label}</legend>
      <div className={u.scale}>
        {choices.map((c) => (
          <label key={String(c.v)} className={u.scaleItem}>
            <input type="radio" name={name} checked={value === c.v} onChange={() => onChange(c.v)} required={q.required} />{c.label}
          </label>
        ))}
      </div>
      {q.type === "scale" && (q.minLabel || q.maxLabel) && <p className={u.ends}><span>{q.minLabel}</span><span>{q.maxLabel}</span></p>}
    </fieldset>
  );
}

/**
 * Zahl-Antwort als Textfeld mit Zahlentastatur: nimmt „8,5“ wie „8.5“ (QA 21.12.: `type="number"` machte aus „8,5“ je nach
 * Browser „85“). Ungültige Eingaben und Werte außerhalb von min/max hält der Browser mit einer eigenen Meldung auf.
 */
function NumberAnswer({ q, label, value, onChange }: { q: Question; label: string; value: Value; onChange: (v: Value) => void }) {
  const t = useTranslations("umfragen.runde");
  const [text, setText] = useState(() => (typeof value === "number" ? fmtNumber(value) : ""));
  const ref = useRef<HTMLInputElement>(null);
  const n = parseDecimal(text);
  const error = n === null ? "" : Number.isNaN(n) ? t("zahlUngueltig")
    : (q.min != null && n < q.min) || (q.max != null && n > q.max)
      ? q.min != null && q.max != null ? t("zahlBereich", { min: q.min, max: q.max }) : q.min != null ? t("zahlMin", { min: q.min }) : t("zahlMax", { max: q.max! })
      : "";
  useEffect(() => { ref.current?.setCustomValidity(error); }, [error]);
  return <Field ref={ref} label={label} inputMode="decimal" autoComplete="off" value={text} required={q.required}
    onChange={(e) => { setText(e.target.value); const v = parseDecimal(e.target.value); onChange(v === null || Number.isNaN(v) ? null : v); }} />;
}

const fmtNumber = (n: number) => new Intl.NumberFormat(appLocale(), { maximumFractionDigits: 3, useGrouping: false }).format(n);

function ResultView({ r }: { r: Results }) {
  const t = useTranslations("umfragen.runde");
  const tl = useTranslations("umfragen");
  const number = (n: number) => new Intl.NumberFormat(appLocale(), { maximumFractionDigits: 1 }).format(n);
  const display = (q: Question, v: number | string | undefined) => (v === undefined ? "–" : q.type === "yesno" ? (v === 1 ? tl("ja") : tl("nein")) : typeof v === "number" ? number(v) : v);
  if (!r.summary) return <Surface><p className={u.hint}>{t("erstAb", { anzahl: r.hiddenUntil ?? 3, antworten: r.responses })}</p></Surface>;
  return (
    <>
      <Surface>
        <p className={u.hint}>{t("antwortenVon", { antworten: r.responses, gefragt: r.asked })}</p>
        <ul className={u.results}>
          {r.questions.map((q) => {
            const s = r.summary!.find((x) => x.questionId === q.id);
            if (!s) return null;
            const keys = q.type === "scale" ? Array.from({ length: (q.max ?? 5) - (q.min ?? 1) + 1 }, (_, i) => String((q.min ?? 1) + i))
              : q.type === "yesno" ? ["1", "0"] : q.type === "choice" ? q.options : [];
            const total = Object.values(s.counts).reduce((a, b) => a + b, 0);
            return (
              <li key={q.id}>
                <div className={u.resultHead}><span>{q.label}</span>
                  {s.mean !== null && <span className={u.mean}>{q.type === "yesno" ? t("anteilJa", { anteil: Math.round(s.mean * 100) }) : t("mittel", { wert: number(s.mean) })}</span>}
                </div>
                {keys.length > 0 && (
                  <ul className={u.bars}>
                    {keys.map((k) => (
                      <li key={k} className={u.barRow}>
                        <span>{q.type === "yesno" ? (k === "1" ? tl("ja") : tl("nein")) : k}</span>
                        <span className={u.bar} aria-hidden><span className={u.barFill} style={{ ["--share" as string]: `${total ? ((s.counts[k] ?? 0) / total) * 100 : 0}%` }} /></span>
                        <span>{s.counts[k] ?? 0}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {q.type === "text" && (s.texts.length ? <ul className={u.texts}>{s.texts.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className={u.hint}>{t("keineTexte", { count: s.count })}</p>)}
              </li>
            );
          })}
        </ul>
      </Surface>
      {r.perPlayer && r.perPlayer.length > 0 && (
        <Surface>
          <div className={u.tableWrap}>
            <table className={u.table}>
              <caption className={`${u.hint} ${u.caption}`}>{t("einzelantworten")}</caption>
              <thead><tr><th scope="col">{t("spieler")}</th>{r.questions.map((q) => <th key={q.id} scope="col">{q.label}</th>)}</tr></thead>
              <tbody>
                {r.perPlayer.map((p) => (
                  <tr key={p.playerId}><th scope="row">{p.name}</th>{r.questions.map((q) => <td key={q.id}>{display(q, p.answers[q.id])}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </Surface>
      )}
      {r.missing && r.missing.length > 0 && <p className={u.hint}>{t("fehlen", { namen: r.missing.join(", ") })}</p>}
    </>
  );
}
