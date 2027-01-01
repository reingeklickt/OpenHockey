"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { api, fmt, type Me } from "./api";
import { appLocale } from "./locale";
import { logout } from "./logout";
import { SectionLoadError, useSectionLoad } from "./section-load";
import { Actions, Button, Field, Notice, Section, Surface, useConfirm, WhoSees } from "./ui";
import s from "./settings.module.css";

interface Linked { id: string; name: string; offered: boolean; link: { label: string; linkedAt: string; lastUsedAt: string | null } | null }
const day = (iso: string) => new Date(iso).toLocaleDateString(appLocale());

/** M26: Hinweis statt kontoweiter Einstellungen, solange jemand mit dem Vereinskonto angemeldet ist, mit dem Weg zur Anmeldung mit Passwort. */
export function PasswordOnly({ me }: { me: Me }) {
  const t = useTranslations("vereinskonto");
  const [busy, setBusy] = useState(false);
  if (!me.office) return null;
  return (
    <>
      <Notice tone="info">{t("nurPasswort", { anbieter: me.office.provider, datum: fmt(me.office.expiresAt, me.club?.timezone ?? "Europe/Berlin") })}{me.mfa.missing && ` ${t("zweiterFaktorAuch")}`}</Notice>
      <Actions><Button isDisabled={busy} onPress={() => { setBusy(true); void logout(me, window.location.pathname); }}>{t("mitPasswort")}</Button></Actions>
    </>
  );
}

/** M26: „Mein Konto“ → Anmeldung und Sicherheit: das eigene Konto mit dem Vereinskonto verknüpfen oder trennen. */
export function OfficeLink() {
  const t = useTranslations("vereinskonto.konto");
  const confirm = useConfirm();
  const [rows, setRows] = useState<Linked[] | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const loading = useSectionLoad();
  const load = () => api<{ providers: Linked[] }>("/me/office").then((r) => setRows(r.providers)).catch(loading.fail);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading.error) return <SectionLoadError title={t("titel")} load={loading} retry={load} />;
  if (!rows?.length) return null;
  const run = async (fn: () => Promise<void>) => {
    setError(""); setInfo(""); setBusy(true);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Section title={t("titel")}>
      <p className={s.text}>{t("erklaerung")}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {info && <Notice tone="success">{info}</Notice>}
      <Surface>
        {rows.map((p) => (
          <div key={p.id} className={s.part}>
            <h3>{p.link ? t("verknuepftMit", { anbieter: p.name, label: p.link.label || t("ohneAdresse") }) : t("nichtVerknuepft", { anbieter: p.name })}</h3>
            {p.link && <p className={s.text}>{p.link.lastUsedAt ? t("zuletzt", { datum: day(p.link.lastUsedAt) }) : t("nieBenutzt")}{!p.offered && ` ${t("nichtAngeboten")}`}</p>}
            {p.link ? (
              <Actions><Button variant="danger" isDisabled={busy} onPress={async () => {
                if (!(await confirm({ title: t("trennenTitel", { anbieter: p.name }), message: t("trennenText"), confirm: t("trennen"), danger: true }))) return;
                await run(async () => { await api(`/me/office/${p.id}`, { method: "DELETE" }); await load(); setInfo(t("getrennt")); });
              }}>{t("trennen")}</Button></Actions>
            ) : (
              <form onSubmit={(e) => {
                e.preventDefault();
                const password = String(new FormData(e.currentTarget).get("pw") ?? "");
                void run(async () => { window.location.href = (await api<{ url: string }>(`/me/office/${p.id}/link`, { method: "POST", body: { password } })).url; });
              }}>
                <Field label={t("passwort")} name="pw" type="password" autoComplete="current-password" required />
                <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("verknuepfen")}</Button></Actions>
              </form>
            )}
          </div>
        ))}
      </Surface>
      <WhoSees>{t("gespeichertWird")}</WhoSees>
    </Section>
  );
}
