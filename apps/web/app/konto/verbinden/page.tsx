"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api, useMe } from "../../../lib/api";
import { Loading, Notice, Shell, Surface } from "../../../lib/ui";
import s from "../../../lib/settings.module.css";

type Result = { ok: true; name: string; values: number } | { ok: false; text?: string; key?: "abgebrochen" | "abgelehnt" | "ungueltig" };

/** #171: Rückkehr von der Anmeldung beim Fitness-Anbieter. Code und `state` verschwinden sofort aus der Adresszeile. */
export default function Verbinden() {
  const t = useTranslations("fitness.cloud");
  const me = useMe();
  const [query, setQuery] = useState<{ code: string | null; state: string | null; error: string | null } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setQuery((old) => old ?? { code: q.get("code"), state: q.get("state"), error: q.get("error") });
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const signedIn = !!me;
  useEffect(() => {
    if (!query || !signedIn) return;
    if (query.error) { setResult({ ok: false, key: query.error === "access_denied" ? "abgebrochen" : "abgelehnt" }); return; }
    if (!query.code || !query.state) { setResult({ ok: false, key: "ungueltig" }); return; }
    api<{ name: string; values: number }>("/fitness/connect/complete", { method: "POST", body: { code: query.code, state: query.state } })
      .then((r) => setResult({ ok: true, ...r })).catch((e) => setResult({ ok: false, text: e.message }));
  }, [query, signedIn]);
  return (
    <Shell title={t("rueckkehrTitel")}>
      <Surface>
        {!result ? <><p className={s.text}>{t("laeuft")}</p><Loading /></> : <Notice tone={result.ok ? "success" : "error"}>{result.ok ? t("verbunden", { anbieter: result.name, n: result.values }) : result.key ? t(result.key) : result.text}</Notice>}
        {result && <Link className={s.linkButton} href="/konto/wellness">{t("zurueck")}</Link>}
      </Surface>
    </Shell>
  );
}
