"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api, useMe } from "../../../lib/api";
import { Loading, Notice, Shell, Surface } from "../../../lib/ui";
import s from "../../../lib/settings.module.css";

type Result = { ok: true; name: string; values: number } | { ok: false; text?: string; key?: "abgebrochen" | "abgelehnt" | "ungueltig" };

/** #171: Rückkehr von der Anmeldung beim Fitness-Anbieter. Code und `state` verschwinden aus der Adresszeile,
 * sobald die Person angemeldet ist. Vorher bleiben sie stehen: Die Umleitung zur Anmeldung und ein Neuladen nehmen nur die Adresse mit. */
export default function Verbinden() {
  const t = useTranslations("fitness.cloud");
  const me = useMe();
  const started = useRef(false);
  const [result, setResult] = useState<Result | null>(null);
  const signedIn = !!me;
  useEffect(() => {
    if (!signedIn || started.current) return;
    started.current = true; // der Code gilt nur einmal
    const q = new URLSearchParams(window.location.search);
    const code = q.get("code"), state = q.get("state");
    window.history.replaceState(null, "", window.location.pathname);
    const error = q.get("error");
    if (error) { setResult({ ok: false, key: error === "access_denied" ? "abgebrochen" : "abgelehnt" }); return; }
    if (!code || !state) { setResult({ ok: false, key: "ungueltig" }); return; }
    api<{ name: string; values: number }>("/fitness/connect/complete", { method: "POST", body: { code, state } })
      .then((r) => setResult({ ok: true, ...r })).catch((e) => setResult({ ok: false, text: e.message }));
  }, [signedIn]);
  return (
    <Shell title={t("rueckkehrTitel")}>
      <Surface>
        {!result ? <><p className={s.text}>{t("laeuft")}</p><Loading /></> : <Notice tone={result.ok ? "success" : "error"}>{result.ok ? t("verbunden", { anbieter: result.name, n: result.values }) : result.key ? t(result.key) : result.text}</Notice>}
        {result && <Link className={s.linkButton} href="/konto/wellness">{t("zurueck")}</Link>}
      </Surface>
    </Shell>
  );
}
