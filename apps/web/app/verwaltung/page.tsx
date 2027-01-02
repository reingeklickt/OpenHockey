"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { CircleCheck } from "lucide-react";
import type { AdminAuditEntry } from "@openhockey/shared";
import { api, type Me } from "../../lib/api";
import { GroupedList, Loading, LoadError, Row, Stat, Stats, WhoSees } from "../../lib/ui";
import { ADMIN_ENTRIES, ADMIN_SECTIONS } from "../../lib/shell/admin-nav";
import { AdminPage } from "./AdminPage";
import { AuditList } from "./AuditList";
import type { AdminStatus } from "./status";
import z from "./zentrale.module.css";

/** Wohin jede offene Aufgabe führt, in der Reihenfolge der Dringlichkeit. */
const TODO: [keyof AdminStatus["todo"], string][] = [
  ["failedMails", "/admin"], ["erasureRequests", "/stammdaten"], ["adminsWithoutTwoFactor", "/admin?role=admin"], ["transfers", "/transfers"], ["memberRequests", "/mitglieder/antraege"], ["expiredInvitations", "/admin"],
  ["teamsWithoutStaff", "/stammdaten"], ["reviewDue", "/stammdaten"], ["singleAdmin", "/admin"],
];

/** Übersicht der Verwaltung: zuerst, was zu tun ist, dann Zahlen, alle Bereiche und die letzten Änderungen. */
export default function Verwaltung() {
  const t = useTranslations("nav.eintrag");
  return <AdminPage title={t("verwaltung")} wide>{(me) => <Overview me={me} />}</AdminPage>;
}

function Overview({ me }: { me: Me }) {
  const t = useTranslations("verwaltungszentrale");
  const tn = useTranslations("nav.eintrag");
  const ts = useTranslations("vereinsbereich.sub");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [changes, setChanges] = useState<AdminAuditEntry[]>([]);
  const [error, setError] = useState("");
  const load = () => Promise.all([api<AdminStatus>("/admin/status"), api<{ entries: AdminAuditEntry[] }>("/admin/audit?limit=5")])
    .then(([a, b]) => { setStatus(a); setChanges(b.entries); setError(""); }).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);
  const todo = status ? TODO.filter(([k]) => status.todo[k] > 0) : [];
  return (
    <>
      {error ? <LoadError onRetry={load}>{error}</LoadError> : !status ? <Loading lines={4} /> : <>
        <section aria-label={t("zuErledigen")}>
          {todo.length === 0 ? <p className={z.done}><CircleCheck size={20} aria-hidden />{t("nichtsZuErledigen")}</p> : (
            <GroupedList title={t("zuErledigen")}>
              {todo.map(([k, href]) => (
                <Row key={k} href={href} sub={t(`aufgabeHinweis.${k}`)} leading={<span className={z.count}>{status.todo[k]}</span>}>{t(`aufgabe.${k}`, { count: status.todo[k] })}</Row>
              ))}
            </GroupedList>
          )}
        </section>
        <Stats label={t("zahlen")}>
          <Stat value={status.people.total} label={t("personen")} sub={status.people.invited ? t("eingeladen", { count: status.people.invited }) : undefined} href="/admin" />
          <Stat value={status.players} label={t("spieler")} href="/stammdaten" />
          <Stat value={status.teams} label={t("teams")} href="/stammdaten" />
          <Stat value={status.modules.on} label={t("moduleAn")} sub={t("vonAllen", { all: status.modules.all })} href="/verwaltung/module" />
        </Stats>
      </>}
      <div className={z.areas}>
        {ADMIN_SECTIONS.filter((x) => x !== "start").map((sec) => {
          const items = ADMIN_ENTRIES.filter((e) => e.section === sec && e.show(me));
          return items.length > 0 && (
            <GroupedList key={sec} title={t(`abschnitt.${sec}`)}>
              {items.map((e) => <Row key={e.href} href={e.href} leading={<e.icon size={20} aria-hidden className={z.icon} />} sub={ts(e.label as "stammdaten")}>{tn(e.label)}</Row>)}
            </GroupedList>
          );
        })}
      </div>
      {changes.length > 0 && <>
        <AuditList title={t("letzteAenderungen")} entries={changes} tz={me.club!.timezone} />
        <p className={z.more}><Link href="/verwaltung/protokoll">{t("ganzesProtokoll")}</Link></p>
      </>}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}
