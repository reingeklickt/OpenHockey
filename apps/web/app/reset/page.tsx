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
    else setMsg("Der Link ist abgelaufen oder das Passwort zu kurz (mind. 10 Zeichen).");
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
