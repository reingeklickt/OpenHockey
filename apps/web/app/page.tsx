"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { isLocale, secondFactorCode } from "@openhockey/shared";
import { Button, Field, Notice, Plain } from "../lib/ui";
import { api, errorText, getClub, offlineText, setClub, type Me } from "../lib/api";
import { PASSWORD_SET, safeNext } from "../lib/nextPath";
import { homePath } from "../lib/shell/nav";
import { CHOSEN_BEFORE_LOGIN, LanguageSwitch } from "../lib/LanguageSettings";
import s from "../lib/shell/plain.module.css";

/** Ziel aus `?next=`, nur Adressen auf dieser Seite. */
const nextPath = () => safeNext(new URLSearchParams(window.location.search).get("next"), window.location.origin);

/** Ziel bei gültiger Sitzung, sonst null. Ohne `api()`: Das leitet bei 401 selbst hierher, die Seite würde im Kreis laden. */
async function signedInTarget(): Promise<string | null> {
  const session = await fetch("/api/auth/get-session").then((r) => (r.ok ? r.json() : null));
  if (!session) return null;
  const club = getClub();
  let me = await fetch("/api/me", { headers: club ? { "x-club-id": club } : {} });
  // Gemerkter Verein passt nicht mehr (Zugang entfallen): Wahl verwerfen wie `useMe`, sonst stünde trotz Sitzung die Anmeldung da.
  if (me.status === 400 && club) { setClub(null); me = await fetch("/api/me"); }
  return me.ok ? nextPath() ?? homePath(await me.json()) : null;
}

export default function Login() {
  const t = useTranslations("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [secondStep, setSecondStep] = useState(false);
  /** Nach „Konto löschen“ (#67): Bestätigung statt eines Fehlers der alten Sitzung. */
  const [deleted, setDeleted] = useState(false);
  // Leere Installation: statt der Anmeldung die Ersteinrichtung. Schlägt die Abfrage fehl, bleibt die Anmeldung stehen.
  useEffect(() => {
    api<{ needed: boolean }>("/first-run").then((r) => { if (r.needed) window.location.replace("/einrichtung"); }, () => {});
  }, []);
  // Schon angemeldet (installierte App startet hier, Lesezeichen): weiter statt noch einmal nach dem Passwort zu fragen.
  useEffect(() => { signedInTarget().then((to) => { if (to) window.location.replace(to); }, () => {}); }, []);
  const [passwordSet, setPasswordSet] = useState(false);
  useEffect(() => { if (sessionStorage.getItem(PASSWORD_SET)) { setPasswordSet(true); sessionStorage.removeItem(PASSWORD_SET); } }, []);
  useEffect(() => { setDeleted(new URLSearchParams(window.location.search).get("konto") === "geloescht"); }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError("");
    const res = await fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: f.get("email"), password: f.get("password") }),
    }).catch(() => null);
    if (res?.ok) {
      // #324: Passwort stimmt, es fehlt der Code. Eine Sitzung gibt es erst danach.
      if ((await res.json().catch(() => null))?.twoFactorRedirect) { setBusy(false); setSecondStep(true); return; }
      return finish();
    }
    setBusy(false);
    if (!res) setError(offlineText());
    else setError(res.status === 401 || res.status === 400 ? t("falsch") : errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after")));
  }

  /** Zweiter Schritt: Code aus der App oder ein Wiederherstellungscode. */
  async function submitCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { code, fromApp } = secondFactorCode(String(f.get("code") ?? ""));
    setBusy(true); setError("");
    const res = await fetch(`/api/auth/two-factor/${fromApp ? "verify-totp" : "verify-backup-code"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, trustDevice: f.get("trust") === "on" }),
    }).catch(() => null);
    if (res?.ok) return finish();
    setBusy(false);
    if (!res) { setError(offlineText()); return; }
    const reason = (await res.json().catch(() => null))?.code;
    if (reason === "INVALID_CODE" || reason === "INVALID_BACKUP_CODE") { setError(t(fromApp ? "codeFalsch" : "wiederherstellungscodeFalsch")); return; }
    if (reason === "ACCOUNT_TEMPORARILY_LOCKED") { setError(t("gesperrt")); return; }
    if (res.status === 429 || res.status >= 500) { setError(errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after"))); return; }
    // Zu viele Versuche oder zehn Minuten vorbei: Der zweite Schritt gilt nicht mehr, neu mit dem Passwort anfangen.
    setSecondStep(false); setError(t("neuAnmelden"));
  }

  async function finish() {
    // Hier gewählte Sprache ins Konto übernehmen; sonst gilt die Sprache des Kontos (die Web-App gleicht danach an).
    const chosen = sessionStorage.getItem(CHOSEN_BEFORE_LOGIN);
    sessionStorage.removeItem(CHOSEN_BEFORE_LOGIN);
    if (isLocale(chosen)) {
      await fetch("/api/me/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ locale: chosen }) }).catch(() => null);
    }
    const next = nextPath();
    if (next) { window.location.href = next; return; }
    // Trainerstab und Verein landen auf „Heute“, Eltern und Spieler auf „Termine“ (Usability-Review 21.12., U1).
    const me = await api<Me>("/me").catch(() => null);
    window.location.href = homePath(me);
  }

  if (secondStep) return (
    <Plain title={t("zweiterSchritt")} intro={t("zweiterSchrittIntro")}>
      <form method="post" onSubmit={submitCode}>
        <Field key="code" label={t("code")} hint={t("codeHinweis")} name="code" autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={20} autoFocus required />
        <label className={s.trust}><input type="checkbox" name="trust" />{t("vertrauen")}</label>
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" type="submit" isDisabled={busy}>{busy ? t("laeuft") : t("titel")}</Button>
      </form>
      <p className={s.links}><button type="button" className={s.linkButton} onClick={() => { setSecondStep(false); setError(""); }}>{t("andersAnmelden")}</button></p>
      <p className={s.intro}>{t("keinZugriff")}</p>
    </Plain>
  );

  return (
    <Plain title={t("titel")} intro={t("intro")}>
      {deleted && <Notice tone="success">{t("geloescht")}</Notice>}
      {passwordSet && <Notice tone="success">{t("passwortGesetzt")}</Notice>}
      <form method="post" onSubmit={submit}>
        <Field label={t("email")} name="email" type="email" autoComplete="username" required />
        <Field label={t("passwort")} name="password" type="password" autoComplete="current-password" required />
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" type="submit" isDisabled={busy}>{busy ? t("laeuft") : t("titel")}</Button>
      </form>
      <p className={s.links}><a href="/forgot">{t("vergessen")}</a></p>
      <div className={s.language}><LanguageSwitch /></div>
    </Plain>
  );
}
