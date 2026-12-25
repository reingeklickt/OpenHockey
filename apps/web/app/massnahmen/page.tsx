"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, Tent } from "lucide-react";
import { MEASURE_KINDS, type MeasureKind } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Notice, Row, Segmented, SelectField, Shell, StatusPill, Surface } from "../../lib/ui";
import { dateRange } from "./format";
import m from "./massnahmen.module.css";

interface Item {
  id: string; title: string; kind: MeasureKind; startsOn: string; endsOn: string; location: string | null;
  teams: { id: string; name: string }[];
  participants: { invited: number; confirmed: number; declined: number };
  tasks: { total: number; done: number; overdue: number } | null;
  mine: { playerId: string | null; self: boolean; status: string }[];
}

/**
 * #93 Maßnahmen über mehrere Teams (Lehrgang, Turnier, Fahrt). Verantwortliche legen sie hier an; Trainerstab sieht die
 * Maßnahmen seiner Teams, Spieler und Eltern die, an denen sie teilnehmen. Der Server entscheidet, wer was sieht.
 */
export default function Massnahmen() {
  const t = useTranslations("massnahmen");
  const me = useMe();
  const router = useRouter();
  const [scope, setScope] = useState<"upcoming" | "past">("upcoming");
  const [data, setData] = useState<{ canManage: boolean; measures: Item[] } | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const on = !!me?.modules.includes("measures");

  /** Nur die Antwort auf die letzte Anfrage zählt (schneller Wechsel kommend/vergangen). */
  const latestLoad = useRef(0);
  const load = useCallback(() => {
    const n = ++latestLoad.current;
    setData(null); setError("");
    api<{ canManage: boolean; measures: Item[] }>(`/measures?scope=${scope}`)
      .then((d) => { if (n === latestLoad.current) setData(d); }).catch((e) => { if (n === latestLoad.current) setError(e.message); });
  }, [scope]);
  useEffect(() => { if (on) load(); }, [on, load]);

  if (me && !on) return <Shell title={t("titel")} area="kalender"><Notice tone="info">{t("modulAus")}</Notice></Shell>;
  return (
    <Shell title={t("titel")} area="kalender">
      <p className={m.lead}>{t("einleitung")}</p>
      {data?.canManage && !creating && <Actions><Button variant="primary" onPress={() => setCreating(true)}><Plus size={18} aria-hidden />{t("neu")}</Button></Actions>}
      {creating && <NewMeasure onCancel={() => setCreating(false)} onCreated={(id) => router.push(`/massnahmen/${id}`)} />}
      <Segmented label={t("zeitraum")} value={scope} onChange={setScope} options={[{ id: "upcoming", label: t("kommende") }, { id: "past", label: t("vergangene") }]} />
      {!data ? (error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />) : data.measures.length === 0 ? (
        <EmptyState icon={Tent}>{scope === "upcoming" ? t("keineKommenden") : t("keineVergangenen")}</EmptyState>
      ) : (
        <GroupedList>
          {data.measures.map((x) => (
            <Row key={x.id} href={`/massnahmen/${x.id}`}
              sub={<>{t(`art.${x.kind}`)} · {dateRange(x.startsOn, x.endsOn)}{x.location ? ` · ${x.location}` : ""}<br />{x.teams.map((tm) => tm.name).join(", ")}</>}
              value={<span className={m.counts}>
                {x.mine.length > 0 && x.mine.every((y) => y.status === "invited") && <StatusPill tone="warning">{t("antwortOffen")}</StatusPill>}
                <StatusPill tone="success">{t("zusagenAnzahl", { n: x.participants.confirmed })}</StatusPill>
                {x.tasks && x.tasks.overdue > 0 && <StatusPill tone="error">{t("ueberfaelligAnzahl", { n: x.tasks.overdue })}</StatusPill>}
                {x.tasks && x.tasks.total > 0 && <StatusPill tone="neutral">{t("aufgabenStand", { done: x.tasks.done, total: x.tasks.total })}</StatusPill>}
              </span>}>
              {x.title}
            </Row>
          ))}
        </GroupedList>
      )}
    </Shell>
  );
}

/** Neue Maßnahme: Titel, Art, Zeitraum, Ort und die Teams, aus denen die Teilnehmer kommen. */
function NewMeasure({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: string) => void }) {
  const t = useTranslations("massnahmen");
  const me = useMe();
  const teams = (me?.teams ?? []).filter((x) => !x.archived);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try {
      const r = await api<{ id: string }>("/measures", { method: "POST", body: {
        title: f.get("title"), kind: f.get("kind"), startsOn: f.get("startsOn"), endsOn: f.get("endsOn"), location: f.get("location"), note: f.get("note"), teamIds,
      } });
      onCreated(r.id);
    } catch (err: any) { setError(err.message); setBusy(false); }
  }

  return (
    <Surface as="form" className={m.form} onSubmit={submit} aria-label={t("neu")}>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label={t("feld.titel")} name="title" required maxLength={120} />
      <SelectField label={t("feld.art")} name="kind" defaultValue="camp">
        {MEASURE_KINDS.map((k) => <option key={k} value={k}>{t(`art.${k}`)}</option>)}
      </SelectField>
      <div className={m.row2}>
        <Field label={t("feld.von")} name="startsOn" type="date" required />
        <Field label={t("feld.bis")} name="endsOn" type="date" required />
      </div>
      <Field label={t("feld.ort")} name="location" maxLength={200} />
      <label className={m.field}><span className={m.label}>{t("feld.notiz")}</span><textarea name="note" className={m.textarea} maxLength={4000} /></label>
      <fieldset className={m.fieldset}>
        <legend className={m.legend}>{t("feld.teams")}</legend>
        <div className={m.checks}>
          {teams.map((x) => (
            <label key={x.id} className={m.check}>
              <input type="checkbox" checked={teamIds.includes(x.id)} onChange={(e) => setTeamIds((ids) => (e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id)))} />
              {x.name}
            </label>
          ))}
        </div>
      </fieldset>
      <Actions>
        <Button variant="primary" type="submit" isDisabled={busy || teamIds.length === 0}>{t("anlegen")}</Button>
        <Button onPress={onCancel}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}
