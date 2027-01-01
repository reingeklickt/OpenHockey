"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, useMe } from "../../../../lib/api";
import { decimalText, parseDecimal } from "../../../../lib/decimal";
import { LoadBasis } from "../../../../lib/LoadBasis";
import { LoadTable, type PlayerLoad } from "../../../../lib/LoadTable";
import { appLocale, tx } from "../../../../lib/locale";
import { SectionLoadError, useSectionLoad } from "../../../../lib/section-load";
import { Actions, Button, Field, LoadError, Loading, Notice, Section, Segmented, Shell, WhoSees } from "../../../../lib/ui";
import u from "../../umfragen.module.css";

type Method = "ewma" | "rolling";
interface Settings { method: Method; zones: { low: number; high: number; veryHigh: number }; minDays: number }
interface TeamLoad { date: string; settings: Settings; players: PlayerLoad[] }
interface Form { method: Method; low: string; high: string; veryHigh: string; minDays: string }

const formOf = (x: Settings): Form => ({
  method: x.method, low: decimalText(x.zones.low, appLocale()), high: decimalText(x.zones.high, appLocale()), veryHigh: decimalText(x.zones.veryHigh, appLocale()), minDays: String(x.minDays),
});

/**
 * v0.9.0 Teil G: Belastung des Teams (nur `load:view`). Verhältnis akut (7 Tage) zu chronisch (28 Tage); Bereiche sind Hinweise
 * zum Hinschauen, keine Diagnose. Sortiert nach Namen, keine Rangliste. Methode und Bereiche stellt der Trainerstab ein.
 */
export default function TeamLoadPage() {
  const t = useTranslations("belastung");
  const tn = useTranslations("nav");
  const { teamId } = useParams<{ teamId: string }>();
  const me = useMe();
  const [data, setData] = useState<TeamLoad | null>(null);
  const [error, setError] = useState("");
  /** Entwurf der Einstellungen. Kommt einmal vom Server und danach nur noch aus Eingaben oder der Antwort aufs Speichern (#350). */
  const [form, setForm] = useState<Form | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState("");
  const setup = useSectionLoad();
  /** Team und Nummer des Abrufs: Eine späte Antwort zum vorigen Team oder Abruf gilt nicht mehr. */
  const team = useRef(teamId);
  const run = useRef(0);

  /** Nur lesen. Ein Fehler lässt die bisherige Tabelle stehen. */
  const load = async () => {
    const mine = ++run.current;
    try {
      const d = await api<TeamLoad>(`/teams/${teamId}/load`);
      if (mine !== run.current) return;
      setData(d); setError("");
      setForm((f) => f ?? formOf(d.settings));
    } catch (e) { if (mine === run.current) setError((e as Error).message); }
  };
  const loadSetup = () => api<{ canManage: boolean }>(`/teams/${teamId}/load/setup`)
    .then((x) => { if (team.current === teamId) { setCanManage(x.canManage); setup.clear(); } })
    .catch((e) => { if (team.current === teamId) setup.fail(e); });
  useEffect(() => {
    team.current = teamId;
    setData(null); setForm(null); setError(""); setCanManage(false); setSaved(false); setFormError(""); setup.clear();
    void load(); void loadSetup();
  }, [teamId]);
  const mine = me?.teams.find((x) => x.id === teamId);

  /** Jede Eingabe beendet die Rückmeldung zum vorigen Stand. */
  const edit = (change: Partial<Form>) => { setSaved(false); setFormError(""); setForm((f) => (f ? { ...f, ...change } : f)); };

  async function save() {
    if (!form || saving) return;
    setFormError(""); setSaved(false);
    if ([form.low, form.high, form.veryHigh, form.minDays].some((v) => { const n = parseDecimal(v); return n === null || Number.isNaN(n); })) { setFormError(tx()("umfragen.runde.zahlUngueltig")); return; }
    setSaving(true);
    try {
      const now = await api<Settings>(`/teams/${teamId}/load/settings`, { method: "PUT", body: { method: form.method, low: parseDecimal(form.low), high: parseDecimal(form.high), veryHigh: parseDecimal(form.veryHigh), minDays: parseDecimal(form.minDays) } });
      if (team.current !== teamId) return;
      setForm(formOf(now)); setSaved(true);
      void load();
    } catch (e) { if (team.current === teamId) setFormError((e as Error).message || t("fehler")); } finally { setSaving(false); }
  }

  return (
    <Shell title={t("uebersicht")} back={{ href: `/leistung?team=${teamId}`, label: tn("eintrag.leistung") }}>
      {mine && <p className={u.meta}>{mine.name}</p>}
      {error && <LoadError onRetry={load}>{data ? t("alterStand", { fehler: error }) : error}</LoadError>}
      {!data ? (!error && <Loading lines={4} />) : data.players.length === 0 ? <Notice>{t("nochKeineWerte")}</Notice> : <LoadTable players={data.players} minDays={data.settings.minDays} />}
      {data && mine && data.players.length > 0 && <LoadBasis className={u.hint} team={mine.name} settings={data.settings} />}
      {setup.error && <SectionLoadError title={t("einstellungen")} load={setup} retry={loadSetup} />}
      {canManage && form && (
        <Section title={t("einstellungen")}>
          <p className={u.intro}>{t("einstellungenText")}</p>
          <Segmented label={t("methode")} value={form.method} onChange={(method) => edit({ method })} isDisabled={saving}
            options={[{ id: "ewma", label: t("methodeEwma") }, { id: "rolling", label: t("methodeRolling") }]} />
          <Field label={t("grenzeNiedrig")} inputMode="decimal" autoComplete="off" disabled={saving} value={form.low} onChange={(e) => edit({ low: e.target.value })} />
          <Field label={t("grenzeHoch")} inputMode="decimal" autoComplete="off" disabled={saving} value={form.high} onChange={(e) => edit({ high: e.target.value })} />
          <Field label={t("grenzeSehrHoch")} inputMode="decimal" autoComplete="off" disabled={saving} value={form.veryHigh} onChange={(e) => edit({ veryHigh: e.target.value })} />
          <Field label={t("mindestTage")} hint={t("mindestTageHinweis")} inputMode="numeric" autoComplete="off" disabled={saving} value={form.minDays} onChange={(e) => edit({ minDays: e.target.value })} />
          {formError && <Notice tone="error">{formError}</Notice>}
          {saved && <Notice tone="success">{t("gespeichert")}</Notice>}
          <Actions><Button variant="primary" isDisabled={saving} onPress={save}>{t("speichern")}</Button></Actions>
        </Section>
      )}
      <WhoSees>{t("werSiehtTeam")}</WhoSees>
    </Shell>
  );
}
