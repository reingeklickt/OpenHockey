"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AGREEMENT_KINDS, PARTNER_KINDS } from "@openhockey/shared";
import { api, type Me } from "../../lib/api";
import { appLocale } from "../../lib/locale";
import { Field, SelectField, TextArea } from "../../lib/ui";
import v from "../verwaltung.module.css";

/** Kalendertag (JJJJ-MM-TT) ohne Zeitzonenverschiebung. */
export const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });

/** Ablageort als Link, wenn er nur aus einer Webadresse besteht („Ordner Vorstand“ bleibt Text, andere Protokolle auch). */
export const isWebLink = (place: string) => /^https?:\/\/\S+$/i.test(place) && URL.canParse(place);

/** Leeres Feld wird `null` (Angabe entfernen), sonst der Text ohne Leerzeichen am Rand. */
export const textOf = (f: FormData, name: string) => String(f.get(name) ?? "").trim() || null;

/** Art eines Partners oder einer Absprache: Vorschläge übersetzt, eigene Arten wörtlich. */
export function useKindLabel(of: "partnerArt" | "abspracheArt") {
  const t = useTranslations("partner");
  const known: readonly string[] = of === "partnerArt" ? PARTNER_KINDS : AGREEMENT_KINDS;
  return (kind: string) => (known.includes(kind) ? t(`${of}.${kind}` as Parameters<typeof t>[0]) : kind);
}

const OWN = "__own";
/** Auswahl der Art mit Vorschlägen und freier Eingabe. Wert über `kindOf(formData)`. */
export function KindField({ of, value }: { of: "partnerArt" | "abspracheArt"; value?: string }) {
  const t = useTranslations("partner");
  const label = useKindLabel(of);
  const known: readonly string[] = of === "partnerArt" ? PARTNER_KINDS : AGREEMENT_KINDS;
  const isOwn = !!value && !known.includes(value);
  const [pick, setPick] = useState(isOwn ? OWN : value ?? known[0]!);
  return (
    <>
      <SelectField label={t("feld.art")} name="kind" value={pick} onChange={(e) => setPick(e.target.value)}>
        {known.map((k) => <option key={k} value={k}>{label(k)}</option>)}
        <option value={OWN}>{t("eigeneArt")}</option>
      </SelectField>
      {pick === OWN && <Field label={t("feld.eigeneArt")} name="ownKind" required maxLength={40} defaultValue={isOwn ? value : ""} />}
    </>
  );
}
export const kindOf = (f: FormData) => (f.get("kind") === OWN ? String(f.get("ownKind") ?? "").trim() : String(f.get("kind")));

export interface PartnerFieldValues { name: string; kind: string; description: string | null; website: string | null; address: string | null; startsOn: string | null; visibility: "managers" | "club" }
/** Felder für Anlegen und Ändern eines Partners. */
export function PartnerFields({ p }: { p?: PartnerFieldValues }) {
  const t = useTranslations("partner");
  return (
    <>
      <Field label={t("feld.name")} name="name" required maxLength={120} defaultValue={p?.name} />
      <KindField of="partnerArt" value={p?.kind} />
      <TextArea label={t("feld.beschreibung")} name="description" maxLength={1000} rows={3} defaultValue={p?.description ?? ""} />
      <div className={v.two}>
        <Field label={t("feld.webseite")} name="website" type="url" hint={t("webseiteHinweis")} maxLength={300} defaultValue={p?.website ?? ""} />
        <Field label={t("feld.beginn")} name="startsOn" type="date" defaultValue={p?.startsOn ?? ""} />
      </div>
      <Field label={t("feld.adresse")} name="address" maxLength={300} defaultValue={p?.address ?? ""} />
      <SelectField label={t("feld.sichtbar")} name="visibility" hint={t("sichtbarHinweis")} defaultValue={p?.visibility ?? "managers"}>
        <option value="managers">{t("sichtbar.managers")}</option>
        <option value="club">{t("sichtbar.club")}</option>
      </SelectField>
    </>
  );
}
export const partnerBody = (f: FormData) => ({
  name: String(f.get("name")), kind: kindOf(f), description: textOf(f, "description"), website: textOf(f, "website"), address: textOf(f, "address"),
  startsOn: textOf(f, "startsOn"), visibility: String(f.get("visibility")),
});

export interface PartnerOption { id: string; name: string; ended: boolean }
/** Partner für die Auswahl an Gruppen und Hallen; leer, solange der Bereich aus ist oder das Recht fehlt. */
export function usePartnerOptions(me: Me | null): PartnerOption[] {
  const [list, setList] = useState<PartnerOption[]>([]);
  const on = !!me?.canViewPartners;
  useEffect(() => {
    if (!on) return;
    api<{ canManage: boolean; partners: PartnerOption[] }>("/partners?status=all").then((d) => setList(d.canManage ? d.partners : [])).catch(() => setList([]));
  }, [on]);
  return list;
}
/** Auswahl „Partner“ (beendete nur, wenn schon gewählt). Erscheint nur, wenn es Partner gibt. */
export function PartnerSelect({ options, value }: { options: PartnerOption[]; value?: string | null }) {
  const t = useTranslations("partner");
  const shown = options.filter((x) => !x.ended || x.id === value);
  if (!shown.length) return null;
  return (
    <SelectField label={t("auswahl")} name="partnerId" defaultValue={value ?? ""} hint={t("auswahlHinweis")}>
      <option value="">{t("keinPartner")}</option>
      {shown.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </SelectField>
  );
}
/** Teil des Formulars nur, wenn die Auswahl zu sehen war; sonst bliebe die Verknüpfung nicht erhalten. */
export const partnerIdOf = (f: FormData) => (f.has("partnerId") ? { partnerId: textOf(f, "partnerId") } : {});
