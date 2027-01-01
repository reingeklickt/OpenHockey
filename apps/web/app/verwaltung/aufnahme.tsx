"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Copy, Download } from "lucide-react";
import { api, saveFile } from "../../lib/api";
import { QrCode, qrFile } from "../../lib/QrCode";
import { Actions, Button, Field, Loading, LoadError, Notice, Section, StatusPill, Surface, TextArea, Toggle, useToast } from "../../lib/ui";
import { Choices } from "../mitglieder/parts";
import m from "../mitglieder/mitglieder.module.css";
import v from "../verwaltung.module.css";

interface Settings { slug: string | null; suggested: string; published: boolean; url: string | null; statutes: string; privacy: string; version: number; types: { id: string; name: string; offered: boolean }[]; canPublish: boolean }

/** M27 Teil D: Adresse, Texte und Mitgliedsarten des Aufnahmeformulars, dazu Link und QR-Code für Website und Aushang. */
export function ApplicationSettings() {
  const t = useTranslations("aufnahmeEinstellungen");
  const toast = useToast();
  const [x, setX] = useState<Settings | null>(null);
  const [published, setPublished] = useState(false);
  const [failed, setFailed] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setFailed(""); return api<Settings>("/membership-applications/settings").then((r) => { setX(r); setPublished(r.published); }).catch((e: Error) => setFailed(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!x) return failed ? <LoadError onRetry={load}>{failed}</LoadError> : <Loading />;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    try {
      await api("/membership-applications/settings", { method: "PUT", body: { slug: f.get("slug"), statutes: f.get("statutes"), privacy: f.get("privacy"), typeIds: f.getAll("typeIds"), published } });
      toast.show(t("gespeichert"));
      await load();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const url = x.published ? x.url : null;
  return (
    <>
      <Section title={t("titel")} action={<StatusPill tone={x.published ? "success" : "neutral"}>{t(x.published ? "online" : "offline")}</StatusPill>}>
        <p className={v.lead}>{t("einleitung")}</p>
        {!x.canPublish && <Notice tone="warning">{t("serverFehlt")}</Notice>}
        <Surface as="form" className={v.form} onSubmit={save} aria-label={t("titel")}>
          <Field label={t("adresse")} name="slug" required minLength={3} maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" title={t("adresseRegel")} autoComplete="off" defaultValue={x.slug ?? x.suggested} hint={t("adresseHinweis")} />
          <Choices legend={t("arten")} name="typeIds" items={x.types} chosen={x.types.filter((y) => y.offered).map((y) => y.id)} />
          <TextArea label={t("satzung")} name="statutes" required minLength={20} maxLength={20000} rows={8} defaultValue={x.statutes} hint={t("satzungHinweis")} />
          <TextArea label={t("datenschutz")} name="privacy" required minLength={20} maxLength={20000} rows={8} defaultValue={x.privacy} hint={t("datenschutzHinweis")} />
          <p className={v.lead}>{t("sprache")}{x.version > 0 && ` ${t("fassung", { n: x.version })}`}</p>
          <Toggle label={t("veroeffentlichen")} hint={t("veroeffentlichenHinweis")} checked={published} onChange={setPublished} />
          {error && <Notice tone="error">{error}</Notice>}
          <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("speichern")}</Button></Actions>
        </Surface>
      </Section>
      {url && (
        <Section title={t("teilen")}>
          <p className={v.lead}>{t("teilenText")}</p>
          <Surface>
            <p className={m.link}><a href={url} target="_blank" rel="noreferrer">{url}</a></p>
            <QrCode text={url} label={t("qrCode")} />
            <Actions>
              <Button onPress={() => void navigator.clipboard.writeText(url).then(() => toast.show(t("kopiert")), () => setError(t("kopierenFehler")))}><Copy size={18} aria-hidden />{t("kopieren")}</Button>
              <Button onPress={() => saveFile(`${t("dateiname")}.svg`, qrFile(url))}><Download size={18} aria-hidden />{t("qrSpeichern")}</Button>
            </Actions>
          </Surface>
        </Section>
      )}
    </>
  );
}
