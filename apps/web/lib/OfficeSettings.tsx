"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { officeDirectory, type OfficeProviderId } from "@openhockey/shared";
import { api } from "./api";
import { appLocale } from "./locale";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Actions, Button, Field, Notice, Section, Surface, useConfirm, useToast } from "./ui";
import s from "../app/verwaltung.module.css";

interface Account { directory: string; clientId: string; secretExpiresOn: string | null; contractOn: string; updatedAt: string }
interface Provider { id: OfficeProviderId; name: string; account: Account | null; linked: number; calendar: boolean }
interface Info { redirectUri: string; signInUrl: string; providers: Provider[] }

const GUIDE = "https://github.com/reingeklickt/OpenHockey/blob/main/docs/Vereinskonto.md";
/** Datum ohne Uhrzeit aus der API (`2027-01-31`), unabhängig von der Zeitzone des Geräts. */
const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC" });

/** Welche Untermodule an sind: Hinweise zur Anmeldung und der Weg zum Kalender stehen nur da, wenn es beides gibt. */
interface Uses { login: boolean; calendar: boolean }

/** M26: Zugangsdaten des Vereins für Google Workspace und Microsoft 365 (nur Admins). Das Geheimnis kommt nie vom Server zurück. */
export function OfficeSettings(uses: Uses) {
  const t = useTranslations("vereinskonto.einrichten");
  const [info, setInfo] = useState<Info | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Info>("/club/office").then(setInfo).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!info) return null;
  return (
    <Section title={t("titel")}>
      <p className={s.lead}>{t("text")} <a href={GUIDE} target="_blank" rel="noreferrer">{t("anleitung")}</a></p>
      <Field label={t("ruecksprung")} value={info.redirectUri} readOnly onFocus={(e) => e.currentTarget.select()} />
      {uses.login && <Field label={t("anmeldeseite")} hint={t("anmeldeseiteHinweis")} value={info.signInUrl} readOnly onFocus={(e) => e.currentTarget.select()} />}
      {info.providers.map((p) => <ProviderForm key={`${p.id}-${p.account?.updatedAt}`} provider={p} uses={uses} onChange={setInfo} />)}
    </Section>
  );
}

function ProviderForm({ provider: p, uses, onChange }: { provider: Provider; uses: Uses; onChange: (i: Info) => void }) {
  const t = useTranslations("vereinskonto.einrichten");
  const tk = useTranslations("vereinskonto.kalender");
  const confirm = useConfirm();
  const toast = useToast(); // Das Formular entsteht nach dem Speichern neu, eine Meldung darin ginge verloren.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const a = p.account;
  const google = p.id === "google";
  const today = new Date().toISOString().slice(0, 10);
  const path = `/club/office/${p.id}`;
  async function run(call: () => Promise<Info>, done: string) {
    setBusy(true); setError("");
    try { onChange(await call()); toast.show(done, undefined, p.id); } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  async function save(f: FormData) {
    const v = (k: string) => String(f.get(k) ?? "").trim();
    // Anderes Verzeichnis löst alle Verknüpfungen: vorher fragen.
    if (a && (p.linked > 0 || p.calendar) && officeDirectory(p.id, v("directory")) !== a.directory
      && !(await confirm({ title: t("wechselTitel"), message: [p.linked > 0 && t("wechselText", { n: p.linked }), p.calendar && t("kalenderEndet")].filter(Boolean).join(" "), confirm: t("speichern"), danger: true }))) return;
    await run(() => api<Info>(path, { method: "PUT", body: { directory: v("directory"), clientId: v("clientId"), contractOn: v("contractOn"), secretExpiresOn: v("secretExpiresOn") || null, ...(v("clientSecret") ? { clientSecret: v("clientSecret") } : {}) } }), t("gespeichert"));
  }
  return (
    <div className={s.gapTop}>
      <Surface as="form" aria-label={p.name} className={s.form} onSubmit={(e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
        <p className={s.label}>{p.name}</p>
        <p className={s.hint}>{a ? t(uses.login || p.linked > 0 ? "eingerichtet" : "eingerichtetAm", { datum: new Date(a.updatedAt).toLocaleDateString(appLocale()), n: p.linked }) : t("nichtEingerichtet")}</p>
        {a?.secretExpiresOn && (a.secretExpiresOn <= today
          ? <div className={s.gapTop}><Notice tone="error">{t("abgelaufen", { datum: day(a.secretExpiresOn) })}</Notice></div>
          : <p className={s.hint}>{t("laeuftAb", { datum: day(a.secretExpiresOn) })}</p>)}
        <div className={s.gapTop}><Field label={t(google ? "domain" : "verzeichnis")} hint={t(google ? "domainHinweis" : "verzeichnisHinweis")} name="directory" defaultValue={a?.directory ?? ""} required maxLength={253} autoComplete="off" autoCapitalize="none" spellCheck={false} /></div>
        <Field label={t("clientId")} name="clientId" defaultValue={a?.clientId ?? ""} required maxLength={300} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <Field label={t("geheimnis")} hint={a ? `${t("geheimnisHinweis")} ${t("geheimnisBehalten")}` : t("geheimnisHinweis")} name="clientSecret" type="password" required={!a} maxLength={300} autoComplete="new-password" />
        <Field label={t("ablauf")} hint={t("ablaufHinweis")} name="secretExpiresOn" type="date" defaultValue={a?.secretExpiresOn ?? ""} />
        <Field label={t("vertrag")} hint={t("vertragHinweis")} name="contractOn" type="date" max={today} defaultValue={a?.contractOn ?? ""} required />
        <Actions>
          <Button variant="primary" type="submit" isDisabled={busy}>{t("speichern")}</Button>
          {a && <Button variant="danger" isDisabled={busy} onPress={async () => {
            if (await confirm({ title: t("entfernenTitel", { anbieter: p.name }), message: [t("entfernenText"), p.calendar && t("kalenderEndet")].filter(Boolean).join(" "), confirm: t("entfernen"), danger: true })) await run(() => api<Info>(path, { method: "DELETE" }), t("entfernt"));
          }}>{t("entfernen")}</Button>}
        </Actions>
        {a && uses.login && p.linked === 0 && <p className={s.hint}><Link href="/konto/sicherheit">{t("probe")}</Link></p>}
        {a && uses.calendar && !p.calendar && <p className={s.hint}><Link href="/verwaltung/module/office_calendar">{tk("zurueck")}</Link></p>}
      </Surface>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
