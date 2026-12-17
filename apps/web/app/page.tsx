"use client";
import { useEffect, useState } from "react";
import { Button, Field, Notice, Plain } from "../lib/ui";
import { errorText } from "../lib/api";
import s from "../lib/shell/plain.module.css";

export default function Login() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Nach „Konto löschen“ (#67): Bestätigung statt eines Fehlers der alten Sitzung. */
  const [deleted, setDeleted] = useState(false);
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
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && /^\/(?![/\\])/.test(next) ? next : "/me"; // nur Pfade auf dieser Seite
      return;
    }
    setBusy(false);
    if (!res) setError("Keine Verbindung. Bitte prüfe das Internet und versuche es erneut.");
    else setError(res.status === 401 || res.status === 400 ? "E-Mail oder Passwort falsch" : errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after")));
  }

  return (
    <Plain title="Anmelden" intro="Termine, Zusagen und Dienste deines Vereins.">
      {deleted && <Notice tone="success">Dein Konto ist gelöscht. Danke, dass du OpenHockey genutzt hast.</Notice>}
      <form method="post" onSubmit={submit}>
        <Field label="E-Mail" name="email" type="email" autoComplete="username" required />
        <Field label="Passwort" name="password" type="password" autoComplete="current-password" required />
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" type="submit" isDisabled={busy}>{busy ? "Anmelden …" : "Anmelden"}</Button>
      </form>
      <p className={s.links}><a href="/forgot">Passwort vergessen?</a></p>
    </Plain>
  );
}
