"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ClipboardPen } from "lucide-react";
import { GAME_PREP_MAX_TEXT } from "@openhockey/shared";
import { api, fmt, useMe } from "../../../../lib/api";
import { OVERTIME_L } from "../../../../lib/labels";
import { Actions, Button, EmptyState, Loading, LoadError, Notice, Section, Shell, Surface, TextArea, Toggle, useToast, WhoSees } from "../../../../lib/ui";
import v from "./vorbereitung.module.css";

interface Previous { id: string; team: string; home: boolean | null; startsAt: string; notes: string; score: { goalsFor: number; goalsAgainst: number; overtime: "ot" | "so" | null } | null }
interface Prep {
  canManage: boolean; eventId: string; opponent: string; home: boolean | null; startsAt: string; cancelled: boolean; shared: boolean; teamNote: string;
  opponentNotes?: string; plan?: string; revision?: number; previous?: Previous[];
}

/**
 * Spielvorbereitung: Wer Spiele des Teams pflegt, hält Notizen zum Gegner und den Plan fest, sieht frühere Spiele gegen denselben
 * Gegner und gibt Hinweise fürs Team frei. Alle anderen sehen nur die freigegebenen Hinweise (entscheidet der Server).
 */
export default function Vorbereitung() {
  const t = useTranslations("spiele.vorbereitung");
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tz = me?.club?.timezone ?? "Europe/Berlin";
  const [data, setData] = useState<Prep | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<Prep>(`/games/${id}/prep`).then(setData).catch((e) => setError(e.message)); }, [id]);
  useEffect(() => { void load(); }, [load]);
  if (!data) return <Shell title={t("titel")}>{error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading lines={5} />}</Shell>;
  return (
    <Shell title={t("titel")} back={{ href: `/events/${data.eventId}`, label: t("zumTermin") }}>
      <p className={v.lead}>{data.home === false ? t("bei", { gegner: data.opponent }) : t("gegen", { gegner: data.opponent })}, {fmt(data.startsAt, tz)}</p>
      {data.cancelled && <Notice tone="warning">{t("abgesagt")}</Notice>}
      {data.canManage ? (
        <>
          <PrepForm id={id} data={data} />
          <WhoSees>{t("werSieht")}</WhoSees>
          <Section title={t("fruehereSpiele")}>
            {!data.previous?.length ? <p className={v.muted}>{t("keineFrueheren")}</p> : (
              <ul className={v.list}>
                {data.previous.map((g) => (
                  <li key={g.id} className={v.item}>
                    <a className={v.link} href={`/spiele/${g.id}`}>
                      <span>{g.score ? `${g.score.goalsFor}:${g.score.goalsAgainst}${g.score.overtime ? ` ${OVERTIME_L[g.score.overtime]}` : ""}` : t("ohneEndstand")}</span>
                      <span className={v.meta}>{fmt(g.startsAt, tz)}, {g.team}, {g.home === null ? t("neutral") : g.home ? t("heim") : t("auswaerts")}</span>
                    </a>
                    {g.notes && <p className={v.notes}>{g.notes}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      ) : data.teamNote ? (
        <Section title={t("hinweiseFuersTeam")}><Surface><p className={v.text}>{data.teamNote}</p></Surface></Section>
      ) : <EmptyState icon={ClipboardPen}>{t("nochNichts")}</EmptyState>}
    </Shell>
  );
}

function PrepForm({ id, data }: { id: string; data: Prep }) {
  const t = useTranslations("spiele.vorbereitung");
  const toast = useToast();
  const [opponentNotes, setOpponentNotes] = useState(data.opponentNotes ?? "");
  const [plan, setPlan] = useState(data.plan ?? "");
  const [teamNote, setTeamNote] = useState(data.teamNote);
  const [shared, setShared] = useState(data.shared);
  // Stand vom Server; nach dem eigenen Speichern kommt er aus der Antwort, damit weiter Getipptes stehen bleibt.
  const [revision, setRevision] = useState(data.revision ?? 0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError("");
    try {
      const saved = await api<{ revision: number }>(`/games/${id}/prep`, { method: "PUT", body: { opponentNotes, plan, teamNote, shared, revision } });
      setRevision(saved.revision);
      toast.show(t("gespeichert"));
    } catch (err: any) { setError(err.message); } finally { setSaving(false); }
  }
  const max = GAME_PREP_MAX_TEXT;
  return (
    <Surface as="form" onSubmit={submit} aria-label={t("titel")}>
      <TextArea label={t("gegner")} hint={t("gegnerHinweis")} rows={4} maxLength={max} value={opponentNotes} onChange={(e) => setOpponentNotes(e.target.value)} />
      <TextArea label={t("plan")} hint={t("planHinweis")} rows={4} maxLength={max} value={plan} onChange={(e) => setPlan(e.target.value)} />
      <TextArea label={t("hinweiseFuersTeam")} hint={t("hinweiseHinweis")} rows={4} maxLength={max} value={teamNote} onChange={(e) => { setTeamNote(e.target.value); if (!e.target.value.trim()) setShared(false); }} />
      <Toggle label={t("freigeben")} hint={t("freigebenHinweis")} checked={shared} disabled={!teamNote.trim()} onChange={setShared} />
      {error && <Notice tone="error">{error}</Notice>}
      <Actions><Button variant="primary" type="submit" isDisabled={saving}>{t("speichern")}</Button></Actions>
    </Surface>
  );
}
