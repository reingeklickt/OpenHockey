"use client";
import { useTranslations } from "next-intl";
import { use, useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { FileText, Mail, Pencil, Phone, Plus, Trash2, UserRound } from "lucide-react";
import { AGREEMENT_STATUSES, formatPhone, type AgreementStatus } from "@openhockey/shared";
import { api, ApiError } from "../../../lib/api";
import { Actions, Button, EmptyState, Field, GroupedList, Loading, LoadError, Notice, Row, Section, SelectField, Shell, StatusPill, Surface, TextArea, WhoSees, useConfirm, useToast } from "../../../lib/ui";
import { useOpenForms } from "../../../lib/open-forms";
import { dayText, isWebLink, KindField, kindOf, partnerBody, PartnerFields, textOf, useKindLabel, type PartnerFieldValues } from "../parts";
import a from "../../ansichten.module.css";
import v from "../../verwaltung.module.css";
import m from "../partner.module.css";

interface Contact { id: string; name: string; role: string | null; phone: string | null; email: string | null; note: string | null; endsOn: string | null; former: boolean; userId: string | null; invited: boolean }
interface Agreement { id: string; kind: string; title: string; validFrom: string | null; validTo: string | null; content: string | null; filedAt: string | null; status: AgreementStatus; hint: "expired" | "expiring" | null }
interface Detail extends PartnerFieldValues {
  id: string; endsOn: string | null; ended: boolean; upcoming: boolean; today: string;
  canManage: boolean; canEndMemberships: boolean; canInvite: boolean;
  contacts: Contact[]; agreements: Agreement[];
  groups: { id: string; name: string; members: { userId: string; name: string }[] | null }[];
  venues: { id: string; name: string; archived: boolean }[];
}
/** Führt eine Änderung aus und lädt neu. Ergebnis: `null` oder die Fehlermeldung; Formulare zeigen sie bei sich. */
type Act = (fn: () => Promise<unknown>, done?: string) => Promise<string | null>;
/** Wie `Act`, für Knöpfe ohne Formular: Die Meldung steht oben auf der Seite. */
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

/** M22: ein Partner mit Ansprechpersonen, Absprachen und verknüpften Gruppen und Hallen. Was änderbar ist, sagt der Server. */
export default function PartnerSeite({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("partner");
  const kind = useKindLabel("partnerArt");
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<"edit" | "end" | null>(null);
  /** Den Partner gibt es nicht (mehr) oder das Recht fehlt: Ein neuer Versuch hilft nicht. */
  const [missing, setMissing] = useState(false);

  const load = useCallback(() => api<Detail>(`/partners/${id}`).then(setD)
    .catch((e: Error) => { setMissing(e instanceof ApiError && [400, 403, 404].includes(e.status)); setError(e.message); }), [id]);
  useEffect(() => { void load(); }, [load]);
  const act: Act = async (fn, done) => {
    setError("");
    try { await fn(); if (done) toast.show(done); await load(); return null; } catch (e) { return (e as Error).message; }
  };
  const run: Run = async (fn, done) => { const failed = await act(fn, done); if (failed) { setError(failed); window.scrollTo({ top: 0 }); } };
  const back = { href: "/partner", label: t("titel") };
  if (!d) return <Shell title={t("titel")} back={back}>{!error ? <Loading /> : missing ? <Notice tone="error">{error}</Notice>
    : <LoadError onRetry={() => { setError(""); void load(); }}>{error}</LoadError>}</Shell>;

  async function remove() {
    if (!d || !(await confirm({ title: t("loeschenFrage", { name: d.name }), message: t("loeschenText"), confirm: t("loeschen"), danger: true }))) return;
    try { await api(`/partners/${id}`, { method: "DELETE" }); toast.show(t("geloescht")); router.push("/partner"); } catch (e) { setError((e as Error).message); }
  }

  return (
    <Shell title={d.name} back={back}>
      {error && <Notice tone="error">{error}</Notice>}
      {d.ended ? <Notice tone="warning">{t("beendetHinweis", { date: dayText(d.endsOn!) })}</Notice> : d.endsOn && <Notice tone="info">{t("endetAm", { date: dayText(d.endsOn) })}</Notice>}
      {d.upcoming && <Notice tone="info">{t("beginntAm", { date: dayText(d.startsOn!) })}</Notice>}
      <p className={m.meta}>
        {kind(d.kind)}{d.startsOn && !d.upcoming ? `, ${t("seit", { date: dayText(d.startsOn) })}` : ""}
        {d.address && <><br />{d.address}</>}
        {d.website && <><br /><a href={d.website} target="_blank" rel="noopener noreferrer">{d.website}</a></>}
      </p>
      {d.description && <p className={m.text}>{d.description}</p>}
      {d.canManage && open === null && (
        <Actions>
          <Button onPress={() => setOpen("edit")}><Pencil size={18} aria-hidden />{t("bearbeiten")}</Button>
          {d.endsOn ? <Button onPress={() => run(() => api(`/partners/${id}`, { method: "PATCH", body: { endsOn: null } }), t("fortgesetzt"))}>{t("fortsetzen")}</Button>
            : <Button onPress={() => setOpen("end")}>{t("beenden")}</Button>}
          <Button variant="danger" onPress={remove}><Trash2 size={18} aria-hidden />{t("loeschen")}</Button>
        </Actions>
      )}
      {open === "edit" && (
        <SaveForm label={t("bearbeiten")} onCancel={() => setOpen(null)}
          save={(f) => act(() => api(`/partners/${id}`, { method: "PATCH", body: partnerBody(f) }), t("gespeichert"))}><PartnerFields p={d} /></SaveForm>
      )}
      {open === "end" && <EndForm d={d} act={act} onDone={() => setOpen(null)} />}

      <Contacts d={d} act={act} run={run} />
      <Agreements d={d} act={act} run={run} />

      <Section title={t("gruppenUndHallen")}>
        {d.groups.length + d.venues.length === 0 ? <p className={v.lead}>{t("nichtsVerknuepft")}</p> : (
          <GroupedList>
            {d.groups.map((g) => <Row key={g.id} sub={g.members ? t("mitgliederAnzahl", { n: g.members.length }) : t("gruppe")}>{g.name}</Row>)}
            {d.venues.map((x) => <Row key={x.id} sub={t(x.archived ? "halleArchiviert" : "halle")}>{x.name}</Row>)}
          </GroupedList>
        )}
        {d.canManage && <p className={v.hint}>{t("verknuepfenHinweis")}</p>}
      </Section>
      <WhoSees>{t(d.visibility === "club" ? "werSiehtVerein" : "werSieht")}</WhoSees>
    </Shell>
  );
}

/** Formular mit Speichern und Abbrechen; schließt nur, wenn das Speichern geklappt hat. */
function SaveForm({ label, save, onCancel, submit, children }: { label: string; save: (f: FormData) => Promise<string | null>; onCancel: () => void; submit?: string; children: ReactNode }) {
  const t = useTranslations("partner");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const error = await save(f);
    setBusy(false);
    setFailed(error);
    if (error === null) onCancel();
  }
  return (
    <Surface as="form" className={m.form} onSubmit={onSubmit} aria-label={label}>
      {children}
      {failed && <Notice tone="error">{failed}</Notice>}
      <Actions>
        <Button variant="primary" type="submit" isDisabled={busy}>{submit ?? t("speichern")}</Button>
        <Button onPress={onCancel}>{t("abbrechen")}</Button>
      </Actions>
    </Surface>
  );
}

/** Beenden mit Vorschau: Wer in den Gruppen des Partners seinen Zugang verliert, steht vorher mit Namen da. */
function EndForm({ d, act, onDone }: { d: Detail; act: Act; onDone: () => void }) {
  const t = useTranslations("partner");
  const [members, setMembers] = useState(true);
  const affected = d.groups.flatMap((g) => (g.members ?? []).map((x) => ({ key: `${g.id}-${x.userId}`, text: `${x.name} (${g.name})` })));
  const offer = d.canEndMemberships && d.groups.length > 0;
  return (
    <SaveForm label={t("beenden")} submit={t("beenden")} onCancel={onDone}
      save={(f) => act(() => api(`/partners/${d.id}/end`, { method: "PUT", body: { endsOn: f.get("endsOn"), endMemberships: offer && members } }), t("beendetGespeichert"))}>
      <Field label={t("feld.ende")} name="endsOn" type="date" required min={d.startsOn ?? undefined} defaultValue={d.today} hint={t("endeHinweis")} />
      {offer ? (
        <>
          <label className={m.check}><input type="checkbox" checked={members} onChange={(e) => setMembers(e.target.checked)} /><span>{t("amtszeitenBeenden", { groups: d.groups.map((g) => g.name).join(", ") })}</span></label>
          {members && (affected.length ? <ul className={m.names}>{affected.map((x) => <li key={x.key}>{x.text}</li>)}</ul> : <p className={v.lead}>{t("niemandBetroffen")}</p>)}
        </>
      ) : d.groups.length > 0 && <Notice tone="warning">{t("gruppenBleiben")}</Notice>}
    </SaveForm>
  );
}

function Contacts({ d, act, run }: { d: Detail; act: Act; run: Run }) {
  const t = useTranslations("partner");
  const confirm = useConfirm();
  const forms = useOpenForms();
  const url = `/partners/${d.id}/contacts`;
  // Konten stehen nur zur Wahl, wenn die Person Gruppen verwaltet; ein schon verknüpftes bleibt sonst unverändert.
  const accounts = [...new Map(d.groups.flatMap((g) => g.members ?? []).map((x) => [x.userId, x.name])).entries()];
  const sorted = [...d.contacts].sort((x, y) => Number(x.former) - Number(y.former));
  const fields = (c?: Contact) => (
    <>
      <div className={v.two}>
        <Field label={t("feld.name")} name="name" required maxLength={120} defaultValue={c?.name} />
        <Field label={t("feld.funktion")} name="role" maxLength={80} defaultValue={c?.role ?? ""} />
        <Field label={t("feld.telefon")} name="phone" type="tel" maxLength={40} defaultValue={c?.phone ?? ""} />
        <Field label={t("feld.email")} name="email" type="email" maxLength={200} defaultValue={c?.email ?? ""} />
      </div>
      <Field label={t("feld.notiz")} name="note" maxLength={500} defaultValue={c?.note ?? ""} />
      {accounts.length > 0 && (
        <SelectField label={t("feld.konto")} name="userId" hint={t("kontoHinweis")} defaultValue={c?.userId ?? ""}>
          <option value="">{t("keinKonto")}</option>
          {c?.userId && !accounts.some(([uid]) => uid === c.userId) && <option value={c.userId}>{t("verknuepftesKonto")}</option>}
          {accounts.map(([uid, name]) => <option key={uid} value={uid}>{name}</option>)}
        </SelectField>
      )}
      {c && <Field label={t("feld.zustaendigBis")} name="endsOn" type="date" defaultValue={c.endsOn ?? ""} hint={t("zustaendigHinweis")} />}
    </>
  );
  const body = (f: FormData) => ({
    name: String(f.get("name")), role: textOf(f, "role"), phone: textOf(f, "phone"), email: textOf(f, "email"), note: textOf(f, "note"),
    ...(f.has("userId") ? { userId: textOf(f, "userId") } : {}), ...(f.has("endsOn") ? { endsOn: textOf(f, "endsOn") } : {}),
  });
  return (
    <Section title={t("ansprechpersonen")}>
      {sorted.length === 0 && !forms.has("new") && <EmptyState icon={UserRound}>{t("keineAnsprechpersonen")}</EmptyState>}
      {sorted.length > 0 && (
        <ul className={v.list}>
          {sorted.map((c) => (
            <li key={c.id} className={v.item}>
              <div className={v.itemMain}>
                <span className={v.itemTitle}>{c.name}</span>
                {c.role && <span className={v.sub}>{c.role}</span>}
                {(c.phone || c.email) && (
                  <span className={a.reach}>
                    {c.phone && <a href={`tel:${c.phone}`} aria-label={t("anrufen", { name: c.name, phone: formatPhone(c.phone) })}><Phone size={16} aria-hidden />{formatPhone(c.phone)}</a>}
                    {c.email && <a href={`mailto:${c.email}`} aria-label={t("schreiben", { name: c.name, email: c.email })}><Mail size={16} aria-hidden />{c.email}</a>}
                  </span>
                )}
                {c.note && <span className={v.sub}>{c.note}</span>}
              </div>
              <div className={m.pills}>
                {c.former && <StatusPill tone="neutral">{t("frueher")}</StatusPill>}
                {c.userId && <StatusPill tone="info">{t("hatKonto")}</StatusPill>}
                {c.invited && <StatusPill tone="info">{t("einladungOffen")}</StatusPill>}
              </div>
              {d.canManage && !forms.has(c.id) && !forms.has(`invite-${c.id}`) && (
                <Actions>
                  <Button variant="plain" aria-label={t("eintragAendern", { name: c.name })} onPress={() => forms.open(c.id)}>{t("aendern")}</Button>
                  {d.canInvite && !d.ended && !c.former && !c.userId && c.email && d.groups.length > 0 && <Button variant="plain" onPress={() => forms.open(`invite-${c.id}`)}>{t("einladen")}</Button>}
                  <Button variant="plain" aria-label={t("eintragLoeschen", { name: c.name })} onPress={async () => {
                    if (await confirm({ title: t("loeschenFrage", { name: c.name }), message: t("personLoeschenText"), confirm: t("loeschen"), danger: true })) await run(() => api(`${url}/${c.id}`, { method: "DELETE" }));
                  }}>{t("loeschen")}</Button>
                </Actions>
              )}
              {forms.has(c.id) && <div className={v.panel}><SaveForm label={t("eintragAendern", { name: c.name })} onCancel={() => forms.close(c.id)}
                save={(f) => act(() => api(`${url}/${c.id}`, { method: "PATCH", body: body(f) }), t("gespeichert"))}>{fields(c)}</SaveForm></div>}
              {forms.has(`invite-${c.id}`) && (
                <div className={v.panel}>
                  <SaveForm label={t("personEinladen", { name: c.name })} submit={t("einladungSenden")} onCancel={() => forms.close(`invite-${c.id}`)}
                    save={(f) => act(() => api(`${url}/${c.id}/invite`, { method: "POST", body: { groupId: f.get("groupId") } }), t("eingeladen", { name: c.name }))}>
                    <SelectField label={t("gruppe")} name="groupId" hint={t("einladenHinweis")}>{d.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</SelectField>
                  </SaveForm>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {d.canManage && <div className={m.add}>{forms.has("new") ? (
        <SaveForm label={t("personHinzufuegen")} onCancel={() => forms.close("new")} save={(f) => act(() => api(url, { method: "POST", body: body(f) }), t("gespeichert"))}>{fields()}</SaveForm>
      ) : <Actions><Button onPress={() => forms.open("new")}><Plus size={18} aria-hidden />{t("personHinzufuegen")}</Button></Actions>}</div>}
    </Section>
  );
}

const STATUS_TONE: Record<AgreementStatus, "success" | "neutral" | "info"> = { draft: "info", active: "success", ended: "neutral" };

function Agreements({ d, act, run }: { d: Detail; act: Act; run: Run }) {
  const t = useTranslations("partner");
  const kind = useKindLabel("abspracheArt");
  const confirm = useConfirm();
  const forms = useOpenForms();
  const url = `/partners/${d.id}/agreements`;
  const range = (x: Agreement) => (x.validFrom && x.validTo ? t("vonBis", { from: dayText(x.validFrom), to: dayText(x.validTo) }) : x.validFrom ? t("ab", { date: dayText(x.validFrom) }) : x.validTo ? t("bis", { date: dayText(x.validTo) }) : t("unbefristet"));
  const fields = (x?: Agreement) => (
    <>
      <Field label={t("feld.titel")} name="title" required maxLength={120} defaultValue={x?.title} />
      <KindField of="abspracheArt" value={x?.kind} />
      <div className={v.two}>
        <Field label={t("feld.gueltigVon")} name="validFrom" type="date" defaultValue={x?.validFrom ?? ""} />
        <Field label={t("feld.gueltigBis")} name="validTo" type="date" defaultValue={x?.validTo ?? ""} />
      </div>
      <TextArea label={t("feld.inhalt")} name="content" maxLength={5000} rows={5} defaultValue={x?.content ?? ""} hint={t("inhaltHinweis")} />
      <Field label={t("feld.ablage")} name="filedAt" maxLength={300} defaultValue={x?.filedAt ?? ""} hint={t("ablageHinweis")} />
      <SelectField label={t("feld.status")} name="status" defaultValue={x?.status ?? "active"}>{AGREEMENT_STATUSES.map((k) => <option key={k} value={k}>{t(`status.${k}`)}</option>)}</SelectField>
    </>
  );
  const body = (f: FormData) => ({
    title: String(f.get("title")), kind: kindOf(f), validFrom: textOf(f, "validFrom"), validTo: textOf(f, "validTo"), content: textOf(f, "content"), filedAt: textOf(f, "filedAt"), status: String(f.get("status")),
  });
  return (
    <Section title={t("absprachen")}>
      {d.agreements.length === 0 && !forms.has("new") && <EmptyState icon={FileText}>{t("keineAbsprachen")}</EmptyState>}
      {d.agreements.length > 0 && (
        <ul className={v.list}>
          {d.agreements.map((x) => (
            <li key={x.id} className={v.item}>
              <div className={v.itemMain}>
                <span className={v.itemTitle}>{x.title}</span>
                <span className={v.sub}>{kind(x.kind)}, {range(x)}{x.filedAt && <><br />{t.rich("liegtIn", { place: x.filedAt, a: (c) => (isWebLink(x.filedAt!) ? <a href={x.filedAt!} target="_blank" rel="noopener noreferrer">{c}</a> : c) })}</>}</span>
              </div>
              <div className={m.pills}>
                {x.hint ? <StatusPill tone={x.hint === "expired" ? "error" : "warning"}>{t(`hinweis.${x.hint}`)}</StatusPill> : <StatusPill tone={STATUS_TONE[x.status]}>{t(`status.${x.status}`)}</StatusPill>}
              </div>
              {x.content && !forms.has(x.id) && <p className={m.content}>{x.content}</p>}
              {d.canManage && !forms.has(x.id) && (
                <Actions>
                  <Button variant="plain" aria-label={t("eintragAendern", { name: x.title })} onPress={() => forms.open(x.id)}>{t("aendern")}</Button>
                  <Button variant="plain" aria-label={t("eintragLoeschen", { name: x.title })} onPress={async () => {
                    if (await confirm({ title: t("loeschenFrage", { name: x.title }), message: t("abspracheLoeschenText"), confirm: t("loeschen"), danger: true })) await run(() => api(`${url}/${x.id}`, { method: "DELETE" }));
                  }}>{t("loeschen")}</Button>
                </Actions>
              )}
              {forms.has(x.id) && <div className={v.panel}><SaveForm label={t("eintragAendern", { name: x.title })} onCancel={() => forms.close(x.id)}
                save={(f) => act(() => api(`${url}/${x.id}`, { method: "PATCH", body: body(f) }), t("gespeichert"))}>{fields(x)}</SaveForm></div>}
            </li>
          ))}
        </ul>
      )}
      {d.canManage && <div className={m.add}>{forms.has("new") ? (
        <SaveForm label={t("abspracheHinzufuegen")} onCancel={() => forms.close("new")} save={(f) => act(() => api(url, { method: "POST", body: body(f) }), t("gespeichert"))}>{fields()}</SaveForm>
      ) : <Actions><Button onPress={() => forms.open("new")}><Plus size={18} aria-hidden />{t("abspracheHinzufuegen")}</Button></Actions>}</div>}
    </Section>
  );
}
