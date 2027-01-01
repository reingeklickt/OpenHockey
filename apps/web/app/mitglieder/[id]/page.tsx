"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { formatPhone } from "@openhockey/shared";
import { api, ApiError, useMe } from "../../../lib/api";
import { Actions, Button, Field, Loading, LoadError, Notice, Shell, Surface, Toggle, WhoSees, useConfirm, useToast } from "../../../lib/ui";
import { SaveForm } from "../../../lib/SaveForm";
import { dayText, textOf } from "../../partner/parts";
import { AddressFields, addressBody, addressLines, Choices, dayOf, extraBody, ExtraFields, extraText, GenderField, ReachFields, reachBody, useMemberSettings, type MemberSettings } from "../parts";
import type { Detail } from "../detail";
import { MemberArea } from "./member-area";
import { Areas, Family, Guardians, Labels, Memberships, PlayerLink, type Act } from "./sections";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

/** M27: ein Eintrag im Adressbuch mit Mitgliedschaft, Abteilungen, Kennzeichen, Familie und Sorgeberechtigten. */
export default function MitgliedSeite({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("mitglieder");
  const me = useMe();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const { settings, error: settingsError, load: loadSettings } = useMemberSettings();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => api<Detail>(`/address-entries/${id}`).then(setD)
    .catch((e: Error) => { setMissing(e instanceof ApiError && [400, 403, 404].includes(e.status)); setError(e.message); }), [id]);
  useEffect(() => { void load(); }, [load]);
  const act: Act = async (fn, done) => {
    setError("");
    try { await fn(); toast.show(done ?? t("gespeichert")); await load(); return null; } catch (e) { return (e as Error).message; }
  };
  const run = async (fn: () => Promise<unknown>, done?: string) => { const failed = await act(fn, done); if (failed) { setError(failed); window.scrollTo({ top: 0 }); } };
  const back = { href: "/mitglieder", label: t("titel") };
  if (!d || !settings) {
    const failed = error || settingsError;
    return <Shell title={t("titel")} back={back}>{!failed ? <Loading /> : missing ? <Notice tone="error">{failed}</Notice>
      : <LoadError onRetry={() => { setError(""); void load(); void loadSettings(); }}>{failed}</LoadError>}</Shell>;
  }

  async function remove() {
    if (!d || !(await confirm({ title: t("loeschenFrage", { name: d.name }), message: t(d.playerLinked ? "loeschenTextSpieler" : "loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/address-entries/${id}`, { method: "DELETE" }); toast.show(t("geloescht")); router.push("/mitglieder"); } catch (e) { setError((e as Error).message); }
  }
  const person = d.kind === "person";
  const member = d.memberships.some((x) => x.validFrom <= d.today && (!x.validTo || x.validTo >= d.today));
  const props = { d, settings, act, run };
  return (
    <Shell title={d.name} back={back}>
      {error && <Notice tone="error">{error}</Notice>}
      {d.deletesOn && <Notice tone="warning">{t("zweckWeg", { date: dayText(d.deletesOn) })}</Notice>}
      {!d.hasPurpose && !d.deletesOn && <Notice tone="warning">{t("zweckWegHeute")}</Notice>}
      {member && !d.birthDate && <Notice tone="warning">{t("geburtsdatumFehltHinweis")}</Notice>}
      {editing ? <EditForm d={d} settings={settings} act={act} onDone={() => setEditing(false)} /> : <Facts d={d} settings={settings} />}
      {!editing && (d.canManage || d.canErase) && (
        <Actions>
          {d.canManage && <Button onPress={() => setEditing(true)}><Pencil size={18} aria-hidden />{t("bearbeiten")}</Button>}
          {d.canErase && <Button variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />{t("loeschen")}</Button>}
        </Actions>
      )}
      {person && <Memberships {...props} />}
      {person && (d.areas.length > 0 || settings.areas.some((x) => !x.archived)) && <Areas {...props} />}
      <Labels {...props} />
      {person && <Family {...props} />}
      {person && <Guardians {...props} />}
      {person && <PlayerLink {...props} />}
      {person && me?.modules.includes("member_area") && <MemberArea d={d} />}
      <WhoSees>{t("werSieht")}</WhoSees>
    </Shell>
  );
}

function Facts({ d, settings }: { d: Detail; settings: MemberSettings }) {
  const t = useTranslations("mitglieder");
  const address = addressLines(d);
  const facts: [string, React.ReactNode][] = [
    [t("art"), t(d.kind === "person" ? "person" : "organisation")],
    ...(d.memberNumber ? [[t("mitgliedsnummer"), d.memberNumber] as [string, React.ReactNode]] : []),
    ...(d.birthDate ? [[t("feld.geburtsdatum"), dayText(d.birthDate)] as [string, React.ReactNode]] : []),
    ...(d.gender ? [[t("feld.geschlecht"), t(`geschlecht.${d.gender}`)] as [string, React.ReactNode]] : []),
    [t("anschrift"), address.length ? address.map((l, i) => <span key={l}>{i > 0 && <br />}{l}</span>) : t("nichtHinterlegt")],
    [t("feld.email"), d.email ? <a href={`mailto:${d.email}`}>{d.email}</a> : t("nichtHinterlegt")],
    [t("feld.telefon"), d.phone ? <a href={`tel:${d.phone}`}>{formatPhone(d.phone)}</a> : t("nichtHinterlegt")],
    ...(d.applications.length ? [[t("aufnahmeantrag"), d.applications.map((x) => <span key={x.appliedAt}>{t("aufnahmeantragText", { date: dayOf(x.appliedAt), version: x.textVersion, names: x.confirmations.map((c) => c.name).join(", ") })}</span>)] as [string, React.ReactNode]] : []),
    ...settings.fields.flatMap((f): [string, React.ReactNode][] => { const x = d.extra[f.id]; return x === undefined || x === null ? [] : [[f.name, extraText(f, x, t)]]; }),
  ];
  return (
    <Surface className={m.card}>
      <dl className={m.facts}>{facts.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
      {d.hideAddress && <p className={v.hint}>{t("anschriftVerborgen")}</p>}
    </Surface>
  );
}

/** Schickt nur, was sich geändert hat: So nennt das Protokoll nur diese Felder. */
function EditForm({ d, settings, act, onDone }: { d: Detail; settings: MemberSettings; act: Act; onDone: () => void }) {
  const t = useTranslations("mitglieder");
  const [hide, setHide] = useState(d.hideAddress);
  const person = d.kind === "person";
  async function save(f: FormData) {
    const now: Record<string, unknown> = {
      ...addressBody(f), ...reachBody(f), memberNumber: textOf(f, "memberNumber"), hideAddress: hide,
      ...(person ? { gender: textOf(f, "gender") } : { orgName: String(f.get("orgName")).trim() }),
      ...(person && d.canEditPerson ? { firstName: String(f.get("firstName")).trim(), lastName: String(f.get("lastName")).trim(), birthDate: textOf(f, "birthDate") } : {}),
    };
    const body: Record<string, unknown> = Object.fromEntries(Object.entries(now).filter(([k, x]) => x !== d[k as keyof Detail]));
    const extra = extraBody(f, settings.fields, d.extra);
    if (Object.keys(extra).length) body.extra = extra;
    const also = f.getAll("addressAlsoFor").map(String);
    if (also.length) body.addressAlsoFor = also;
    if (!Object.keys(body).length) return null;
    return act(() => api(`/address-entries/${d.id}`, { method: "PATCH", body }));
  }
  return (
    <SaveForm label={t("bearbeiten")} save={save} onCancel={onDone}>
      {!person && <Field label={t("feld.name")} name="orgName" required maxLength={120} defaultValue={d.orgName ?? ""} />}
      {person && d.canEditPerson && (
        <>
          <div className={v.two}>
            <Field label={t("feld.vorname")} name="firstName" required maxLength={60} autoComplete="off" defaultValue={d.firstName ?? ""} />
            <Field label={t("feld.nachname")} name="lastName" required maxLength={60} autoComplete="off" defaultValue={d.lastName ?? ""} />
          </div>
          <Field label={t("feld.geburtsdatum")} name="birthDate" type="date" min="1900-01-01" required={d.playerLinked} defaultValue={d.birthDate ?? ""} />
        </>
      )}
      {d.playerLinked && <p className={v.lead}>{t(d.canEditPerson ? "nameGiltFuerKader" : "nameAusKader")}</p>}
      {person && <GenderField value={d.gender} />}
      <AddressFields x={d} />
      {d.family && <Choices legend={t("anschriftAuchFuer")} name="addressAlsoFor" items={d.family.members} />}
      <ReachFields x={d} />
      {person && <Toggle label={t("anschriftVerbergen")} hint={t("anschriftVerbergenHinweis")} checked={hide} onChange={setHide} />}
      <Field label={t("mitgliedsnummer")} name="memberNumber" maxLength={20} autoComplete="off" defaultValue={d.memberNumber ?? ""} />
      <ExtraFields fields={settings.fields} values={d.extra} />
    </SaveForm>
  );
}
