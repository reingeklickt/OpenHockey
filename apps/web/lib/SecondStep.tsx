"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { isLocale, secondFactorCode } from "@openhockey/shared";
import { api, errorText, offlineText, type Me } from "./api";
import { CHOSEN_BEFORE_LOGIN } from "./LanguageSettings";
import { homePath } from "./shell/nav";
import { Button, Field, Notice, Plain } from "./ui";
import s from "./shell/plain.module.css";

/** Nach jeder gelungenen Anmeldung: gewählte Sprache übernehmen und weiter zum Ziel. */
export async function finishSignIn(next: string | null) {
  // Hier gewählte Sprache ins Konto übernehmen; sonst gilt die Sprache des Kontos (die Web-App gleicht danach an).
  const chosen = sessionStorage.getItem(CHOSEN_BEFORE_LOGIN);
  sessionStorage.removeItem(CHOSEN_BEFORE_LOGIN);
  if (isLocale(chosen)) {
    await fetch("/api/me/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ locale: chosen }) }).catch(() => null);
  }
  if (next) { window.location.href = next; return; }
  // Trainerstab und Verein landen auf „Heute“, Eltern und Spieler auf „Termine“ (Usability-Review 21.12., U1).
  const me = await api<Me>("/me").catch(() => null);
  window.location.href = homePath(me);
}

/** #324: Zweiter Schritt der Anmeldung, mit Passwort wie mit dem Vereinskonto: Code aus der App oder ein Wiederherstellungscode. */
export function SecondStep({ next, onExpired, onBack }: { next: string | null; onExpired: () => void; onBack: () => void }) {
  const t = useTranslations("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { code, fromApp } = secondFactorCode(String(f.get("code") ?? ""));
    setBusy(true); setError("");
    const res = await fetch(`/api/auth/two-factor/${fromApp ? "verify-totp" : "verify-backup-code"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, trustDevice: f.get("trust") === "on" }),
    }).catch(() => null);
    if (res?.ok) return finishSignIn(next);
    setBusy(false);
    if (!res) { setError(offlineText()); return; }
    const reason = (await res.json().catch(() => null))?.code;
    if (reason === "INVALID_CODE" || reason === "INVALID_BACKUP_CODE") { setError(t(fromApp ? "codeFalsch" : "wiederherstellungscodeFalsch")); return; }
    if (reason === "ACCOUNT_TEMPORARILY_LOCKED") { setError(t("gesperrt")); return; }
    if (res.status === 429 || res.status >= 500) { setError(errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after"))); return; }
    // Zu viele Versuche oder zehn Minuten vorbei: Der zweite Schritt gilt nicht mehr, neu anfangen.
    onExpired();
  }

  return (
    <Plain title={t("zweiterSchritt")} intro={t("zweiterSchrittIntro")}>
      <form method="post" onSubmit={submit}>
        <Field key="code" label={t("code")} hint={t("codeHinweis")} name="code" autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={20} autoFocus required />
        <label className={s.trust}><input type="checkbox" name="trust" />{t("vertrauen")}</label>
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" type="submit" isDisabled={busy}>{busy ? t("laeuft") : t("titel")}</Button>
      </form>
      <p className={s.links}><button type="button" className={s.linkButton} onClick={onBack}>{t("andersAnmelden")}</button></p>
      <p className={s.intro}>{t("keinZugriff")}</p>
    </Plain>
  );
}
