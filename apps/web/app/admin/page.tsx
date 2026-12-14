"use client";
import { useCallback, useEffect, useState } from "react";
import { Mail, UserPlus } from "lucide-react";
import { api, useMe } from "../../lib/api";
import { Actions, Button, Field, Loading, Notice, Section, SelectField, Shell, StatusPill, Surface, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { PersonActions } from "./PersonActions";

interface U { id: string; name: string; email: string; status: "invited" | "active"; clubRoles: string[]; staff: { teamId: string; role: string }[]; children: { playerId: string; firstName: string; lastName: string }[]; player: { playerId: string; firstName: string; lastName: string } | null }
interface Inv { id: string; email: string; name: string; expired: boolean; expiresAt: string }
interface Overview { teams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string }[] }

const ROLE_DE: Record<string, string> = { admin: "Admin", squad_manager: "Kaderverantwortlich", head_coach: "Cheftrainer", assistant_coach: "Co-Trainer", team_manager: "Teamverantwortlich" };

/** Verwaltung: Personen einladen und sehen, wer welche Rolle hat. Vereinseinstellungen liegen unter /einstellungen. */
export default function Admin() {
  const me = useMe();
  const [users, setUsers] = useState<{ users: U[]; invitations: Inv[]; failedNotifications: number } | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [kind, setKind] = useState("parent");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviteMsg, setInviteMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const allowed = me === null ? null : me.isAdmin;
  const load = useCallback(async () => {
    if (!allowed) return;
    try { setUsers(await api("/admin/users")); setOv(await api("/admin/overview")); } catch (e: any) { setMsg({ ok: false, text: e.status === 403 ? "Nur für Admins." : e.message }); }
  }, [allowed]);
  useEffect(() => { load(); }, [load]);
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
    // Meldung direkt am Knopf, nicht oben auf der Seite: am Handy ist man nach dem Ausfüllen weit unten.
    setInviteMsg(null);
    try {
      await api("/admin/users", { method: "POST", body }); form.reset(); setKind("parent");
      setInviteMsg({ ok: true, text: "Einladung per E-Mail verschickt. Bei bestehenden Konten muss die Person sie erst bestätigen." });
      await load();
    } catch (err: any) { setInviteMsg({ ok: false, text: err.message }); }
  }

  if (me && !me.isAdmin) return <Shell title="Verwaltung"><Notice tone="error">Nur für Admins.</Notice></Shell>;
  const teamName = (id: string) => ov?.teams.find((t) => t.id === id)?.name ?? "";
  const rolesOf = (u: U) => [
    ...u.clubRoles.map((r) => ROLE_DE[r]),
    ...u.staff.map((st) => `${ROLE_DE[st.role]} ${teamName(st.teamId)}`),
    ...(u.children.length ? [`Eltern von ${u.children.map((c) => c.firstName).join(", ")}`] : []),
    ...(u.player ? [`Spielerkonto von ${u.player.firstName} ${u.player.lastName}`] : []),
  ].join(" · ");

  return (
    <Shell title="Verwaltung">
      {msg && <Notice tone={msg.ok ? "success" : "error"}>{msg.text}</Notice>}
      <Section title="Person einladen">
        <Surface as="form" onSubmit={invite} className={s.form} aria-label="Person einladen">
          <div className={s.two}>
            <Field label="Name" name="name" required autoComplete="off" />
            <Field label="E-Mail" name="email" type="email" required autoComplete="off" />
          </div>
          <SelectField label="Rolle" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="parent">Elternteil</option><option value="coach">Trainerstab</option><option value="squad">Kaderverantwortlich</option><option value="admin">Admin</option>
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
              <SelectField label="Aufgabe" name="staffRole"><option value="head_coach">Cheftrainer</option><option value="assistant_coach">Co-Trainer</option><option value="team_manager">Teamverantwortlich</option></SelectField>
            </div>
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
        {!users ? <Loading lines={6} /> : (
          <ul className={s.list}>
            {users.users.map((u) => (
              <li key={u.id} className={s.item} role="group" aria-label={u.name}>
                <div className={s.itemMain}>
                  <span className={s.itemTitle}>{u.name}</span>
                  <span className={s.sub}>{u.email}</span>
                  {rolesOf(u) && <span className={s.sub}>{rolesOf(u)}</span>}
                </div>
                {u.status === "active" ? <StatusPill tone="success">aktiv</StatusPill> : <StatusPill tone="warning">eingeladen</StatusPill>}
                {u.status === "invited" && (
                  <Actions><Button onPress={() => run(() => api("/admin/users/reinvite", { method: "POST", body: { userId: u.id } }), `Einladung erneut an ${u.email} geschickt.`)}><Mail size={18} aria-hidden />Einladung erneut senden</Button></Actions>
                )}
                <PersonActions u={u} isSelf={u.id === me?.user.id} onDone={load} />
              </li>
            ))}
          </ul>
        )}
        <WhoSees>Namen, E-Mails und Rollen sehen nur Admins des Vereins.</WhoSees>
      </Section>
      <p className={s.hint}><a href="/einstellungen">Vereinseinstellungen</a> (Erinnerungen, Altersgrenze, Vereinsfarbe, Kalender-Abo, Einwilligung)</p>
    </Shell>
  );
}
