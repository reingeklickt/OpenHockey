"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { Actions, Button, Field, Loading, LoadError, Notice, Section, Surface, useToast } from "../../lib/ui";
import { textOf } from "../partner/parts";
import v from "../verwaltung.module.css";

interface Settings { associationNumber: string | null; areas: { id: string; name: string; code: string | null }[] }

/** M27 Teil E: Nummer des Vereins beim Landessportbund und Nummer des Fachverbands je Abteilung. */
export function ReportSettings() {
  const t = useTranslations("meldungEinstellungen");
  const toast = useToast();
  const [x, setX] = useState<Settings | null>(null);
  const [failed, setFailed] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setFailed(""); return api<Settings>("/member-reports/settings").then(setX).catch((e: Error) => setFailed(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!x) return failed ? <LoadError onRetry={load}>{failed}</LoadError> : <Loading />;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try { await api("/member-reports/settings", { method: "PUT", body: { associationNumber: textOf(f, "number"), codes: x!.areas.map((a) => ({ areaId: a.id, code: textOf(f, `code-${a.id}`) })) } }); toast.show(t("gespeichert")); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <Section title={t("titel")}>
      <p className={v.lead}>{t("einleitung")}</p>
      <Surface as="form" className={v.form} onSubmit={save} aria-label={t("titel")}>
        <Field label={t("nummer")} name="number" maxLength={30} autoComplete="off" defaultValue={x.associationNumber ?? ""} hint={t("nummerHinweis")} />
        {x.areas.map((a) => <Field key={a.id} label={t("fachverband", { name: a.name })} name={`code-${a.id}`} maxLength={10} pattern="[A-Za-z0-9]*" title={t("codeRegel")} autoComplete="off" defaultValue={a.code ?? ""} />)}
        <p className={v.lead}>{t(x.areas.length ? "fachverbandHinweis" : "keineAbteilung")}</p>
        {error && <Notice tone="error">{error}</Notice>}
        <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("speichern")}</Button></Actions>
      </Surface>
    </Section>
  );
}
