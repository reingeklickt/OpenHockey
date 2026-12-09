"use client";
import { btnOn, field } from "../../lib/ui";
import { useState } from "react";

export default function Reset() {
  const [msg, setMsg] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = new URLSearchParams(window.location.search).get("token");
    const newPassword = new FormData(e.currentTarget).get("password");
    const res = await fetch("/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, newPassword }),
    });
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
    <main>
      <h1>Neues Passwort</h1>
      <form onSubmit={submit} style={{ display: "grid", gap: 8 }}>
        <input style={field} name="password" type="password" minLength={10} placeholder="Neues Passwort" required />
        <button style={btnOn} type="submit">Speichern</button>
        {msg && <p role="alert">{msg}</p>}
      </form>
    </main>
  );
}
