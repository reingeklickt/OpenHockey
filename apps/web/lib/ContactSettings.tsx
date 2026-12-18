"use client";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatPhone, type License } from "@openhockey/shared";
import { api } from "./api";
import { Actions, Button, Field, Notice, Section, Surface, Toggle } from "./ui";
import s from "./settings.module.css";

interface Contact { phone: string | null; sharePhone: boolean; shareEmail: boolean; shareInOrg: boolean; inGroups: boolean; licenses: License[]; isStaff: boolean }

/**
 * M10: eigene Kontaktdaten im Verein und Freigabe für die Kontaktliste der eigenen Teams (Standard: nichts freigegeben).
 * Trainerstab pflegt hier zusätzlich seine Lizenzen (sehen nur die Person selbst und Admins).
 */
export function ContactSettings({ email }: { email: string }) {
  const [cur, setCur] = useState<Contact | null>(null);
  const [sharePhone, setSharePhone] = useState(false);
  const [shareEmail, setShareEmail] = useState(false);
  const [shareInOrg, setShareInOrg] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [phoneChanged, setPhoneChanged] = useState(false);
  const reset = (c: Contact) => { setCur(c); setPhoneChanged(false); setSharePhone(c.sharePhone); setShareEmail(c.shareEmail); setShareInOrg(c.shareInOrg); };
  useEffect(() => { api<Contact>("/me/contact").then(reset).catch(() => {}); }, []);
  if (!cur) return null;
  return (
    <Section title="Kontaktdaten">
      <Surface as="form" aria-label="Kontaktdaten" onInput={(e: React.FormEvent<HTMLFormElement>) => setPhoneChanged(String(new FormData(e.currentTarget).get("phone") ?? "").trim() !== (cur.phone ? formatPhone(cur.phone) : ""))} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const phone = String(new FormData(e.currentTarget).get("phone") ?? "").trim();
        setMsg(null);
        try { reset(await api<Contact>("/me/contact", { method: "PUT", body: { phone: phone || null, sharePhone: sharePhone && !!phone, shareEmail, shareInOrg } })); setMsg({ ok: true, text: "Gespeichert." }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <Field label="Telefon (optional)" name="phone" type="tel" autoComplete="tel" defaultValue={cur.phone ? formatPhone(cur.phone) : ""} hint="Ohne Ländervorwahl gilt Deutschland." />
        <Toggle label="Telefon in der Kontaktliste zeigen" checked={sharePhone} onChange={setSharePhone} />
        <Toggle label="E-Mail in der Kontaktliste zeigen" hint={email} checked={shareEmail} onChange={setShareEmail} />
        {cur.inGroups && (
          <Toggle label="Freigegebenes auch in „Wer ist wer“ zeigen" hint="Für alle, die deine Gruppe im Verein sehen (z. B. Vorstand)." checked={shareInOrg} onChange={setShareInOrg} />
        )}
        {/* QA 18.12. ISSUE-004: Speichern erst nach einer Änderung, wie in den Einstellungen des Vereins. */}
        <Actions><Button variant="primary" type="submit" isDisabled={!phoneChanged && sharePhone === cur.sharePhone && shareEmail === cur.shareEmail && shareInOrg === cur.shareInOrg}>Speichern</Button></Actions>
        <p className={s.text}>Die Kontaktliste sehen der Trainerstab, die Eltern und die Spieler deiner Teams. Ohne Freigabe stehst du dort nicht{cur.isStaff ? " (Trainerstab nur mit Name und Aufgabe)" : ""}. Du kannst die Freigabe jederzeit zurücknehmen.</p>
      </Surface>
      {msg && <div className={s.gapTop}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
      {cur.isStaff && <Licenses initial={cur.licenses} />}
    </Section>
  );
}

/** Trainerlizenzen als Liste; gespeichert wird immer die ganze Liste. */
function Licenses({ initial }: { initial: License[] }) {
  const [list, setList] = useState<License[]>(initial);
  const [saved, setSaved] = useState<License[]>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (i: number, patch: Partial<License>) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className={s.gapTop}>
      <Surface as="form" aria-label="Lizenzen" onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setMsg(null);
        const licenses = list.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), validUntil: x.validUntil || null }));
        try { const r = await api<Contact>("/me/licenses", { method: "PUT", body: { licenses } }); setList(r.licenses); setSaved(r.licenses); setMsg({ ok: true, text: "Lizenzen gespeichert." }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <h3 className={s.subTitle}>Lizenzen</h3>
        {list.length === 0 && <p className={s.text}>Noch keine Lizenz eingetragen.</p>}
        {list.map((x, i) => (
          <div key={i} className={s.license}>
            <Field label="Lizenz" value={x.name} maxLength={100} onChange={(e) => set(i, { name: e.target.value })} />
            <Field label="Gültig bis (optional)" type="date" value={x.validUntil ?? ""} onChange={(e) => set(i, { validUntil: e.target.value || null })} />
            <Button variant="plain" aria-label={`Lizenz ${x.name || i + 1} entfernen`} onPress={() => setList((l) => l.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></Button>
          </div>
        ))}
        <Actions>
          {list.length < 10 && <Button onPress={() => setList((l) => [...l, { name: "", validUntil: null }])}><Plus size={18} aria-hidden />Lizenz hinzufügen</Button>}
          <Button variant="primary" type="submit" isDisabled={JSON.stringify(list) === JSON.stringify(saved)}>Lizenzen speichern</Button>
        </Actions>
        <p className={s.text}>Sehen nur du und die Admins des Vereins.</p>
      </Surface>
      {msg && <div className={s.gapTop}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div>}
    </div>
  );
}
