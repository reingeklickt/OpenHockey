"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { OFFICE_NAMES, type OfficeProviderId } from "@openhockey/shared";
import { api, errorText, getClub, offlineText } from "./api";
import { safeNext } from "./nextPath";
import { officeError, postAuth, rememberOffice } from "./office";
import { Button } from "./ui";
import s from "./shell/plain.module.css";

interface Offer { clubId: string | null; providers: OfficeProviderId[] }

/**
 * M26: Knöpfe für das Vereinskonto auf der Anmeldeseite. Welcher Verein gemeint ist, sagt `?verein=` (Link des Vereins), sonst der zuletzt
 * benutzte, sonst der einzige auf diesem Server. Ohne Angebot steht hier nichts.
 */
export function OfficeSignIn({ onError }: { onError: (text: string) => void }) {
  const t = useTranslations("vereinskonto");
  const [offer, setOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const club = new URLSearchParams(window.location.search).get("verein") ?? getClub();
    api<Offer>(`/office/providers${club ? `?club=${encodeURIComponent(club)}` : ""}`).then(setOffer, () => {});
  }, []);
  if (!offer?.clubId) return null;
  const { clubId, providers } = offer;

  async function start(provider: OfficeProviderId) {
    setBusy(true); onError("");
    const res = await postAuth("/sign-in/office/start", { clubId, provider });
    const body = await res?.json().catch(() => null);
    if (res?.ok && typeof body?.url === "string") {
      rememberOffice({ clubId: clubId!, next: safeNext(new URLSearchParams(window.location.search).get("next"), window.location.origin) });
      window.location.href = body.url;
      return;
    }
    setBusy(false);
    const known = officeError(body?.code);
    onError(!res ? offlineText() : known ? t(`fehler.${known}`) : errorText(res.status, undefined, res.headers.get("retry-after") ?? res.headers.get("x-retry-after")));
  }

  return (
    <div className={s.office}>
      <p className={s.or}>{t("oder")}</p>
      {providers.map((p) => <Button key={p} isDisabled={busy} onPress={() => start(p)}>{t("anmeldenMit", { anbieter: OFFICE_NAMES[p] })}</Button>)}
    </div>
  );
}
