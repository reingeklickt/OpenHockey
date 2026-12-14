"use client";
import { useState } from "react";
import { Button, Field, Notice, Plain } from "../../lib/ui";
import s from "../../lib/shell/plain.module.css";

export default function Forgot() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const email = new FormData(e.currentTarget).get("email");
    const res = await fetch("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, redirectTo: `${window.location.origin}/reset` }),
    }).catch(() => null);
    if (!res) { setError("Keine Verbindung. Bitte prüfe das Internet und versuche es erneut."); return; }
    if (res.status === 429) { setError("Zu viele Versuche. Bitte warte kurz und versuche es erneut."); return; }
    setSent(true); // sonst immer dieselbe Antwort, egal ob die Adresse existiert
  }

  return (
    <Plain title="Passwort vergessen" intro={sent ? undefined : "Wir schicken dir einen Link, mit dem du ein neues Passwort setzt."}>
      {sent ? (
        <Notice tone="success">Wenn die Adresse bekannt ist, haben wir eine E-Mail mit einem Link geschickt. Schau auch im Spam-Ordner nach.</Notice>
      ) : (
        <form onSubmit={submit}>
          <Field label="E-Mail" name="email" type="email" autoComplete="username" required />
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="primary" type="submit">Link senden</Button>
        </form>
      )}
      <p className={s.links}><a href="/">Zur Anmeldung</a></p>
    </Plain>
  );
}
