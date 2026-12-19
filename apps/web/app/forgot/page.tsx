"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Notice, Plain } from "../../lib/ui";
import { offlineText } from "../../lib/api";
import s from "../../lib/shell/plain.module.css";

export default function Forgot() {
  const t = useTranslations("vergessen");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const email = new FormData(e.currentTarget).get("email");
    const res = await fetch("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, redirectTo: `${window.location.origin}/reset` }),
    }).catch(() => null);
    if (!res) { setError(offlineText()); return; }
    if (res.status === 429) { setError(t("zuViele")); return; }
    setSent(true); // sonst immer dieselbe Antwort, egal ob die Adresse existiert
  }

  return (
    <Plain title={t("titel")} intro={sent ? undefined : t("intro")}>
      {sent ? (
        <Notice tone="success">{t("gesendet")}</Notice>
      ) : (
        <form onSubmit={submit}>
          <Field label={t("email")} name="email" type="email" autoComplete="username" required />
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="primary" type="submit">{t("senden")}</Button>
        </form>
      )}
      <p className={s.links}><a href="/">{t("zurAnmeldung")}</a></p>
    </Plain>
  );
}
