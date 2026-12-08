"use client";
import { useEffect, useState } from "react";

type Me = { user: { name: string; email: string }; clubRoles: string[]; children: string[]; activeClubId: string | null };

export default function MePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch("/api/me").then(async (r) => (r.ok ? setMe(await r.json()) : setFailed(true)));
  }, []);

  if (failed) return <p>Nicht angemeldet. <a href="/">Zur Anmeldung</a></p>;
  if (!me) return <p>Lade ...</p>;
  return (
    <main>
      <h1>Hallo {me.user.name}</h1>
      <p>Rollen im Verein: {me.clubRoles.join(", ") || "keine"}</p>
      <p>Verknüpfte Kinder: {me.children.length}</p>
      <button onClick={async () => { await fetch("/api/auth/logout", { method: "POST" }); window.location.href = "/"; }}>
        Abmelden
      </button>
    </main>
  );
}
