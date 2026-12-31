"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ModuleSettings } from "../../lib/ModuleSettings";
import { ExtensionSettings } from "../../lib/ExtensionSettings";
import { FitnessProviders } from "../../lib/FitnessProviders";
import { ConnectionSettings } from "../../lib/ConnectionSettings";
import { TestClubImport } from "../../lib/TestClubImport";
import { ClubColorSetting } from "../../lib/ClubColor";
import { ClubLogoSetting } from "../../lib/ClubLogoSetting";
import { api, useMe } from "../../lib/api";
import { SELF_EDIT_FIELDS, VENUE_KINDS, type SelfEditField } from "@openhockey/shared";
import { slotLabel, useVenues, type IceSlot, type Venue } from "../../lib/Venue";
import { numericDay } from "../../lib/views";
import { Actions, Button, Field, Notice, Section, SelectField, Shell, Surface, Toggle, TwoPane, useConfirm } from "../../lib/ui";
import { SectionLoadError, useSectionLoad } from "../../lib/section-load";
import { partnerIdOf, PartnerSelect, usePartnerOptions } from "../partner/parts";
import s from "../verwaltung.module.css";
import { SELF_EDIT_L, VENUE_KIND_L, weekdayL } from "../../lib/labels";
import { tx } from "../../lib/locale";

/** Vereinseinstellungen (nur Admins): Bereiche (Module), Erinnerungen, Altersgrenze, Spielerprofile, Hallen, Logo, Vereinsfarben, Einwilligungstext. */
export default function Settings() {
  const tr = useTranslations("einstellungen");
  const tf = useTranslations("fitness.cloud");
  const te = useTranslations("erweiterungen");
  const ta = useTranslations("anschluesse");
  const [extensions, setExtensions] = useState(false);
  const me = useMe();
  if (me && !me.isAdmin) return <Shell title={tr("einstellungen")}><Notice tone="error">{tr("nurFuerAdmins")}</Notice></Shell>;
  return (
    <Shell title={tr("einstellungen")} wide>
      <TwoPane index={[tr("bereiche"), tr("erinnerungen"), tr("altersgrenzeFuerEltern"), tr("spielerprofile"), ...(me?.modules.includes("wellness") ? [tr("wellnessTitel")] : []), ...(me?.modules.includes("fitness") ? [tf("einstellungenTitel")] : []), ...(me?.modules.includes("connections") ? [ta("titel")] : []), tr("ehemalige"), ...(me?.modules.includes("venues") ? [tr("hallenUndEisflaechen")] : []), tr("vereinslogo"), tr("vereinsfarbe"), tr("einwilligungDerEltern"), ...(extensions ? [te("titel")] : []), tr("testverein")]}>
      <p className={s.lead}>{tr("giltFuerAlleIm")}{" "}<a href="/admin">{tr("verwaltung")}</a>.</p>
      <ModuleSettings />
      <ReminderSettings />
      <AgeLimitSetting />
      <ProfileSettings />
      {(me?.modules.includes("wellness") || me?.modules.includes("load")) && <WellnessSettings />}
      {me?.modules.includes("fitness") && <FitnessProviders />}
      {me?.modules.includes("connections") && <ConnectionSettings />}
      <FormerReview />
      {me?.modules.includes("venues") && <VenueSettings />}
      <ClubLogoSetting />
      <ClubColorSetting />
      <ConsentText />
      <ExtensionSettings onShown={setExtensions} />
      <TestClubImport />
      </TwoPane>
    </Shell>
  );
}

type Msg = { ok: boolean; text: string } | null;
const Result = ({ msg }: { msg: Msg }) => (msg ? <div className={s.gapTop}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div> : null);

/** Einwilligungstext für Eltern. Jede Änderung erhöht die Version, Eltern stimmen dann neu zu. */
function ConsentText() {
  const tr = useTranslations("einstellungen");
  const [cur, setCur] = useState<{ text: string | null; version: number } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [changed, setChanged] = useState(false);
  const loading = useSectionLoad();
  const load = () => api<{ text: string | null; version: number }>("/club/consent-text").then(setCur).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={tr("einwilligungDerEltern")} label={tr("einwilligungstext")} load={loading} retry={load} />;
  if (!cur) return null;
  return (
    <Section title={tr("einwilligungDerEltern")} label={tr("einwilligungstext")}>
      <Surface as="form" className={s.form} onInput={(e: React.FormEvent<HTMLFormElement>) => setChanged((new FormData(e.currentTarget).get("text") ?? "").toString().trim() !== (cur.text ?? ""))} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const text = String(new FormData(e.currentTarget).get("text") ?? "").trim();
        setMsg(null);
        try { setCur(await api("/club/consent-text", { method: "PUT", body: { text: text || null } })); setChanged(false); setMsg({ ok: true, text: tr("gespeichert") }); } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <p className={s.lead}>{tr("bitteNurEinenRechtlich", { version: cur.version })}</p>
        <label htmlFor="consent-text" className={s.label}>{tr("einwilligungstext")}</label>
        <textarea id="consent-text" name="text" defaultValue={cur.text ?? ""} rows={8} className={s.text} maxLength={10000} />
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>{tr("textSpeichern")}</Button></Actions>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

interface Reminders { rsvpHours: number; helperHours: number; openHours: number; canEdit: boolean }

/** Vorlaufzeiten der Erinnerungen (Stunden vor dem Termin, 0 = aus). Gesendet wird nur tagsüber in Vereinszeit. */
function ReminderSettings() {
  const tr = useTranslations("einstellungen");
  const [cur, setCur] = useState<Reminders | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [changed, setChanged] = useState(false);
  const loading = useSectionLoad();
  const load = () => api<Reminders>("/club/reminders").then(setCur).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={tr("erinnerungen")} load={loading} retry={load} />;
  if (!cur || !cur.canEdit) return null;
  const num = (name: keyof Omit<Reminders, "canEdit">, label: string, who: string) => (
    <Field label={label} name={name} type="number" min={0} max={336} defaultValue={cur[name]} required hint={tr("stundenVorherAn0", { who })} />
  );
  return (
    <Section title={tr("erinnerungen")}>
      <Surface as="form" className={s.form} onInput={() => setChanged(true)} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body = { rsvpHours: Number(f.get("rsvpHours")), helperHours: Number(f.get("helperHours")), openHours: Number(f.get("openHours")) };
        setMsg(null);
        try { setCur(await api("/club/reminders", { method: "PUT", body })); setChanged(false); setMsg({ ok: true, text: tr("gespeichert") }); } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <div className={s.three}>
          {num("rsvpHours", tr("zusageFehlt"), tr("elternSpieler"))}
          {num("helperHours", tr("deinDienst"), tr("eingetragene"))}
          {num("openHours", tr("offeneDienste"), tr("denTrainerstab"))}
        </div>
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>{tr("speichern")}</Button></Actions>
        <p className={s.hint}>{tr("erinnerungenGehenNurZwischen")}</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/**
 * M7: Altersgrenze der Eltern-Stellvertretung. Ab diesem Alter sehen und antworten Eltern nur noch, wenn der Spieler zustimmt.
 * Senken wirkt sofort, deshalb zeigt die Vorschau vor dem Speichern, wie viele Spieler das betrifft.
 */
function AgeLimitSetting() {
  const tr = useTranslations("einstellungen");
  const confirm = useConfirm();
  const [cur, setCur] = useState<{ limit: number; canEdit: boolean } | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [losing, setLosing] = useState<number | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const loading = useSectionLoad();
  const load = () => api<{ limit: number; canEdit: boolean }>("/club/age-limit").then((c) => { setCur(c); setNext(c.limit); }).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    setLosing(null);
    if (!cur || next === null || next >= cur.limit) return;
    api<{ losing: number }>(`/club/age-limit/preview?limit=${next}`).then((r) => setLosing(r.losing)).catch(() => {});
  }, [cur, next]);
  if (loading.error) return <SectionLoadError title={tr("altersgrenzeFuerEltern")} label={tr("altersgrenze")} load={loading} retry={load} />;
  if (!cur || !cur.canEdit || next === null) return null;
  const who = (n: number) => `${n} ${n === 1 ? tr("spieler") : tr("spielern")}`;
  return (
    <Section title={tr("altersgrenzeFuerEltern")} label={tr("altersgrenze")}>
      <Surface as="form" className={s.form} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (losing && !(await confirm({ title: tr("altersgrenzeSenken"), danger: true, confirm: tr("trotzdemSpeichern"), message: tr("beiVerlierenDieEltern", { v1: who(losing) }) }))) return;
        setMsg(null);
        try { const r = await api<{ limit: number; canEdit: boolean }>("/club/age-limit", { method: "PUT", body: { limit: next } }); setCur(r); setMsg({ ok: true, text: tr("gespeichert") }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <SelectField label={tr("elternHandelnStellvertretendBis")} value={next} onChange={(e) => setNext(Number(e.target.value))}>
          {[14, 15, 16, 17, 18].map((n) => <option key={n} value={n}>{tr("jahre", { n })}</option>)}
        </SelectField>
        {losing !== null && losing > 0 && <Notice tone="warning">{tr("beiVerlierenDieEltern2", { v1: who(losing) })}</Notice>}
        <Actions><Button variant="primary" type="submit" isDisabled={next === cur.limit}>{tr("speichern")}</Button></Actions>
        <p className={s.hint}>{tr("bisZuDiesemAlter")}</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

interface ProfileCfg { bodyMetricsEnabled: boolean; selfEditFields: SelfEditField[]; canEdit: boolean }

/**
 * M10: Größe/Gewicht erfassen (Standard aus) und welche Angaben Spieler bzw. Eltern selbst pflegen.
 * Ausschalten von Größe/Gewicht löscht alle erfassten Werte, darum mit Rückfrage.
 */
function ProfileSettings() {
  const tr = useTranslations("einstellungen");
  const confirm = useConfirm();
  const [cur, setCur] = useState<ProfileCfg | null>(null);
  const [body, setBody] = useState(false);
  const [fields, setFields] = useState<SelfEditField[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const reset = (c: ProfileCfg) => { setCur(c); setBody(c.bodyMetricsEnabled); setFields(c.selfEditFields); };
  const loading = useSectionLoad();
  const load = () => api<ProfileCfg>("/club/profile-settings").then(reset).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={tr("spielerprofile")} load={loading} retry={load} />;
  if (!cur || !cur.canEdit) return null;
  const toggleField = (f: SelfEditField, on: boolean) => setFields((x) => (on ? [...x, f] : x.filter((y) => y !== f)));
  const changed = body !== cur.bodyMetricsEnabled || fields.length !== cur.selfEditFields.length || fields.some((f) => !cur.selfEditFields.includes(f));
  return (
    <Section title={tr("spielerprofile")}>
      <Surface as="form" className={s.form} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (cur.bodyMetricsEnabled && !body && !(await confirm({ title: tr("groesseUndGewichtAusschalten"), danger: true, confirm: tr("ausschaltenUndLoeschen"), message: tr("alleErfasstenGroessenUnd") }))) return;
        setMsg(null);
        try {
          const r = await api<ProfileCfg & { cleared: number }>("/club/profile-settings", { method: "PUT", body: { bodyMetricsEnabled: body, selfEditFields: body ? fields : fields.filter((f) => f !== "body") } });
          reset(r);
          // `cleared` zählt Spieler, nicht einzelne Messungen (QA M16 ISSUE-006).
          setMsg({ ok: true, text: r.cleared ? tr("gespeichertGroesseUndGewicht", { v1: r.cleared === 1 ? tr("einesSpielers") : tr("vonSpielern", { cleared: r.cleared }) }) : tr("gespeichert") });
        } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <Toggle label={tr("groesseUndGewichtErfassen")} hint={tr("freiwilligUndBeiKindern")} checked={body} onChange={setBody} />
        <p className={s.label}>{tr("selbstPflegenDuerfenSpieler")}</p>
        {SELF_EDIT_FIELDS.filter((f) => f !== "body" || body).map((f) => (
          <Toggle key={f} label={SELF_EDIT_L[f]} checked={fields.includes(f)} onChange={(on) => toggleField(f, on)} />
        ))}
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>{tr("speichern")}</Button></Actions>
        <p className={s.hint}>{tr("rueckennummernVergibtImmerDer")}</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** v0.9.0 Teil E: Wellness auch für Minderjährige (mit Einwilligung der Eltern). Ausschalten löscht ihre Werte. */
function WellnessSettings() {
  const tr = useTranslations("einstellungen");
  const confirm = useConfirm();
  const [cur, setCur] = useState<{ minors: boolean; canEdit: boolean } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const loading = useSectionLoad();
  const load = () => api<{ minors: boolean; canEdit: boolean }>("/club/wellness-settings").then(setCur).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={tr("wellnessTitel")} load={loading} retry={load} />;
  if (!cur || !cur.canEdit) return null;
  async function change(minors: boolean) {
    if (!minors && !(await confirm({ title: tr("wellnessMinderjaehrigeAus"), danger: true, confirm: tr("ausschaltenUndLoeschen"), message: tr("wellnessMinderjaehrigeAusText") }))) return;
    setMsg(null);
    try {
      const r = await api<{ minors: boolean; canEdit: boolean; cleared: number }>("/club/wellness-settings", { method: "PUT", body: { minors } });
      setCur(r);
      setMsg({ ok: true, text: r.cleared ? tr("wellnessGeloescht", { count: r.cleared }) : tr("gespeichert") });
    } catch (err: any) { setMsg({ ok: false, text: err.message }); }
  }
  return (
    <Section title={tr("wellnessTitel")}>
      <Surface className={s.form}>
        <Toggle label={tr("wellnessMinderjaehrige")} hint={tr("wellnessMinderjaehrigeHinweis")} checked={cur.minors} onChange={change} />
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** M10: Frist, nach der Ehemalige ohne Team als „zur Löschung fällig“ markiert werden. Nur ein Hinweis, nichts passiert automatisch. */
function FormerReview() {
  const tr = useTranslations("einstellungen");
  const [cur, setCur] = useState<{ months: number | null; canEdit: boolean } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [changed, setChanged] = useState(false);
  const loading = useSectionLoad();
  const load = () => api<{ months: number | null; canEdit: boolean }>("/club/former-review").then(setCur).catch(loading.fail);
  useEffect(() => { void load(); }, []);
  if (loading.error) return <SectionLoadError title={tr("ehemalige")} load={loading} retry={load} />;
  if (!cur || !cur.canEdit) return null;
  return (
    <Section title={tr("ehemalige")}>
      <Surface as="form" className={s.form} onInput={() => setChanged(true)} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const v = String(new FormData(e.currentTarget).get("months"));
        setMsg(null);
        try { setCur(await api("/club/former-review", { method: "PUT", body: { months: v === "" ? null : Number(v) } })); setChanged(false); setMsg({ ok: true, text: tr("gespeichert") }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <SelectField label={tr("zurLoeschungVormerkenNach")} name="months" defaultValue={cur.months ?? ""}>
          <option value="">{tr("nieAus")}</option>
          {[12, 24, 36, 60, 120].map((m) => <option key={m} value={m}>{tr("monatenOhneTeam", { m })}</option>)}
        </SelectField>
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>{tr("speichern")}</Button></Actions>
        <p className={s.hint}>{tr("ehemaligeBleibenMitIhrer")}</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** M10: Hallen und Eisflächen. Termine können eine Halle wählen; bei Überschneidung warnt die App. Archivierte Hallen bleiben an alten Terminen. */
function VenueSettings() {
  const tr = useTranslations("einstellungen");
  const { list, reload, loading } = useVenues(true);
  const partners = usePartnerOptions(useMe());
  const [msg, setMsg] = useState<Msg>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [slotsOf, setSlotsOf] = useState<string | null>(null);
  if (loading.error) return <SectionLoadError title={tr("hallenUndEisflaechen")} load={loading} retry={reload} />;
  if (!list || !list.canManage) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); setEditing(null); reload(); return true; } catch (err: any) { setMsg({ ok: false, text: err.message }); return false; }
  };
  const body = (f: FormData) => ({ name: String(f.get("name")), kind: String(f.get("kind")), address: String(f.get("address") ?? "").trim() || null, ...partnerIdOf(f) });
  const fields = (v?: Venue) => (
    <>
      <div className={s.two}>
        <Field label={tr("name")} name="name" required maxLength={100} defaultValue={v?.name} />
        <SelectField label={tr("art")} name="kind" defaultValue={v?.kind ?? "ice"}>{VENUE_KINDS.map((k) => <option key={k} value={k}>{VENUE_KIND_L[k]}</option>)}</SelectField>
      </div>
      <Field label={tr("adresseOptional")} name="address" maxLength={200} defaultValue={v?.address ?? ""} />
      <PartnerSelect options={partners} value={v?.partnerId} />
    </>
  );
  return (
    <Section title={tr("hallenUndEisflaechen")}>
      {list.venues.length > 0 && (
        <ul className={s.list}>
          {list.venues.map((v) => (
            <li key={v.id} className={s.item}>
              <div className={s.itemMain}>
                <span className={s.itemTitle}>{v.name}</span>
                <span className={s.sub}>{VENUE_KIND_L[v.kind]}{v.address ? `, ${v.address}` : ""}{v.archived ? tr("archiviert") : ""}</span>
              </div>
              <Actions>
                <Button variant="plain" onPress={() => { setMsg(null); setEditing(editing === v.id ? null : v.id); }}>{tr("aendern")}</Button>
                {!v.archived && <Button variant="plain" aria-expanded={slotsOf === v.id} onPress={() => { setMsg(null); setSlotsOf(slotsOf === v.id ? null : v.id); }}>{tr("eiszeiten")}</Button>}
                <Button variant="plain" onPress={() => run(() => api(`/venues/${v.id}`, { method: "PATCH", body: { archived: !v.archived } }), v.archived ? tr("wiederAktiv") : tr("archiviertBestehendeTermineBehalten"))}>
                  {v.archived ? tr("wiederAktivieren") : tr("archivieren")}
                </Button>
              </Actions>
              {editing === v.id && (
                <form className={s.panel} aria-label={tr("aendern2", { name: v.name })} onSubmit={async (e) => {
                  e.preventDefault();
                  await run(() => api(`/venues/${v.id}`, { method: "PATCH", body: body(new FormData(e.currentTarget)) }), "Gespeichert.");
                }}>
                  {fields(v)}
                  <Actions><Button variant="primary" type="submit">{tr("speichern")}</Button></Actions>
                </form>
              )}
              {slotsOf === v.id && <IceSlots venue={v} />}
            </li>
          ))}
        </ul>
      )}
      <Surface as="form" className={`${s.form} ${list.venues.length > 0 ? s.gapTop : ""}`} aria-label={tr("halleHinzufuegen")} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (await run(() => api("/venues", { method: "POST", body: body(new FormData(form)) }), tr("halleAngelegt"))) form.reset();
      }}>
        {fields()}
        <Actions><Button variant="primary" type="submit">{tr("halleHinzufuegen")}</Button></Actions>
        <p className={s.hint}>{tr("beimAnlegenEinesTermins")}</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** M10 Teil E: Eiszeit-Blöcke einer Halle, je Team. Wochentag und Uhrzeit in Vereinszeit. */
function IceSlots({ venue }: { venue: Venue }) {
  const tr = useTranslations("einstellungen");
  const me = useMe();
  const confirm = useConfirm();
  const [slots, setSlots] = useState<IceSlot[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = () => api<{ slots: IceSlot[] }>(`/venues/${venue.id}/slots`).then((r) => setSlots(r.slots)).catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { void load(); }, [venue.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const teams = me?.teams.filter((t) => !t.archived) ?? [];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: me?.club?.timezone ?? "Europe/Berlin" }).format(new Date());
  return (
    <div className={s.panel}>
      <p className={s.label}>{tr("eiszeitenIn", { name: venue.name })}</p>
      {slots && slots.length === 0 && <p className={s.inlineHint}>{tr("nochKeineBloeckeOhne")}</p>}
      {slots && slots.length > 0 && (
        <ul className={s.list}>
          {slots.map((x) => (
            <li key={x.id} className={s.item}>
              <div className={s.itemMain}>
                <span className={s.itemTitle}>{slotLabel(x)}, {x.teamName}</span>
                <span className={s.sub}>{tr("ab", { v1: numericDay(x.validFrom) })}{x.validTo ? tx()("allgemein.bisDatum", { date: numericDay(x.validTo) }) : ""}{x.note ? `, ${x.note}` : ""}</span>
              </div>
              <Button variant="plain" aria-label={tr("eiszeitEntfernen", { v1: slotLabel(x), teamName: x.teamName })} onPress={async () => {
                if (!(await confirm({ title: tr("eiszeitEntfernen2"), confirm: tr("entfernen"), message: tr("fuerBestehendeTermineBleiben", { v1: slotLabel(x), teamName: x.teamName }) }))) return;
                setMsg(null);
                try { await api(`/venues/${venue.id}/slots/${x.id}`, { method: "DELETE" }); await load(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
              }}>{tr("entfernen")}</Button>
            </li>
          ))}
        </ul>
      )}
      <form aria-label={tr("eiszeitInHinzufuegen", { name: venue.name })} onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        setMsg(null);
        try {
          await api(`/venues/${venue.id}/slots`, { method: "POST", body: {
            teamId: String(f.get("team")), weekday: Number(f.get("weekday")), startsAt: String(f.get("from")), endsAt: String(f.get("to")),
            validFrom: String(f.get("validFrom")), validTo: String(f.get("validTo") ?? "") || null, note: String(f.get("note") ?? "").trim() || null,
          } });
          setMsg({ ok: true, text: tr("eiszeitAngelegt") });
          await load();
        } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <div className={s.two}>
          <SelectField label={tr("team")} name="team" required>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
          <SelectField label={tr("wochentag")} name="weekday" defaultValue="1">{weekdayL().map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</SelectField>
        </div>
        <div className={s.two}>
          <Field label={tr("beginn")} name="from" type="time" required />
          <Field label={tr("ende")} name="to" type="time" required />
        </div>
        <div className={s.two}>
          <Field label={tr("gueltigAb")} name="validFrom" type="date" required defaultValue={today} />
          <Field label={tr("gueltigBisOptional")} name="validTo" type="date" />
        </div>
        <Field label={tr("notizOptional")} name="note" maxLength={200} hint={tr("zBHalbesEis")} />
        <Actions><Button variant="primary" type="submit">{tr("eiszeitHinzufuegen")}</Button></Actions>
      </form>
      <Result msg={msg} />
    </div>
  );
}
