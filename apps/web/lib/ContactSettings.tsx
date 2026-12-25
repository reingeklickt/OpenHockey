"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatPhone, type License } from "@openhockey/shared";
import { api } from "./api";
import { Actions, Button, Field, Notice, Section, Surface, Toggle } from "./ui";
import { SectionLoadError, useSectionLoad } from "./section-load";
import s from "./settings.module.css";

interface Contact { phone: string | null; sharePhone: boolean; shareEmail: boolean; shareInOrg: boolean; inGroups: boolean; licenses: License[]; isStaff: boolean }

/**
 * M10: eigene Kontaktdaten im Verein und Freigabe für die Kontaktliste der eigenen Teams (Standard: nichts freigegeben).
 * Trainerstab pflegt hier zusätzlich seine Lizenzen (sehen nur die Person selbst und Admins).
 */
export function ContactSettings({ email }: { email: string }) {
  const t = useTranslations("kontaktfreigabe");
  const [cur, setCur] = useState<Contact | null>(null);
  const [sharePhone, setSharePhone] = useState(false);
  const [shareEmail, setShareEmail] = useState(false);
  const [shareInOrg, setShareInOrg] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [phoneChanged, setPhoneChanged] = useState(false);
  const reset = (c: Contact) => { setCur(c); setPhoneChanged(false); setSharePhone(c.sharePhone); setShareEmail(c.shareEmail); setShareInOrg(c.shareInOrg); };
  const loading = useSectionLoad();
  const load = () => api<Contact>("/me/contact").then(reset).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={t("kontaktdaten")} load={loading} retry={load} />;
  if (!cur) return null;
  return (
    <Section title={t("kontaktdaten")}>
      <Surface as="form" aria-label={t("kontaktdaten")} onInput={(e: React.FormEvent<HTMLFormElement>) => setPhoneChanged(String(new FormData(e.currentTarget).get("phone") ?? "").trim() !== (cur.phone ? formatPhone(cur.phone) : ""))} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const phone = String(new FormData(e.currentTarget).get("phone") ?? "").trim();
        setMsg(null);
        try { reset(await api<Contact>("/me/contact", { method: "PUT", body: { phone: phone || null, sharePhone: sharePhone && !!phone, shareEmail, shareInOrg } })); setMsg({ ok: true, text: t("gespeichert") }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <Field label={t("telefonOptional")} name="phone" type="tel" autoComplete="tel" defaultValue={cur.phone ? formatPhone(cur.phone) : ""} hint={t("ohneLaendervorwahlGiltDeutschland")} />
        <Toggle label={t("telefonInDerKontaktliste")} checked={sharePhone} onChange={setSharePhone} />
        <Toggle label={t("eMailInDer")} hint={email} checked={shareEmail} onChange={setShareEmail} />
        {cur.inGroups && (
          <Toggle label={t("freigegebenesAuchInWer")} hint={t("fuerAlleDieDeine")} checked={shareInOrg} onChange={setShareInOrg} />
        )}
        {/* QA 18.12. ISSUE-004: Speichern erst nach einer Änderung, wie in den Einstellungen des Vereins. */}
        <Actions><Button variant="primary" type="submit" isDisabled={!phoneChanged && sharePhone === cur.sharePhone && shareEmail === cur.shareEmail && shareInOrg === cur.shareInOrg}>{t("speichern")}</Button></Actions>
        <p className={s.text}>{t("dieKontaktlisteSehenDer")}{cur.isStaff ? t("trainerstabNurName") : ""}. {t("freigabeZuruecknehmen")}</p>
      </Surface>
      {msg && <div className={s.gapTop}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
      {cur.isStaff && <Licenses initial={cur.licenses} />}
    </Section>
  );
}

/** Trainerlizenzen als Liste; gespeichert wird immer die ganze Liste. */
function Licenses({ initial }: { initial: License[] }) {
  const t = useTranslations("kontaktfreigabe");
  const [list, setList] = useState<License[]>(initial);
  const [saved, setSaved] = useState<License[]>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (i: number, patch: Partial<License>) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className={s.gapTop}>
      <Surface as="form" aria-label={t("lizenzen")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setMsg(null);
        const licenses = list.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), validUntil: x.validUntil || null }));
        try { const r = await api<Contact>("/me/licenses", { method: "PUT", body: { licenses } }); setList(r.licenses); setSaved(r.licenses); setMsg({ ok: true, text: t("lizenzenGespeichert") }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <h3 className={s.subTitle}>{t("lizenzen")}</h3>
        {list.length === 0 && <p className={s.text}>{t("nochKeineLizenzEingetragen")}</p>}
        {list.map((x, i) => (
          <div key={i} className={s.license}>
            <Field label={t("lizenz")} value={x.name} maxLength={100} onChange={(e) => set(i, { name: e.target.value })} />
            <Field label={t("gueltigBisOptional")} type="date" value={x.validUntil ?? ""} onChange={(e) => set(i, { validUntil: e.target.value || null })} />
            <Button variant="plain" aria-label={t("lizenzEntfernen", { v1: x.name || i + 1 })} onPress={() => setList((l) => l.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>
          </div>
        ))}
        <Actions>
          {list.length < 10 && <Button onPress={() => setList((l) => [...l, { name: "", validUntil: null }])}><Plus size={18} aria-hidden />{t("lizenzHinzufuegen")}</Button>}
          <Button variant="primary" type="submit" isDisabled={JSON.stringify(list) === JSON.stringify(saved)}>{t("lizenzenSpeichern")}</Button>
        </Actions>
        <p className={s.text}>{t("sehenNurDuUnd")}</p>
      </Surface>
      {msg && <div className={s.gapTop}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </div>
  );
}
