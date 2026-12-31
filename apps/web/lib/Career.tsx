"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus } from "lucide-react";
import { api, ApiError, download } from "./api";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Actions, Button, Field, GroupedList, Notice, Row, Surface, useConfirm, WhoSees } from "./ui";
import s from "../app/verwaltung.module.css";

interface Entry { id: string; kind: "station" | "honour"; title: string | null; clubName: string | null; team: string | null; season: string | null; enteredBy: "family" | "club" }
interface CareerData { canEdit: boolean; canExport: boolean; stations: { team: string; season: string }[]; entries: Entry[] }

/** Karrieredatei laden (docs/Karrieredatei.md). Auch unter „Mein Konto“, „Meine Daten“. */
export const downloadCareer = (playerId: string, firstName: string) => download(`/players/${playerId}/career/file`, `openhockey-karriere-${firstName}.json`);

/** M24: Erfolge und Stationen eines Spielers. Teams im eigenen Verein kommen aus dem Kader, alles andere trägt die Familie oder der Verein ein. */
export function Career({ playerId, firstName }: { playerId: string; firstName: string }) {
  const t = useTranslations("karriere");
  const confirm = useConfirm();
  const [data, setData] = useState<CareerData | null>(null);
  const [adding, setAdding] = useState<Entry["kind"] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<CareerData>(`/players/${playerId}/career`).then(setData).catch(fail), [playerId, fail]);
  useEffect(() => { load(); }, [load]);
  // Nach dem Schließen des Formulars und nach dem Entfernen geht es am Knopf zum Eintragen weiter, statt am Seitenanfang.
  const buttons = { honour: useRef<HTMLButtonElement>(null), station: useRef<HTMLButtonElement>(null) };
  const [focus, setFocus] = useState<Entry["kind"] | null>(null);
  const target = focus && buttons[focus];
  useEffect(() => { if (target?.current) { target.current.focus(); setFocus(null); } }, [target, data]);
  const close = () => { setFocus(adding); setAdding(null); };
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!data) return null;
  // Rückkehr ins selbe Team in derselben Saison ist hier eine Station, in der Datei stehen beide Zeiträume.
  const stations = data.stations.filter((x, i, all) => all.findIndex((y) => y.team === x.team && y.season === x.season) === i);
  if (!stations.length && !data.entries.length && !data.canEdit) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setError(""); setBusy(true);
    try { await fn(); return true; } catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; } finally { setBusy(false); }
  };
  const entryRow = (e: Entry) => {
    const name = (e.kind === "honour" ? e.title : e.clubName)!;
    const facts = [e.kind === "honour" ? e.clubName : null, e.team, e.season, e.enteredBy === "family" ? t("vonFamilie") : null].filter(Boolean).join(", ");
    return (
      <Row key={e.id} sub={facts || undefined} value={data.canEdit ? <Button variant="plain" aria-label={t("entfernenName", { name })} onPress={async () => {
        if (!(await confirm({ title: t("entfernenFrage"), message: name, confirm: t("entfernen"), danger: true }))) return;
        // 404: In einem anderen Fenster schon entfernt. Das Ziel ist erreicht, die Liste lädt neu.
        if (await run(() => api(`/players/${playerId}/career/entries/${e.id}`, { method: "DELETE" }).catch((err) => { if (!(err instanceof ApiError && err.status === 404)) throw err; }))) {
          await load();
          setFocus(e.kind);
        }
      }}>{t("entfernen")}</Button> : undefined}>{name}</Row>
    );
  };
  const honours = data.entries.filter((e) => e.kind === "honour");
  return (
    <>
      {(honours.length > 0 || data.canEdit) && (
        <GroupedList title={t("erfolge")}>{honours.length ? honours.map(entryRow) : <Row>{t("keineErfolge")}</Row>}</GroupedList>
      )}
      <GroupedList title={t("stationen")} footer={<WhoSees>{t("sichtbar")}</WhoSees>}>
        {stations.map((x) => <Row key={`${x.team}|${x.season}`} sub={x.season}>{x.team}</Row>)}
        {data.entries.filter((e) => e.kind === "station").map(entryRow)}
        {!stations.length && !data.entries.some((e) => e.kind === "station") && <Row>{t("keineStationen")}</Row>}
      </GroupedList>
      {error && <Notice tone="error">{error}</Notice>}
      {!adding && (data.canEdit || data.canExport) && (
        <Actions>
          {data.canEdit && <Button ref={buttons.honour} onPress={() => { setError(""); setAdding("honour"); }}><Plus size={18} aria-hidden />{t("erfolgEintragen")}</Button>}
          {data.canEdit && <Button ref={buttons.station} onPress={() => { setError(""); setAdding("station"); }}><Plus size={18} aria-hidden />{t("stationEintragen")}</Button>}
          {data.canExport && <Button onPress={() => run(() => downloadCareer(playerId, firstName))}><Download size={18} aria-hidden />{t("herunterladen")}</Button>}
        </Actions>
      )}
      {adding && (
        <Surface as="form" className={s.form} aria-label={t(adding === "honour" ? "erfolgEintragen" : "stationEintragen")} onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
          ev.preventDefault();
          if (busy) return;
          const body = { kind: adding, ...Object.fromEntries([...new FormData(ev.currentTarget)].filter(([, v]) => String(v).trim())) };
          if (await run(() => api(`/players/${playerId}/career/entries`, { method: "POST", body }))) { close(); load(); }
        }}>
          <div className={s.two}>
            {adding === "honour" && <Field label={t("erfolg")} name="title" required maxLength={120} autoFocus />}
            <Field label={t(adding === "honour" ? "vereinOptional" : "verein")} name="clubName" required={adding === "station"} maxLength={120} autoFocus={adding === "station"} />
            <Field label={t("team")} name="team" maxLength={120} />
            <Field label={t("saison")} name="season" maxLength={60} />
          </div>
          <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("eintragen")}</Button><Button onPress={close}>{t("abbrechen")}</Button></Actions>
        </Surface>
      )}
    </>
  );
}
