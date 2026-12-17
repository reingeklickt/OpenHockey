"use client";
import { Button, Field, Notice, Plain } from "../../lib/ui";
import { OFFLINE_TEXT } from "../../lib/api";
import s from "../../lib/shell/plain.module.css";
import { useEffect, useState } from "react";

export default function Reset() {
  const [msg, setMsg] = useState("");
  const [dead, setDead] = useState(false);
  const [ready, setReady] = useState(false);

  // Better Auth leitet bei benutztem oder abgelaufenem Link mit ?error=INVALID_TOKEN hierher zurück.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "INVALID_TOKEN") {
      setDead(true);
      setMsg("Der Link ist abgelaufen, ungültig oder wurde schon benutzt. Fordere über „Passwort vergessen“ einen neuen an.");
    }
    setReady(true);
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = new URLSearchParams(window.location.search).get("token");
    const newPassword = new FormData(e.currentTarget).get("password");
    const res = await fetch("/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, newPassword }),
    }).catch(() => null);
    if (!res) { setMsg(OFFLINE_TEXT); return; }
    if (res.ok) window.location.href = "/";
    else {
      const body = await res.json().catch(() => ({}));
      const code = String(body?.code ?? "");
      if (code.includes("PASSWORD_TOO_SHORT")) setMsg("Das Passwort ist zu kurz (mindestens 10 Zeichen).");
      else if (code.includes("PASSWORD_TOO_LONG")) setMsg("Das Passwort ist zu lang.");
      else if (code.includes("INVALID_TOKEN")) setMsg("Der Link ist abgelaufen oder ungültig. Fordere über „Passwort vergessen“ einen neuen an.");
      else if (res.status === 429) setMsg("Zu viele Versuche. Bitte warte kurz und versuche es erneut.");
      else setMsg("Das Passwort konnte nicht gesetzt werden. Bitte versuche es erneut.");
    }
  }

  return (
    <Plain title="Neues Passwort">
      {!ready ? null : dead ? <><Notice tone="error">{msg}</Notice><p className={s.links}><a href="/forgot">Neuen Link anfordern</a></p></> : (
        <form method="post" onSubmit={submit}>
          <Field label="Neues Passwort" name="password" type="password" minLength={10} autoComplete="new-password" required hint="Mindestens 10 Zeichen." />
          {msg && <Notice tone="error">{msg}</Notice>}
          <Button variant="primary" type="submit">Speichern</Button>
        </form>
      )}
    </Plain>
  );
}
