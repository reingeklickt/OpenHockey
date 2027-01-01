"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { api, ApiError, errorText, offlineText, setClub } from "../../../lib/api";
import { officeError, postAuth, takeOffice, type OfficeError } from "../../../lib/office";
import { finishSignIn, SecondStep } from "../../../lib/SecondStep";
import { Loading, Notice, Plain } from "../../../lib/ui";
import s from "../../../lib/shell/plain.module.css";

type Result = { linked: string } | { calendar: string } | { text: string } | { key: OfficeError | "ungueltig" } | { cancelled: true };

/**
 * M26: Rückkehr von der Anmeldung beim Anbieter, für alles drei: anmelden (ohne Sitzung), das eigene Konto verknüpfen und den Vereinskalender verbinden. Was es war, steht vorn
 * im `state`; das entscheidet nur, wohin diese Seite fragt, der Server prüft es selbst. Code und `state` verschwinden danach aus der Adresse.
 */
export default function Vereinskonto() {
  const t = useTranslations("vereinskonto");
  const tl = useTranslations("login");
  const started = useRef(false);
  const [result, setResult] = useState<Result | null>(null);
  const [back, setBack] = useState<"login" | "link" | "calendar">("login");
  const [second, setSecond] = useState<{ next: string | null } | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true; // der Code gilt nur einmal
    const q = new URLSearchParams(window.location.search);
    const clean = () => window.history.replaceState(null, "", window.location.pathname);
    const code = q.get("code"), state = q.get("state"), iss = q.get("iss") ?? undefined;
    const purpose = state?.startsWith("link.") ? "link" : state?.startsWith("calendar.") ? "calendar" : "login";
    setBack(purpose);
    if (purpose === "login") clean();
    if (q.get("error")) { clean(); setResult(q.get("error") === "access_denied" ? { cancelled: true } : { key: "OFFICE_REFUSED" }); return; }
    // Nach dem Neuladen oder „Zurück“ ist die Meldung verbraucht: weiter zur Startseite, ohne Sitzung zur Anmeldung.
    if (!code && !state) { window.location.replace("/"); return; }
    if (!code || !state) { setResult({ key: "ungueltig" }); return; }
    if (purpose !== "login") {
      // Ist die Sitzung inzwischen zu Ende, leitet api() zur Anmeldung und danach hierher zurück; dafür muss die Adresse noch stehen.
      const post = <T,>(path: string) => api<T>(path, { method: "POST", body: { code, state, iss } });
      const done: Promise<Result> = purpose === "link"
        ? post<{ name: string; label: string }>("/me/office/complete").then((r) => ({ linked: r.label || r.name }))
        : post<{ name: string; account: string }>("/club/office/calendar/complete").then((r) => ({ calendar: r.account || r.name }));
      done.then((r) => { clean(); setResult(r); }, (e: Error) => { if (e instanceof ApiError && e.status === 401) return; clean(); setResult({ text: e.message }); });
      return;
    }
    void (async () => {
      const pending = takeOffice();
      const res = await postAuth("/sign-in/office", { code, state, iss });
      const body = await res?.json().catch(() => null);
      if (res?.ok) {
        // Die Anmeldung gilt nur für diesen Verein; ein früher gewählter passte nicht mehr.
        setClub(pending?.clubId ?? null);
        const next = pending?.next ?? null;
        if (body?.twoFactorRedirect) setSecond({ next }); else await finishSignIn(next);
        return;
      }
      const known = officeError(body?.code);
      setResult(!res ? { text: offlineText() } : known ? { key: known } : { text: errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after")) });
    })();
  }, []);

  if (second) return <SecondStep next={second.next} onExpired={() => { setSecond(null); setResult({ text: tl("neuAnmelden") }); }} onBack={() => window.location.replace("/")} />;
  return (
    <Plain title={t("titel")}>
      {!result ? <><p className={s.intro} role="status">{t("laeuft")}</p><Loading /></> : (
        <>
          <Notice tone={"linked" in result || "calendar" in result ? "success" : "error"}>
            {"linked" in result ? t("verknuepft", { label: result.linked }) : "calendar" in result ? t("kalender.fertig", { konto: result.calendar }) : "cancelled" in result ? t("abgebrochen") : "key" in result ? t(`fehler.${result.key}`) : result.text}
          </Notice>
          <p className={s.links}>{back === "link" ? <Link href="/konto/sicherheit">{t("zuMeinKonto")}</Link> : back === "calendar" ? <Link href="/verwaltung/module/office_calendar">{t("kalender.zurueck")}</Link> : <Link href="/">{t("zurAnmeldung")}</Link>}</p>
        </>
      )}
    </Plain>
  );
}
