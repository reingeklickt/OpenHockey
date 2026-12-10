"use client";
import { useState } from "react";
import { btnOn, field, textLink } from "../lib/ui";
import { errorText } from "../lib/api";

export default function Login() {
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const res = await fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: f.get("email"), password: f.get("password") }),
    });
    if (res.ok) {
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && /^\/(?![/\\])/.test(next) ? next : "/me"; // nur Pfade auf dieser Seite
    }
    else setError(res.status === 401 || res.status === 400 ? "E-Mail oder Passwort falsch" : errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after")));
  }

  return (
    <main>
      <h1>OpenHockey</h1>
      <form onSubmit={submit} style={{ display: "grid", gap: 8 }}>
        <input style={field} name="email" type="email" placeholder="E-Mail" autoComplete="username" required />
        <input style={field} name="password" type="password" placeholder="Passwort" autoComplete="current-password" required />
        <button style={btnOn} type="submit">Anmelden</button>
        {error && <p role="alert">{error}</p>}
        <a href="/forgot" style={textLink}>Passwort vergessen?</a>
      </form>
    </main>
  );
}
