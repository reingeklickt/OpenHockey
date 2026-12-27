"use client";
import { useTranslations } from "next-intl";
import { Fragment, useEffect, useState } from "react";
import { Mail, Network, Phone } from "lucide-react";
import { formatPhone } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { EmptyState, GroupedList, Loading, Notice, Row, Shell, WhoSees } from "../../lib/ui";
import { useKindLabel } from "../partner/parts";
import a from "../ansichten.module.css";
import { functionText, STAFF_ROLE_L } from "../../lib/labels";

interface Person { userId: string; name: string; phone: string | null; email: string | null }
interface Org {
  groups: { id: string; name: string; description: string | null; teamId: string | null; teamName: string | null; functions: { id: string | null; name: string | null; people: Person[] }[] }[];
  /** M22: laufende Partner mit Sichtbarkeit „alle im Verein“ (Modul Partner). */
  partners: { id: string; name: string; kind: string; website: string | null; contacts: (Omit<Person, "userId"> & { id: string; role: string | null })[] }[];
  teams: { teamId: string; teamName: string; staff: (Person & { role: string; title: string | null })[] }[];
}
const ROLE_L: Record<string, string> = STAFF_ROLE_L;

function Reach({ p }: { p: Omit<Person, "userId"> }) {
  const tr = useTranslations("verein");
  if (!p.phone && !p.email) return null;
  return (
    <span className={a.reach}>
      {p.phone && <a href={`tel:${p.phone}`} aria-label={tr("anrufen", { name: p.name, v2: formatPhone(p.phone) })}><Phone size={16} aria-hidden />{formatPhone(p.phone)}</a>}
      {p.email && <a href={`mailto:${p.email}`} aria-label={tr("schreiben", { name: p.name, email: p.email })}><Mail size={16} aria-hidden />{p.email}</a>}
    </span>
  );
}

/** M11 Teil C: „Wer ist wer“ im Verein. Ämter und Gruppen, die man sehen darf, dazu der Trainerstab der eigenen Teams. */
export default function Verein() {
  const tr = useTranslations("verein");
  const kind = useKindLabel("partnerArt");
  const me = useMe();
  const [org, setOrg] = useState<Org | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!me?.canViewOrg) return;
    api<Org>("/organigramm").then(setOrg).catch((e) => setError(e.message));
  }, [me]);

  if (me && !me.canViewOrg) return <Shell title={tr("werIstWer")}><Notice tone="info">{tr("diesenBereichGibtEs")}</Notice></Shell>;

  const club = org?.groups.filter((g) => !g.teamId) ?? [];
  const teamGroups = org?.groups.filter((g) => g.teamId) ?? [];
  const teamNames = [...new Set([...(org?.teams.map((t) => t.teamName) ?? []), ...teamGroups.map((g) => g.teamName!)])].sort((x, y) => x.localeCompare(y, "de"));

  const group = (g: Org["groups"][number]) => (
    <GroupedList key={g.id} title={g.name} footer={g.description ? <p className={a.groupNote}>{g.description}</p> : undefined}>
      {g.functions.length === 0 ? <Row>{tr("nochNiemandEingetragen")}</Row> : g.functions.flatMap((f) =>
        f.people.map((p) => <Row key={`${f.id}-${p.userId}`} sub={<>{f.name}<Reach p={p} /></>}>{p.name}</Row>))}
    </GroupedList>
  );

  return (
    <Shell title={tr("werIstWer")}>
      <p className={a.lead}>{tr("aemterGruppenUndTrainerstab")}{org && org.partners.length > 0 && <>{" "}{tr("partnerKontakte")}</>}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!org ? (!error && <Loading lines={5} />) : club.length === 0 && teamNames.length === 0 && org.partners.length === 0 ? (
        <EmptyState icon={Network}>{tr("nochKeineAemterOder")}{me?.canManageGroups && <>{" "}{tr("anlegenKannstDuSie")}{" "}<a href="/gruppen">{tr("gruppen")}</a>.</>}</EmptyState>
      ) : (
        <>
          <div className={a.flow}>
          {club.map(group)}
          {teamNames.map((name) => {
            const t = org.teams.find((x) => x.teamName === name);
            return (
              <Fragment key={name}>
                {t && (
                  <GroupedList title={tr("trainerstab", { name })}>
                    {t.staff.map((p) => <Row key={`${p.userId}-${p.role}`} sub={<>{functionText([ROLE_L[p.role] ?? p.role], p.title)}<Reach p={p} /></>}>{p.name}</Row>)}
                  </GroupedList>
                )}
                {teamGroups.filter((g) => g.teamName === name).map((g) => group({ ...g, name: `${name}: ${g.name}` }))}
              </Fragment>
            );
          })}
          {org.partners.map((p) => (
            <GroupedList key={p.id} title={tr("partner", { name: p.name })}>
              <Row sub={p.website ? <a href={p.website} target="_blank" rel="noopener noreferrer">{p.website}</a> : undefined}>{kind(p.kind)}</Row>
              {p.contacts.map((c) => <Row key={c.id} sub={<>{c.role}<Reach p={c} /></>}>{c.name}</Row>)}
            </GroupedList>
          ))}
          </div>
          <WhoSees>{tr("jedeGruppeLegtFest")}{" "}<a href="/konto/kontakt">{tr("kontaktdaten")}</a>{tr("frei")}</WhoSees>
        </>
      )}
    </Shell>
  );
}
