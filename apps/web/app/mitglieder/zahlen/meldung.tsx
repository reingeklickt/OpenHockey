"use client";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import type { REPORT_FORMATS } from "@openhockey/shared";
import { api, saveFile } from "../../../lib/api";
import { Actions, Button, Field, GroupedList, Notice, Row, Section, SelectField, Surface, useToast } from "../../../lib/ui";
import { dayText } from "../../partner/parts";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

const GAPS = ["birthDate", "gender", "federation"] as const;
export interface ReportState { canExport: boolean; canEdit: boolean; number: boolean; codes: number; gaps: Record<(typeof GAPS)[number], { count: number; people: { id: string; name: string }[] }> }

/** Bestandsmeldung zum gewählten Stichtag: erst was fehlt, dann die Datei. */
export function StockReport({ on, state, contact }: { on: string; state: ReportState; contact: string }) {
  const t = useTranslations("mitgliederZahlen.meldung");
  const toast = useToast();
  const [format, setFormat] = useState<(typeof REPORT_FORMATS)[number]>("xml");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const gaps = GAPS.filter((k) => state.gaps[k].count > 0);
  const blocked = format === "xml" && !state.number;
  async function download(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try {
      const r = await api<{ filename: string; content: string; rows: number }>("/member-reports/export", { method: "POST", body: { on, format, contact: String(f.get("contact") ?? ""), checked: f.has("checked") } });
      saveFile(r.filename, new Blob([r.content], { type: `${format === "xml" ? "application/xml" : "text/csv"};charset=utf-8` }));
      toast.show(t("fertig", { n: r.rows }));
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <Section title={t("titel")}>
      <p className={v.lead}>{t("text", { date: dayText(on) })}</p>
      {(!state.number || !state.codes) && (state.canEdit
        ? <GroupedList><Row href="/verwaltung/module/member_reports" sub={t("einrichtenText")}>{t("einrichten")}</Row></GroupedList>
        : <Notice tone="info">{t("einrichtenAdmin")}</Notice>)}
      {gaps.map((k) => [k, state.gaps[k], state.gaps[k].count - state.gaps[k].people.length] as const).map(([k, gap, more]) => (
        <details key={k} className={m.year}>
          <summary>{t(`fehlt.${k}`, { n: gap.count })}</summary>
          <p className={m.hint}>{t(`folge.${k}`)}</p>
          <GroupedList>{gap.people.map((p) => <Row key={p.id} href={`/mitglieder/${p.id}`}>{p.name}</Row>)}</GroupedList>
          {more ? <p className={m.hint}>{t("weitere", { n: more })}</p> : null}
        </details>
      ))}
      {state.canExport ? (
        <Surface as="form" className={v.form} onSubmit={download} aria-label={t("titel")}>
          <SelectField label={t("format")} value={format} hint={t(`formatHinweis.${format}`)} onChange={(e) => { setFormat(e.target.value as typeof format); setError(""); }}>
            <option value="xml">{t("xml")}</option><option value="csv">{t("csv")}</option>
          </SelectField>
          {format === "xml" && <Field label={t("kontakt")} name="contact" required maxLength={100} autoComplete="off" defaultValue={contact} hint={t("kontaktHinweis")} />}
          {blocked && <Notice tone="warning">{t("nummerFehlt")}</Notice>}
          {gaps.length > 0 && <label className={m.check}><input type="checkbox" name="checked" required /><span>{t("trotzdem")}</span></label>}
          {error && <Notice tone="error">{error}</Notice>}
          <Actions><Button variant="primary" type="submit" isDisabled={busy || blocked}><Download size={18} aria-hidden />{t("herunterladen")}</Button></Actions>
        </Surface>
      ) : <Notice tone="info">{t("keinExport")}</Notice>}
    </Section>
  );
}
