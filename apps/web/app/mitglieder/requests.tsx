"use client";
import { useTranslations } from "next-intl";
import type { MemberRequestKind, MemberRequestWanted } from "@openhockey/shared";
import { StatusPill } from "../../lib/ui";
import { dayText } from "../partner/parts";

type T = ReturnType<typeof useTranslations<"mitgliederAntraege">>;
/** Worum es in einem Antrag geht, in einer Zeile. */
export function requestText(t: T, r: { kind: MemberRequestKind; wanted: MemberRequestWanted; type: string | null; area: string | null }): string {
  const w = r.wanted;
  switch (r.kind) {
    case "name": return t("neuerName", { name: `${w.firstName} ${w.lastName}` });
    case "birth_date": return t("neuesGeburtsdatum", { date: dayText(w.birthDate!) });
    case "type": return t("neueArt", { type: r.type ?? t("geloescht") });
    case "area": return t(w.join ? "abteilungRein" : "abteilungRaus", { area: r.area ?? t("geloescht") });
    case "exit": return t("austrittZum", { date: dayText(w.on!) });
  }
}
export function RequestPill({ status }: { status: "open" | "accepted" | "declined" }) {
  const t = useTranslations("mitgliederAntraege");
  return <StatusPill tone={status === "open" ? "warning" : status === "accepted" ? "success" : "neutral"}>{t(`status.${status}`)}</StatusPill>;
}
