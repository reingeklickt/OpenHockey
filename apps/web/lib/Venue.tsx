"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api, ApiError, fmt } from "./api";
import { Notice } from "./ui";
import { useSectionLoad } from "./section-load";
import { appLocale, tx } from "./locale";
import { TYPE_L } from "./labels";

export interface Venue { id: string; name: string; kind: "ice" | "hall" | "other"; address: string | null; archived: boolean; /** M22: nur für die Pflege. */ partnerId?: string | null }
export interface VenueList { canManage: boolean; seesOccupancy: boolean; venues: Venue[] }
export interface VenueConflict { teamName: string; type: string; startsAt: string; endsAt: string }

/** Hallen des Vereins (ohne archivierte, außer `archived` für die Pflege). */
export function useVenues(archived = false) {
  const [list, setList] = useState<VenueList | null>(null);
  const [n, setN] = useState(0);
  const loading = useSectionLoad();
  useEffect(() => { api<VenueList>(`/venues${archived ? "?archived=1" : ""}`).then(setList).catch((e) => { setList({ canManage: false, seesOccupancy: false, venues: [] }); loading.fail(e); }); }, [archived, n]);
  return { list, loading, reload: () => setN((x) => x + 1) };
}

export interface VenueWarning { conflicts: VenueConflict[]; total: number; outsideSlots: number }
export interface IceSlot { id: string; venueId: string; venueName: string; teamId: string; teamName: string; weekday: number; startsAt: string; endsAt: string; validFrom: string; validTo: string | null; note: string | null }

/** 409 VENUE_WARNING aus der API (Überschneidung und/oder außerhalb der Eiszeiten), sonst null. */
export function venueConflictOf(err: unknown): VenueWarning | null {
  if (err instanceof ApiError && err.status === 409 && err.body?.code === "VENUE_WARNING") {
    return { conflicts: err.body.conflicts ?? [], total: err.body.total ?? 0, outsideSlots: err.body.outsideSlots ?? 0 };
  }
  return null;
}

/** Warnung bei Überschneidung oder außerhalb der Eiszeiten des Teams. Anlegen bleibt möglich („Trotzdem …“). */
export function ConflictWarning({ data, tz, action }: { data: VenueWarning; tz: string; action: string }) {
  const t = useTranslations("halle");
  const more = data.total - data.conflicts.length;
  const time = (iso: string) => new Intl.DateTimeFormat(appLocale(), { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  // Notice ist ein <p>: darum Zeilen mit <br /> statt Absätzen und Listen (sonst ungültiges HTML).
  const lines = [
    ...(data.outsideSlots > 0 ? [t("ausserhalbDerEiszeitenDie", { v1: data.outsideSlots === 1 ? t("derTerminLiegt") : t("termineLiegen", { outsideSlots: data.outsideSlots }) })] : []),
    ...(data.total > 0 ? [t("dieHalleIstZu")] : []),
    ...data.conflicts.map((c) => t("bis", { teamName: c.teamName, v2: TYPE_L[c.type] ?? c.type, v3: fmt(c.startsAt, tz), v4: time(c.endsAt) })),
    ...(more > 0 ? [t("undWeitere", { more })] : []),
    t("passtDasZumBeispiel", { action }),
  ];
  return <Notice tone="warning">{lines.map((l, i) => <span key={i}>{i > 0 && <br />}{l}</span>)}</Notice>;
}

/** „Di 17:00–18:30“ */
export const slotLabel = (x: Pick<IceSlot, "weekday" | "startsAt" | "endsAt">) => `${tx()("kalender.wochentageKurz").split(",")[x.weekday - 1]} ${x.startsAt}–${x.endsAt}`;
