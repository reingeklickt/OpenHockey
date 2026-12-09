"use client";
import { btnOn, field } from "../../lib/ui";
import { useState } from "react";

export default function Forgot() {
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get("email");
    await fetch("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, redirectTo: `${window.location.origin}/reset` }),
    });
    setSent(true); // immer dieselbe Antwort, egal ob die Adresse existiert
  }

  return (
    <main>
      <h1>Passwort vergessen</h1>
      {sent ? (
        <p>Wenn die Adresse bekannt ist, haben wir eine E-Mail mit einem Link geschickt.</p>
      ) : (
        <form onSubmit={submit} style={{ display: "grid", gap: 8 }}>
          <input style={field} name="email" type="email" placeholder="E-Mail" required />
          <button style={btnOn} type="submit">Link senden</button>
        </form>
      )}
    </main>
  );
}
