"use client";
import { Button, Field, Notice, Plain } from "../../lib/ui";
import { offlineText } from "../../lib/api";
import { PASSWORD_SET } from "../../lib/nextPath";
import { removeOnLogout } from "../../lib/push";
import { useTranslations } from "next-intl";
import s from "../../lib/shell/plain.module.css";
import { useEffect, useState } from "react";

export default function Reset() {
  const t = useTranslations("reset");
  const [msg, setMsg] = useState("");
  const [dead, setDead] = useState(false);
  const [ready, setReady] = useState(false);

  // Better Auth leitet bei benutztem oder abgelaufenem Link mit ?error=INVALID_TOKEN hierher zurück.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "INVALID_TOKEN") {
      setDead(true);
      setMsg(t("linkTot"));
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
    if (!res) { setMsg(offlineText()); return; }
    if (res.ok) {
      // Ist hier noch jemand anderes angemeldet, ginge „/“ in dessen Konto statt zur Anmeldung.
      // Vorher das Push-Abo dieser Person entfernen, sonst kämen ihre Meldungen weiter auf dieses Gerät. Nur mit gültiger Sitzung:
      // Die eigenen Sitzungen hat das neue Passwort schon beendet, `api()` würde dann mitten hinein zur Anmeldung umleiten.
      const session = await fetch("/api/auth/get-session").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (session) await removeOnLogout();
      await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
      sessionStorage.setItem(PASSWORD_SET, "1"); // Die Anmeldung bestätigt dann, dass das neue Passwort gilt.
      window.location.href = "/";
    } else {
      const body = await res.json().catch(() => ({}));
      const code = String(body?.code ?? "");
      if (code.includes("PASSWORD_TOO_SHORT")) setMsg(t("zuKurz"));
      else if (code.includes("PASSWORD_TOO_LONG")) setMsg(t("zuLang"));
      else if (code.includes("INVALID_TOKEN")) setMsg(t("linkAbgelaufen"));
      else if (res.status === 429) setMsg(t("zuViele"));
      else setMsg(t("fehlgeschlagen"));
    }
  }

  return (
    <Plain title={t("titel")}>
      {!ready ? null : dead ? <><Notice tone="error">{msg}</Notice><p className={s.links}><a href="/forgot">{t("neuerLink")}</a></p></> : (
        <form method="post" onSubmit={submit}>
          <Field label={t("titel")} name="password" type="password" minLength={10} autoComplete="new-password" required hint={t("hinweis")} />
          {msg && <Notice tone="error">{msg}</Notice>}
          <Button variant="primary" type="submit">{t("speichern")}</Button>
        </form>
      )}
    </Plain>
  );
}
