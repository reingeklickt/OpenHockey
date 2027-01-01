"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus } from "lucide-react";
import { formatStat, type CareerSection } from "@openhockey/shared";
import { api, ApiError, download } from "./api";
import { CareerImport } from "./CareerImport";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { appLocale } from "./locale";
import { fmtResult } from "./tests/TestHistory";
import { Actions, Button, Field, GroupedList, Notice, Row, Surface, useConfirm, WhoSees } from "./ui";
import { numericDay } from "./views";
import s from "../app/verwaltung.module.css";
import c from "./career.module.css";

interface Entry { id: string; kind: "station" | "honour"; title: string | null; clubName: string | null; team: string | null; season: string | null; enteredBy: "family" | "club" }
interface Value { key: string; name: string; unit: string | null; valueType: string; decimals: number }
/** Abschnitt eines früheren Vereins. Ohne Recht auf die Werte sind Statistik und Tests leer. */
interface Former {
  id: string; club: string; updatedAt: string; stations: CareerSection["stations"]; honours: CareerSection["honours"];
  seasonStats: { team: string; season: string; values: (Value & { value: number })[] }[];
  tests: (Value & { points: { heldOn: string; value: number }[] })[];
}
interface CareerData { canEdit: boolean; canExport: boolean; stations: { team: string; season: string }[]; entries: Entry[]; sections: Former[] }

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
  const running = useRef(false);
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
  if (!stations.length && !data.entries.length && !data.sections.length && !data.canEdit) return null;

  // Immer nur eine Anfrage: Formular und Knöpfe sind so lange gesperrt, sonst schlösse eine späte Antwort einen neuen Entwurf (#409).
  const run = async (fn: () => Promise<unknown>) => {
    if (running.current) return false;
    running.current = true;
    setError(""); setBusy(true);
    try { await fn(); return true; } catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; } finally { running.current = false; setBusy(false); }
  };
  const entryRow = (e: Entry) => {
    const name = (e.kind === "honour" ? e.title : e.clubName)!;
    const facts = [e.kind === "honour" ? e.clubName : null, e.team, e.season, e.enteredBy === "family" ? t("vonFamilie") : null].filter(Boolean).join(", ");
    return (
      <Row key={e.id} sub={facts || undefined} value={data.canEdit ? <Button variant="plain" isDisabled={busy} aria-label={t("entfernenName", { name })} onPress={async () => {
        if (!(await confirm({ title: t("entfernenFrage"), message: name, confirm: t("entfernen"), danger: true }))) return;
        // 404: In einem anderen Fenster schon entfernt. Das Ziel ist erreicht, die Liste lädt neu.
        if (await run(() => api(`/players/${playerId}/career/entries/${e.id}`, { method: "DELETE" }).catch((err) => { if (!(err instanceof ApiError && err.status === 404)) throw err; }))) {
          await load();
          setFocus(e.kind);
        }
      }}>{t("entfernen")}</Button> : undefined}>{name}</Row>
    );
  };
  const remove = async (x: Former) => {
    if (!(await confirm({ title: t("abschnittEntfernenFrage", { verein: x.club }), message: t("abschnittEntfernenHinweis"), confirm: t("entfernen"), danger: true }))) return;
    if (await run(() => api(`/players/${playerId}/career/sections/${x.id}`, { method: "DELETE" }).catch((err) => { if (!(err instanceof ApiError && err.status === 404)) throw err; }))) {
      await load();
      setFocus("station");
    }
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
      {data.sections.map((x) => <FormerClub key={x.id} x={x} busy={busy} onRemove={data.canEdit ? () => remove(x) : undefined} />)}
      {error && <Notice tone="error">{error}</Notice>}
      {!adding && (data.canEdit || data.canExport) && (
        <Actions>
          {data.canEdit && <Button ref={buttons.honour} isDisabled={busy} onPress={() => { setError(""); setAdding("honour"); }}><Plus size={18} aria-hidden />{t("erfolgEintragen")}</Button>}
          {data.canEdit && <Button ref={buttons.station} isDisabled={busy} onPress={() => { setError(""); setAdding("station"); }}><Plus size={18} aria-hidden />{t("stationEintragen")}</Button>}
          {data.canExport && <Button isDisabled={busy} onPress={() => run(() => downloadCareer(playerId, firstName))}><Download size={18} aria-hidden />{t("herunterladen")}</Button>}
        </Actions>
      )}
      {!adding && data.canEdit && <CareerImport playerId={playerId} firstName={firstName} label={t("einlesen.datei")} onImported={load} />}
      {adding && (
        <Surface as="form" className={s.form} aria-label={t(adding === "honour" ? "erfolgEintragen" : "stationEintragen")} onSubmit={async (ev: React.FormEvent<HTMLFormElement>) => {
          ev.preventDefault();
          const body = { kind: adding, ...Object.fromEntries([...new FormData(ev.currentTarget)].filter(([, v]) => String(v).trim())) };
          if (await run(() => api(`/players/${playerId}/career/entries`, { method: "POST", body }))) { close(); load(); }
        }}>
          <fieldset className={s.lock} disabled={busy}>
          <div className={s.two}>
            {adding === "honour" && <Field label={t("erfolg")} name="title" required maxLength={120} autoFocus />}
            <Field label={t(adding === "honour" ? "vereinOptional" : "verein")} name="clubName" required={adding === "station"} maxLength={120} autoFocus={adding === "station"} />
            <Field label={t("team")} name="team" maxLength={120} />
            <Field label={t("saison")} name="season" maxLength={60} />
          </div>
          <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t(busy ? "wirdGespeichert" : "eintragen")}</Button><Button isDisabled={busy} onPress={close}>{t("abbrechen")}</Button></Actions>
          </fieldset>
        </Surface>
      )}
    </>
  );
}

/** Saisonwert mit Einheit: Eigene Werte eines anderen Vereins sind sonst nicht zu verstehen. Zeiten stehen als mm:ss, Prozente tragen ihr Zeichen schon. */
function seasonValue({ value, valueType, unit }: Former["seasonStats"][number]["values"][number]) {
  if (valueType === "time") return formatStat(unit === "s" ? value / 60 : value, valueType, appLocale());
  return formatStat(value, valueType, appLocale()) + (unit && valueType !== "percent" ? `\u00a0${unit}` : "");
}

/** Ein früherer Verein aus der Karrieredatei. Lässt sich nur als Ganzes entfernen. */
export function FormerClub({ x, busy, onRemove }: { x: Former; busy?: boolean; onRemove?: () => void }) {
  const t = useTranslations("karriere");
  const facts = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(", ") || undefined;
  const stations = x.stations.filter((a, i, all) => all.findIndex((b) => b.club === a.club && b.team === a.team && b.season === a.season) === i);
  return (
    <GroupedList title={t("frueher", { verein: x.club })} footer={<WhoSees>{t("ausDatei", { datum: numericDay(x.updatedAt.slice(0, 10)) })}</WhoSees>}>
      {x.honours.map((h, i) => <Row key={`h${i}`} sub={facts(t("erfolg"), h.club, h.team, h.season, h.enteredBy === "family" ? t("vonFamilie") : null)}>{h.title}</Row>)}
      {stations.map((a, i) => <Row key={`s${i}`} sub={facts(a.club ? a.team : null, a.season, a.enteredBy === "family" ? t("vonFamilie") : null)}>{a.club ?? a.team ?? x.club}</Row>)}
      {x.seasonStats.length > 0 && (
        <li className={c.details}>
          <details>
            <summary>{t("statistik", { n: new Set(x.seasonStats.map((y) => y.season)).size })}</summary>
            {x.seasonStats.map((y, i) => (
              <div key={i} className={c.group}>
                <h3>{y.team} <span>{y.season}</span></h3>
                <dl className={c.values}>{y.values.map((v) => <div key={v.key}><dt>{v.name}</dt><dd>{seasonValue(v)}</dd></div>)}</dl>
              </div>
            ))}
          </details>
        </li>
      )}
      {x.tests.length > 0 && (
        <li className={c.details}>
          <details>
            <summary>{t("tests", { n: x.tests.length })}</summary>
            {x.tests.map((y) => (
              <div key={y.key} className={c.group}>
                <h3>{y.name}</h3>
                <dl className={c.values}>{y.points.map((v, i) => <div key={i}><dt>{numericDay(v.heldOn)}</dt><dd>{fmtResult(v.value, y.decimals)}{y.unit ? ` ${y.unit}` : ""}</dd></div>)}</dl>
              </div>
            ))}
          </details>
        </li>
      )}
      {onRemove && <Row><Button variant="plain" isDisabled={busy} aria-label={t("abschnittEntfernenName", { verein: x.club })} onPress={onRemove}>{t("abschnittEntfernen")}</Button></Row>}
    </GroupedList>
  );
}
