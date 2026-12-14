"use client";
import { useCallback, useEffect, useState } from "react";
import { CalendarClubSetting } from "../../lib/CalendarFeed";
import { api, useMe } from "../../lib/api";
import { btn, card, field, Shell } from "../../lib/ui";
import { PersonActions } from "./PersonActions";

interface U { id: string; name: string; email: string; status: "invited" | "active"; clubRoles: string[]; staff: { teamId: string; role: string }[]; children: { playerId: string; firstName: string; lastName: string }[]; player: { playerId: string; firstName: string; lastName: string } | null }
interface Inv { id: string; email: string; name: string; expired: boolean; expiresAt: string }
interface Overview { teams: { id: string; name: string }[]; players: { id: string; firstName: string; lastName: string }[] }

const ROLE_DE: Record<string, string> = { admin: "Admin", squad_manager: "Kaderverantwortlich", head_coach: "Cheftrainer", assistant_coach: "Co-Trainer", team_manager: "Teamverantwortlich" };

export default function Admin() {
  const me = useMe();
  const [users, setUsers] = useState<{ users: U[]; invitations: Inv[]; failedNotifications: number } | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [kind, setKind] = useState("parent");
  const [msg, setMsg] = useState("");
  const allowed = me === null ? null : me.isAdmin;
  const load = useCallback(async () => {
    if (!allowed) { if (allowed === false) setMsg("Nur für Admins."); return; }
    try { setUsers(await api("/admin/users")); setOv(await api("/admin/overview")); } catch (e: any) { setMsg(e.status === 403 ? "Nur für Admins." : e.message); }
  }, [allowed]);
  useEffect(() => { load(); }, [load]);

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const body: Record<string, unknown> = { email: f.get("email"), name: f.get("name") };
    if (kind === "parent") body.parentOfPlayerIds = f.getAll("players");
    if (kind === "coach") body.staff = [{ teamId: f.get("team"), role: f.get("staffRole") }];
    if (kind === "admin") body.clubRole = "admin";
    if (kind === "squad") body.clubRole = "squad_manager";
    try { await api("/admin/users", { method: "POST", body }); setMsg("Einladung per E-Mail verschickt. Bei bestehenden Konten muss die Person sie erst bestätigen."); form.reset(); await load(); }
    catch (err: any) { setMsg(err.message); }
  }

  if (me && !me.isAdmin) return <Shell title="Verwaltung"><p role="alert">Nur für Admins.</p></Shell>;
  return (
    <Shell title="Verwaltung">
      {msg && <p role="status">{msg}</p>}
      <h2>Person einladen</h2>
      <form onSubmit={invite} style={{ ...card, display: "grid", gap: 8 }}>
        <input style={field} name="name" placeholder="Name" required />
        <input style={field} name="email" type="email" placeholder="E-Mail" required />
        <label>Rolle <select style={field} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="parent">Elternteil</option><option value="coach">Trainerstab</option><option value="squad">Kaderverantwortlich</option><option value="admin">Admin</option>
        </select></label>
        {kind === "parent" && ov && (
          <label>Kinder (mehrere mit Strg/Cmd) <select style={{ ...field, minHeight: 160 }} name="players" multiple required>
            {ov.players.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}
          </select></label>
        )}
        {kind === "coach" && ov && (<>
          <select style={field} name="team">{ov.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <select style={field} name="staffRole"><option value="head_coach">Cheftrainer</option><option value="assistant_coach">Co-Trainer</option><option value="team_manager">Teamverantwortlich</option></select>
        </>)}
        <button style={btn} type="submit">Einladen</button>
        <small>Die Person bekommt einen Link und legt ihr Passwort selbst fest (7 Tage gültig).</small>
      </form>
      {users && users.invitations.length > 0 && (<>
        <h2>Offene Einladungen</h2>
        <small>Bestehende Konten werden erst nach Bestätigung durch die Person ergänzt.</small>
        {users.invitations.map((i) => (
          <div key={i.id} style={card}>
            <strong>{i.name}</strong> · {i.email} · {i.expired ? "abgelaufen" : "wartet auf Bestätigung"}
            <div>
              <button style={{ ...btn, marginTop: 6, marginRight: 6 }} onClick={async () => { await api("/admin/invitations/reinvite", { method: "POST", body: { invitationId: i.id } }); setMsg(`Einladung erneut an ${i.email} geschickt.`); await load(); }}>Erneut senden</button>
              <button style={{ ...btn, marginTop: 6 }} onClick={async () => { await api("/admin/invitations/revoke", { method: "POST", body: { invitationId: i.id } }); await load(); }}>Zurückziehen</button>
            </div>
          </div>
        ))}
      </>)}
      <h2>Personen</h2>
      {users && users.failedNotifications > 0 && <p role="alert" style={{ color: "#a00" }}>In den letzten 7 Tagen {users.failedNotifications === 1 ? "konnte 1 Mail" : `konnten ${users.failedNotifications} Mails`} nicht zugestellt werden. Bitte den Mailserver (SMTP_URL) prüfen.</p>}
      {users?.users.map((u) => (
        <div key={u.id} style={card} role="group" aria-label={u.name}>
          <strong>{u.name}</strong> · {u.email} · {u.status === "active" ? "aktiv" : "eingeladen"}
          <div style={{ fontSize: 14 }}>
            {[...u.clubRoles, ...u.staff.map((s) => `${s.role}:${ov?.teams.find((t) => t.id === s.teamId)?.name ?? ""}`)].map((r) => ROLE_DE[r.split(":")[0]!] + (r.includes(":") ? ` ${r.split(":")[1]}` : "")).join(", ")}
            {u.children.length > 0 && ` Eltern von ${u.children.map((c) => c.firstName).join(", ")}`}
            {u.player && ` Spielerkonto von ${u.player.firstName} ${u.player.lastName}`}
          </div>
          {u.status === "invited" && <button style={{ ...btn, marginTop: 6 }} onClick={async () => { await api("/admin/users/reinvite", { method: "POST", body: { userId: u.id } }); setMsg(`Einladung erneut an ${u.email} geschickt.`); }}>Einladung erneut senden</button>}
          <PersonActions u={u} isSelf={u.id === me?.user.id} onDone={async (m) => { setMsg(m); await load(); }} />
        </div>
      ))}
      <ReminderSettings />
      <AgeLimitSetting />
      <CalendarClubSetting />
      <ConsentText />
    </Shell>
  );
}

/** Einwilligungstext für Eltern. Jede Änderung erhöht die Version, Eltern stimmen dann neu zu. */
function ConsentText() {
  const [cur, setCur] = useState<{ text: string | null; version: number } | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { api<{ text: string | null; version: number }>("/club/consent-text").then(setCur).catch(() => {}); }, []);
  if (!cur) return null;
  return (
    <section style={{ ...card, display: "grid", gap: 8, marginTop: 24 }} aria-label="Einwilligungstext">
      <h2 style={{ margin: 0 }}>Einwilligung der Eltern</h2>
      <small>Bitte nur einen rechtlich geprüften Text verwenden. Ohne Text wird keine Einwilligung abgefragt. Jede Änderung erhöht die Version (jetzt {cur.version}); Eltern sehen dann „noch nicht eingewilligt“.</small>
      {msg && <p role="status">{msg}</p>}
      <form style={{ display: "grid", gap: 8 }} onSubmit={async (e) => {
        e.preventDefault();
        const text = String(new FormData(e.currentTarget).get("text") ?? "").trim();
        try { setCur(await api("/club/consent-text", { method: "PUT", body: { text: text || null } })); setMsg("Gespeichert."); } catch (err: any) { setMsg(err.message); }
      }}>
        <textarea name="text" defaultValue={cur.text ?? ""} rows={8} style={{ ...field, minHeight: 160 }} maxLength={10000} aria-label="Einwilligungstext" />
        <button style={btn} type="submit">Text speichern</button>
      </form>
    </section>
  );
}

interface Reminders { rsvpHours: number; helperHours: number; openHours: number; canEdit: boolean }

/** Vorlaufzeiten der Erinnerungen (Stunden vor dem Termin, 0 = aus). Gesendet wird nur tagsüber in Vereinszeit. */
function ReminderSettings() {
  const [cur, setCur] = useState<Reminders | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { api<Reminders>("/club/reminders").then(setCur).catch(() => {}); }, []);
  if (!cur || !cur.canEdit) return null;
  const num = (name: keyof Omit<Reminders, "canEdit">, label: string) => (
    <label>{label} <input style={field} name={name} type="number" min={0} max={336} defaultValue={cur[name]} required /> Stunden vorher</label>
  );
  return (
    <section style={{ ...card, display: "grid", gap: 8, marginTop: 24 }} aria-label="Erinnerungen">
      <h2 style={{ margin: 0 }}>Erinnerungen</h2>
      <small>0 schaltet eine Erinnerung ab. Erinnerungen gehen nur zwischen 8 und 21 Uhr raus und nie später als 2 Stunden vor Beginn. Jede Person kann sie in den eigenen Benachrichtigungs-Einstellungen abbestellen.</small>
      {msg && <p role="status">{msg}</p>}
      <form style={{ display: "grid", gap: 8 }} onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body = { rsvpHours: Number(f.get("rsvpHours")), helperHours: Number(f.get("helperHours")), openHours: Number(f.get("openHours")) };
        try { setCur(await api("/club/reminders", { method: "PUT", body })); setMsg("Gespeichert."); } catch (err: any) { setMsg(err.message); }
      }}>
        {num("rsvpHours", "Zusage fehlt (an Eltern/Spieler):")}
        {num("helperHours", "Dein Dienst (an Eingetragene):")}
        {num("openHours", "Offene Dienste (an den Trainerstab):")}
        <button style={btn} type="submit">Speichern</button>
      </form>
    </section>
  );
}

/**
 * M7: Altersgrenze der Eltern-Stellvertretung. Ab diesem Alter sehen und antworten Eltern nur noch, wenn der Spieler zustimmt.
 * Senken wirkt sofort, deshalb zeigt die Vorschau vor dem Speichern, wie viele Spieler das betrifft.
 */
function AgeLimitSetting() {
  const [cur, setCur] = useState<{ limit: number; canEdit: boolean } | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [losing, setLosing] = useState<number | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { api<{ limit: number; canEdit: boolean }>("/club/age-limit").then((c) => { setCur(c); setNext(c.limit); }).catch(() => {}); }, []);
  useEffect(() => {
    setLosing(null);
    if (!cur || next === null || next >= cur.limit) return;
    api<{ losing: number }>(`/club/age-limit/preview?limit=${next}`).then((r) => setLosing(r.losing)).catch(() => {});
  }, [cur, next]);
  if (!cur || !cur.canEdit || next === null) return null;
  return (
    <section style={{ ...card, display: "grid", gap: 8, marginTop: 24 }} aria-label="Altersgrenze">
      <h2 style={{ margin: 0 }}>Altersgrenze für Eltern</h2>
      <small>Bis zu diesem Alter sagen Eltern für ihre Kinder zu. Ab dem Geburtstag entscheidet der Spieler mit eigenem Konto, ob seine Eltern weiter sehen und antworten dürfen. Eigene Spielerkonten gibt es ab 14. Die Eltern bekommen 30 Tage vorher eine Mail.</small>
      {msg && <p role="status">{msg}</p>}
      <form style={{ display: "grid", gap: 8 }} onSubmit={async (e) => {
        e.preventDefault();
        if (losing && !confirm(`Bei ${losing} ${losing === 1 ? "Spieler" : "Spielern"} verlieren die Eltern sofort den Zugriff. Trotzdem speichern?`)) return;
        try { const r = await api<{ limit: number; canEdit: boolean }>("/club/age-limit", { method: "PUT", body: { limit: next } }); setCur(r); setMsg("Gespeichert."); }
        catch (err: any) { setMsg(err.message); }
      }}>
        <label>Eltern handeln stellvertretend bis <select style={field} value={next} onChange={(e) => setNext(Number(e.target.value))} aria-label="Altersgrenze">
          {[14, 15, 16, 17, 18].map((n) => <option key={n} value={n}>{n} Jahre</option>)}
        </select></label>
        {losing !== null && losing > 0 && <p role="alert" style={{ color: "#a00", margin: 0 }}>Bei {losing} {losing === 1 ? "Spieler" : "Spielern"} verlieren die Eltern sofort den Zugriff, weil noch keine Zustimmung vorliegt.</p>}
        <button style={btn} type="submit" disabled={next === cur.limit}>Speichern</button>
      </form>
    </section>
  );
}
