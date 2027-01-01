"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { api } from "../../../lib/api";
import { SaveForm } from "../../../lib/SaveForm";
import { Actions, Button, Field, GroupedList, LoadError, Notice, Row, Section, StatusPill, useConfirm, useToast } from "../../../lib/ui";
import { dayOf } from "../parts";
import type { Detail } from "../detail";
import v from "../../verwaltung.module.css";
import m from "../mitglieder.module.css";

interface Area {
  account: { name: string | null; email: string | null } | null; invitedUntil: string | null; invitedEmail: string | null; canInvite: boolean; canUnlink: boolean; selfChangedAt: string | null; keepsAccess: boolean; requests: number;
  consents: { id: string; name: string; valid: boolean; at: string | null; outdated: boolean }[];
}

/** M27 Teil C am Eintrag: Konto, offene Anträge, Einwilligungen und der Hinweis auf eigene Änderungen des Mitglieds. `d` nur, damit der Abschnitt nach jeder Änderung neu lädt. */
export function MemberArea({ d }: { d: Detail }) {
  const t = useTranslations("mitgliederbereich");
  const confirm = useConfirm();
  const toast = useToast();
  const [x, setX] = useState<Area | null>(null);
  const [error, setError] = useState("");
  const [inviting, setInviting] = useState(false);
  const path = `/address-entries/${d.id}`;
  const load = useCallback(() => { setError(""); return api<Area>(`${path}/member-area`).then(setX).catch((e: Error) => setError(e.message)); }, [path]);
  useEffect(() => { void load(); }, [load, d]);
  const act = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.show(done); await load(); return null; } catch (e) { return (e as Error).message; } };
  if (!x) return error ? <LoadError onRetry={load}>{error}</LoadError> : null;
  return (
    <Section title={t("titel")}>
      {error && <Notice tone="error">{error}</Notice>}
      {x.selfChangedAt && <Notice tone="info">{t("selbstGeaendert", { date: dayOf(x.selfChangedAt) })}
        {d.canManage && <div className={m.add}><Actions><Button onPress={async () => { setError(await act(() => api(`${path}/seen`, { method: "POST", body: { until: x.selfChangedAt } }), t("angesehenFertig")) ?? ""); }}>{t("angesehen")}</Button></Actions></div>}</Notice>}
      <p className={v.lead}>{x.account ? (x.account.email ? t("konto", { name: x.account.name ?? "", email: x.account.email }) : t("kontoOhneName")) : x.invitedUntil ? (x.invitedEmail ? t("eingeladenAn", { email: x.invitedEmail, date: dayOf(x.invitedUntil) }) : t("eingeladen", { date: dayOf(x.invitedUntil) })) : t(d.playerLinked ? "ueberAthlet" : "keinKonto")}</p>
      {x.keepsAccess && <p className={v.lead}>{t("behaeltZugang")}</p>}
      {inviting ? (
        <SaveForm label={t("einladen")} submit={t("einladungSenden")} onCancel={() => setInviting(false)} save={(f) => act(() => api(`${path}/invite`, { method: "POST", body: { email: String(f.get("email")).trim() } }), t("einladungGesendet"))}>
          <Field label={t("email")} name="email" type="email" required maxLength={200} autoComplete="off" defaultValue={d.email ?? ""} hint={t("emailHinweis")} />
        </SaveForm>
      ) : (x.canInvite || x.canUnlink) && <Actions>
        {x.canInvite && <Button onPress={() => setInviting(true)}><UserPlus size={18} aria-hidden />{t(x.invitedUntil ? "erneutEinladen" : "einladen")}</Button>}
        {x.canUnlink && <Button onPress={async () => {
          if (await confirm({ title: t("loesenFrage", { name: d.name }), message: t("loesenText"), confirm: t("loesen"), danger: true })) setError(await act(() => api(`${path}/account`, { method: "DELETE" }), t("geloest")) ?? "");
        }}>{t("loesen")}</Button>}
      </Actions>}
      {(x.requests > 0 || x.consents.length > 0) && <div className={m.add}><GroupedList>
        {x.requests > 0 && <Row href={d.canManage ? "/mitglieder/antraege" : undefined}>{t("offeneAntraege", { n: x.requests })}</Row>}
        {x.consents.map((c) => <Row key={c.id} sub={c.at ? t(c.outdated ? "alteFassung" : "erteiltAm", { date: dayOf(c.at) }) : undefined}
          value={<StatusPill tone={c.valid ? "success" : "neutral"}>{t(c.valid ? "gilt" : c.at ? "unvollstaendig" : "nichtErteilt")}</StatusPill>}>{t("einwilligung", { name: c.name })}</Row>)}
      </GroupedList></div>}
    </Section>
  );
}
