"use client";
import { useTranslations } from "next-intl";
import { use, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { APPLICATION_CONFIRM_DAYS, APPLICATION_START_DAYS, GENDERS, MAX_APPLICANTS, isMinorOn } from "@openhockey/shared";
import { api, ApiError } from "../../../lib/api";
import { LanguageSwitch } from "../../../lib/LanguageSettings";
import { newUuid } from "../../../lib/uuid";
import { Actions, Button, Field, Loading, LoadError, Notice, Plain, SelectField } from "../../../lib/ui";
import p from "../../../lib/shell/plain.module.css";
import { ClubTexts } from "../texts";
import m from "../../mitglieder/mitglieder.module.css";
import s from "../aufnahme.module.css";

interface Form { club: string; version: number; statutes: string; privacy: string; types: { id: string; name: string }[]; areas: { id: string; name: string }[]; today: string }
interface Person { key: number; firstName: string; lastName: string; birthDate: string; gender: string; typeId: string; areaIds: string[]; email: string; phone: string }
/** `who`: Schlüssel einer Person aus dem Antrag oder `other` für jemanden, der selbst nicht Mitglied wird. */
interface Guardian { who: string; firstName: string; lastName: string; email: string; phone: string; sameAddress: boolean }
const OTHER = "other";
const person = (key: number, typeId: string, lastName = ""): Person => ({ key, firstName: "", lastName, birthDate: "", gender: "", typeId, areaIds: [], email: "", phone: "" });
const guardian = (): Guardian => ({ who: "", firstName: "", lastName: "", email: "", phone: "", sameAddress: true });

/** M27 Teil D: Mitglied werden, ohne Konto. Wer zustimmen muss und was fehlt, prüft der Server noch einmal (packages/shared/src/member-applications.ts). */
export default function Aufnahme({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const t = useTranslations("aufnahme");
  const tm = useTranslations("mitglieder");
  const [form, setForm] = useState<Form | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [persons, setPersons] = useState<Person[]>([]);
  const [guardians, setGuardians] = useState<Guardian[]>([guardian(), guardian()]);
  const [sole, setSole] = useState(false);
  const next = useRef(1);
  /** Kennung des zuletzt gesendeten Antrags: Unverändert noch einmal gesendet ist es derselbe, mit anderen Angaben ein neuer. */
  const sent = useRef({ id: "", data: "" });
  const url = `/public/membership-applications/${encodeURIComponent(slug)}`;
  const load = useCallback(() => {
    setFailed("");
    return api<Form>(url).then((f) => { setForm(f); setPersons((old) => old.length ? old : [person(0, f.types.length === 1 ? f.types[0]!.id : "")]); })
      .catch((e: Error) => { if (e instanceof ApiError && e.status === 404) setMissing(true); else setFailed(e.message); });
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  const language = <div className={p.language}><LanguageSwitch /></div>;
  if (missing) return <Plain title={t("titelOhne")}><Notice tone="info">{t("nichtDa")}</Notice></Plain>;
  if (!form) return <Plain title={t("titelOhne")}>{failed ? <LoadError onRetry={load}>{failed}</LoadError> : <Loading />}</Plain>;
  if (done) return <Plain title={t("fertigTitel")}><Notice tone="success">{t("fertig")}</Notice><p>{t("fertigText", { days: APPLICATION_CONFIRM_DAYS })}</p></Plain>;

  const minor = (x: Person) => !!x.birthDate && isMinorOn(x.birthDate, form.today), adult = (x: Person) => !!x.birthDate && !minor(x);
  const adults = persons.filter(adult), kids = persons.some(minor), shown = sole ? guardians.slice(0, 1) : guardians;
  const set = (key: number, x: Partial<Person>) => setPersons((all) => all.map((y) => (y.key === key ? { ...y, ...x } : y)));
  const setGuardian = (i: number, x: Partial<Guardian>) => setGuardians((all) => all.map((y, j) => (j === i ? { ...y, ...x } : y)));
  /** Ohne Erwachsene im Antrag gibt es nichts auszuwählen; eine gewählte Person kann inzwischen entfernt oder zu jung sein. */
  const who = (g: Guardian) => !adults.length ? OTHER : g.who === OTHER || adults.some((x) => String(x.key) === g.who) ? g.who : "";
  const nameOf = (x: Person, i: number) => `${x.firstName} ${x.lastName}`.trim() || t("person", { n: i + 1 });
  const last = new Date(Date.parse(form.today) + APPLICATION_START_DAYS * 86_400_000).toISOString().slice(0, 10);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), value = (k: string) => String(f.get(k) ?? "");
    const data = {
      street: value("street"), postalCode: value("postalCode"), city: value("city"), country: value("country"), startsOn: value("startsOn"),
      persons: persons.map(({ key: _, gender, ...x }) => ({ ...x, gender: gender || null })), soleCustody: kids && sole,
      guardians: !kids ? [] : shown.map(({ who: _, ...g }, i) => { const w = who(shown[i]!); return w === OTHER ? g : { person: persons.findIndex((x) => String(x.key) === w) }; }),
    };
    const text = JSON.stringify(data);
    if (sent.current.data !== text) sent.current = { id: newUuid(), data: text };
    setBusy(true); setError("");
    try {
      await api(url, { method: "POST", body: { id: sent.current.id, version: form!.version, accepted: true, website: value("website"), data } });
      setDone(true); window.scrollTo({ top: 0 });
    } catch (x) {
      const err = x as ApiError;
      // Ohne Wartezeit ist es die Notgrenze des Vereins; ihr Text sagt, was zu tun ist.
      setError(err.status === 429 && !err.retryAfterMs && err.body?.message ? err.body.message : err.message);
      // Die Hinweise können sich geändert haben; die Eingaben bleiben stehen.
      if (err.status === 409 || err.status === 400) void load();
    } finally { setBusy(false); }
  }

  return (
    <Plain bare title={t("titel", { club: form.club })} intro={t("einleitung")}>
      <form className={s.form} onSubmit={send} aria-label={t("titel", { club: form.club })}>
        {persons.map((x, i) => (
          <section key={x.key} className={s.part} aria-label={t("person", { n: i + 1 })}>
            <h2>{persons.length > 1 ? t("person", { n: i + 1 }) : t("werWird")}</h2>
            <Field label={tm("feld.vorname")} required maxLength={60} autoComplete={i ? "off" : "given-name"} value={x.firstName} onChange={(e) => set(x.key, { firstName: e.target.value })} />
            <Field label={tm("feld.nachname")} required maxLength={60} autoComplete={i ? "off" : "family-name"} value={x.lastName} onChange={(e) => set(x.key, { lastName: e.target.value })} />
            <Field label={tm("feld.geburtsdatum")} type="date" required min="1900-01-01" max={form.today} autoComplete={i ? "off" : "bday"} value={x.birthDate} onChange={(e) => set(x.key, { birthDate: e.target.value })} />
            <SelectField label={tm("mitgliedsart")} required value={x.typeId} onChange={(e) => set(x.key, { typeId: e.target.value })}>
              <option value="">{t("waehlen")}</option>
              {form.types.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </SelectField>
            {form.areas.length > 0 && <fieldset className={m.choices}>
              <legend>{tm("abteilungen")}</legend>
              {form.areas.map((y) => <label key={y.id} className={s.check}><input type="checkbox" checked={x.areaIds.includes(y.id)}
                onChange={(e) => set(x.key, { areaIds: e.target.checked ? [...x.areaIds, y.id] : x.areaIds.filter((z) => z !== y.id) })} /><span>{y.name}</span></label>)}
            </fieldset>}
            <Field label={t(minor(x) ? "emailOptional" : "email")} type="email" required={!minor(x)} maxLength={200} autoComplete={i ? "off" : "email"} hint={t(minor(x) ? "emailKind" : "emailHinweis")} value={x.email} onChange={(e) => set(x.key, { email: e.target.value })} />
            <Field label={t("telefon")} type="tel" maxLength={40} autoComplete={i ? "off" : "tel"} value={x.phone} onChange={(e) => set(x.key, { phone: e.target.value })} />
            <SelectField label={t("geschlecht")} hint={tm("geschlechtHinweis")} value={x.gender} onChange={(e) => set(x.key, { gender: e.target.value })}>
              <option value="">{tm("keineAngabe")}</option>
              {GENDERS.map((g) => <option key={g} value={g}>{tm(`geschlecht.${g}`)}</option>)}
            </SelectField>
            {persons.length > 1 && <Actions><Button variant="plain" aria-label={t("entfernenName", { name: nameOf(x, i) })} onPress={() => setPersons((all) => all.filter((y) => y.key !== x.key))}>{t("entfernen")}</Button></Actions>}
          </section>
        ))}
        {persons.length < MAX_APPLICANTS && <Actions><Button onPress={() => setPersons((all) => [...all, person(next.current++, form.types.length === 1 ? form.types[0]!.id : "", all.at(-1)?.lastName)])}><Plus size={18} aria-hidden />{t("weitere")}</Button></Actions>}

        <section className={s.part} aria-label={t("anschrift")}>
          <h2>{t("anschrift")}</h2>
          {persons.length > 1 && <p className={s.hint}>{t("anschriftAlle")}</p>}
          <Field label={tm("feld.strasse")} name="street" required maxLength={120} autoComplete="street-address" />
          <div className={s.short}>
            <Field label={tm("feld.plz")} name="postalCode" required maxLength={12} autoComplete="postal-code" />
            <Field label={tm("feld.ort")} name="city" required maxLength={80} autoComplete="address-level2" />
          </div>
          <Field label={tm("feld.land")} name="country" required pattern="[A-Za-z]{2}" title={tm("landHinweis")} hint={tm("landHinweis")} maxLength={2} autoComplete="country" defaultValue="DE" />
          <Field label={t("beginn")} name="startsOn" type="date" required min={form.today} max={last} defaultValue={form.today} hint={t("beginnHinweis")} />
        </section>

        {kids && (
          <section className={s.part} aria-label={t("sorge")}>
            <h2>{t("sorge")}</h2>
            <p className={s.hint}>{t("sorgeText")}</p>
            {shown.map((g, i) => (
              <div key={i} role="group" aria-label={t("sorgePerson", { n: i + 1 })}>
                {shown.length > 1 && <h3>{t("sorgePerson", { n: i + 1 })}</h3>}
                {adults.length > 0 && <SelectField label={t("werIst")} required value={who(g)} onChange={(e) => setGuardian(i, { who: e.target.value })}>
                  <option value="">{t("waehlen")}</option>
                  {adults.map((x) => <option key={x.key} value={x.key}>{nameOf(x, persons.indexOf(x))}</option>)}
                  <option value={OTHER}>{t("andere")}</option>
                </SelectField>}
                {who(g) === OTHER && <>
                  <Field label={tm("feld.vorname")} required maxLength={60} autoComplete="off" value={g.firstName} onChange={(e) => setGuardian(i, { firstName: e.target.value })} />
                  <Field label={tm("feld.nachname")} required maxLength={60} autoComplete="off" value={g.lastName} onChange={(e) => setGuardian(i, { lastName: e.target.value })} />
                  <Field label={t("email")} type="email" required maxLength={200} autoComplete="off" hint={t("emailSorge")} value={g.email} onChange={(e) => setGuardian(i, { email: e.target.value })} />
                  <Field label={t("telefon")} type="tel" maxLength={40} autoComplete="off" value={g.phone} onChange={(e) => setGuardian(i, { phone: e.target.value })} />
                  <label className={s.check}><input type="checkbox" checked={g.sameAddress} onChange={(e) => setGuardian(i, { sameAddress: e.target.checked })} /><span>{t("gleicheAnschrift")}</span></label>
                </>}
              </div>
            ))}
            <label className={s.check}><input type="checkbox" checked={sole} onChange={(e) => setSole(e.target.checked)} /><span>{t("allein")}</span></label>
          </section>
        )}

        <section className={s.part} aria-label={t("hinweise")}>
          <h2>{t("hinweise")}</h2>
          <ClubTexts statutes={form.statutes} privacy={form.privacy} />
          <label className={s.check}><input type="checkbox" required /><span>{t("einverstanden", { club: form.club })}</span></label>
        </section>
        <div className={s.trap} aria-hidden="true"><input name="website" type="text" tabIndex={-1} autoComplete="off" /></div>
        <div className={s.send}>
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="primary" type="submit" isDisabled={busy}>{t("senden")}</Button>
          <p className={s.hint}>{t("danach")}</p>
        </div>
      </form>
      {language}
    </Plain>
  );
}
