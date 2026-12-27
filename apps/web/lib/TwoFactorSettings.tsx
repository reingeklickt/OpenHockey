"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Copy } from "lucide-react";
import { encode } from "uqr";
import { api, type Me } from "./api";
import { Actions, Button, Field, Notice, Section, StatusPill, Surface, useConfirm } from "./ui";
import s from "./settings.module.css";

interface Setup { uri: string; backupCodes: string[] }

/** QR-Code als ein Pfad (Bibliothek `uqr`). Immer dunkel auf hell, auch im Dunkelmodus: viele Kameras lesen es sonst nicht. */
function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => {
    const q = encode(text, { border: 3 });
    return { size: q.size, d: q.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("") };
  }, [text]);
  return <svg className={s.qr} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><path d={d} /></svg>;
}

/**
 * #324: Zweiter Faktor (Code aus einer App) für das eigene Konto: einrichten in drei Schritten (Passwort, Code scannen und bestätigen,
 * Wiederherstellungscodes sichern), danach neue Codes oder abschalten, jeweils mit Passwort und Code.
 */
export function TwoFactorSettings({ me }: { me: Me }) {
  const t = useTranslations("zweiterFaktor");
  const confirm = useConfirm();
  const [enabled, setEnabled] = useState(me.mfa.enabled);
  const [codesLeft, setCodesLeft] = useState<number | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [form, setForm] = useState<"codes" | "off" | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (enabled && !codes) api<{ codesLeft: number }>("/me/two-factor").then((r) => setCodesLeft(r.codesLeft)).catch(() => setCodesLeft(null));
  }, [enabled, codes]);

  const submit = (fn: (f: FormData) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(""); setInfo(""); setBusy(true);
    try { await fn(f); } catch (err) { setError(err instanceof Error ? err.message : t("fehler")); } finally { setBusy(false); }
  };
  const field = (f: FormData, name: string) => String(f.get(name) ?? "");
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setInfo(t("kopiert")); } catch { setError(t("kopierenGehtNicht")); }
  };
  const notices = <>{error && <Notice tone="error">{error}</Notice>}{info && <Notice tone="success">{info}</Notice>}</>;

  if (codes) return (
    <Section title={t("codesTitel")}>
      {notices}
      <Surface>
        <p className={s.text}>{t("codesErklaerung")}</p>
        <ul className={s.codes} aria-label={t("codesTitel")}>{codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <Actions>
          <Button onPress={() => copy(codes.join("\n"))}><Copy size={18} aria-hidden />{t("codesKopieren")}</Button>
          {/* Neu laden: Rechte und Navigation gelten jetzt wieder ganz. */}
          <Button variant="primary" onPress={() => window.location.reload()}>{t("codesGesichert")}</Button>
        </Actions>
      </Surface>
    </Section>
  );

  if (setup) {
    const key = new URL(setup.uri).searchParams.get("secret") ?? "";
    return (
      <Section title={t("einrichten")}>
        {notices}
        <Surface>
          <div className={s.part}>
            <h3>{t("schrittScannen")}</h3>
            <p className={s.text}>{t("scannenErklaerung")}</p>
            <QrCode text={setup.uri} label={t("qrCode")} />
            <p className={s.text}><a href={setup.uri}>{t("aufDiesemHandy")}</a></p>
            <details className={s.details}>
              <summary>{t("vonHand")}</summary>
              <p className={s.key}>{key.match(/.{1,4}/g)?.join(" ")}</p>
              <Actions><Button onPress={() => copy(key)}><Copy size={18} aria-hidden />{t("schluesselKopieren")}</Button></Actions>
            </details>
          </div>
          <div className={s.part}>
            <h3>{t("schrittBestaetigen")}</h3>
            <form onSubmit={submit(async (f) => {
              await api("/me/two-factor/confirm", { method: "POST", body: { code: field(f, "code") } });
              setCodes(setup.backupCodes); setSetup(null); setEnabled(true);
            })}>
              <Field label={t("code")} hint={t("codeHinweis")} name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={7} />
              <Actions>
                <Button variant="primary" type="submit" isDisabled={busy}>{t("bestaetigen")}</Button>
                <Button type="button" onPress={() => { setSetup(null); setError(""); }}>{t("abbrechen")}</Button>
              </Actions>
            </form>
          </div>
        </Surface>
      </Section>
    );
  }

  const both = (<>
    <Field label={t("passwort")} name="pw" type="password" autoComplete="current-password" required />
    <Field label={t("code")} hint={t("codeOderWiederherstellung")} name="code" autoComplete="one-time-code" required maxLength={20} />
  </>);

  return (
    <Section title={t("titel")}>
      {notices}
      <Surface>
        <div className={s.part}>
          <div className={s.consent}><h3>{t("stand")}</h3><StatusPill tone={enabled ? "success" : "warning"}>{enabled ? t("an") : t("aus")}</StatusPill></div>
          <p className={s.text}>{enabled ? t("anErklaerung") : me.mfa.required ? t("pflichtErklaerung") : t("erklaerung")}</p>
          {!enabled && (
            <form onSubmit={submit(async (f) => { setSetup(await api<Setup>("/me/two-factor/start", { method: "POST", body: { password: field(f, "pw") } })); })}>
              <Field label={t("passwort")} hint={t("passwortHinweis")} name="pw" type="password" autoComplete="current-password" required />
              <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("einrichten")}</Button></Actions>
            </form>
          )}
        </div>
        {enabled && (
          <div className={s.part}>
            <h3>{t("codesTitel")}</h3>
            <p className={s.text}>{codesLeft === null ? t("codesWozu") : t("codesUebrig", { count: codesLeft })}</p>
            {form !== "codes" ? <Button onPress={() => { setForm("codes"); setError(""); }}>{t("neueCodes")}</Button> : (
              <form onSubmit={submit(async (f) => {
                const r = await api<{ backupCodes: string[] }>("/me/two-factor/codes", { method: "POST", body: { password: field(f, "pw"), code: field(f, "code") } });
                setForm(null); setCodes(r.backupCodes);
              })}>
                {both}
                <Actions><Button variant="primary" type="submit" isDisabled={busy}>{t("neueCodes")}</Button><Button type="button" onPress={() => setForm(null)}>{t("abbrechen")}</Button></Actions>
              </form>
            )}
          </div>
        )}
        {enabled && (
          <div className={s.part}>
            <h3>{t("abschalten")}</h3>
            {me.mfa.required && <p className={s.text}>{t("abschaltenPflicht")}</p>}
            {form !== "off" ? <Button variant="danger" onPress={() => { setForm("off"); setError(""); }}>{t("abschalten")}</Button> : (
              <form onSubmit={submit(async (f) => {
                if (!(await confirm({ title: t("abschaltenFrage"), message: me.mfa.required ? t("abschaltenPflicht") : t("abschaltenFolge"), confirm: t("abschalten"), danger: true }))) return;
                await api("/me/two-factor/disable", { method: "POST", body: { password: field(f, "pw"), code: field(f, "code") } });
                window.location.reload();
              })}>
                {both}
                <Actions><Button variant="dangerSolid" type="submit" isDisabled={busy}>{t("abschalten")}</Button><Button type="button" onPress={() => setForm(null)}>{t("abbrechen")}</Button></Actions>
              </form>
            )}
          </div>
        )}
      </Surface>
    </Section>
  );
}
