"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { api } from "../../../lib/api";
import { useOpenForms } from "../../../lib/open-forms";
import { SaveForm } from "../../../lib/SaveForm";
import { Actions, Button, Field, GroupedList, Row, Section, SelectField, StatusPill, useConfirm } from "../../../lib/ui";
import { dayText, textOf } from "../../partner/parts";
import { open, Picker, searchPersons, searchPlayers, type Found, type MemberSettings } from "../parts";
import type { Detail, Period } from "../detail";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

/** Führt eine Änderung aus und lädt neu. Ergebnis: `null` oder die Fehlermeldung; Formulare zeigen sie bei sich. */
export type Act = (fn: () => Promise<unknown>, done?: string) => Promise<string | null>;
/** Wie `Act`, für Knöpfe ohne Formular: Die Meldung steht oben auf der Seite. */
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<void>;
interface Props { d: Detail; settings: MemberSettings; act: Act; run: Run }

/** Zeiträume einer Art (Mitgliedschaften oder Abteilungen) mit Anlegen, Ändern, Beenden und Löschen. */
function Periods<T extends Period>({ d, act, run, title, url, items, name, fields, none, add, end, removeText }: Props & {
  title: string; url: string; items: T[]; name: (x: T) => string; fields: (x?: T) => ReactNode; none: string; add: string; end: string; removeText: string;
}) {
  const t = useTranslations("mitglieder");
  const confirm = useConfirm();
  const forms = useOpenForms();
  const path = `/address-entries/${d.id}/${url}`;
  const range = (x: Period) => (x.validTo ? t("vonBis", { from: dayText(x.validFrom), to: dayText(x.validTo) }) : t(x.validFrom > d.today ? "abDatum" : "seit", { date: dayText(x.validFrom) }));
  const dates = (x?: T) => (
    <div className={v.two}>
      <Field label={t("feld.beginn")} name="validFrom" type="date" required defaultValue={x?.validFrom ?? ""} />
      <Field label={t("feld.ende")} name="validTo" type="date" defaultValue={x?.validTo ?? ""} />
    </div>
  );
  const body = (f: FormData) => ({ ...(f.has("typeId") ? { typeId: f.get("typeId") } : {}), ...(f.has("areaId") ? { areaId: f.get("areaId") } : {}), validFrom: f.get("validFrom"), validTo: textOf(f, "validTo") });
  return (
    <Section title={title}>
      {items.length === 0 ? <p className={v.lead}>{none}</p> : (
        <ul className={v.list}>
          {items.map((x) => {
            const future = x.validFrom > d.today, ended = !!x.validTo && x.validTo < d.today;
            const label = `${name(x)}, ${range(x)}`;
            return (
              <li key={x.id} className={v.item}>
                <div className={v.itemMain}><span className={v.itemTitle}>{name(x)}</span><span className={v.sub}>{range(x)}</span></div>
                {(future || ended) && <StatusPill tone={future ? "info" : "neutral"}>{t(future ? "beginntNoch" : "beendet")}</StatusPill>}
                {d.canManage && !forms.has(x.id) && !forms.has(`end-${x.id}`) && (
                  <Actions>
                    {!x.validTo && <Button variant="plain" aria-label={`${end}: ${label}`} onPress={() => forms.open(`end-${x.id}`)}>{end}</Button>}
                    <Button variant="plain" aria-label={t("eintragAendern", { name: label })} onPress={() => forms.open(x.id)}>{t("aendern")}</Button>
                    <Button variant="plain" aria-label={t("eintragLoeschen", { name: label })} onPress={async () => {
                      if (await confirm({ title: t("zeitraumLoeschen", { name: label }), message: removeText, confirm: t("loeschen"), danger: true })) await run(() => api(`${path}/${x.id}`, { method: "DELETE" }), t("geloescht"));
                    }}>{t("loeschen")}</Button>
                  </Actions>
                )}
                {forms.has(`end-${x.id}`) && <div className={v.panel}><SaveForm label={end} submit={end} onCancel={() => forms.close(`end-${x.id}`)}
                  save={(f) => act(() => api(`${path}/${x.id}`, { method: "PATCH", body: { validTo: f.get("validTo") } }))}>
                  <Field label={t("letzterTag")} name="validTo" type="date" required min={x.validFrom} hint={url === "memberships" ? t("austrittHinweis") : undefined} />
                </SaveForm></div>}
                {forms.has(x.id) && <div className={v.panel}><SaveForm label={t("eintragAendern", { name: label })} onCancel={() => forms.close(x.id)}
                  save={(f) => act(() => api(`${path}/${x.id}`, { method: "PATCH", body: body(f) }))}>{url === "memberships" && fields(x)}{dates(x)}</SaveForm></div>}
              </li>
            );
          })}
        </ul>
      )}
      {d.canManage && <div className={m.add}>{forms.has("new") ? (
        <SaveForm label={add} onCancel={() => forms.close("new")} save={(f) => act(() => api(path, { method: "POST", body: body(f) }))}>{fields()}{dates()}</SaveForm>
      ) : <Actions><Button onPress={() => forms.open("new")}><Plus size={18} aria-hidden />{add}</Button></Actions>}</div>}
    </Section>
  );
}

export function Memberships(p: Props) {
  const t = useTranslations("mitglieder");
  return <Periods {...p} title={t("mitgliedschaft")} url="memberships" items={p.d.memberships} name={(x) => x.type} none={t("nieMitglied")} add={t("mitgliedschaftHinzufuegen")} end={t("austrittEintragen")} removeText={t("mitgliedschaftLoeschenText")}
    fields={(x) => <SelectField label={t("mitgliedsart")} name="typeId" required defaultValue={x?.typeId}>{open(p.settings.types, x?.typeId).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</SelectField>} />;
}

export function Areas(p: Props) {
  const t = useTranslations("mitglieder");
  return <Periods {...p} title={t("abteilungen")} url="areas" items={p.d.areas} name={(x) => x.area} none={t("keineAbteilung")} add={t("abteilungHinzufuegen")} end={t("beenden")} removeText={t("abteilungLoeschenText")}
    fields={() => <SelectField label={t("abteilung")} name="areaId" required>{open(p.settings.areas).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</SelectField>} />;
}

export function Labels({ d, settings, act }: Props) {
  const t = useTranslations("mitglieder");
  const [editing, setEditing] = useState(false);
  const before = new Map(d.labels.map((x) => [x.labelId, x.until]));
  const items = open(settings.labels, [...before.keys()]);
  return (
    <Section title={t("kennzeichen")}>
      {!editing && (d.labels.length === 0 ? <p className={v.lead}>{t("keineKennzeichen")}</p>
        : <GroupedList>{d.labels.map((x) => <Row key={x.labelId} sub={x.until ? t(x.until < d.today ? "galtBis" : "giltBis", { date: dayText(x.until) }) : undefined}>{x.name}</Row>)}</GroupedList>)}
      {editing && (
        <SaveForm label={t("kennzeichenAendern")} onCancel={() => setEditing(false)}
          save={(f) => act(() => api(`/address-entries/${d.id}`, { method: "PATCH", body: { labels: f.getAll("labels").map((x) => ({ labelId: String(x), until: textOf(f, `until-${String(x)}`) })) } }))}>
          <p className={v.lead}>{t("kennzeichenHinweis")}</p>
          {items.map((x) => <LabelField key={x.id} id={x.id} name={x.name} on={before.has(x.id)} until={before.get(x.id) ?? null} />)}
        </SaveForm>
      )}
      {d.canManage && !editing && items.length > 0 && <div className={m.add}><Actions><Button onPress={() => setEditing(true)}>{t("kennzeichenAendern")}</Button></Actions></div>}
    </Section>
  );
}
function LabelField({ id, name, on, until }: { id: string; name: string; on: boolean; until: string | null }) {
  const t = useTranslations("mitglieder");
  const [checked, setChecked] = useState(on);
  return (
    <div className={m.withDate}>
      <label className={m.check}><input type="checkbox" name="labels" value={id} checked={checked} onChange={(e) => setChecked(e.target.checked)} /><span>{name}</span></label>
      {checked && <Field label={t("kennzeichenBis", { name })} name={`until-${id}`} type="date" defaultValue={until ?? ""} />}
    </div>
  );
}

/** Auswahl einer Person aus dem Adressbuch als Formular. */
function PickForm({ label, hint, without, save, onDone }: { label: string; hint?: string; without: string[]; save: (id: string) => Promise<string | null>; onDone: () => void }) {
  const t = useTranslations("mitglieder");
  const [picked, setPicked] = useState<Found | null>(null);
  return (
    <SaveForm label={label} onCancel={onDone} save={async () => (picked ? save(picked.id) : t("personFehlt"))}>
      <Picker label={t("personSuchen")} hint={hint} search={searchPersons(without)} picked={picked} onPick={setPicked} />
    </SaveForm>
  );
}

export function Family({ d, act, run }: Props) {
  const t = useTranslations("mitglieder");
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState<"add" | "name" | null>(null);
  const members = d.family?.members ?? [];
  const patch = (id: string, body: unknown) => api(`/address-entries/${id}`, { method: "PATCH", body });
  return (
    <Section title={d.family ? t("familieName", { name: d.family.name }) : t("familie")} label={t("familie")} anchor="familie">
      {members.length === 0 ? <p className={v.lead}>{t("keineFamilie")}</p> : <GroupedList>{members.map((x) => <Row key={x.id} href={`/mitglieder/${x.id}`}>{x.name}</Row>)}</GroupedList>}
      {/* Die andere Person kommt zu dieser Familie dazu. Ohne Familie entsteht sie mit dem Nachnamen dieser Seite. */}
      {form === "add" && <PickForm label={t("familieHinzufuegen")} hint={t("familieHinweis")} without={[d.id, ...members.map((x) => x.id)]} onDone={() => setForm(null)} save={(id) => act(() => patch(id, { familyWith: d.id }))} />}
      {form === "name" && <SaveForm label={t("familieUmbenennen")} onCancel={() => setForm(null)} save={(f) => act(() => patch(d.id, { familyName: f.get("familyName") }))}>
        <Field label={t("feld.familienname")} name="familyName" required maxLength={60} defaultValue={d.family?.name} /></SaveForm>}
      {d.canManage && form === null && (
        <div className={m.add}><Actions>
          <Button onPress={() => setForm("add")}><Plus size={18} aria-hidden />{t("familieHinzufuegen")}</Button>
          <Button onPress={() => router.push(`/mitglieder/neu?familie=${d.id}`)}>{t("neuePerson")}</Button>
          {d.family && <Button onPress={() => setForm("name")}>{t("familieUmbenennen")}</Button>}
          {d.family && <Button onPress={async () => { if (await confirm({ title: t("ausFamilieFrage", { name: d.name }), message: t("ausFamilieText"), confirm: t("ausFamilie") })) await run(() => patch(d.id, { familyWith: null })); }}>{t("ausFamilie")}</Button>}
        </Actions></div>
      )}
    </Section>
  );
}

/** Sorgeberechtigte eines Kindes, oder die Kinder dieser Person. Erwachsene ohne beides sehen den Abschnitt nicht. */
export function Guardians({ d, act, run }: Props) {
  const t = useTranslations("mitglieder");
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const ids = d.guardians.map((x) => x.id);
  const set = (guardianIds: string[]) => api(`/address-entries/${d.id}`, { method: "PATCH", body: { guardianIds } });
  return (
    <>
      {(d.minor || ids.length > 0) && (
        <Section title={t("sorgeberechtigte")}>
          {ids.length === 0 ? <p className={v.lead}>{t("keineSorgeberechtigten")}</p> : (
            <ul className={v.list}>{d.guardians.map((x) => (
              <li key={x.id} className={v.item}>
                <div className={v.itemMain}><a className={v.itemTitle} href={`/mitglieder/${x.id}`}>{x.name}</a></div>
                {d.canManage && <Button variant="plain" aria-label={t("eintragEntfernen", { name: x.name })} onPress={() => run(() => set(ids.filter((y) => y !== x.id)))}>{t("entfernen")}</Button>}
              </li>
            ))}</ul>
          )}
          {adding && <PickForm label={t("sorgeberechtigteHinzufuegen")} without={[d.id, ...ids]} onDone={() => setAdding(false)} save={(id) => act(() => set([...ids, id]))} />}
          {d.canManage && d.minor && !adding && ids.length < 4 && (
            <div className={m.add}><Actions>
              <Button onPress={() => setAdding(true)}><Plus size={18} aria-hidden />{t("sorgeberechtigteHinzufuegen")}</Button>
              <Button onPress={() => router.push(`/mitglieder/neu?kind=${d.id}`)}>{t("neuePersonSorge")}</Button>
            </Actions></div>
          )}
        </Section>
      )}
      {d.guardianOf.length > 0 && <Section title={t("sorgeberechtigtFuer")}><GroupedList>{d.guardianOf.map((x) => <Row key={x.id} href={`/mitglieder/${x.id}`}>{x.name}</Row>)}</GroupedList></Section>}
    </>
  );
}

/** Verknüpfung mit dem Spieler im Kader. Name und Geburtsdatum kommen dann von dort (Plan F1). */
export function PlayerLink({ d, act, run }: Props) {
  const t = useTranslations("mitglieder");
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Found | null>(null);
  if (!d.playerLinked && !d.canLinkPlayer) return null;
  const set = (playerId: string | null) => api(`/address-entries/${d.id}`, { method: "PATCH", body: { playerId } });
  return (
    <Section title={t("kader")}>
      <p className={v.lead}>{t(d.playerLinked ? "mitSpielerVerknuepft" : "nichtVerknuepft")}</p>
      {d.canLinkPlayer && d.playerLinked && <Actions><Button onPress={async () => {
        if (await confirm({ title: t("spielerTrennenFrage"), message: t("spielerTrennenText"), confirm: t("spielerTrennen") })) await run(() => set(null));
      }}>{t("spielerTrennen")}</Button></Actions>}
      {d.canLinkPlayer && !d.playerLinked && (adding ? (
        <SaveForm label={t("spielerVerknuepfen")} submit={t("spielerVerknuepfen")} onCancel={() => { setAdding(false); setPicked(null); }} save={async () => (picked ? act(() => set(picked.id)) : t("spielerFehlt"))}>
          <Picker label={t("spielerSuchen")} hint={t("verknuepfenHinweis")} search={searchPlayers} picked={picked} onPick={setPicked} />
        </SaveForm>
      ) : <Actions><Button onPress={() => setAdding(true)}>{t("spielerVerknuepfen")}</Button></Actions>)}
    </Section>
  );
}
