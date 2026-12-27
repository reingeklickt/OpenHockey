"use client";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, useMe } from "../../../../lib/api";
import { decimalText, parseDecimal } from "../../../../lib/decimal";
import { appLocale, tx } from "../../../../lib/locale";
import { fmtNumber } from "../../../../lib/tests/TestHistory";
import { Actions, Button, Field, Loading, Notice, Section, Segmented, Shell, WhoSees, TableScroll } from "../../../../lib/ui";
import t2 from "../../../../lib/tests/tests.module.css";
import u from "../../umfragen.module.css";

type Method = "ewma" | "rolling";
type Zone = "low" | "normal" | "high" | "very_high";
interface Settings { method: Method; zones: { low: number; high: number; veryHigh: number }; minDays: number }
interface TeamLoad {
  date: string; settings: Settings;
  players: { playerId: string; name: string; enough: boolean; known: number; rest: number; knownAcute: number; week: number; acute: number | null; chronic: number | null; ratio: number | null; zone: Zone | null }[];
}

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
  const [form, setForm] = useState<{ method: Method; low: string; high: string; veryHigh: string; minDays: string } | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [saved, setSaved] = useState("");
  const [formError, setFormError] = useState("");
  const load = () => api<TeamLoad>(`/teams/${teamId}/load`).then((d) => {
    setData(d);
    setForm({ method: d.settings.method, low: decimalText(d.settings.zones.low, appLocale()), high: decimalText(d.settings.zones.high, appLocale()), veryHigh: decimalText(d.settings.zones.veryHigh, appLocale()), minDays: String(d.settings.minDays) });
  }).catch((e) => setError(e.message));
  useEffect(() => {
    setError(""); load();
    api<{ canManage: boolean }>(`/teams/${teamId}/load/setup`).then((x) => setCanManage(x.canManage)).catch(() => setCanManage(false));
  }, [teamId]);
  const team = me?.teams.find((x) => x.id === teamId);

  async function save() {
    if (!form) return;
    setFormError(""); setSaved("");
    if ([form.low, form.high, form.veryHigh, form.minDays].some((v) => { const n = parseDecimal(v); return n === null || Number.isNaN(n); })) { setFormError(tx()("umfragen.runde.zahlUngueltig")); return; }
    try {
      await api(`/teams/${teamId}/load/settings`, { method: "PUT", body: { method: form.method, low: parseDecimal(form.low), high: parseDecimal(form.high), veryHigh: parseDecimal(form.veryHigh), minDays: parseDecimal(form.minDays) } });
      setSaved(t("gespeichert")); await load();
    } catch (e: any) { setFormError(e?.message ?? t("fehler")); }
  }

  const zoneCls = (z: Zone | null) => (z === "high" || z === "very_high" ? u.unusual : undefined);
  return (
    <Shell title={t("uebersicht")} back={{ href: `/leistung?team=${teamId}`, label: tn("eintrag.leistung") }}>
      {team && <p className={u.meta}>{team.name}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (!error && <Loading lines={4} />) : data.players.length === 0 ? <Notice>{t("nochKeineWerte")}</Notice> : (
        <>
        {/* Nicht als <caption>: Am Handy rollt die Tabelle seitlich, der Text wäre abgeschnitten. */}
        <p id="belastung-legende" className={u.hint}>{t("legende", { tage: data.settings.minDays })}</p>
        <TableScroll className={t2.tableWrap}>
          <table className={t2.table} aria-describedby="belastung-legende">
            <thead><tr>
              <th scope="col">{t("spieler")}</th><th scope="col">{t("verhaeltnisKurz")}</th><th scope="col">{t("erfasstKurz")}</th><th scope="col">{t("woche")}</th><th scope="col">{t("akut")}</th>
              <th scope="col">{t("chronisch")}</th>
            </tr></thead>
            <tbody>
              {data.players.map((p) => (
                <tr key={p.playerId}>
                  <th scope="row">{p.name}</th>
                  <td className={p.enough ? zoneCls(p.zone) : t2.muted}>
                    {p.enough && p.ratio !== null ? fmtNumber(p.ratio, 2) : "–"}
                    <span className={t2.small}>{p.enough ? (p.zone ? t(`zone.${p.zone}`) : t("nurRuhetage")) : t("zuWenigKurz")}</span>
                  </td>
                  <td>{t("vonTagen", { tage: p.known })}<span className={t2.small}>{t("davonRuhe", { ruhe: p.rest })}</span></td>
                  <td>{fmtNumber(p.week, 0)}<span className={t2.small}>{t("vonWoche", { tage: p.knownAcute })}</span></td>
                  <td>{p.acute !== null ? fmtNumber(p.acute, 0) : "–"}</td>
                  <td>{p.chronic !== null ? fmtNumber(p.chronic, 0) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        </>
      )}
      {canManage && form && (
        <Section title={t("einstellungen")}>
          <p className={u.intro}>{t("einstellungenText")}</p>
          <Segmented label={t("methode")} value={form.method} onChange={(m) => setForm({ ...form, method: m })}
            options={[{ id: "ewma", label: t("methodeEwma") }, { id: "rolling", label: t("methodeRolling") }]} />
          <Field label={t("grenzeNiedrig")} inputMode="decimal" autoComplete="off" value={form.low} onChange={(e) => setForm({ ...form, low: e.target.value })} />
          <Field label={t("grenzeHoch")} inputMode="decimal" autoComplete="off" value={form.high} onChange={(e) => setForm({ ...form, high: e.target.value })} />
          <Field label={t("grenzeSehrHoch")} inputMode="decimal" autoComplete="off" value={form.veryHigh} onChange={(e) => setForm({ ...form, veryHigh: e.target.value })} />
          <Field label={t("mindestTage")} hint={t("mindestTageHinweis")} inputMode="numeric" autoComplete="off" value={form.minDays} onChange={(e) => setForm({ ...form, minDays: e.target.value })} />
          {formError && <Notice tone="error">{formError}</Notice>}
          {saved && <Notice tone="success">{saved}</Notice>}
          <Actions><Button variant="primary" onPress={save}>{t("speichern")}</Button></Actions>
        </Section>
      )}
      <WhoSees>{t("werSiehtTeam")}</WhoSees>
    </Shell>
  );
}
