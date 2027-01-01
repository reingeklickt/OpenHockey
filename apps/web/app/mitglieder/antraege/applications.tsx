"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { APPLICATION_DECLINED_DAYS, type ApplicationHint } from "@openhockey/shared";
import { api } from "../../../lib/api";
import { useOpenForms } from "../../../lib/open-forms";
import { SaveForm } from "../../../lib/SaveForm";
import { Actions, Button, Field, Notice, Section, SelectField, StatusPill, useConfirm, useToast } from "../../../lib/ui";
import { dayText } from "../../partner/parts";
import { addressLines, dayOf } from "../parts";
import m from "../mitglieder.module.css";
import v from "../../verwaltung.module.css";

interface Person {
  role: "applicant" | "guardian"; name: string; birthDate: string | null; email: string | null; phone: string | null; sameAddress: boolean; minor: boolean; guardian: boolean; typeId: string | null; type: string | null; areas: string[];
  entries: { id: string; name: string; birthDate: string | null; email: string | null; street: string | null; city: string | null; membership: "running" | "ended" | null; memberUntil: string | null; guardians: string[] }[];
  players: { id: string; name: string; birthDate: string }[];
}
interface Application {
  id: string; createdAt: string; completedAt: string; waiting: boolean; deletesAt: string; street: string; postalCode: string; city: string; country: string; startsOn: string;
  hints: ApplicationHint[]; confirmations: { name: string; guardian: boolean; at: string }[]; people: Person[];
}
export interface Applications { today: string; pending: number; types: { id: string; name: string }[]; open: Application[]; declined: { id: string; names: string[]; decidedAt: string; deletesAt: string }[] }

const NEW = "new";

/** M27 Teil D: bestätigte Aufnahmeanträge mit Prüfhinweisen und möglichen Treffern. Annehmen legt Einträge und Mitgliedschaften an. */
export function ApplicationList({ data, reload }: { data: Applications; reload: () => Promise<unknown> }) {
  const t = useTranslations("aufnahmeAntraege");
  const confirm = useConfirm();
  const toast = useToast();
  const forms = useOpenForms();
  const [error, setError] = useState("");
  async function run(fn: () => Promise<unknown>, done: string) {
    setError("");
    try { await fn(); } catch (e) { return (e as Error).message; }
    toast.show(done);
    await reload();
    return null;
  }
  async function decline(x: Application, names: string) {
    if (await confirm({ title: t("ablehnenFrage", { names }), message: t("ablehnenText", { days: APPLICATION_DECLINED_DAYS }), confirm: t("ablehnen"), danger: true })) setError(await run(() => api(`/membership-applications/${x.id}/decline`, { method: "POST" }), t("abgelehnt")) ?? "");
  }
  async function remove(id: string, names: string) {
    if (await confirm({ title: t("loeschenFrage", { names }), message: t("loeschenText"), confirm: t("loeschen"), danger: true })) setError(await run(() => api(`/membership-applications/${id}`, { method: "DELETE" }), t("geloescht")) ?? "");
  }
  return (
    <>
      <Section title={t("titel")}>
        {error && <Notice tone="error">{error}</Notice>}
        <p className={v.lead}>{t(data.open.length ? "einleitung" : "leer")}{data.pending > 0 && ` ${t("unbestaetigt", { n: data.pending })}`}</p>
        {data.open.length > 0 && <ul className={v.list}>{data.open.map((x) => {
          const names = x.people.filter((p) => p.role === "applicant").map((p) => p.name).join(", ");
          return (
            <li key={x.id} className={v.item}>
              <div className={v.itemMain}>
                <span className={v.itemTitle}>{names}</span>
                <span className={v.sub}>{t("zeit", { date: dayOf(x.createdAt), start: dayText(x.startsOn) })}</span>
                <span className={v.sub}>{addressLines(x).join(", ")}</span>
              </div>
              {x.waiting && <StatusPill tone="warning">{t("wartet", { date: dayOf(x.deletesAt) })}</StatusPill>}
              <div className={v.panel}>
                <ul className={m.applicants}>{x.people.map((p, i) => <li key={i}>
                  <strong>{p.name}</strong>
                  <span className={v.sub}>{[p.role === "guardian" ? t("nurSorge") : p.type ?? t("artWeg"), p.birthDate && t(p.minor ? "geborenKind" : "geboren", { date: dayText(p.birthDate) }), p.role === "applicant" && p.guardian && t("auchSorge"), ...p.areas, p.email, p.phone, !p.sameAddress && t("andereAnschrift")].filter(Boolean).join(", ")}</span>
                </li>)}</ul>
                <p className={v.sub}>{t("bestaetigt", { names: x.confirmations.map((c) => t(c.guardian ? "bestaetigtSorge" : "bestaetigtSelbst", { name: c.name, date: dayOf(c.at) })).join(", ") })}</p>
                {x.hints.length > 0 && <Notice tone="warning"><strong>{t("pruefen")}</strong> {x.hints.map((h) => t(`hinweis.${h}`)).join(" ")}</Notice>}
              </div>
              {forms.has(x.id) ? <div className={v.panel}><AcceptForm x={x} names={names} today={data.today} types={data.types} onCancel={() => forms.close(x.id)} save={(body) => run(() => api(`/membership-applications/${x.id}/accept`, { method: "POST", body }), t("angenommen"))} /></div>
                : <Actions>
                  <Button aria-label={`${t("annehmen")}: ${names}`} onPress={() => forms.open(x.id)}>{t("annehmen")}</Button>
                  <Button variant="plain" aria-label={`${t("ablehnen")}: ${names}`} onPress={() => decline(x, names)}>{t("ablehnen")}</Button>
                </Actions>}
            </li>
          );
        })}</ul>}
      </Section>
      {data.declined.length > 0 && (
        <Section title={t("abgelehnte")}>
          <p className={v.lead}>{t("abgelehnteText", { days: APPLICATION_DECLINED_DAYS })}</p>
          <ul className={v.list}>{data.declined.map((x) => {
            const names = x.names.join(", ");
            return <li key={x.id} className={v.item}>
              <div className={v.itemMain}><span className={v.itemTitle}>{names}</span><span className={v.sub}>{t("abgelehntAm", { date: dayOf(x.decidedAt), until: dayOf(x.deletesAt) })}</span></div>
              <Button variant="plain" aria-label={`${t("loeschen")}: ${names}`} onPress={() => remove(x.id, names)}>{t("loeschen")}</Button>
            </li>;
          })}</ul>
        </Section>
      )}
    </>
  );
}

/** Je Person: neuer Eintrag oder ein Treffer. Gibt es Treffer, ist nichts vorausgewählt, damit niemand aus Versehen doppelt entsteht. */
function AcceptForm({ x, names, today, types, save, onCancel }: { x: Application; names: string; today: string; types: Applications["types"]; save: (body: object) => Promise<string | null>; onCancel: () => void }) {
  const t = useTranslations("aufnahmeAntraege");
  // Ein Kind, das der Verein schon kennt: Neue Sorgeberechtigte dürfen danach für das Kind handeln, das bestätigt jemand ausdrücklich.
  const [known, setKnown] = useState<number[]>([]);
  const detail = (e: { birthDate: string | null; street?: string | null; city?: string | null; email?: string | null }) => [e.birthDate && dayText(e.birthDate), e.street, e.city, e.email].filter(Boolean).join(", ");
  return (
    <SaveForm label={`${t("annehmen")}: ${names}`} submit={t("annehmen")} onCancel={onCancel} save={(f) => save({
      startsOn: f.get("startsOn"), checked: f.get("checked") === "on",
      people: x.people.map((p, i) => {
        const [kind, id] = String(f.get(`who-${i}`) ?? NEW).split(":"), typeId = f.get(`type-${i}`);
        return { ...(kind === "entry" ? { entryId: id } : kind === "player" ? { playerId: id } : {}), ...(typeId ? { typeId } : {}) };
      }),
    })}>
      <Field label={t("mitgliedAb")} name="startsOn" type="date" required defaultValue={x.startsOn < today ? today : x.startsOn} />
      {x.people.map((p, i) => (
        <div key={i}>
          {p.role === "applicant" && <SelectField label={t("artVon", { name: p.name })} name={`type-${i}`} required defaultValue={p.typeId ?? ""}>
            {!p.typeId && <option value="">{t("waehlen")}</option>}
            {types.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </SelectField>}
          {p.entries.length + p.players.length > 0 && <>
            <SelectField label={t("eintragVon", { name: p.name })} name={`who-${i}`} required defaultValue="" hint={t("eintragHinweis")} onChange={(ev) => { const old = ev.target.value !== "" && ev.target.value !== NEW; setKnown((l) => [...l.filter((y) => y !== i), ...(old && p.minor ? [i] : [])]); }}>
              <option value="">{t("waehlen")}</option>
              {p.entries.map((e) => <option key={e.id} value={`entry:${e.id}`}>{e.membership === "running" && e.memberUntil ? t("treffer.ending", { name: e.name, detail: detail(e), date: dayText(e.memberUntil) }) : t(e.membership === "running" ? "treffer.running" : e.membership === "ended" ? "treffer.ended" : "treffer.none", { name: e.name, detail: detail(e) })}</option>)}
              {p.players.map((e) => <option key={e.id} value={`player:${e.id}`}>{t("treffer.player", { name: e.name, detail: detail(e) })}</option>)}
              <option value={NEW}>{t("neuerEintrag")}</option>
            </SelectField>
            {p.entries.length > 0 && <p className={v.lead}>{p.entries.map((e, j) => <span key={e.id}>{j > 0 && ", "}<Link href={`/mitglieder/${e.id}`} target="_blank">{t("ansehen", { name: [e.name, e.city].filter(Boolean).join(", ") })}</Link></span>)}</p>}
            {known.includes(i) && <Notice tone="warning">{t("kindBekannt", { name: p.name })} {p.entries.filter((e) => e.guardians.length).map((e) => t("bisherSorge", { name: [e.name, e.city].filter(Boolean).join(", "), names: e.guardians.join(", ") })).join(" ")}</Notice>}
          </>}
        </div>
      ))}
      {x.hints.length + known.length > 0 && <label className={m.check}><input type="checkbox" name="checked" required /><span>{t("geprueft")}</span></label>}
      <p className={v.lead}>{t("annehmenText")}</p>
    </SaveForm>
  );
}
