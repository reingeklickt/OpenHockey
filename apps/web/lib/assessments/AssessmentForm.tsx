"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { assessmentDayRange } from "@openhockey/shared";
import { api } from "../api";
import { Actions, Button, Field, Notice, SelectField, Surface, TextArea, Toggle } from "../ui";
import type { Assessment, Criterion } from "./types";
import s from "./assessments.module.css";

/** Neue Einschätzung oder eine bestehende ändern. Jedes Kriterium darf offen bleiben. */
export function AssessmentForm({ playerId, today, teams, initialTeam, criteria, item, onDone }: {
  playerId: string; today: string; teams: { id: string; name: string }[]; initialTeam?: string; criteria: Criterion[]; item: Assessment | null; onDone: (saved: boolean) => void;
}) {
  const t = useTranslations("einschaetzungen");
  const [teamId, setTeamId] = useState(initialTeam ?? teams[0]?.id ?? "");
  const [heldOn, setHeldOn] = useState(item?.heldOn ?? today);
  const [scores, setScores] = useState<Record<string, number>>(Object.fromEntries((item?.scores ?? []).map((x) => [x.criterionId, x.value])));
  const [strengths, setStrengths] = useState(item?.strengths ?? "");
  const [goals, setGoals] = useState(item?.goals ?? "");
  const [staffNote, setStaffNote] = useState(item?.staffNote ?? "");
  const [shared, setShared] = useState(item?.shared ?? false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Archivierte Kriterien nur, wenn sie an dieser Einschätzung schon Punkte haben.
  const shown = [...criteria.map((c) => ({ id: c.id, name: c.name, hint: c.hint, scaleMax: c.scaleMax })),
    ...(item?.scores ?? []).filter((x) => !criteria.some((c) => c.id === x.criterionId)).map((x) => ({ id: x.criterionId, name: x.name, hint: "", scaleMax: x.scaleMax }))];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError("");
    const body = { heldOn, strengths, goals, staffNote, shared, scores: Object.entries(scores).map(([criterionId, value]) => ({ criterionId, value })) };
    try {
      if (item) await api(`/assessments/${item.id}`, { method: "PUT", body: { ...body, revision: item.revision } });
      else await api(`/players/${playerId}/assessments`, { method: "POST", body: { ...body, teamId } });
      onDone(true);
    } catch (err: any) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <Surface as="form" onSubmit={submit} aria-label={item ? t("aendern") : t("neu")} className={s.form}>
      <div className={s.pair}>
        <Field label={t("datum")} type="date" required {...assessmentDayRange(today)} value={heldOn} onChange={(e) => setHeldOn(e.target.value)} />
        {!item && teams.length > 1 && <SelectField label={t("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}>{teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>}
      </div>
      {shown.map((c) => (
        <fieldset key={c.id} className={s.criterion}>
          <legend className={s.legend}>{c.name}{c.hint && <span className={s.hint}>{c.hint}</span>}</legend>
          <div className={s.scale}>
            {Array.from({ length: c.scaleMax }, (_, i) => i + 1).map((v) => (
              <label key={v} className={s.point}>
                <input type="radio" name={`c-${c.id}`} checked={scores[c.id] === v} onChange={() => setScores((x) => ({ ...x, [c.id]: v }))} />{v}
              </label>
            ))}
            <label className={`${s.point} ${s.pointOpen}`}>
              <input type="radio" name={`c-${c.id}`} checked={scores[c.id] === undefined} onChange={() => setScores(({ [c.id]: _gone, ...x }) => x)} />{t("offen")}
            </label>
          </div>
        </fieldset>
      ))}
      <TextArea label={t("staerken")} hint={t("staerkenHinweis")} rows={3} maxLength={4000} value={strengths} onChange={(e) => setStrengths(e.target.value)} />
      <TextArea label={t("ziele")} hint={t("zieleHinweis")} rows={3} maxLength={4000} value={goals} onChange={(e) => setGoals(e.target.value)} />
      <TextArea label={t("notizTrainerstab")} hint={t("notizHinweis")} rows={3} maxLength={4000} value={staffNote} onChange={(e) => setStaffNote(e.target.value)} />
      <Toggle label={t("freigeben")} hint={t("freigebenHinweis")} checked={shared} onChange={setShared} />
      {error && <Notice tone="error">{error}</Notice>}
      <Actions>
        <Button variant="primary" type="submit" isDisabled={saving}>{t("speichern")}</Button>
        <Button type="button" onPress={() => onDone(false)}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}
