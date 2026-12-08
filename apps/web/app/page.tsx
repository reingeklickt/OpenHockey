"use client";
import { useState } from "react";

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
    else setError("E-Mail oder Passwort falsch");
  }

  return (
    <main>
      <h1>OpenHockey</h1>
      <form onSubmit={submit} style={{ display: "grid", gap: 8 }}>
        <input name="email" type="email" placeholder="E-Mail" required />
        <input name="password" type="password" placeholder="Passwort" required />
        <button type="submit">Anmelden</button>
        {error && <p role="alert">{error}</p>}
        <a href="/forgot">Passwort vergessen?</a>
      </form>
    </main>
  );
}
