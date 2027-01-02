"use client";
import { useTranslations } from "next-intl";
import type { RatingPart, RatingState, TargetVerdict, TestAgeBasis } from "@openhockey/shared";
import { Segmented } from "../ui";
import { appLocale } from "../locale";
import s from "./tests.module.css";

export interface RatingBasis { age: number; ageBasis: TestAgeBasis; position: "skater" | "goalie"; areaName: string | null }
export interface Judgement { target: { value: number; minValue: number | null; label: string | null } | null; verdict: TargetVerdict | null; gapPct?: number | null; basis?: RatingBasis }
/** Bewertung eines Werts, wie die API sie liefert: am Testtag (`target`, `verdict`, `rating`) und getrennt mit dem heutigen Maßstab. */
export interface Rated extends Judgement {
  rating?: { state: RatingState; recordedAt: string | null; basis: RatingBasis | null; corrected: { at: string; parts: RatingPart[]; first: Judgement } | null } | null;
  today?: Judgement | null;
}
/** `then`: Bewertung am Testtag. `today`: derselbe Wert mit dem heutigen Maßstab. */
export type RatingMode = "then" | "today";

/** Die Bewertung der gewählten Art. Profil, Diagramm, Tabelle, Teamvergleich und Soll-Ist lesen alle hierüber (#321). */
export function judgementOf(r: Rated, mode: RatingMode): Required<Omit<Judgement, "basis">> & { basis: RatingBasis | null } {
  const j = mode === "today" ? r.today : r;
  return { target: j?.target ?? null, verdict: j?.verdict ?? null, gapPct: j?.gapPct ?? null, basis: (mode === "today" ? r.today?.basis : r.rating?.basis) ?? null };
}
/** Gibt es hier etwas zu bewerten? Ohne jeden Richtwert (damals und heute) bleibt die Seite ohne Umschalter. */
export const hasTargets = (rows: readonly Rated[]) => rows.some((r) => r.target || r.today?.target || r.rating?.corrected?.first.target);
export const isUnknown = (r: Rated, mode: RatingMode) => mode === "then" && r.rating?.state === "unknown";

/** Kurzer Hinweis für enge Tabellen, der lange Text steht im `title`. */
export function RatingMark({ r, mode }: { r: Rated; mode: RatingMode }) {
  const t = useTranslations("leistungstests.bewertung");
  const note = useRatingNote()(r, mode);
  if (!note || (r.rating!.state === "recorded" && !r.rating!.corrected)) return null;
  return <abbr title={note}>{r.rating!.state === "unknown" ? t("unbekanntKurz") : r.rating!.state === "provisional" ? t("vorlaeufigKurz") : t("berichtigtKurz")}</abbr>;
}

export const fmtMoment = (at: string) => new Date(at).toLocaleDateString(appLocale(), { day: "numeric", month: "short", year: "numeric" });

export function RatingSwitch({ value, onChange }: { value: RatingMode; onChange: (v: RatingMode) => void }) {
  const t = useTranslations("leistungstests.bewertung");
  return (
    <div className={s.mode}>
      <Segmented label={t("art")} value={value} onChange={onChange} options={[{ id: "then", label: t("damals") }, { id: "today", label: t("heute") }]} />
      <p className={s.legend}>{value === "then" ? t("damalsErklaerung") : t("heuteErklaerung")}</p>
    </div>
  );
}

/** Angaben, aus denen sich der Richtwert ergab: „Alter 12 nach Jahrgang, Feldspieler, Bereich Nachwuchs“. */
export function useBasisText() {
  const t = useTranslations("leistungstests.bewertung");
  return (b: RatingBasis) => [t(b.ageBasis === "class" ? "alterJahrgang" : "alterTesttag", { alter: b.age }), t(b.position), b.areaName ? t("bereich", { name: b.areaName }) : ""].filter(Boolean).join(", ");
}

/** Stand der gezeigten Bewertung in Worten: vorläufig, unbekannt, damals kein Richtwert, berichtigt. */
export function useRatingNote() {
  const t = useTranslations("leistungstests.bewertung");
  return (r: Rated, mode: RatingMode): string | null => {
    if (mode === "today" || !r.rating) return null;
    if (r.rating.state === "unknown") return t("unbekannt");
    if (r.rating.state === "provisional") return t("vorlaeufig");
    if (r.rating.corrected) return t("berichtigt", { datum: fmtMoment(r.rating.corrected.at) });
    return r.target ? null : t("damalsKeiner");
  };
}
