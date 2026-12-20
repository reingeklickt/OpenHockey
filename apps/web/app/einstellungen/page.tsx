"use client";
import { useEffect, useState } from "react";
import { ModuleSettings } from "../../lib/ModuleSettings";
import { ClubColorSetting } from "../../lib/ClubColor";
import { api, useMe } from "../../lib/api";
import { SELF_EDIT_FIELDS, VENUE_KINDS, type SelfEditField } from "@openhockey/shared";
import { slotLabel, useVenues, type IceSlot, type Venue } from "../../lib/Venue";
import { deDay } from "../../lib/views";
import { Actions, Button, Field, Notice, Section, SelectField, Shell, Surface, Toggle, TwoPane, useConfirm } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { SELF_EDIT_L, VENUE_KIND_L, weekdayL } from "../../lib/labels";

/** Vereinseinstellungen (nur Admins): Bereiche (Module), Erinnerungen, Altersgrenze, Spielerprofile, Hallen, Vereinsfarbe, Einwilligungstext. */
export default function Settings() {
  const me = useMe();
  if (me && !me.isAdmin) return <Shell title="Einstellungen"><Notice tone="error">Nur für Admins.</Notice></Shell>;
  return (
    <Shell title="Einstellungen" wide>
      <TwoPane index={["Bereiche", "Erinnerungen", "Altersgrenze für Eltern", "Spielerprofile", "Ehemalige", ...(me?.modules.includes("venues") ? ["Hallen und Eisflächen"] : []), "Vereinsfarbe", "Einwilligung der Eltern"]}>
      <p className={s.lead}>Gilt für alle im Verein. Personen und Rollen stehen in der <a href="/admin">Verwaltung</a>.</p>
      <ModuleSettings />
      <ReminderSettings />
      <AgeLimitSetting />
      <ProfileSettings />
      <FormerReview />
      {me?.modules.includes("venues") && <VenueSettings />}
      <ClubColorSetting />
      <ConsentText />
      </TwoPane>
    </Shell>
  );
}

type Msg = { ok: boolean; text: string } | null;
const Result = ({ msg }: { msg: Msg }) => (msg ? <div className={s.gapTop}><Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice></div> : null);

/** Einwilligungstext für Eltern. Jede Änderung erhöht die Version, Eltern stimmen dann neu zu. */
function ConsentText() {
  const [cur, setCur] = useState<{ text: string | null; version: number } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [changed, setChanged] = useState(false);
  useEffect(() => { api<{ text: string | null; version: number }>("/club/consent-text").then(setCur).catch(() => {}); }, []);
  if (!cur) return null;
  return (
    <Section title="Einwilligung der Eltern" label="Einwilligungstext">
      <Surface as="form" className={s.form} onInput={(e: React.FormEvent<HTMLFormElement>) => setChanged((new FormData(e.currentTarget).get("text") ?? "").toString().trim() !== (cur.text ?? ""))} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const text = String(new FormData(e.currentTarget).get("text") ?? "").trim();
        setMsg(null);
        try { setCur(await api("/club/consent-text", { method: "PUT", body: { text: text || null } })); setChanged(false); setMsg({ ok: true, text: "Gespeichert." }); } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <p className={s.lead}>Bitte nur einen rechtlich geprüften Text verwenden. Ohne Text wird keine Einwilligung abgefragt. Jede Änderung erhöht die Version (jetzt {cur.version}); Eltern sehen dann „noch nicht eingewilligt“.</p>
        <label htmlFor="consent-text" className={s.label}>Einwilligungstext</label>
        <textarea id="consent-text" name="text" defaultValue={cur.text ?? ""} rows={8} className={s.text} maxLength={10000} />
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>Text speichern</Button></Actions>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

interface Reminders { rsvpHours: number; helperHours: number; openHours: number; canEdit: boolean }

/** Vorlaufzeiten der Erinnerungen (Stunden vor dem Termin, 0 = aus). Gesendet wird nur tagsüber in Vereinszeit. */
function ReminderSettings() {
  const [cur, setCur] = useState<Reminders | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [changed, setChanged] = useState(false);
  useEffect(() => { api<Reminders>("/club/reminders").then(setCur).catch(() => {}); }, []);
  if (!cur || !cur.canEdit) return null;
  const num = (name: keyof Omit<Reminders, "canEdit">, label: string, who: string) => (
    <Field label={label} name={name} type="number" min={0} max={336} defaultValue={cur[name]} required hint={`Stunden vorher, an ${who}. 0 = aus`} />
  );
  return (
    <Section title="Erinnerungen">
      <Surface as="form" className={s.form} onInput={() => setChanged(true)} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body = { rsvpHours: Number(f.get("rsvpHours")), helperHours: Number(f.get("helperHours")), openHours: Number(f.get("openHours")) };
        setMsg(null);
        try { setCur(await api("/club/reminders", { method: "PUT", body })); setChanged(false); setMsg({ ok: true, text: "Gespeichert." }); } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <div className={s.three}>
          {num("rsvpHours", "Zusage fehlt", "Eltern/Spieler")}
          {num("helperHours", "Dein Dienst", "Eingetragene")}
          {num("openHours", "Offene Dienste", "den Trainerstab")}
        </div>
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>Speichern</Button></Actions>
        <p className={s.hint}>Erinnerungen gehen nur zwischen 8 und 21 Uhr raus und nie später als 2 Stunden vor Beginn. Jede Person kann sie in den eigenen Benachrichtigungs-Einstellungen abbestellen.</p>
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
  const confirm = useConfirm();
  const [cur, setCur] = useState<{ limit: number; canEdit: boolean } | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [losing, setLosing] = useState<number | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => { api<{ limit: number; canEdit: boolean }>("/club/age-limit").then((c) => { setCur(c); setNext(c.limit); }).catch(() => {}); }, []);
  useEffect(() => {
    setLosing(null);
    if (!cur || next === null || next >= cur.limit) return;
    api<{ losing: number }>(`/club/age-limit/preview?limit=${next}`).then((r) => setLosing(r.losing)).catch(() => {});
  }, [cur, next]);
  if (!cur || !cur.canEdit || next === null) return null;
  const who = (n: number) => `${n} ${n === 1 ? "Spieler" : "Spielern"}`;
  return (
    <Section title="Altersgrenze für Eltern" label="Altersgrenze">
      <Surface as="form" className={s.form} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (losing && !(await confirm({ title: "Altersgrenze senken?", danger: true, confirm: "Trotzdem speichern", message: `Bei ${who(losing)} verlieren die Eltern sofort den Zugriff.` }))) return;
        setMsg(null);
        try { const r = await api<{ limit: number; canEdit: boolean }>("/club/age-limit", { method: "PUT", body: { limit: next } }); setCur(r); setMsg({ ok: true, text: "Gespeichert." }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <SelectField label="Eltern handeln stellvertretend bis" value={next} onChange={(e) => setNext(Number(e.target.value))}>
          {[14, 15, 16, 17, 18].map((n) => <option key={n} value={n}>{n} Jahre</option>)}
        </SelectField>
        {losing !== null && losing > 0 && <Notice tone="warning">Bei {who(losing)} verlieren die Eltern sofort den Zugriff, weil noch keine Zustimmung vorliegt.</Notice>}
        <Actions><Button variant="primary" type="submit" isDisabled={next === cur.limit}>Speichern</Button></Actions>
        <p className={s.hint}>Bis zu diesem Alter sagen Eltern für ihre Kinder zu. Ab dem Geburtstag entscheidet der Spieler mit eigenem Konto, ob seine Eltern weiter sehen und antworten dürfen. Eigene Spielerkonten gibt es ab 14. Die Eltern bekommen 30 Tage vorher eine Mail.</p>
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
  const confirm = useConfirm();
  const [cur, setCur] = useState<ProfileCfg | null>(null);
  const [body, setBody] = useState(false);
  const [fields, setFields] = useState<SelfEditField[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const reset = (c: ProfileCfg) => { setCur(c); setBody(c.bodyMetricsEnabled); setFields(c.selfEditFields); };
  useEffect(() => { api<ProfileCfg>("/club/profile-settings").then(reset).catch(() => {}); }, []);
  if (!cur || !cur.canEdit) return null;
  const toggleField = (f: SelfEditField, on: boolean) => setFields((x) => (on ? [...x, f] : x.filter((y) => y !== f)));
  const changed = body !== cur.bodyMetricsEnabled || fields.length !== cur.selfEditFields.length || fields.some((f) => !cur.selfEditFields.includes(f));
  return (
    <Section title="Spielerprofile">
      <Surface as="form" className={s.form} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (cur.bodyMetricsEnabled && !body && !(await confirm({ title: "Größe und Gewicht ausschalten?", danger: true, confirm: "Ausschalten und löschen", message: "Alle erfassten Größen und Gewichte im Verein werden gelöscht." }))) return;
        setMsg(null);
        try {
          const r = await api<ProfileCfg & { cleared: number }>("/club/profile-settings", { method: "PUT", body: { bodyMetricsEnabled: body, selfEditFields: body ? fields : fields.filter((f) => f !== "body") } });
          reset(r);
          // `cleared` zählt Spieler, nicht einzelne Messungen (QA M16 ISSUE-006).
          setMsg({ ok: true, text: r.cleared ? `Gespeichert. Größe und Gewicht ${r.cleared === 1 ? "eines Spielers" : `von ${r.cleared} Spielern`} gelöscht.` : "Gespeichert." });
        } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <Toggle label="Größe und Gewicht erfassen" hint="Freiwillig und bei Kindern heikel. Sehen nur Trainerstab, Verein und die Familie." checked={body} onChange={setBody} />
        <p className={s.label}>Selbst pflegen dürfen Spieler mit eigenem Konto und Eltern:</p>
        {SELF_EDIT_FIELDS.filter((f) => f !== "body" || body).map((f) => (
          <Toggle key={f} label={SELF_EDIT_L[f]} checked={fields.includes(f)} onChange={(on) => toggleField(f, on)} />
        ))}
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>Speichern</Button></Actions>
        <p className={s.hint}>Rückennummern vergibt immer der Trainerstab. Eigene Kontaktdaten pflegt jede Person selbst unter „Mein Konto“.</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** M10: Frist, nach der Ehemalige ohne Team als „zur Löschung fällig“ markiert werden. Nur ein Hinweis, nichts passiert automatisch. */
function FormerReview() {
  const [cur, setCur] = useState<{ months: number | null; canEdit: boolean } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [changed, setChanged] = useState(false);
  useEffect(() => { api<{ months: number | null; canEdit: boolean }>("/club/former-review").then(setCur).catch(() => {}); }, []);
  if (!cur || !cur.canEdit) return null;
  return (
    <Section title="Ehemalige">
      <Surface as="form" className={s.form} onInput={() => setChanged(true)} onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const v = String(new FormData(e.currentTarget).get("months"));
        setMsg(null);
        try { setCur(await api("/club/former-review", { method: "PUT", body: { months: v === "" ? null : Number(v) } })); setChanged(false); setMsg({ ok: true, text: "Gespeichert." }); }
        catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <SelectField label="Zur Löschung vormerken nach" name="months" defaultValue={cur.months ?? ""}>
          <option value="">nie (aus)</option>
          {[12, 24, 36, 60, 120].map((m) => <option key={m} value={m}>{m} Monaten ohne Team</option>)}
        </SelectField>
        <Actions><Button variant="primary" type="submit" isDisabled={!changed}>Speichern</Button></Actions>
        <p className={s.hint}>Ehemalige bleiben mit ihrer Historie sichtbar. Nach dieser Frist erscheinen sie unter Stammdaten als „Löschung fällig“; Admins prüfen und anonymisieren gesammelt. Die passende Frist legt der Verein mit seiner Datenschutzprüfung fest.</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** M10: Hallen und Eisflächen. Termine können eine Halle wählen; bei Überschneidung warnt die App. Archivierte Hallen bleiben an alten Terminen. */
function VenueSettings() {
  const { list, reload } = useVenues(true);
  const [msg, setMsg] = useState<Msg>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [slotsOf, setSlotsOf] = useState<string | null>(null);
  if (!list || !list.canManage) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); setEditing(null); reload(); return true; } catch (err: any) { setMsg({ ok: false, text: err.message }); return false; }
  };
  const body = (f: FormData) => ({ name: String(f.get("name")), kind: String(f.get("kind")), address: String(f.get("address") ?? "").trim() || null });
  const fields = (v?: Venue) => (
    <>
      <div className={s.two}>
        <Field label="Name" name="name" required maxLength={100} defaultValue={v?.name} />
        <SelectField label="Art" name="kind" defaultValue={v?.kind ?? "ice"}>{VENUE_KINDS.map((k) => <option key={k} value={k}>{VENUE_KIND_L[k]}</option>)}</SelectField>
      </div>
      <Field label="Adresse (optional)" name="address" maxLength={200} defaultValue={v?.address ?? ""} />
    </>
  );
  return (
    <Section title="Hallen und Eisflächen">
      {list.venues.length > 0 && (
        <ul className={s.list}>
          {list.venues.map((v) => (
            <li key={v.id} className={s.item}>
              <div className={s.itemMain}>
                <span className={s.itemTitle}>{v.name}</span>
                <span className={s.sub}>{VENUE_KIND_L[v.kind]}{v.address ? `, ${v.address}` : ""}{v.archived ? ", archiviert" : ""}</span>
              </div>
              <Actions>
                <Button variant="plain" onPress={() => { setMsg(null); setEditing(editing === v.id ? null : v.id); }}>Ändern</Button>
                {!v.archived && <Button variant="plain" aria-expanded={slotsOf === v.id} onPress={() => { setMsg(null); setSlotsOf(slotsOf === v.id ? null : v.id); }}>Eiszeiten</Button>}
                <Button variant="plain" onPress={() => run(() => api(`/venues/${v.id}`, { method: "PATCH", body: { archived: !v.archived } }), v.archived ? "Wieder aktiv." : "Archiviert. Bestehende Termine behalten die Halle.")}>
                  {v.archived ? "Wieder aktivieren" : "Archivieren"}
                </Button>
              </Actions>
              {editing === v.id && (
                <form className={s.panel} aria-label={`${v.name} ändern`} onSubmit={async (e) => {
                  e.preventDefault();
                  await run(() => api(`/venues/${v.id}`, { method: "PATCH", body: body(new FormData(e.currentTarget)) }), "Gespeichert.");
                }}>
                  {fields(v)}
                  <Actions><Button variant="primary" type="submit">Speichern</Button></Actions>
                </form>
              )}
              {slotsOf === v.id && <IceSlots venue={v} />}
            </li>
          ))}
        </ul>
      )}
      <Surface as="form" className={`${s.form} ${list.venues.length > 0 ? s.gapTop : ""}`} aria-label="Halle hinzufügen" onSubmit={async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (await run(() => api("/venues", { method: "POST", body: body(new FormData(form)) }), "Halle angelegt.")) form.reset();
      }}>
        {fields()}
        <Actions><Button variant="primary" type="submit">Halle hinzufügen</Button></Actions>
        <p className={s.hint}>Beim Anlegen eines Termins lässt sich die Halle wählen. Ist sie zu dieser Zeit schon belegt, zeigt die App eine Warnung; anlegen geht trotzdem (zum Beispiel bei geteiltem Eis). Im Kalender lässt sich nach Halle filtern. Unter „Eiszeiten“ teilt ihr feste Blöcke den Teams zu; Termine außerhalb der eigenen Blöcke bekommen dann ebenfalls eine Warnung.</p>
      </Surface>
      <Result msg={msg} />
    </Section>
  );
}

/** M10 Teil E: Eiszeit-Blöcke einer Halle, je Team. Wochentag und Uhrzeit in Vereinszeit. */
function IceSlots({ venue }: { venue: Venue }) {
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
      <p className={s.label}>Eiszeiten in {venue.name}</p>
      {slots && slots.length === 0 && <p className={s.inlineHint}>Noch keine Blöcke. Ohne Blöcke prüft die App nur Überschneidungen.</p>}
      {slots && slots.length > 0 && (
        <ul className={s.list}>
          {slots.map((x) => (
            <li key={x.id} className={s.item}>
              <div className={s.itemMain}>
                <span className={s.itemTitle}>{slotLabel(x)}, {x.teamName}</span>
                <span className={s.sub}>ab {deDay(x.validFrom)}{x.validTo ? ` bis ${deDay(x.validTo)}` : ""}{x.note ? `, ${x.note}` : ""}</span>
              </div>
              <Button variant="plain" aria-label={`Eiszeit ${slotLabel(x)} ${x.teamName} entfernen`} onPress={async () => {
                if (!(await confirm({ title: "Eiszeit entfernen?", confirm: "Entfernen", message: `${slotLabel(x)} für ${x.teamName}. Bestehende Termine bleiben.` }))) return;
                setMsg(null);
                try { await api(`/venues/${venue.id}/slots/${x.id}`, { method: "DELETE" }); await load(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
              }}>Entfernen</Button>
            </li>
          ))}
        </ul>
      )}
      <form aria-label={`Eiszeit in ${venue.name} hinzufügen`} onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        setMsg(null);
        try {
          await api(`/venues/${venue.id}/slots`, { method: "POST", body: {
            teamId: String(f.get("team")), weekday: Number(f.get("weekday")), startsAt: String(f.get("from")), endsAt: String(f.get("to")),
            validFrom: String(f.get("validFrom")), validTo: String(f.get("validTo") ?? "") || null, note: String(f.get("note") ?? "").trim() || null,
          } });
          setMsg({ ok: true, text: "Eiszeit angelegt." });
          await load();
        } catch (err: any) { setMsg({ ok: false, text: err.message }); }
      }}>
        <div className={s.two}>
          <SelectField label="Team" name="team" required>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
          <SelectField label="Wochentag" name="weekday" defaultValue="1">{weekdayL().map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</SelectField>
        </div>
        <div className={s.two}>
          <Field label="Beginn" name="from" type="time" required />
          <Field label="Ende" name="to" type="time" required />
        </div>
        <div className={s.two}>
          <Field label="Gültig ab" name="validFrom" type="date" required defaultValue={today} />
          <Field label="Gültig bis (optional)" name="validTo" type="date" />
        </div>
        <Field label="Notiz (optional)" name="note" maxLength={200} hint="z. B. halbes Eis" />
        <Actions><Button variant="primary" type="submit">Eiszeit hinzufügen</Button></Actions>
      </form>
      <Result msg={msg} />
    </div>
  );
}
