"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { MAX_CONSENT_PURPOSES } from "@openhockey/shared";
import { api } from "../../lib/api";
import { useOpenForms } from "../../lib/open-forms";
import { SaveForm } from "../../lib/SaveForm";
import { Actions, Button, Field, Loading, LoadError, Notice, Section, StatusPill, TextArea, useToast } from "../../lib/ui";
import m from "../mitglieder/mitglieder.module.css";
import v from "../verwaltung.module.css";

interface Purpose { id: string; name: string; text: string; version: number; archived: boolean }

/** M27 Teil C: Einwilligungen, die der Verein von Mitgliedern einholt, mit ihrem Wortlaut. Ein neuer Text ist eine neue Fassung. */
export function MemberAreaSettings() {
  const t = useTranslations("mitgliederbereichEinstellungen");
  const toast = useToast();
  const forms = useOpenForms();
  const [data, setData] = useState<{ canEdit: boolean; purposes: Purpose[] } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<{ canEdit: boolean; purposes: Purpose[] }>("/consent-purposes").then(setData).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); toast.show(t("gespeichert")); await load(); return null; } catch (e) { return (e as Error).message; } };
  if (!data) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />;
  if (!data.canEdit) return null;
  const fields = (x?: Purpose) => <>
    <Field label={t("name")} name="name" required maxLength={60} defaultValue={x?.name} />
    <TextArea label={t("text")} name="text" required minLength={20} maxLength={5000} rows={6} defaultValue={x?.text} hint={t(x ? "textNeu" : "textHinweis")} />
  </>;
  const body = (f: FormData) => ({ name: f.get("name"), text: f.get("text") });
  return (
    <Section title={t("titel")}>
      <p className={v.lead}>{t("einleitung")}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {data.purposes.length > 0 && <ul className={v.list}>{data.purposes.map((x) => (
        <li key={x.id} className={v.item}>
          <div className={v.itemMain}><span className={v.itemTitle}>{x.name}</span><span className={`${v.sub} ${m.wording}`}>{x.text}</span><span className={v.sub}>{t("fassung", { n: x.version })}</span></div>
          {x.archived && <StatusPill tone="neutral">{t("archiviert")}</StatusPill>}
          {!forms.has(x.id) && <Actions>
            <Button variant="plain" aria-label={t("aendernName", { name: x.name })} onPress={() => forms.open(x.id)}>{t("aendern")}</Button>
            <Button variant="plain" aria-label={t(x.archived ? "aktivierenName" : "archivierenName", { name: x.name })}
              onPress={async () => setError(await act(() => api(`/consent-purposes/${x.id}`, { method: "PATCH", body: { archived: !x.archived } })) ?? "")}>{x.archived ? t("aktivieren") : t("archivieren")}</Button>
          </Actions>}
          {forms.has(x.id) && <div className={v.panel}><SaveForm label={t("aendernName", { name: x.name })} onCancel={() => forms.close(x.id)} save={(f) => act(() => api(`/consent-purposes/${x.id}`, { method: "PATCH", body: body(f) }))}>{fields(x)}</SaveForm></div>}
        </li>
      ))}</ul>}
      <div className={m.add}>{forms.has("new") ? <SaveForm label={t("hinzufuegen")} onCancel={() => forms.close("new")} save={(f) => act(() => api("/consent-purposes", { method: "POST", body: body(f) }))}>{fields()}</SaveForm>
        : <Actions><Button isDisabled={data.purposes.length >= MAX_CONSENT_PURPOSES} onPress={() => forms.open("new")}>{t("hinzufuegen")}</Button></Actions>}</div>
    </Section>
  );
}
