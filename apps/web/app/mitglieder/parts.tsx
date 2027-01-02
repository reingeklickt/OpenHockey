"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { GENDERS, type EntryFieldType, type Gender } from "@openhockey/shared";
import { api } from "../../lib/api";
import { appLocale } from "../../lib/locale";
import { Button, Field, Notice, SelectField } from "../../lib/ui";
import { dayText, textOf } from "../partner/parts";
import v from "../verwaltung.module.css";
import m from "./mitglieder.module.css";

export type Extra = Record<string, string | number | boolean | null>;
export interface NamedItem { id: string; name: string; sort: number; archived: boolean }
export interface EntryField extends NamedItem { type: EntryFieldType; options: string[]; selfVisible: boolean; selfEditable: boolean; deleteAtExit: boolean }
/** So viel braucht das Eingabefeld; der Mitgliederbereich kennt nicht mehr. */
type FieldLike = Pick<EntryField, "id" | "name" | "type" | "options"> & { archived?: boolean };
export interface MemberSettings { canEdit: boolean; nextNumber: number; types: NamedItem[]; labels: NamedItem[]; fields: EntryField[]; areas: NamedItem[] }
export interface ListEntry {
  id: string; kind: "person" | "organization"; name: string; city: string | null; memberNumber: string | null;
  membership: { type: string; from: string; to: string | null; state: "running" | "future" | "ended" } | null; labels: string[]; birthDateMissing: boolean; deletesOn: string | null;
}
export interface EntryList { canManage: boolean; canExport: boolean; canAdopt: boolean; total: number; page: number; pageSize: number; today: string; entries: ListEntry[] }

/** Mitgliedsarten, Kennzeichen, eigene Felder und Abteilungen in einem Abruf. */
export function useMemberSettings(on = true) {
  const [settings, setSettings] = useState<MemberSettings | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<MemberSettings>("/member-settings").then(setSettings).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => { if (on) void load(); }, [on, load]);
  return { settings, error, load };
}

/** Auswählbar: nicht archiviert oder schon gewählt. */
export const open = <T extends { id: string; archived?: boolean }>(items: T[], chosen?: string | string[] | null) => items.filter((x) => !x.archived || (Array.isArray(chosen) ? chosen.includes(x.id) : x.id === chosen));

/** Tag eines Zeitpunkts (z. B. „gestellt am“) in der Zeitzone des Geräts. */
export const dayOf = (at: string) => new Date(at).toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric" });

interface Address { street: string | null; postalCode: string | null; city: string | null; country: string }
export const ADDRESS_KEYS = ["street", "postalCode", "city", "country"] as const;
/** Anschrift in der üblichen Reihenfolge, das Land nur im Ausland. */
export function addressLines(x: Address): string[] {
  return [x.street, [x.postalCode, x.city].filter(Boolean).join(" "), x.country === "DE" ? "" : countryName(x.country)].filter((l): l is string => !!l);
}
function countryName(code: string): string {
  try { return new Intl.DisplayNames([appLocale()], { type: "region" }).of(code) ?? code; } catch { return code; }
}

export function AddressFields({ x }: { x?: Address }) {
  const t = useTranslations("mitglieder");
  return (
    <>
      <Field label={t("feld.strasse")} name="street" maxLength={120} autoComplete="off" defaultValue={x?.street ?? ""} />
      <div className={v.three}>
        <Field label={t("feld.plz")} name="postalCode" maxLength={12} autoComplete="off" defaultValue={x?.postalCode ?? ""} />
        <Field label={t("feld.ort")} name="city" maxLength={80} autoComplete="off" defaultValue={x?.city ?? ""} />
        <Field label={t("feld.land")} name="country" required pattern="[A-Za-z]{2}" title={t("landHinweis")} maxLength={2} autoComplete="off" defaultValue={x?.country ?? "DE"} />
      </div>
    </>
  );
}
export const addressBody = (f: FormData) => ({ street: textOf(f, "street"), postalCode: textOf(f, "postalCode"), city: textOf(f, "city"), country: String(f.get("country")).trim().toUpperCase() });

export function ReachFields({ x }: { x?: { email: string | null; phone: string | null } }) {
  const t = useTranslations("mitglieder");
  return (
    <div className={v.two}>
      <Field label={t("feld.email")} name="email" type="email" maxLength={200} autoComplete="off" defaultValue={x?.email ?? ""} />
      <Field label={t("feld.telefon")} name="phone" type="tel" maxLength={40} autoComplete="off" defaultValue={x?.phone ?? ""} />
    </div>
  );
}
export const reachBody = (f: FormData) => ({ email: textOf(f, "email"), phone: textOf(f, "phone") });

export function GenderField({ value }: { value?: Gender | null }) {
  const t = useTranslations("mitglieder");
  return (
    <SelectField label={t("feld.geschlecht")} name="gender" defaultValue={value ?? ""} hint={t("geschlechtHinweis")}>
      <option value="">{t("keineAngabe")}</option>
      {GENDERS.map((g) => <option key={g} value={g}>{t(`geschlecht.${g}`)}</option>)}
    </SelectField>
  );
}

/** Mehrere aus einer kurzen Liste. Gewählte Werte stehen unter `name` im FormData. */
export function Choices({ legend, name, items, chosen = [] }: { legend: string; name: string; items: { id: string; name: string }[]; chosen?: string[] }) {
  if (!items.length) return null;
  return (
    <fieldset className={m.choices}>
      <legend>{legend}</legend>
      {items.map((x) => <label key={x.id} className={m.check}><input type="checkbox" name={name} value={x.id} defaultChecked={chosen.includes(x.id)} /><span>{x.name}</span></label>)}
    </fieldset>
  );
}

const extraName = (id: string) => `extra-${id}`;
/** Eigene Felder des Vereins, je nach Art als passendes Eingabefeld. */
export function ExtraFields({ fields, values }: { fields: FieldLike[]; values: Extra }) {
  const t = useTranslations("mitglieder");
  return (
    <>
      {open(fields).map((f) => {
        const value = values[f.id];
        if (f.type === "boolean" || f.type === "choice") return (
          <SelectField key={f.id} label={f.name} name={extraName(f.id)} defaultValue={value === undefined || value === null ? "" : String(value)}>
            <option value="">{t("keineAngabe")}</option>
            {f.type === "boolean" ? [["true", t("ja")], ["false", t("nein")]].map(([k, l]) => <option key={k} value={k}>{l}</option>) : f.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </SelectField>
        );
        return <Field key={f.id} label={f.name} name={extraName(f.id)} type={f.type} step={f.type === "number" ? "any" : undefined} maxLength={f.type === "text" ? 500 : undefined} defaultValue={value === undefined || value === null ? "" : String(value)} />;
      })}
    </>
  );
}
/** Nur Felder, die sich geändert haben; leer heißt entfernen (`null`). */
export function extraBody(f: FormData, fields: FieldLike[], before: Extra): Extra {
  const out: Extra = {};
  for (const x of fields) {
    if (!f.has(extraName(x.id))) continue;
    const raw = textOf(f, extraName(x.id));
    const value = raw === null ? null : x.type === "number" ? Number(raw) : x.type === "boolean" ? raw === "true" : raw;
    if (value !== (before[x.id] ?? null)) out[x.id] = value;
  }
  return out;
}
export function extraText(x: FieldLike, value: string | number | boolean, t: (key: "ja" | "nein") => string): string {
  if (x.type === "boolean") return t(value ? "ja" : "nein");
  if (x.type === "date") return dayText(String(value));
  return typeof value === "number" ? value.toLocaleString(appLocale()) : String(value);
}

export interface Found { id: string; name: string; detail?: string }
/** Person suchen und auswählen. Die Suche läuft auf dem Server, die Liste zeigt höchstens acht Treffer. */
/** So lang darf ein Suchbegriff am Server sein. Das Feld nimmt mehr, weil aus dem Text ein neuer Name werden kann (#502). */
const SEARCH_MAX = 80;
export function Picker({ label, hint, search, picked, onPick, onType }: { label: string; hint?: string; search: (q: string) => Promise<Found[]>; picked: Found | null; onPick: (x: Found | null) => void; onType?: (q: string) => void }) {
  const t = useTranslations("mitglieder");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const term = q.trim();
    setError("");
    if (term.length < 2) { setFound(null); return; }
    let stale = false;
    const timer = setTimeout(() => { search(term.slice(0, SEARCH_MAX)).then((r) => { if (!stale) setFound(r.slice(0, 8)); }).catch((e: Error) => { if (!stale) setError(e.message); }); }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  if (picked) return <p className={m.picked}><span><strong>{picked.name}</strong>{picked.detail && `, ${picked.detail}`}</span><Button variant="plain" onPress={() => onPick(null)}>{t("andereWaehlen")}</Button></p>;
  return (
    <>
      <Field label={label} hint={hint} type="search" value={q} onChange={(e) => { setQ(e.target.value); onType?.(e.target.value); }} maxLength={160} autoComplete="off"
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      {error && <Notice tone="error">{error}</Notice>}
      <div aria-live="polite">{found?.length === 0 && <p className={v.lead}>{t("niemandGefunden")}</p>}</div>
      {!!found?.length && <ul className={m.found}>{found.map((x) => <li key={x.id}><button type="button" onClick={() => { onPick(x); setQ(""); }}>{x.name}{x.detail && `, ${x.detail}`}</button></li>)}</ul>}
    </>
  );
}
/** Personen aus dem Adressbuch, ohne die schon gewählten. */
export const searchPersons = (without: string[]) => async (q: string): Promise<Found[]> =>
  (await api<EntryList>(`/address-entries?status=all&q=${encodeURIComponent(q)}`)).entries.filter((x) => x.kind === "person" && !without.includes(x.id)).map((x) => ({ id: x.id, name: x.name, detail: x.city ?? undefined }));
/** Spieler ohne Eintrag; gleiche Namen unterscheidet das Geburtsdatum. */
export const searchPlayers = async (q: string): Promise<Found[]> =>
  (await api<{ id: string; firstName: string; lastName: string; birthDate: string }[]>(`/address-entries/players?q=${encodeURIComponent(q)}`)).map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, detail: dayText(p.birthDate) }));
