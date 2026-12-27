"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { appLocale } from "./locale";
import { Actions, Button, Field, Notice, Section, Surface, useConfirm, useToast } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "../app/verwaltung.module.css";

interface Provider { id: string; name: string; clientId: string | null; updatedAt: string | null }
interface Info { redirectUri: string; providers: Provider[] }

/** #171: Zugangsdaten des Vereins je Fitness-Anbieter (nur Admins). Das Geheimnis kommt nie vom Server zurück. */
export function FitnessProviders() {
  const t = useTranslations("fitness.cloud");
  const [info, setInfo] = useState<Info | null>(null);
  const loading = useSectionLoad();
  const { fail } = loading;
  const load = useCallback(() => api<Info>("/club/fitness-providers").then(setInfo).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  if (loading.error) return <SectionLoadError title={t("einstellungenTitel")} load={loading} retry={load} />;
  if (!info) return null;
  return (
    <Section title={t("einstellungenTitel")}>
      <p className={s.lead}>{t("einstellungenText")}</p>
      <Field label={t("adresse")} value={info.redirectUri} readOnly onFocus={(e) => e.currentTarget.select()} />
      {info.providers.map((p) => <ProviderForm key={`${p.id}-${p.updatedAt}`} provider={p} onChange={setInfo} />)}
    </Section>
  );
}

function ProviderForm({ provider: p, onChange }: { provider: Provider; onChange: (i: Info) => void }) {
  const t = useTranslations("fitness.cloud");
  const confirm = useConfirm();
  const toast = useToast(); // Das Formular entsteht nach dem Speichern neu, eine Meldung darin ginge verloren.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(call: () => Promise<Info>, done: string) {
    setBusy(true); setError("");
    try { onChange(await call()); toast.show(done, undefined, p.id); } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <div className={s.gapTop}>
      <Surface as="form" aria-label={p.name} className={s.form} onSubmit={(e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run(() => api<Info>(`/club/fitness-providers/${p.id}`, { method: "PUT", body: { clientId: String(f.get("clientId")).trim(), clientSecret: String(f.get("clientSecret")).trim() } }), t("gespeichert"));
      }}>
        <p className={s.label}>{p.name}</p>
        <p className={s.hint}>{p.updatedAt ? `${t("eingerichtet", { datum: new Date(p.updatedAt).toLocaleDateString(appLocale()) })} ${t("geheimAendern")}` : t("nichtEingerichtet")}</p>
        <Field label={t("clientId")} name="clientId" defaultValue={p.clientId ?? ""} required maxLength={200} autoComplete="off" />
        <Field label={t("clientSecret")} name="clientSecret" type="password" required maxLength={200} autoComplete="new-password" hint={t("geheimHinweis")} />
        <Actions>
          <Button variant="primary" type="submit" isDisabled={busy}>{t("speichern")}</Button>
          {p.updatedAt && <Button variant="danger" isDisabled={busy} onPress={async () => {
            if (await confirm({ title: t("entfernenTitel", { anbieter: p.name }), message: t("entfernenText"), confirm: t("entfernen"), danger: true })) await run(() => api<Info>(`/club/fitness-providers/${p.id}`, { method: "DELETE" }), t("entfernt"));
          }}>{t("entfernen")}</Button>}
        </Actions>
      </Surface>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
