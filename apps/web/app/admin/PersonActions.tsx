"use client";
import { useState } from "react";
import { api } from "../../lib/api";
import { btn, field } from "../../lib/ui";

/**
 * Rollen einer Person ändern: Vereinsrolle geben oder entziehen, Kind entfernen, Person aus dem Verein entfernen.
 * Eigene Datei, damit der Umbau der Verwaltungsseiten (M9) sie übernehmen kann. Trainerstab pflegt „Stammdaten“.
 */
export interface PersonForActions {
  id: string; name: string;
  clubRoles: string[];
  children: { playerId: string; firstName: string; lastName: string }[];
}

// Kaderverantwortlich zuerst: die häufigere und kleinere Rolle steht oben in der Auswahl.
const CLUB_ROLES: Record<string, string> = { squad_manager: "Kaderverantwortlich", admin: "Admin" };

export function PersonActions({ u, isSelf, onDone }: { u: PersonForActions; isSelf: boolean; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const missing = Object.keys(CLUB_ROLES).filter((r) => !u.clubRoles.includes(r));

  async function run(call: () => Promise<unknown>, msg: string) {
    setErr("");
    try { await call(); setOpen(false); onDone(msg); } catch (e: any) { setErr(e.message); }
  }

  if (!open) return <button style={{ ...btn, marginTop: 6 }} onClick={() => setOpen(true)} aria-expanded={false}>Rollen ändern</button>;
  return (
    <div style={{ display: "grid", gap: 6, marginTop: 6 }} aria-label={`Rollen von ${u.name} ändern`}>
      {err && <p role="alert" style={{ margin: 0 }}>{err}</p>}
      {u.clubRoles.filter((r) => CLUB_ROLES[r]).map((r) => (
        <button key={r} style={btn} onClick={() => run(() => api(`/admin/users/${u.id}/club-roles`, { method: "DELETE", body: { role: r } }),
          `${u.name} ist nicht mehr ${CLUB_ROLES[r]}.`)}>{CLUB_ROLES[r]} entziehen</button>
      ))}
      {missing.length > 0 && (
        <form style={{ display: "flex", gap: 6 }} onSubmit={(e) => {
          e.preventDefault();
          const role = String(new FormData(e.currentTarget).get("role"));
          // Admin sieht und ändert alles im Verein: nicht mit einem versehentlichen Tipp vergeben.
          if (role === "admin" && !confirm(`${u.name} zum Admin machen? Admins sehen alle Personen und Daten des Vereins und können alles ändern.`)) return;
          run(() => api(`/admin/users/${u.id}/club-roles`, { method: "PUT", body: { role } }), `${u.name} ist jetzt ${CLUB_ROLES[role]}.`);
        }}>
          <select style={field} name="role" aria-label="Vereinsrolle">{missing.map((r) => <option key={r} value={r}>{CLUB_ROLES[r]}</option>)}</select>
          <button style={btn} type="submit">Rolle geben</button>
        </form>
      )}
      {u.children.map((c) => (
        <button key={c.playerId} style={btn} onClick={() => confirm(`${u.name} von ${c.firstName} ${c.lastName} trennen? ${u.name} sieht dann ${c.firstName}s Termine nicht mehr. Wieder verbinden geht per Einladung.`) &&
          run(() => api(`/admin/users/${u.id}/children/${c.playerId}/end`, { method: "POST" }), `${u.name} ist nicht mehr mit ${c.firstName} verbunden.`)}>
          Von {c.firstName} trennen
        </button>
      ))}
      {!isSelf && (
        <button style={btn} onClick={() => confirm(`${u.name} aus dem Verein entfernen? Rollen, Trainerstab und Kinder werden getrennt, künftige Dienste und Fahrten frei (Trainerstab und Eltern bekommen eine Mail). Das Konto bleibt bestehen.`) &&
          run(() => api(`/admin/users/${u.id}/remove`, { method: "POST" }), `${u.name} gehört nicht mehr zum Verein.`)}>
          Aus dem Verein entfernen
        </button>
      )}
      <small>Trainerstab änderst du unter „Stammdaten“ beim Team.</small>
      <button style={btn} onClick={() => setOpen(false)}>Fertig</button>
    </div>
  );
}
