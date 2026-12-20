"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Contact, Mail, Phone } from "lucide-react";
import { formatPhone } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { EmptyState, GroupedList, Loading, Notice, Row, SelectField, Shell, WhoSees } from "../../lib/ui";
import { getParam, setParams } from "../../lib/views";
import s from "../ansichten.module.css";
import { STAFF_ROLE_L } from "../../lib/labels";

interface Reach { phone: string | null; email: string | null }
interface Contacts {
  team: { id: string; name: string };
  staff: ({ userId: string; name: string; roles: string[]; title: string | null } & Reach)[];
  families: { playerId: string; player: string; self: Reach | null; parents: ({ name: string } & Reach)[] }[];
  mine: { sharePhone: boolean; shareEmail: boolean };
}
const ROLE_L: Record<string, string> = STAFF_ROLE_L;

/** Telefon und E-Mail als Links (Anruf, Mail). Nur was die Person freigegeben hat, kommt überhaupt vom Server. */
function ReachLinks({ r, who }: { r: Reach | null; who: string }) {
  const tr = useTranslations("kontakte");
  if (!r || (!r.phone && !r.email)) return null;
  return (
    <span className={s.reach}>
      {r.phone && <a href={`tel:${r.phone}`} aria-label={tr("anrufen", { who, v2: formatPhone(r.phone) })}><Phone size={16} aria-hidden />{formatPhone(r.phone)}</a>}
      {r.email && <a href={`mailto:${r.email}`} aria-label={tr("schreiben", { who, email: r.email })}><Mail size={16} aria-hidden />{r.email}</a>}
    </span>
  );
}

/** M10: Kontaktliste je Team. Trainerstab immer mit Name und Aufgabe, Familien nur mit eigener Freigabe. */
export default function Kontakte() {
  const tr = useTranslations("kontakte");
  const me = useMe();
  const teams = me?.teams.filter((t) => t.canViewContacts && !t.archived) ?? [];
  const [team, setTeam] = useState<string | null>(null);
  const [c, setC] = useState<Contacts | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!me || team !== null) return;
    const wanted = getParam("team");
    setTeam(teams.find((t) => t.id === wanted)?.id ?? teams[0]?.id ?? "");
  }, [me, team, teams]);

  useEffect(() => {
    if (!team) return;
    setParams({ team });
    let stale = false;
    setC(null); setError("");
    api<Contacts>(`/teams/${team}/contacts`).then((x) => { if (!stale) setC(x); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [team]);

  return (
    <Shell title={c ? tr("kontakte", { name: c.team.name }) : tr("kontakte2")} area="team">
      {me && teams.length === 0 ? (
        <EmptyState icon={Contact}>{tr("duGehoerstZuKeinem")}</EmptyState>
      ) : (
        <>
          {teams.length > 1 && (
            <div className={s.toolbar}>
              <SelectField label={tr("team")} value={team ?? ""} onChange={(e) => setTeam(e.target.value)}>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </SelectField>
            </div>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          {!c ? (!error && <Loading lines={5} />) : (
            <>
              {!c.mine.sharePhone && !c.mine.shareEmail && (
                <Notice tone="info">{tr("deineEigenenKontaktdatenStehen")}{" "}<a href="/konto/kontakt">{tr("kontaktdaten")}</a>.</Notice>
              )}
              <div className={s.columns}>
                <GroupedList title={tr("trainerstab")}>
                  {c.staff.length === 0 ? <Row>{tr("keinTrainerstabEingetragen")}</Row> : c.staff.map((x) => (
                    <Row key={x.userId} sub={<>{[...x.roles.map((r) => ROLE_L[r] ?? r), x.title].filter(Boolean).join(", ")}<ReachLinks r={x} who={x.name} /></>}>{x.name}</Row>
                  ))}
                </GroupedList>
                <GroupedList title={tr("familien", { length: c.families.length })} footer={<WhoSees>{tr("hierStehtNurWer")}</WhoSees>}>
                  {c.families.length === 0 ? <Row>{tr("nochNiemandHatKontaktdaten")}</Row> : c.families.map((f) => (
                    <Row key={f.playerId} sub={<>
                      {f.self && <span className={s.reachLine}>{tr("selbst")}{" "}<ReachLinks r={f.self} who={f.player} /></span>}
                      {f.parents.map((p) => <span key={p.name} className={s.reachLine}>{p.name} <ReachLinks r={p} who={p.name} /></span>)}
                    </>}>{f.player}</Row>
                  ))}
                </GroupedList>
              </div>
            </>
          )}
        </>
      )}
    </Shell>
  );
}
