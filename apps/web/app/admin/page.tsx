"use client";
import { useCallback, useEffect, useState } from "react";
import { Mail, UserPlus } from "lucide-react";
import { STAFF_ROLE_DE } from "@openhockey/shared";
import { api, useMe } from "../../lib/api";
import { Actions, Button, Field, Notice, Section, SelectField, Shell, StatusPill, Surface, TwoPane, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { PermissionOverview } from "./PermissionOverview";
import { PersonList, type ListMeta } from "./PersonList";
interface GroupOpt { id: string; name: string; teamName: string | null; functions: { id: string; name: string }[] }
interface Overview { teams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string }[] }


/** Verwaltung: Personen einladen und sehen, wer welche Rolle hat. Vereinseinstellungen liegen unter /einstellungen. */
export default function Admin() {
  const me = useMe();
  // Einladungen und Mail-Hinweis kommen mit jeder Seite der Personenliste mit.
  const [users, setUsers] = useState<ListMeta | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [ov, setOv] = useState<Overview | null>(null);
  const [kind, setKind] = useState("parent");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviteMsg, setInviteMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [groups, setGroups] = useState<GroupOpt[]>([]);
  const allowed = me === null ? null : me.isAdmin;
  const load = useCallback(async () => {
    if (!allowed) return;
    setReloadKey((k) => k + 1);
    try { setOv(await api("/admin/overview")); } catch (e: any) { setMsg({ ok: false, text: e.status === 403 ? "Nur für Admins." : e.message }); }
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
      if (!f.getAll("players").length) { setInviteMsg({ ok: false, text: "Bitte mindestens ein Kind auswählen." }); return; }
    }
    if (kind === "coach") body.staff = [{ teamId: f.get("team"), role: f.get("staffRole") }];
    if (kind === "admin") body.clubRole = "admin";
    if (kind === "squad") body.clubRole = "squad_manager";
    const group = String(f.get("group") ?? "");
    if (group) { const [groupId, functionId] = group.split("|"); body.groups = [{ groupId, functionId: functionId || null }]; }
    if (kind === "group" && !group) { setInviteMsg({ ok: false, text: "Bitte eine Gruppe auswählen." }); return; }
    // Meldung direkt am Knopf, nicht oben auf der Seite: am Handy ist man nach dem Ausfüllen weit unten.
    setInviteMsg(null);
    try {
      await api("/admin/users", { method: "POST", body }); form.reset(); setKind("parent");
      setInviteMsg({ ok: true, text: "Einladung per E-Mail verschickt. Bei bestehenden Konten muss die Person sie erst bestätigen." });
      await load();
    } catch (err: any) { setInviteMsg({ ok: false, text: err.message }); }
  }

  if (me && !me.isAdmin) return <Shell title="Verwaltung"><Notice tone="error">Nur für Admins.</Notice></Shell>;

  return (
    <Shell title="Verwaltung" wide>
      <TwoPane index={["Person einladen", ...(users?.invitations.length ? ["Offene Einladungen"] : []), "Personen", "Wer darf was"]}>
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      <Section title="Person einladen">
        <Surface as="form" onSubmit={invite} className={s.form} aria-label="Person einladen">
          <div className={s.two}>
            <Field label="Name" name="name" required autoComplete="off" />
            <Field label="E-Mail" name="email" type="email" required autoComplete="off" />
          </div>
          {/* Kurze Optionstexte: am Handy schneidet die zugeklappte Auswahl lange Texte ab. Die Erklärung steht darunter. */}
          <SelectField label="Rolle" value={kind} onChange={(e) => setKind(e.target.value)}
            hint={kind === "coach" ? "Trainer, Co-Trainer, Teammanager oder Betreuer eines Teams." : undefined}>
            <option value="parent">Elternteil</option><option value="coach">Trainerstab</option><option value="squad">Kaderverantwortlich</option><option value="admin">Admin</option>
            {groups.length > 0 && <option value="group">Nur Gruppe oder Amt</option>}
          </SelectField>
          {kind === "parent" && ov && (
            <fieldset className={s.kids}>
              <legend className={s.label}>Kinder</legend>
              <div className={s.kidList}>
                {ov.players.map((p) => <label key={p.id} className={s.kid}><input type="checkbox" name="players" value={p.id} />{p.firstName} {p.lastName}</label>)}
              </div>
            </fieldset>
          )}
          {kind === "coach" && ov && (
            <div className={s.two}>
              <SelectField label="Team" name="team">{ov.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
              <SelectField label="Aufgabe" name="staffRole">{Object.entries(STAFF_ROLE_DE).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</SelectField>
            </div>
          )}
          {groups.length > 0 && (
            <SelectField label={kind === "group" ? "Gruppe oder Amt" : "Gruppe (freiwillig)"} name="group"
              hint={kind === "group"
                ? "Für Personen ohne Kind und ohne Team, zum Beispiel Kasse im Vorstand. Die Gruppe gilt ab dem Annehmen der Einladung."
                : "Zum Beispiel Elternteil und zugleich im Elternrat oder Vorstand. Die Gruppe gilt ab dem Annehmen der Einladung."}>
              <option value="">{kind === "group" ? "Bitte wählen" : "Keine"}</option>
              {groups.map((g) => {
                const label = g.teamName ? `${g.teamName}: ${g.name}` : g.name;
                // Je Gruppe ein Block: erst die Gruppe ohne Funktion, dann die Funktionen (sonst stand „Jugendleitung, Jugendleitung“ da).
                if (g.functions.length === 0) return <option key={g.id} value={g.id}>{label}</option>;
                return (
                  <optgroup key={g.id} label={label}>
                    <option value={g.id}>{label} (ohne Funktion)</option>
                    {/* Mit Gruppe im Text: zugeklappt zeigt die Auswahl nur die Option, nicht die Überschrift der Gruppe. */}
                    {g.functions.map((fn) => <option key={`${g.id}|${fn.id}`} value={`${g.id}|${fn.id}`}>{fn.name} ({label})</option>)}
                  </optgroup>
                );
              })}
            </SelectField>
          )}
          {inviteMsg && <Notice tone={inviteMsg.ok ? "success" : "error"}>{inviteMsg.text}</Notice>}
          <Actions><Button variant="primary" type="submit"><UserPlus size={18} aria-hidden />Einladen</Button></Actions>
          <p className={s.hint}>Die Person bekommt einen Link und legt ihr Passwort selbst fest (7 Tage gültig).</p>
        </Surface>
      </Section>

      {users && users.invitations.length > 0 && (
        <Section title="Offene Einladungen">
          <ul className={s.list}>
            {users.invitations.map((i) => (
              <li key={i.id} className={s.item}>
                <div className={s.itemMain}>
                  <span className={s.itemTitle}>{i.name}</span>
                  <span className={s.sub}>{i.email}</span>
                </div>
                {i.expired ? <StatusPill tone="warning">abgelaufen</StatusPill> : <StatusPill tone="info">wartet auf Bestätigung</StatusPill>}
                <Actions>
                  <Button onPress={() => run(() => api("/admin/invitations/reinvite", { method: "POST", body: { invitationId: i.id } }), `Einladung erneut an ${i.email} geschickt.`)}><Mail size={18} aria-hidden />Erneut senden</Button>
                  <Button variant="plain" className={s.danger} onPress={() => run(() => api("/admin/invitations/revoke", { method: "POST", body: { invitationId: i.id } }), "Einladung zurückgezogen.")}>Zurückziehen</Button>
                </Actions>
              </li>
            ))}
          </ul>
          <WhoSees>Bestehende Konten werden erst nach Bestätigung durch die Person ergänzt.</WhoSees>
        </Section>
      )}

      <Section title="Personen">
        {users && users.failedNotifications > 0 && <Notice tone="error">In den letzten 7 Tagen {users.failedNotifications === 1 ? "konnte 1 Mail" : `konnten ${users.failedNotifications} Mails`} nicht zugestellt werden. Bitte den Mailserver (SMTP_URL) prüfen.</Notice>}
        {allowed && <PersonList teams={ov?.teams ?? []} meId={me?.user.id} reloadKey={reloadKey} onMeta={setUsers} />}
      </Section>
      <Section title="Wer darf was">
        <p className={s.lead}>Was jede Rolle im Verein darf. Die Übersicht kommt aus denselben Regeln, mit denen OpenHockey jede Anfrage prüft.</p>
        <PermissionOverview />
      </Section>
      <p className={s.hint}><a href="/einstellungen">Vereinseinstellungen</a> (Erinnerungen, Altersgrenze, Vereinsfarbe, Kalender-Abo, Einwilligung)</p>
      </TwoPane>
    </Shell>
  );
}
