"use client";
import { Fragment, useEffect, useState } from "react";
import { Mail, Network, Phone } from "lucide-react";
import { formatPhone } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { EmptyState, GroupedList, Loading, Notice, Row, Shell, WhoSees } from "../../lib/ui";
import a from "../ansichten.module.css";
import { STAFF_ROLE_L } from "../../lib/labels";

interface Person { userId: string; name: string; phone: string | null; email: string | null }
interface Org {
  groups: { id: string; name: string; description: string | null; teamId: string | null; teamName: string | null; functions: { id: string | null; name: string | null; people: Person[] }[] }[];
  teams: { teamId: string; teamName: string; staff: (Person & { role: string; title: string | null })[] }[];
}
const ROLE_L: Record<string, string> = STAFF_ROLE_L;

function Reach({ p }: { p: Person }) {
  if (!p.phone && !p.email) return null;
  return (
    <span className={a.reach}>
      {p.phone && <a href={`tel:${p.phone}`} aria-label={`${p.name} anrufen: ${formatPhone(p.phone)}`}><Phone size={16} aria-hidden />{formatPhone(p.phone)}</a>}
      {p.email && <a href={`mailto:${p.email}`} aria-label={`${p.name} schreiben: ${p.email}`}><Mail size={16} aria-hidden />{p.email}</a>}
    </span>
  );
}

/** M11 Teil C: „Wer ist wer“ im Verein. Ämter und Gruppen, die man sehen darf, dazu der Trainerstab der eigenen Teams. */
export default function Verein() {
  const me = useMe();
  const [org, setOrg] = useState<Org | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!me?.canViewOrg) return;
    api<Org>("/organigramm").then(setOrg).catch((e) => setError(e.message));
  }, [me]);

  if (me && !me.canViewOrg) return <Shell title="Wer ist wer"><Notice tone="info">Diesen Bereich gibt es in deinem Verein nicht.</Notice></Shell>;

  const club = org?.groups.filter((g) => !g.teamId) ?? [];
  const teamGroups = org?.groups.filter((g) => g.teamId) ?? [];
  const teamNames = [...new Set([...(org?.teams.map((t) => t.teamName) ?? []), ...teamGroups.map((g) => g.teamName!)])].sort((x, y) => x.localeCompare(y, "de"));

  const group = (g: Org["groups"][number]) => (
    <GroupedList key={g.id} title={g.name} footer={g.description ? <p className={a.groupNote}>{g.description}</p> : undefined}>
      {g.functions.length === 0 ? <Row>Noch niemand eingetragen.</Row> : g.functions.flatMap((f) =>
        f.people.map((p) => <Row key={`${f.id}-${p.userId}`} sub={<>{f.name}<Reach p={p} /></>}>{p.name}</Row>))}
    </GroupedList>
  );

  return (
    <Shell title="Wer ist wer">
      <p className={a.lead}>Ämter, Gruppen und Trainerstab im Verein. Telefon und E-Mail stehen nur hier, wenn die Person sie dafür selbst freigegeben hat.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!org ? (!error && <Loading lines={5} />) : club.length === 0 && teamNames.length === 0 ? (
        <EmptyState icon={Network}>Noch keine Ämter oder Gruppen eingetragen.{me?.canManageGroups && <> Anlegen kannst du sie unter <a href="/gruppen">Gruppen</a>.</>}</EmptyState>
      ) : (
        <>
          <div className={a.flow}>
          {club.map(group)}
          {teamNames.map((name) => {
            const t = org.teams.find((x) => x.teamName === name);
            return (
              <Fragment key={name}>
                {t && (
                  <GroupedList title={`${name}: Trainerstab`}>
                    {t.staff.map((p) => <Row key={`${p.userId}-${p.role}`} sub={<>{[ROLE_L[p.role] ?? p.role, p.title].filter(Boolean).join(", ")}<Reach p={p} /></>}>{p.name}</Row>)}
                  </GroupedList>
                )}
                {teamGroups.filter((g) => g.teamName === name).map((g) => group({ ...g, name: `${name}: ${g.name}` }))}
              </Fragment>
            );
          })}
          </div>
          <WhoSees>Jede Gruppe legt fest, wer sie hier sieht: nur die Gruppe selbst, alle im Team oder alle im Verein. Den Trainerstab siehst du für die Teams, zu denen du gehörst. Deine eigenen Kontaktdaten gibst du unter <a href="/konto/kontakt">Kontaktdaten</a> frei.</WhoSees>
        </>
      )}
    </Shell>
  );
}
