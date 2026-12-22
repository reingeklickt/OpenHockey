"use client";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mail, UserPlus } from "lucide-react";

import { api, useMe } from "../../lib/api";
import { Actions, Button, Field, Notice, Section, SelectField, Shell, StatusPill, Surface, TwoPane, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { PermissionOverview } from "./PermissionOverview";
import { PersonList, type ListMeta } from "./PersonList";
import { STAFF_ROLE_L } from "../../lib/labels";
interface GroupOpt { id: string; name: string; teamName: string | null; functions: { id: string; name: string }[] }
interface Overview { teams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string; birthYear: number | null; teamNames: string[] }[] }


/** Verwaltung: Personen einladen und sehen, wer welche Rolle hat. Vereinseinstellungen liegen unter /einstellungen. */
export default function Admin() {
  const tr = useTranslations("verwaltung");
  const ta = useTranslations("allgemein");
  const me = useMe();
  // Einladungen und Mail-Hinweis kommen mit jeder Seite der Personenliste mit.
  const [users, setUsers] = useState<ListMeta | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [ov, setOv] = useState<Overview | null>(null);
  const [kind, setKind] = useState("parent");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviteMsg, setInviteMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviting, setInviting] = useState(false);
  const inviteButton = useRef<HTMLButtonElement>(null);
  // Beim Schließen alles zurücksetzen: sonst öffnet das Formular später mit der abgebrochenen Rolle (z. B. Admin) oder Suche.
  const closeInvite = () => { setInviting(false); setInviteMsg(null); setKind("parent"); setKidFilter(""); inviteButton.current?.focus(); };
  const [groups, setGroups] = useState<GroupOpt[]>([]);
  const [kidFilter, setKidFilter] = useState("");
  const allowed = me === null ? null : me.isAdmin;
  const load = useCallback(async () => {
    if (!allowed) return;
    setReloadKey((k) => k + 1);
    try { setOv(await api("/admin/overview")); } catch (e: any) { setMsg({ ok: false, text: e.status === 403 ? tr("nurFuerAdmins") : e.message }); }
  }, [allowed]);
  useEffect(() => { load(); }, [load]);
  // M11: Gruppen zum Auswählen beim Einladen (nur wenn das Modul an ist).
  useEffect(() => {
    if (!me?.canManageGroups) return;
    api<{ groups: (GroupOpt & { teamArchived: boolean })[] }>("/groups").then((r) => setGroups(r.groups.filter((g) => !g.teamArchived))).catch(() => {});
  }, [me]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const body: Record<string, unknown> = { email: f.get("email"), name: f.get("name") };
    if (kind === "parent") {
      body.parentOfPlayerIds = f.getAll("players");
      if (!f.getAll("players").length) { setInviteMsg({ ok: false, text: tr("bitteMindestensEinKind") }); return; }
    }
    if (kind === "coach") body.staff = [{ teamId: f.get("team"), role: f.get("staffRole") }];
    if (kind === "admin") body.clubRole = "admin";
    if (kind === "squad") body.clubRole = "squad_manager";
    const group = String(f.get("group") ?? "");
    if (group) { const [groupId, functionId] = group.split("|"); body.groups = [{ groupId, functionId: functionId || null }]; }
    if (kind === "group" && !group) { setInviteMsg({ ok: false, text: tr("bitteEineGruppeAuswaehlen") }); return; }
    // Meldung direkt am Knopf, nicht oben auf der Seite: am Handy ist man nach dem Ausfüllen weit unten.
    setInviteMsg(null);
    try {
      await api("/admin/users", { method: "POST", body }); form.reset(); setKind("parent");
      setInviteMsg({ ok: true, text: tr("einladungPerEMail") });
      await load();
    } catch (err: any) { setInviteMsg({ ok: false, text: err.message }); }
  }

  if (me && !me.isAdmin) return <Shell title={tr("verwaltung")}><Notice tone="error">{tr("nurFuerAdmins")}</Notice></Shell>;

  return (
    <Shell title={tr("verwaltung")} wide>
      <TwoPane index={[...(users?.invitations.length ? [tr("offeneEinladungen")] : []), tr("personen"), tr("werDarfWas")]}>
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      {/* Vereinfachung 21.12. (N4): Die Liste steht vorn, das Formular öffnet erst der Knopf und bleibt zum Weitereinladen offen. */}
      <Actions>
        <Button variant={inviting ? "secondary" : "primary"} ref={inviteButton} onPress={() => (inviting ? closeInvite() : setInviting(true))} aria-expanded={inviting}><UserPlus size={18} aria-hidden />{tr("personEinladen")}</Button>
      </Actions>
      {inviting && (
        <Surface as="form" onSubmit={invite} className={s.form} aria-label={tr("personEinladen")}>
          <div className={s.two}>
            <Field label={tr("name")} name="name" required autoComplete="off" />
            <Field label={tr("eMail")} name="email" type="email" required autoComplete="off" />
          </div>
          {/* Kurze Optionstexte: am Handy schneidet die zugeklappte Auswahl lange Texte ab. Die Erklärung steht darunter. */}
          <SelectField label={tr("rolle")} value={kind} onChange={(e) => setKind(e.target.value)}
            hint={kind === "coach" ? tr("trainerCoTrainerTeammanager") : undefined}>
            <option value="parent">{tr("elternteil")}</option><option value="coach">{tr("trainerstab")}</option><option value="squad">{tr("kaderverantwortlich")}</option><option value="admin">{tr("admin")}</option>
            {groups.length > 0 && <option value="group">{tr("nurGruppeOderAmt")}</option>}
          </SelectField>
          {kind === "parent" && ov && (
            <fieldset className={s.kids}>
              <legend className={s.label}>{tr("kinder")}</legend>
              {/* QA 20.12.: Bei vielen Spielern Suchfeld, Jahrgang und Team (gleiche Namen kommen vor). Ausgeblendete
                  Kinder bleiben im Formular (nur versteckt), damit ein Haken beim Weitersuchen nicht verloren geht. */}
              {ov.players.length > 12 && (
                <Field label={tr("kinderSuchen")} value={kidFilter} onChange={(e) => setKidFilter(e.target.value)} type="search" autoComplete="off"
                  onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
              )}
              <div className={s.kidList}>
                {ov.players.map((p) => {
                  const detail = [p.teamNames.join(", "), p.birthYear ? tr("jahrgang", { year: p.birthYear }) : ""].filter(Boolean).join(" · ");
                  const q = kidFilter.trim().toLowerCase();
                  const hidden = q !== "" && !`${p.firstName} ${p.lastName} ${p.lastName} ${p.firstName} ${detail}`.toLowerCase().includes(q);
                  return (
                    <label key={p.id} className={s.kid} hidden={hidden}>
                      <input type="checkbox" name="players" value={p.id} />
                      <span>{p.firstName} {p.lastName}{detail && <span className={s.kidDetail}>{detail}</span>}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          {kind === "coach" && ov && (
            <div className={s.two}>
              <SelectField label={tr("team")} name="team">{ov.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
              <SelectField label={tr("aufgabe")} name="staffRole">{Object.entries(STAFF_ROLE_L).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</SelectField>
            </div>
          )}
          {groups.length > 0 && (
            <SelectField label={kind === "group" ? tr("gruppeOderAmt") : tr("gruppeFreiwillig")} name="group"
              hint={kind === "group"
                ? tr("fuerPersonenOhneKind")
                : tr("zumBeispielElternteilUnd")}>
              <option value="">{kind === "group" ? tr("bitteWaehlen") : tr("keine")}</option>
              {groups.map((g) => {
                const label = g.teamName ? `${g.teamName}: ${g.name}` : g.name;
                // Je Gruppe ein Block: erst die Gruppe ohne Funktion, dann die Funktionen (sonst stand „Jugendleitung, Jugendleitung“ da).
                if (g.functions.length === 0) return <option key={g.id} value={g.id}>{label}</option>;
                return (
                  <optgroup key={g.id} label={label}>
                    <option value={g.id}>{tr("ohneFunktion", { label })}</option>
                    {/* Mit Gruppe im Text: zugeklappt zeigt die Auswahl nur die Option, nicht die Überschrift der Gruppe. */}
                    {g.functions.map((fn) => <option key={`${g.id}|${fn.id}`} value={`${g.id}|${fn.id}`}>{fn.name} ({label})</option>)}
                  </optgroup>
                );
              })}
            </SelectField>
          )}
          {inviteMsg && <Notice tone={inviteMsg.ok ? "success" : "error"}>{inviteMsg.text}</Notice>}
          <Actions><Button variant="primary" type="submit"><UserPlus size={18} aria-hidden />{tr("einladen")}</Button><Button type="button" onPress={closeInvite}>{inviteMsg?.ok ? tr("fertig") : ta("abbrechen")}</Button></Actions>
          <p className={s.hint}>{tr("diePersonBekommtEinen")}</p>
        </Surface>
      )}

      {users && users.invitations.length > 0 && (
        <Section title={tr("offeneEinladungen")}>
          <ul className={s.list}>
            {users.invitations.map((i) => (
              <li key={i.id} className={s.item}>
                <div className={s.itemMain}>
                  <span className={s.itemTitle}>{i.name}</span>
                  <span className={s.sub}>{i.email}</span>
                </div>
                {i.expired ? <StatusPill tone="warning">{tr("abgelaufen")}</StatusPill> : <StatusPill tone="info">{tr("wartetAufBestaetigung")}</StatusPill>}
                <Actions>
                  <Button onPress={() => run(() => api("/admin/invitations/reinvite", { method: "POST", body: { invitationId: i.id } }), tr("einladungErneutAnGeschickt", { email: i.email }))}><Mail size={18} aria-hidden />{tr("erneutSenden")}</Button>
                  <Button variant="plain" className={s.danger} onPress={() => run(() => api("/admin/invitations/revoke", { method: "POST", body: { invitationId: i.id } }), tr("einladungZurueckgezogen"))}>{tr("zurueckziehen")}</Button>
                </Actions>
              </li>
            ))}
          </ul>
          <WhoSees>{tr("bestehendeKontenWerdenErst")}</WhoSees>
        </Section>
      )}

      <Section title={tr("personen")}>
        {users && users.failedNotifications > 0 && <Notice tone="error">{tr("inDenLetzten7")}{" "}{users.failedNotifications === 1 ? tr("konnte1Mail") : tr("konntenMails", { failedNotifications: users.failedNotifications })}{" "}{tr("nichtZugestelltWerdenBitte")}</Notice>}
        {allowed && <PersonList teams={ov?.teams ?? []} meId={me?.user.id} reloadKey={reloadKey} onMeta={setUsers} />}
      </Section>
      <Section title={tr("werDarfWas")}>
        <p className={s.lead}>{tr("wasJedeRolleIm")}</p>
        <PermissionOverview />
      </Section>
      <p className={s.hint}><a href="/einstellungen">{tr("vereinseinstellungen")}</a>{" "}{tr("erinnerungenAltersgrenzeVereinsfarbeKalender")}</p>
      </TwoPane>
    </Shell>
  );
}
