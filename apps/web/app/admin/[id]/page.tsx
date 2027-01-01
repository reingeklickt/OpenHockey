"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { AdminAuditEntry } from "@openhockey/shared";
import { api, ApiError, type Me } from "../../../lib/api";
import { ROLE_L } from "../../../lib/labels";
import { Actions, Button, GroupedList, Loading, LoadError, Row, StatusPill, useToast, WhoSees } from "../../../lib/ui";
import { AdminPage } from "../../verwaltung/AdminPage";
import { AuditList } from "../../verwaltung/AuditList";
import z from "../../verwaltung/zentrale.module.css";
import { PersonActions } from "../PersonActions";
import type { U } from "../PersonList";

interface Detail { person: U; teams: { id: string; name: string }[]; groups: { id: string; name: string; function: string | null }[]; changes: AdminAuditEntry[] }
const ROLES = ROLE_L as Readonly<Record<string, string>>;

/** Eine Person des Vereins: Konto, Rollen, Teams, Kinder, Gruppen und die letzten Änderungen an ihr. */
export default function PersonSeite() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("nav.eintrag");
  const [name, setName] = useState("");
  return <AdminPage title={name || t("personen")} back={{ href: "/admin", label: t("personen") }}>{(me) => <Person id={id} me={me} onName={setName} />}</AdminPage>;
}

function Person({ id, me, onName }: { id: string; me: Me; onName: (n: string) => void }) {
  const t = useTranslations("person");
  const tl = useTranslations("personenliste");
  const router = useRouter();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const r = await api<Detail>(`/admin/users/${id}`); setD(r); onName(r.person.name); setError(""); }
    catch (e) {
      // Nach „Aus dem Verein entfernen“ gibt es die Person hier nicht mehr.
      if (e instanceof ApiError && e.status === 404 && d) router.replace("/admin"); else setError((e as Error).message);
    }
  }, [id, onName, router, d]);
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <LoadError onRetry={load}>{error}</LoadError>;
  if (!d) return <Loading lines={6} />;
  const u = d.person;
  const teamName = (x: string) => d.teams.find((y) => y.id === x)?.name ?? "";
  return (
    <>
      <p className={z.lead}>{u.email}</p>
      <PersonActions u={u} isSelf={u.id === me.user.id} onDone={load} />
      <GroupedList title={t("konto")}>
        <Row value={u.status === "active" ? <StatusPill tone="success">{tl("aktiv2")}</StatusPill> : <StatusPill tone="warning">{tl("eingeladen3")}</StatusPill>}>{t("status")}</Row>
        <Row value={u.twoFactor ? <StatusPill tone="success">{t("eingerichtet")}</StatusPill> : <StatusPill tone="neutral">{t("nichtEingerichtet")}</StatusPill>}>{t("faktor")}</Row>
      </GroupedList>
      {u.status === "invited" && (
        <Actions><Button onPress={async () => {
          try { await api("/admin/users/reinvite", { method: "POST", body: { userId: u.id } }); toast.show(tl("einladungErneutAnGeschickt", { email: u.email })); }
          catch (e) { setError((e as Error).message); }
        }}>{tl("einladungErneutSenden")}</Button></Actions>
      )}
      <GroupedList title={t("rollen")}>
        {u.clubRoles.map((r) => <Row key={r} sub={t("ganzerVerein")}>{ROLES[r] ?? r}</Row>)}
        {u.staff.map((x) => <Row key={`${x.teamId}${x.role}`} sub={teamName(x.teamId)}>{ROLES[x.role] ?? x.role}</Row>)}
        {u.children.map((c) => <Row key={c.playerId} href={`/spieler/${c.playerId}`} sub={`${c.firstName} ${c.lastName}`}>{t("elternteil")}</Row>)}
        {u.player && <Row href={`/spieler/${u.player.playerId}`} sub={`${u.player.firstName} ${u.player.lastName}`}>{t("spielerkonto")}</Row>}
        {u.member && <Row sub={t("mitgliedschaftText")}>{t("mitgliedschaft")}</Row>}
      </GroupedList>
      {d.groups.length > 0 && <GroupedList title={t("gruppen")}>{d.groups.map((g, i) => <Row key={`${g.id}${i}`} sub={g.function ?? undefined}>{g.name}</Row>)}</GroupedList>}
      {d.changes.length > 0 && <AuditList title={t("aenderungen")} entries={d.changes} tz={me.club!.timezone} ofPerson />}
      <WhoSees>{t("werSieht")}</WhoSees>
    </>
  );
}
