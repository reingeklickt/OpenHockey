"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "../../lib/api";
import { Check } from "lucide-react";
import { Actions, Button, Loading, Notice, Plain } from "../../lib/ui";
import s from "../../lib/shell/plain.module.css";
import { ROLE_L } from "../../lib/labels";

interface Preview { club: string; clubRole: string | null; staff: { role: string; team: string }[]; children: string[]; player: string | null; membership?: string | null; groups?: { group: string; function: string | null }[]; licenses?: string[] }

/** Hier bestätigt eine angemeldete Person, dass ein Verein ihr Konto ergänzen darf. */
export default function Invite() {
  const t = useTranslations("einladung");
  const [token, setToken] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const tok = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(tok);
    api<Preview>("/invitations/preview", { method: "POST", body: { token: tok } }).then(setPv).catch((e) => e.status !== 401 && setMsg({ ok: false, text: t("ungueltig") }));
  }, []);

  async function answer(action: "accept" | "decline") {
    try {
      const r = await api<{ membershipSkipped?: boolean }>(`/invitations/${action}`, { method: "POST", body: { token } });
      setDone(true);
      setMsg({ ok: true, text: action === "decline" ? t("abgelehnt") : r.membershipSkipped ? t("bestaetigtOhneMitgliedschaft") : t("bestaetigt") });
    }
    catch (e: any) { setMsg({ ok: false, text: e?.status === 400 || e?.status === 409 ? e.message : t("fehler") }); }
  }

  return (
    <Plain title={t("titel")}>
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      {!pv && !msg && <Loading lines={3} />}
      {pv && !done && (
        <>
          <p>{t.rich("frage", { club: pv.club, b: (c) => <strong>{c}</strong> })}</p>
          <ul className={s.grants}>
            {pv.clubRole && <li><Check size={18} aria-hidden />{(ROLE_L as Record<string, string>)[pv.clubRole]}</li>}
            {pv.staff.map((st, i) => <li key={i}><Check size={18} aria-hidden />{t("rolleImTeam", { role: (ROLE_L as Record<string, string>)[st.role] ?? st.role, team: st.team })}</li>)}
            {pv.children.length > 0 && <li><Check size={18} aria-hidden />{t("elternteil", { children: pv.children.join(", ") })}</li>}
            {pv.groups?.map((g, i) => <li key={`g${i}`}><Check size={18} aria-hidden />{g.function ? t("funktionIn", { function: g.function, group: g.group }) : t("mitgliedIn", { group: g.group })}</li>)}
            {pv.licenses?.map((name, i) => <li key={`l${i}`}><Check size={18} aria-hidden />{t("lizenz", { name })}</li>)}
            {pv.membership && <li><Check size={18} aria-hidden />{t("mitgliedschaft", { name: pv.membership })}</li>}
            {pv.player && <li><Check size={18} aria-hidden />{t("spielerkonto", { player: pv.player })}</li>}
          </ul>
          <Actions>
            <Button variant="primary" onPress={() => answer("accept")}>{t("bestaetigen")}</Button>
            <Button onPress={() => answer("decline")}>{t("ablehnen")}</Button>
          </Actions>
        </>
      )}
      {(done || (msg && !msg.ok)) && <p className={s.links}><a href="/me">{t("weiter")}</a></p>}
    </Plain>
  );
}
