"use client";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { Plus } from "lucide-react";
import { HEALTH_KINDS, HEALTH_RETENTION_DAYS, healthDatesConflict, type FitnessStatus, type HealthKind } from "@openhockey/shared";
import { api } from "../api";
import { appLocale } from "../locale";
import { Actions, Button, Field, Notice, Section, Segmented, SelectField, StatusPill, Surface, useConfirm, WhoSees } from "../ui";
import h from "./health.module.css";
import { groupAccessLog } from "./log";

interface Treatment { id: string; treatedOn: string; note: string }
interface HealthRecord { id: string; kind: HealthKind; title: string; bodyRegion: string | null; occurredOn: string; note: string; closedOn: string | null; treatments: Treatment[] }
export interface PlayerHealth {
  playerId: string; name: string; canRecord: boolean; status: FitnessStatus | null; until: string | null; consent: boolean;
  records?: HealthRecord[]; log?: { at: string; action: string; by: string | null }[];
}

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
const dateTime = (iso: string) => new Date(iso).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });
const time = (iso: string) => new Date(iso).toLocaleTimeString(appLocale(), { timeStyle: "short" });
/** Kalendertag in der Zeitzone des Geräts, nur als Vergleichsschlüssel (nicht angezeigt). */
const localDay = (iso: string) => { const x = new Date(iso); return `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`; };
/** Heute am Gerät, nicht in UTC: kurz nach Mitternacht läge der Abschluss sonst einen Tag vor dem Beginn. */
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
export const STATUS_TONE = { fit: "success", limited: "warning", unfit: "error" } as const;

/** Spielfähigkeit als Pille (nie nur Farbe). */
export function StatusBadge({ status, until }: { status: FitnessStatus | null; until: string | null }) {
  const t = useTranslations("gesundheit");
  if (!status) return <StatusPill tone="neutral">{t("status.none")}</StatusPill>;
  return <StatusPill tone={STATUS_TONE[status]}>{t(`status.${status}`)}{until ? ` ${t("bis", { datum: day(until) })}` : ""}</StatusPill>;
}

function TextArea({ label, value, onChange, max }: { label: string; value: string; onChange: (v: string) => void; max: number }) {
  const id = useId();
  return (
    <div className={h.field}>
      <label htmlFor={id} className={h.label}>{label}</label>
      <textarea id={id} className={h.text} value={value} onChange={(e) => onChange(e.target.value)} maxLength={max} />
    </div>
  );
}

/**
 * v0.9.0 Teil J: Gesundheit eines Spielers. Mit `health:record` (canRecord) bearbeiten; die betroffene Person sieht ihre Einträge
 * und das Protokoll der Lesezugriffe. Was zurückkommt, entscheidet der Server (Lesen anderer wird dort protokolliert).
 */
export function HealthDetail({ playerId, heading }: { playerId: string; heading?: string }) {
  const t = useTranslations("gesundheit");
  const confirm = useConfirm();
  const [d, setD] = useState<PlayerHealth | null>(null);
  const [error, setError] = useState("");
  /** Wo die Meldung steht: beim Eintrag, im Formular „new“ oder oben. Oben läge sie am Handy außerhalb des Bilds. */
  const [errorAt, setErrorAt] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [status, setStatus] = useState<FitnessStatus>("fit");
  const [until, setUntil] = useState("");
  const [form, setForm] = useState<{ kind: HealthKind; title: string; bodyRegion: string; occurredOn: string; note: string } | null>(null);
  const [treat, setTreat] = useState<{ recordId: string; treatedOn: string; note: string } | null>(null);
  const [dates, setDates] = useState<{ recordId: string; occurredOn: string; closedOn: string; was: Pick<HealthRecord, "occurredOn" | "closedOn"> } | null>(null);
  const load = () => api<PlayerHealth>(`/players/${playerId}/health`).then((x) => { setD(x); setStatus(x.status ?? "fit"); setUntil(x.until ?? ""); }).catch((e) => { setErrorAt(null); setError(e.message); });
  useEffect(() => { load(); }, [playerId]);
  if (!d) return error ? <Notice tone="error">{error}</Notice> : null;

  async function run(fn: () => Promise<unknown>, done?: string, at: string | null = null) {
    setError(""); setMsg(""); setErrorAt(at);
    try { await fn(); if (done) setMsg(done); await load(); return true; } catch (e: any) { setError(e?.message ?? t("fehler")); return false; }
  }
  const saveStatus = () => run(() => api(`/players/${playerId}/health/status`, { method: "PUT", body: { status, until: status === "fit" || !until ? null : until } }), t("gespeichert"));
  const addRecord = async () => {
    if (!form) return;
    if (await run(() => api(`/players/${playerId}/health/records`, { method: "POST", body: { ...form, bodyRegion: form.bodyRegion || null } }), t("eintragAngelegt"), "new")) setForm(null);
  };
  const addTreatment = async () => {
    if (!treat) return;
    if (await run(() => api(`/health/records/${treat.recordId}/treatments`, { method: "POST", body: { treatedOn: treat.treatedOn, note: treat.note } }), t("gespeichert"), treat.recordId)) setTreat(null);
  };
  const saveDates = async () => {
    if (!dates) return;
    const closedOn = dates.closedOn || null;
    // Nur Geändertes senden: Hat inzwischen jemand anders abgeschlossen, bleibt das stehen.
    const body = { ...(dates.occurredOn !== dates.was.occurredOn ? { occurredOn: dates.occurredOn } : {}), ...(closedOn !== dates.was.closedOn ? { closedOn } : {}) };
    if (!Object.keys(body).length) return setDates(null);
    // Ein Abschluss vor Ablauf der Frist löscht den Eintrag beim nächsten stündlichen Löschlauf, z. B. nach einem Zahlendreher im Jahr.
    const cut = new Date(Date.parse(`${today()}T12:00:00Z`) - HEALTH_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10);
    if (closedOn && closedOn <= cut && !(await confirm({ title: t("fristVorbeiTitel"), message: t("fristVorbeiText", { datum: day(closedOn) }), confirm: t("trotzdemSpeichern"), danger: true }))) return;
    if (await run(() => api(`/health/records/${dates.recordId}`, { method: "PATCH", body }), t("gespeichert"), dates.recordId)) setDates(null);
  };
  const datesProblem = !dates ? undefined : healthDatesConflict({ occurredOn: dates.occurredOn, closedOn: dates.closedOn || null }) ? t("abschlussVorBeginn")
    : dates.closedOn > today() ? t("abschlussInZukunft") : undefined;
  const errorFor = (at: string | null) => error && errorAt === at && <Notice tone="error">{error}</Notice>;
  const close = (r: HealthRecord) => run(() => api(`/health/records/${r.id}`, { method: "PATCH", body: { closedOn: r.closedOn ? null : today() } }), t("gespeichert"), r.id);
  const remove = async (r: HealthRecord) => {
    if (await confirm({ title: t("loeschenTitel"), message: t("loeschenText"), confirm: t("loeschen"), danger: true })) await run(() => api(`/health/records/${r.id}`, { method: "DELETE" }), t("geloescht"), r.id);
  };

  return (
    <section className={h.section} aria-label={heading ?? t("vonName", { name: d.name })}>
      {heading !== "" && <h3 className={h.title}>{heading ?? t("vonName", { name: d.name })}</h3>}
      {errorFor(null)}
      {msg && <Notice tone="success">{msg}</Notice>}
      <Section title={t("spielfaehigkeit")} anchor={`spielfaehigkeit-${playerId}`} label={t("spielfaehigkeitVon", { name: d.name })}>
        <Surface>
          <p><StatusBadge status={d.status} until={d.until} /></p>
          {d.canRecord && !d.consent && <p className={h.meta}>{t("ohneEinwilligung")}</p>}
          {d.canRecord && d.consent && (
            <div className={h.form}>
              <Segmented label={t("spielfaehigkeit")} value={status} onChange={setStatus}
                options={(["fit", "limited", "unfit"] as const).map((x) => ({ id: x, label: t(`status.${x}`) }))} />
              {status !== "fit" && <Field label={t("bisVoraussichtlich")} type="date" value={until} onChange={(e) => setUntil(e.target.value)} />}
              <Actions><Button onPress={saveStatus}>{t("statusSpeichern")}</Button></Actions>
            </div>
          )}
        </Surface>
      </Section>
      {d.records && (
        <Section title={t("eintraege")} anchor={`eintraege-${playerId}`} label={t("eintraegeVon", { name: d.name })}>
          <Surface>
            {d.records.length === 0 ? <p className={h.meta}>{t("keineEintraege")}</p> : d.records.map((r) => (
              <article key={r.id} className={h.record} aria-label={r.title}>
                <div className={h.recordHead}>
                  <span className={h.recordTitle}>{r.title}</span>
                  <span className={h.meta}>{t(`art.${r.kind}`)}, {day(r.occurredOn)}{r.bodyRegion ? `, ${r.bodyRegion}` : ""}</span>
                  {r.closedOn ? <StatusPill tone="neutral">{t("abgeschlossenAm", { datum: day(r.closedOn) })}</StatusPill> : <StatusPill tone="info">{t("offen")}</StatusPill>}
                </div>
                {healthDatesConflict(r) && d.canRecord && <Notice tone="warning">{t("datenPruefen")}</Notice>}
                {r.note && <p className={h.note}>{r.note}</p>}
                {r.treatments.length > 0 && <ul className={h.treatments}>{r.treatments.map((x) => <li key={x.id}><span className={h.meta}>{day(x.treatedOn)}:</span> {x.note}</li>)}</ul>}
                {errorFor(r.id)}
                {d.canRecord && d.consent && (
                  treat?.recordId === r.id ? (
                    <div className={h.form}>
                      <Field label={t("behandeltAm")} type="date" value={treat.treatedOn} onChange={(e) => setTreat({ ...treat, treatedOn: e.target.value })} />
                      <TextArea label={t("behandlung")} value={treat.note} onChange={(v) => setTreat({ ...treat, note: v })} max={4000} />
                      <Actions><Button variant="primary" onPress={addTreatment} isDisabled={!treat.note.trim()}>{t("speichern")}</Button><Button onPress={() => setTreat(null)}>{t("abbrechen")}</Button></Actions>
                    </div>
                  ) : dates?.recordId === r.id ? (
                    <div className={h.form}>
                      <Field label={t("seit")} type="date" value={dates.occurredOn} onChange={(e) => setDates({ ...dates, occurredOn: e.target.value })} />
                      <Field label={t("abgeschlossenFeld")} type="date" value={dates.closedOn} error={datesProblem} onChange={(e) => setDates({ ...dates, closedOn: e.target.value })} />
                      <Actions><Button variant="primary" onPress={saveDates} isDisabled={!dates.occurredOn || !!datesProblem}>{t("speichern")}</Button><Button onPress={() => setDates(null)}>{t("abbrechen")}</Button></Actions>
                    </div>
                  ) : (
                    <Actions>
                      <Button onPress={() => setTreat({ recordId: r.id, treatedOn: today(), note: "" })}>{t("behandlungHinzufuegen")}</Button>
                      <Button onPress={() => close(r)}>{r.closedOn ? t("wiederOeffnen") : t("abschliessen")}</Button>
                      <Button onPress={() => setDates({ recordId: r.id, occurredOn: r.occurredOn, closedOn: r.closedOn ?? "", was: r })}>{t("datenAendern")}</Button>
                      <Button variant="danger" onPress={() => remove(r)}>{t("loeschen")}</Button>
                    </Actions>
                  )
                )}
              </article>
            ))}
            {d.canRecord && d.consent && (form ? (
              <div className={h.form}>
                <SelectField label={t("artLabel")} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as HealthKind })}>
                  {HEALTH_KINDS.map((k) => <option key={k} value={k}>{t(`art.${k}`)}</option>)}
                </SelectField>
                <Field label={t("titelLabel")} value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                <Field label={t("koerperregion")} value={form.bodyRegion} maxLength={60} onChange={(e) => setForm({ ...form, bodyRegion: e.target.value })} />
                <Field label={t("seit")} type="date" value={form.occurredOn} onChange={(e) => setForm({ ...form, occurredOn: e.target.value })} />
                <TextArea label={t("notiz")} value={form.note} onChange={(v) => setForm({ ...form, note: v })} max={4000} />
                {errorFor("new")}
                <Actions><Button variant="primary" onPress={addRecord} isDisabled={!form.title.trim() || !form.occurredOn}>{t("eintragSpeichern")}</Button><Button onPress={() => setForm(null)}>{t("abbrechen")}</Button></Actions>
              </div>
            ) : <Actions><Button onPress={() => setForm({ kind: "injury", title: "", bodyRegion: "", occurredOn: today(), note: "" })}><Plus size={18} aria-hidden />{t("neuerEintrag")}</Button></Actions>)}
          </Surface>
          <WhoSees>{d.canRecord ? t("werSiehtEintraegeBerechtigte") : t("werSiehtEintraege")}</WhoSees>
        </Section>
      )}
      {d.log && (
        <Section title={t("protokoll")} anchor={`protokoll-${playerId}`} label={t("protokollVon", { name: d.name })}>
          <Surface>
            {d.log.length === 0 ? <p className={h.meta}>{t("keinZugriff")}</p> : (
              <ul className={h.log}>{groupAccessLog(d.log, localDay).map((l, i) => (
                <li key={i}>
                  {l.count === 1 ? dateTime(l.last) : t("zeitraum", { von: dateTime(l.first), bis: time(l.last) })}: {t(`aktion.${l.action as "view_list"}`)}, {l.by ?? t("unbekannt")}
                  {l.count > 1 && ` ${t("malZugriff", { count: l.count })}`}
                </li>
              ))}</ul>
            )}
          </Surface>
          <WhoSees>{t("protokollHinweis")}</WhoSees>
        </Section>
      )}
    </section>
  );
}
