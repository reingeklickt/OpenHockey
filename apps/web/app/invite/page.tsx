"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { btn, btnOn, card } from "../../lib/ui";

interface Preview { club: string; clubRole: string | null; staff: { role: string; team: string }[]; children: string[]; player: string | null }
const ROLE_DE: Record<string, string> = { admin: "Admin", squad_manager: "Kaderverantwortlich", head_coach: "Cheftrainer", assistant_coach: "Co-Trainer", team_manager: "Teamverantwortlich" };

/** Hier bestätigt eine angemeldete Person, dass ein Verein ihr Konto ergänzen darf. */
export default function Invite() {
  const [token, setToken] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(t);
    api<Preview>("/invitations/preview", { method: "POST", body: { token: t } }).then(setPv).catch((e) => e.status !== 401 && setMsg("Die Einladung gilt für ein anderes Konto, ist abgelaufen oder wurde zurückgezogen."));
  }, []);

  async function answer(action: "accept" | "decline") {
    try { await api(`/invitations/${action}`, { method: "POST", body: { token } }); setDone(true); setMsg(action === "accept" ? "Bestätigt. Der Verein ist jetzt in deinem Konto." : "Abgelehnt. Es wurde nichts verknüpft."); }
    catch (e: any) { setMsg(e?.status === 400 || e?.status === 409 ? e.message : "Das hat nicht geklappt. Die Einladung ist vielleicht abgelaufen."); }
  }

  return (
    <main>
      <h1>Einladung</h1>
      {msg && <p role="status">{msg}</p>}
      {pv && !done && (
        <div style={card}>
          <p><strong>{pv.club}</strong> möchte dein Konto um diese Zugänge ergänzen:</p>
          <ul>
            {pv.clubRole && <li>{ROLE_DE[pv.clubRole]}</li>}
            {pv.staff.map((s, i) => <li key={i}>{ROLE_DE[s.role]} im Team {s.team}</li>)}
            {pv.children.length > 0 && <li>Elternteil von {pv.children.join(", ")}</li>}
            {pv.player && <li>Dein eigenes Spielerkonto als {pv.player}</li>}
          </ul>
          <button style={btnOn} onClick={() => answer("accept")}>Bestätigen</button>{" "}
          <button style={btn} onClick={() => answer("decline")}>Ablehnen</button>
        </div>
      )}
      {done && <p><a href="/me">Weiter zur Übersicht</a></p>}
    </main>
  );
}
