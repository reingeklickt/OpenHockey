"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatPhone, type EntryFieldType, type MemberRequestKind, type MemberRequestWanted } from "@openhockey/shared";
import { api } from "../../lib/api";
import { SaveForm } from "../../lib/SaveForm";
import { Actions, Button, Field, GroupedList, Loading, LoadError, Notice, Row, Section, SelectField, StatusPill, Surface, Toggle, WhoSees, useConfirm, useToast } from "../../lib/ui";
import { dayText } from "../partner/parts";
import { addressBody, AddressFields, addressLines, dayOf, extraBody, ExtraFields, extraText, ReachFields, reachBody, type Extra } from "../mitglieder/parts";
import { RequestPill, requestText } from "../mitglieder/requests";
import m from "../mitglieder/mitglieder.module.css";
import s from "../../lib/settings.module.css";
import v from "../verwaltung.module.css";

interface Mine { id: string; name: string; as: "self" | "guardian" }
interface Range { validFrom: string; validTo: string | null }
interface Given { at: string; version: number; text: string }
interface OwnField { id: string; name: string; type: EntryFieldType; options: string[]; editable: boolean; value: string | number | boolean | null }
interface Detail extends Mine {
  firstName: string; lastName: string; birthDate: string | null; memberNumber: string | null; minor: boolean; today: string;
  contact: { street: string | null; postalCode: string | null; city: string | null; country: string; email: string | null; phone: string | null } | null;
  rights: { edit: boolean; editContact: boolean; request: boolean; consent: boolean };
  memberships: (Range & { typeId: string; type: string })[]; areas: (Range & { areaId: string; area: string })[];
  requests: { id: string; kind: MemberRequestKind; wanted: MemberRequestWanted; createdAt: string; status: "open" | "accepted" | "declined"; effectiveOn: string | null; note: string | null; type: string | null; area: string | null }[];
  types: { id: string; name: string }[]; allAreas: { id: string; name: string }[]; fields: OwnField[];
  consents: { id: string; name: string; text: string; version: number; archived: boolean; valid: boolean; given: Given | null; other: boolean }[];
}
type Act = (fn: () => Promise<unknown>, done?: string) => Promise<string | null>;
const runs = (x: Range, today: string) => !x.validTo || x.validTo >= today;

/** M27 Teil C: eigene Mitgliedschaft und die der Kinder. Was änderbar ist, sagt der Server. */
export function Mitgliedschaft() {
  const t = useTranslations("mitgliedschaft");
  const [list, setList] = useState<Mine[] | null>(null);
  const [id, setId] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<Mine[]>("/me/memberships").then((l) => { setList(l); setId((old) => old || (l[0]?.id ?? "")); }).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => { void load(); }, [load]);
  if (error) return <LoadError onRetry={load}>{error}</LoadError>;
  if (!list) return <Loading />;
  if (!list.length) return <Notice>{t("keine")}</Notice>;
  return (
    <>
      {list.length > 1 && <SelectField label={t("wessen")} value={id} onChange={(e) => setId(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.as === "self" ? t("ich", { name: x.name }) : x.name}</option>)}</SelectField>}
      <Entry key={id} id={id} />
    </>
  );
}

function Entry({ id }: { id: string }) {
  const t = useTranslations("mitgliedschaft");
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); return api<Detail>(`/me/memberships/${id}`).then(setD).catch((e: Error) => setError(e.message)); }, [id]);
  useEffect(() => { void load(); }, [load]);
  const act: Act = async (fn, done) => { try { await fn(); toast.show(done ?? t("gespeichert")); await load(); return null; } catch (e) { return (e as Error).message; } };
  if (!d) return error ? <LoadError onRetry={load}>{error}</LoadError> : <Loading />;
  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      <Facts d={d} act={act} />
      <Periods d={d} />
      <Requests d={d} act={act} />
      {d.consents.length > 0 && <Consents d={d} act={act} />}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}

function Facts({ d, act }: { d: Detail; act: Act }) {
  const t = useTranslations("mitgliedschaft");
  const tm = useTranslations("mitglieder");
  const [editing, setEditing] = useState(false);
  const c = d.contact, open = d.fields.filter((f) => f.editable);
  const values: Extra = Object.fromEntries(d.fields.map((f) => [f.id, f.value]));
  const canEdit = d.rights.edit && ((d.rights.editContact && !!c) || open.length > 0);
  if (editing) return (
    <SaveForm label={t("aendern")} onCancel={() => setEditing(false)} save={async (f) => {
      const now: Record<string, unknown> = c && d.rights.editContact ? { ...addressBody(f), ...reachBody(f) } : {};
      const body: Record<string, unknown> = Object.fromEntries(Object.entries(now).filter(([k, x]) => x !== c![k as "city"]));
      const extra = extraBody(f, open, values);
      if (Object.keys(extra).length) body.extra = extra;
      return Object.keys(body).length ? act(() => api(`/me/memberships/${d.id}`, { method: "PATCH", body })) : null;
    }}>
      {c && d.rights.editContact && <><AddressFields x={c} /><ReachFields x={c} /></>}
      <ExtraFields fields={open} values={values} />
    </SaveForm>
  );
  const lines = c ? addressLines(c) : [];
  const none = tm("nichtHinterlegt");
  const facts: [string, React.ReactNode][] = [
    [tm("feld.name"), d.name],
    ...(d.memberNumber ? [[tm("mitgliedsnummer"), d.memberNumber] as [string, React.ReactNode]] : []),
    [tm("feld.geburtsdatum"), d.birthDate ? dayText(d.birthDate) : none],
    ...(c ? [
      [tm("anschrift"), lines.length ? lines.map((l, i) => <span key={l}>{i > 0 && <br />}{l}</span>) : none],
      [tm("feld.email"), c.email ?? none], [tm("feld.telefon"), c.phone ? formatPhone(c.phone) : none],
    ] as [string, React.ReactNode][] : [[t("anschriftUndKontakt"), t("verborgen")] as [string, React.ReactNode]]),
    ...d.fields.map((f): [string, React.ReactNode] => [f.name, f.value === null ? none : extraText(f, f.value, tm)]),
  ];
  return (
    <>
      <Surface className={m.card}>
        <dl className={m.facts}>{facts.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
        {!c && <p className={v.hint}>{t("verborgenText")}</p>}
      </Surface>
      {canEdit ? <Actions><Button onPress={() => setEditing(true)}>{t("aendern")}</Button></Actions> : !d.rights.edit && <p className={v.lead}>{t("jungAendern")}</p>}
    </>
  );
}

function Periods({ d }: { d: Detail }) {
  const t = useTranslations("mitgliedschaft");
  const tm = useTranslations("mitglieder");
  const range = (x: Range) => (x.validTo ? tm("vonBis", { from: dayText(x.validFrom), to: dayText(x.validTo) }) : tm(x.validFrom > d.today ? "abDatum" : "seit", { date: dayText(x.validFrom) }));
  const rows = (items: (Range & { name: string })[]) => items.map((x) => {
    const future = x.validFrom > d.today, ended = !runs(x, d.today);
    return <Row key={`${x.name}${x.validFrom}`} sub={range(x)} value={(future || ended) && <StatusPill tone={future ? "info" : "neutral"}>{tm(future ? "beginntNoch" : "beendet")}</StatusPill>}>{x.name}</Row>;
  });
  return (
    <>
      <Section title={tm("mitgliedschaft")}>
        {d.memberships.length ? <GroupedList>{rows(d.memberships.map((x) => ({ ...x, name: x.type })))}</GroupedList> : <p className={v.lead}>{t("keinMitglied")}</p>}
      </Section>
      {d.areas.length > 0 && <Section title={tm("abteilungen")}><GroupedList>{rows(d.areas.map((x) => ({ ...x, name: x.area })))}</GroupedList></Section>}
    </>
  );
}

function Requests({ d, act }: { d: Detail; act: Act }) {
  const t = useTranslations("mitgliedschaft");
  const tr = useTranslations("mitgliederAntraege");
  const [asking, setAsking] = useState(false);
  return (
    <Section title={t("antraege")}>
      <p className={v.lead}>{t(d.rights.request ? "antraegeText" : "antraegeJung")}</p>
      {d.requests.length > 0 && (
        <ul className={v.list}>{d.requests.map((r) => (
          <li key={r.id} className={v.item}>
            <div className={v.itemMain}>
              <span className={v.itemTitle}>{requestText(tr, r)}</span>
              <span className={v.sub}>{r.status === "accepted" && r.effectiveOn ? tr(r.kind === "exit" || r.wanted.join === false ? "giltBis" : "giltAb", { date: dayText(r.effectiveOn) }) : tr("gestellt", { date: dayOf(r.createdAt) })}</span>
              {r.note && <span className={v.sub}>{tr("begruendungVerein", { note: r.note })}</span>}
            </div>
            <RequestPill status={r.status} />
          </li>
        ))}</ul>
      )}
      {d.rights.request && <div className={m.add}>{asking ? <AskForm d={d} act={act} onDone={() => setAsking(false)} /> : <Actions><Button onPress={() => setAsking(true)}>{t("antragStellen")}</Button></Actions>}</div>}
    </Section>
  );
}

function AskForm({ d, act, onDone }: { d: Detail; act: Act; onDone: () => void }) {
  const t = useTranslations("mitgliedschaft");
  const tm = useTranslations("mitglieder");
  const tr = useTranslations("mitgliederAntraege");
  const confirm = useConfirm();
  const waiting = new Set(d.requests.filter((r) => r.status === "open" && r.kind !== "area").map((r) => r.kind));
  const now = d.memberships.filter((x) => runs(x, d.today)), member = now.length > 0;
  const types = d.types.filter((x) => x.id !== now[0]?.typeId);
  const inAreas = new Map(d.areas.filter((x) => runs(x, d.today)).map((x) => [x.areaId, x.area]));
  const joinable = d.allAreas.filter((x) => !inAreas.has(x.id));
  const kinds = ([["name", true], ["birth_date", true], ["type", member && types.length > 0], ["area", member && joinable.length + inAreas.size > 0], ["exit", member]] as [MemberRequestKind, boolean][])
    .filter(([k, ok]) => ok && !waiting.has(k)).map(([k]) => k);
  const [kind, setKind] = useState<MemberRequestKind | undefined>(kinds[0]);
  async function save(f: FormData) {
    if (!kind) return null;
    const [how, areaId] = String(f.get("area") ?? "").split(":");
    const wanted = kind === "name" ? { firstName: f.get("firstName"), lastName: f.get("lastName") } : kind === "birth_date" ? { birthDate: f.get("birthDate") } : kind === "type" ? { typeId: f.get("typeId") }
      : kind === "area" ? { areaId, join: how === "join" } : { on: f.get("on") };
    if (kind === "exit" && !(await confirm({ title: t("austrittFrage", { name: d.name, date: dayText(String(f.get("on"))) }), message: t("austrittText"), confirm: t("austrittSenden"), danger: true }))) return t("nichtGesendet");
    return act(() => api(`/me/memberships/${d.id}/requests`, { method: "POST", body: { kind, ...wanted } }), t("gesendet"));
  }
  if (!kind) return <><p className={v.lead}>{t("allesOffen")}</p><Actions><Button onPress={onDone}>{tm("schliessen")}</Button></Actions></>;
  return (
    <SaveForm label={t("antragStellen")} submit={t("senden")} onCancel={onDone} save={save}>
      <SelectField label={t("worum")} value={kind} onChange={(e) => setKind(e.target.value as MemberRequestKind)}>{kinds.map((k) => <option key={k} value={k}>{tr(`art.${k}`)}</option>)}</SelectField>
      {kind === "name" && <div className={v.two}>
        <Field label={tm("feld.vorname")} name="firstName" required maxLength={60} defaultValue={d.firstName} />
        <Field label={tm("feld.nachname")} name="lastName" required maxLength={60} defaultValue={d.lastName} />
      </div>}
      {kind === "birth_date" && <Field label={tm("feld.geburtsdatum")} name="birthDate" type="date" min="1900-01-01" max={d.today} required defaultValue={d.birthDate ?? ""} />}
      {kind === "type" && <SelectField label={t("neueArt")} name="typeId" required>{types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectField>}
      {kind === "area" && <SelectField label={tm("abteilung")} name="area" required>
        {joinable.map((x) => <option key={x.id} value={`join:${x.id}`}>{tr("abteilungRein", { area: x.name })}</option>)}
        {[...inAreas].map(([id, name]) => <option key={id} value={`leave:${id}`}>{tr("abteilungRaus", { area: name })}</option>)}
      </SelectField>}
      {kind === "exit" && <Field label={tm("letzterTag")} name="on" type="date" required min={d.today} hint={t("austrittHinweis")} />}
    </SaveForm>
  );
}

function Consents({ d, act }: { d: Detail; act: Act }) {
  const t = useTranslations("mitgliedschaft");
  const confirm = useConfirm();
  const [error, setError] = useState("");
  const put = async (id: string, body: unknown, done: string) => setError(await act(() => api(`/me/memberships/${d.id}/consents/${id}`, { method: "PUT", body }), done) ?? "");
  const self = d.as === "self";
  return (
    <Section title={t("einwilligungen")}>
      <p className={v.lead}>{t("einwilligungenText")}</p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className={s.list}>{d.consents.map((c) => {
        const old = c.given && c.given.version !== c.version;
        const hint = !d.rights.consent ? t(c.valid ? "giltDurchVertretung" : "jungEinwilligung")
          : c.given ? (c.valid ? t("giltSeit", { date: dayOf(c.given.at) }) : t(self ? "fehltVertretung" : "fehltKind"))
            : c.other && d.minor ? t(self ? "vertretungStimmtZu" : "kindStimmtZu") : t("nichtEingewilligt");
        return (
          <div key={c.id}>
            <Surface><p className={`${s.text} ${m.wording}`}>{old ? c.given!.text : c.text}</p></Surface>
            <div className={s.gapTop}><Toggle label={self ? c.name : t("fuerKind", { purpose: c.name, name: d.firstName })} hint={hint} checked={!!c.given} disabled={!d.rights.consent || (!c.given && c.archived)}
              onChange={async (on) => {
                if (on) return put(c.id, { given: true, version: c.version }, t("eingewilligt"));
                if (await confirm({ title: t("widerrufenFrage", { name: c.name }), message: t("widerrufenText"), confirm: t("widerrufen"), danger: true })) await put(c.id, { given: false }, t("widerrufenFertig"));
              }} /></div>
            {old && !c.archived && d.rights.consent && <Notice tone="info">{t("neuerText")}<span className={m.wording}>{c.text}</span>
              <Actions><Button onPress={() => put(c.id, { given: true, version: c.version }, t("eingewilligt"))}>{t("neuemTextZustimmen")}</Button></Actions></Notice>}
          </div>
        );
      })}</div>
    </Section>
  );
}
