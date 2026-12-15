"use client";
import { ROLE_DE as SHARED_ROLE_DE } from "@openhockey/shared";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Check } from "lucide-react";
import { Actions, Button, Loading, Notice, Plain } from "../../lib/ui";
import s from "../../lib/shell/plain.module.css";

interface Preview { club: string; clubRole: string | null; staff: { role: string; team: string }[]; children: string[]; player: string | null; groups?: { group: string; function: string | null }[] }
const ROLE_DE: Record<string, string> = SHARED_ROLE_DE;

/** Hier bestätigt eine angemeldete Person, dass ein Verein ihr Konto ergänzen darf. */
export default function Invite() {
  const [token, setToken] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(t);
    api<Preview>("/invitations/preview", { method: "POST", body: { token: t } }).then(setPv).catch((e) => e.status !== 401 && setMsg({ ok: false, text: "Die Einladung gilt für ein anderes Konto, ist abgelaufen oder wurde zurückgezogen." }));
  }, []);

  async function answer(action: "accept" | "decline") {
    try { await api(`/invitations/${action}`, { method: "POST", body: { token } }); setDone(true); setMsg({ ok: true, text: action === "accept" ? "Bestätigt. Der Verein ist jetzt in deinem Konto." : "Abgelehnt. Es wurde nichts verknüpft." }); }
    catch (e: any) { setMsg({ ok: false, text: e?.status === 400 || e?.status === 409 ? e.message : "Das hat nicht geklappt. Die Einladung ist vielleicht abgelaufen." }); }
  }

  return (
    <Plain title="Einladung">
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      {!pv && !msg && <Loading lines={3} />}
      {pv && !done && (
        <>
          <p><strong>{pv.club}</strong> möchte dein Konto um diese Zugänge ergänzen:</p>
          <ul className={s.grants}>
            {pv.clubRole && <li><Check size={18} aria-hidden />{ROLE_DE[pv.clubRole]}</li>}
            {pv.staff.map((st, i) => <li key={i}><Check size={18} aria-hidden />{ROLE_DE[st.role]} im Team {st.team}</li>)}
            {pv.children.length > 0 && <li><Check size={18} aria-hidden />Elternteil von {pv.children.join(", ")}</li>}
            {pv.groups?.map((g, i) => <li key={`g${i}`}><Check size={18} aria-hidden />{g.function ? `${g.function} in ${g.group}` : `Mitglied in ${g.group}`}</li>)}
            {pv.player && <li><Check size={18} aria-hidden />Dein eigenes Spielerkonto als {pv.player}</li>}
          </ul>
          <Actions>
            <Button variant="primary" onPress={() => answer("accept")}>Bestätigen</Button>
            <Button onPress={() => answer("decline")}>Ablehnen</Button>
          </Actions>
        </>
      )}
      {(done || (msg && !msg.ok)) && <p className={s.links}><a href="/me">Weiter zur Übersicht</a></p>}
    </Plain>
  );
}
