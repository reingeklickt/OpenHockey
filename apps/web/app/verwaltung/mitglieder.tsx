"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ENTRY_FIELD_TYPES, MAX_ENTRY_FIELDS, type EntryFieldType } from "@openhockey/shared";
import { api } from "../../lib/api";
import { useOpenForms } from "../../lib/open-forms";
import { SaveForm } from "../../lib/SaveForm";
import { Actions, Button, Field, Loading, LoadError, Notice, Section, SelectField, StatusPill, Surface, TextArea, Toggle, useConfirm, useToast } from "../../lib/ui";
import { textOf } from "../partner/parts";
import { useMemberSettings, type EntryField, type NamedItem } from "../mitglieder/parts";
import m from "../mitglieder/mitglieder.module.css";
import v from "../verwaltung.module.css";

/** M27: Mitgliedsarten, Kennzeichen, eigene Felder und die nächste Mitgliedsnummer (nur Admins). */
export function MemberModuleSettings({ area }: { /** Mitgliederbereich an: Dann legt der Verein je Feld fest, was Mitglieder sehen und ändern. */ area: boolean }) {
  const t = useTranslations("mitgliederEinstellungen");
  const toast = useToast();
  const { settings, error, load } = useMemberSettings();
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); toast.show(t("gespeichert")); await load(); return null; } catch (e) { return (e as Error).message; }
  };
  if (!settings) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />;
  if (!settings.canEdit) return null;
  return (
    <>
      <Items title={t("arten")} lead={t("artenText")} url="/membership-types" items={settings.types} add={t("artHinzufuegen")} act={act} />
      <Items title={t("kennzeichen")} lead={t("kennzeichenText")} url="/address-labels" items={settings.labels} add={t("kennzeichenHinzufuegen")} act={act} />
      <Fields fields={settings.fields} area={area} act={act} />
      <NextNumber key={settings.nextNumber} value={settings.nextNumber} act={act} />
    </>
  );
}
type Act = (fn: () => Promise<unknown>) => Promise<string | null>;

function Items({ title, lead, url, items, add, act }: { title: string; lead: string; url: string; items: NamedItem[]; add: string; act: Act }) {
  const t = useTranslations("mitgliederEinstellungen");
  const forms = useOpenForms();
  const [error, setError] = useState("");
  const name = (x?: NamedItem) => <Field label={t("name")} name="name" required maxLength={60} defaultValue={x?.name} />;
  return (
    <Section title={title}>
      <p className={v.lead}>{lead}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {items.length > 0 && (
        <ul className={v.list}>{items.map((x) => (
          <li key={x.id} className={v.item}>
            <div className={v.itemMain}><span className={v.itemTitle}>{x.name}</span></div>
            {x.archived && <StatusPill tone="neutral">{t("archiviert")}</StatusPill>}
            {!forms.has(x.id) && <Actions>
              <Button variant="plain" aria-label={t("umbenennenName", { name: x.name })} onPress={() => forms.open(x.id)}>{t("umbenennen")}</Button>
              <Button variant="plain" aria-label={t(x.archived ? "aktivierenName" : "archivierenName", { name: x.name })}
                onPress={async () => setError(await act(() => api(`${url}/${x.id}`, { method: "PATCH", body: { archived: !x.archived } })) ?? "")}>{x.archived ? t("aktivieren") : t("archivieren")}</Button>
            </Actions>}
            {forms.has(x.id) && <div className={v.panel}><SaveForm label={t("umbenennenName", { name: x.name })} onCancel={() => forms.close(x.id)}
              save={(f) => act(() => api(`${url}/${x.id}`, { method: "PATCH", body: { name: f.get("name") } }))}>{name(x)}</SaveForm></div>}
          </li>
        ))}</ul>
      )}
      <div className={m.add}>{forms.has("new") ? <SaveForm label={add} onCancel={() => forms.close("new")} save={(f) => act(() => api(url, { method: "POST", body: { name: f.get("name") } }))}>{name()}</SaveForm>
        : <Actions><Button onPress={() => forms.open("new")}>{add}</Button></Actions>}</div>
    </Section>
  );
}

function Fields({ fields, area, act }: { fields: EntryField[]; area: boolean; act: Act }) {
  const t = useTranslations("mitgliederEinstellungen");
  const confirm = useConfirm();
  const forms = useOpenForms();
  const [error, setError] = useState("");
  async function remove(x: EntryField) {
    if (await confirm({ title: t("feldLoeschenFrage", { name: x.name }), message: t("feldLoeschenText"), confirm: t("loeschen"), danger: true })) setError(await act(() => api(`/entry-fields/${x.id}`, { method: "DELETE" })) ?? "");
  }
  return (
    <Section title={t("felder")}>
      <p className={v.lead}>{t("felderText", { max: MAX_ENTRY_FIELDS })}</p>
      <Notice tone="warning">{t("felderWarnung")}</Notice>
      {error && <Notice tone="error">{error}</Notice>}
      {fields.length > 0 && (
        <ul className={v.list}>{fields.map((x) => (
          <li key={x.id} className={v.item}>
            <div className={v.itemMain}><span className={v.itemTitle}>{x.name}</span>
              <span className={v.sub}>{[t(`feldArt.${x.type}`), x.options.join(", "), x.deleteAtExit && t("beimAustrittWeg"), area && x.selfVisible && t(x.selfEditable ? "mitgliedAendert" : "mitgliedSieht")].filter(Boolean).join(", ")}</span></div>
            {x.archived && <StatusPill tone="neutral">{t("archiviert")}</StatusPill>}
            {!forms.has(x.id) && <Actions>
              <Button variant="plain" aria-label={t("aendernName", { name: x.name })} onPress={() => forms.open(x.id)}>{t("aendern")}</Button>
              <Button variant="plain" aria-label={t(x.archived ? "aktivierenName" : "archivierenName", { name: x.name })}
                onPress={async () => setError(await act(() => api(`/entry-fields/${x.id}`, { method: "PATCH", body: { archived: !x.archived } })) ?? "")}>{x.archived ? t("aktivieren") : t("archivieren")}</Button>
              <Button variant="plain" aria-label={t("loeschenName", { name: x.name })} onPress={() => remove(x)}>{t("loeschen")}</Button>
            </Actions>}
            {forms.has(x.id) && <div className={v.panel}><FieldForm x={x} area={area} label={t("aendernName", { name: x.name })} onDone={() => forms.close(x.id)} save={(body) => act(() => api(`/entry-fields/${x.id}`, { method: "PATCH", body }))} /></div>}
          </li>
        ))}</ul>
      )}
      <div className={m.add}>{forms.has("new") ? <FieldForm area={area} label={t("feldHinzufuegen")} onDone={() => forms.close("new")} save={(body) => act(() => api("/entry-fields", { method: "POST", body }))} />
        : <Actions><Button isDisabled={fields.length >= MAX_ENTRY_FIELDS} onPress={() => forms.open("new")}>{t("feldHinzufuegen")}</Button></Actions>}</div>
    </Section>
  );
}

/** Die Art eines Felds steht nach dem Anlegen fest. Was Mitglieder sehen, steht nur mit eingeschaltetem Mitgliederbereich zur Wahl. */
function FieldForm({ x, area, label, save, onDone }: { x?: EntryField; area: boolean; label: string; save: (body: unknown) => Promise<string | null>; onDone: () => void }) {
  const t = useTranslations("mitgliederEinstellungen");
  const [type, setType] = useState<EntryFieldType>(x?.type ?? "text");
  const [deleteAtExit, setDeleteAtExit] = useState(x?.deleteAtExit ?? false);
  const [visible, setVisible] = useState(x?.selfVisible ?? false);
  const [editable, setEditable] = useState(x?.selfEditable ?? false);
  return (
    <SaveForm label={label} onCancel={onDone} save={(f) => save({
      name: f.get("name"), deleteAtExit, ...(area ? { selfVisible: visible, selfEditable: visible && editable } : {}), ...(x ? {} : { type }),
      ...(type === "choice" ? { options: (textOf(f, "options") ?? "").split("\n").map((o) => o.trim()).filter(Boolean) } : {}),
    })}>
      <Field label={t("name")} name="name" required maxLength={60} defaultValue={x?.name} />
      {!x && <SelectField label={t("feldArtWahl")} value={type} onChange={(e) => setType(e.target.value as EntryFieldType)}>{ENTRY_FIELD_TYPES.map((k) => <option key={k} value={k}>{t(`feldArt.${k}`)}</option>)}</SelectField>}
      {type === "choice" && <TextArea label={t("auswahl")} name="options" rows={4} required defaultValue={x?.options.join("\n") ?? ""} hint={t("auswahlHinweis")} />}
      {area && <Toggle label={t("mitgliedSiehtFeld")} hint={t("mitgliedSiehtFeldText")} checked={visible} onChange={setVisible} />}
      {area && visible && <Toggle label={t("mitgliedAendertFeld")} checked={editable} onChange={setEditable} />}
      <Toggle label={t("beimAustrittLoeschen")} hint={t("beimAustrittLoeschenText")} checked={deleteAtExit} onChange={setDeleteAtExit} />
    </SaveForm>
  );
}

function NextNumber({ value, act }: { value: number; act: Act }) {
  const t = useTranslations("mitgliederEinstellungen");
  const [n, setN] = useState(String(value));
  const [error, setError] = useState("");
  return (
    <Section title={t("nummer")}>
      <Surface as="form" className={v.form} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); setError(await act(() => api("/member-settings", { method: "PUT", body: { nextNumber: Number(n) } })) ?? ""); }}>
        <Field label={t("naechsteNummer")} type="number" min={1} max={99_999_999} required value={n} onChange={(e) => setN(e.target.value)} hint={t("nummerHinweis")} />
        {error && <Notice tone="error">{error}</Notice>}
        <Actions><Button variant="primary" type="submit" isDisabled={n === String(value)}>{t("speichern")}</Button></Actions>
      </Surface>
    </Section>
  );
}
