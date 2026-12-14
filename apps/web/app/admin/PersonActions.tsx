"use client";
import { useState } from "react";
import { ShieldCheck, UserMinus } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, Notice, SelectField, useConfirm, useToast } from "../../lib/ui";
import s from "../verwaltung.module.css";

/**
 * Rollen einer Person ändern: Vereinsrolle geben oder entziehen, Kind trennen, Person aus dem Verein entfernen.
 * Umkehrbares (Rolle geben/entziehen) meldet sich mit „Rückgängig“; Rückfragen nur für Admin vergeben und
 * für das, was sich nicht zurücknehmen lässt (Kind trennen, Person entfernen). Trainerstab pflegt „Stammdaten“.
 */
export interface PersonForActions {
  id: string; name: string;
  clubRoles: string[];
  staff: { teamId: string; role: string }[];
  children: { playerId: string; firstName: string; lastName: string }[];
  player: { playerId: string } | null;
}

// Kaderverantwortlich zuerst: die häufigere und kleinere Rolle steht oben in der Auswahl.
const CLUB_ROLES: Record<string, string> = { squad_manager: "Kaderverantwortlich", admin: "Admin" };

export function PersonActions({ u, isSelf, onDone }: { u: PersonForActions; isSelf: boolean; onDone: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const confirm = useConfirm();
  const toast = useToast();
  const missing = Object.keys(CLUB_ROLES).filter((r) => !u.clubRoles.includes(r));
  const roleApi = (role: string, method: "PUT" | "DELETE") => api(`/admin/users/${u.id}/club-roles`, { method, body: { role } });

  async function run(call: () => Promise<unknown>, msg: string, undo?: () => Promise<unknown>) {
    setErr("");
    try {
      await call();
      setOpen(false);
      toast.show(msg, undo && (async () => { await undo(); await onDone(); }), `rolle-${u.id}`);
      await onDone();
    } catch (e: any) { setErr(e.message); }
  }

  if (!open) return <Actions><Button onPress={() => setOpen(true)} aria-expanded={false}><ShieldCheck size={18} aria-hidden />Rollen ändern</Button></Actions>;

  // Entziehen ist nur umkehrbar, solange die Person danach noch zum Verein gehört (sonst endet alles wie beim Entfernen).
  const othersLeft = (r: string) => u.clubRoles.filter((x) => x !== r).length + u.staff.length + u.children.length + (u.player ? 1 : 0) > 0;

  return (
    <div className={s.panel} role="group" aria-label={`Rollen von ${u.name} ändern`}>
      {err && <Notice tone="error">{err}</Notice>}
      <Actions>
        {u.clubRoles.filter((r) => CLUB_ROLES[r]).map((r) => (
          <Button key={r} onPress={() => run(() => roleApi(r, "DELETE"), `${u.name} ist nicht mehr ${CLUB_ROLES[r]}.`,
            othersLeft(r) ? () => roleApi(r, "PUT") : undefined)}>{CLUB_ROLES[r]} entziehen</Button>
        ))}
      </Actions>
      {missing.length > 0 && (
        <form className={s.two} onSubmit={async (e) => {
          e.preventDefault();
          const role = String(new FormData(e.currentTarget).get("role"));
          // Admin sieht und ändert alles im Verein: nicht mit einem versehentlichen Tipp vergeben.
          if (role === "admin" && !(await confirm({
            title: `${u.name} zum Admin machen?`,
            message: "Admins sehen alle Personen und Daten des Vereins und können alles ändern.",
            confirm: "Zum Admin machen",
          }))) return;
          await run(() => roleApi(role, "PUT"), `${u.name} ist jetzt ${CLUB_ROLES[role]}.`, () => roleApi(role, "DELETE"));
        }}>
          <SelectField label="Vereinsrolle" name="role">{missing.map((r) => <option key={r} value={r}>{CLUB_ROLES[r]}</option>)}</SelectField>
          <Actions><Button type="submit">Rolle geben</Button></Actions>
        </form>
      )}
      <Actions>
        {u.children.map((c) => (
          <Button key={c.playerId} variant="plain" className={s.danger} onPress={async () => {
            if (!(await confirm({
              title: `${u.name} von ${c.firstName} ${c.lastName} trennen?`,
              message: `${u.name} sieht dann ${c.firstName}s Termine nicht mehr, Dienste für ${c.firstName} werden frei. Wieder verbinden geht nur per Einladung.`,
              confirm: "Trennen", danger: true,
            }))) return;
            await run(() => api(`/admin/users/${u.id}/children/${c.playerId}/end`, { method: "POST" }), `${u.name} ist nicht mehr mit ${c.firstName} verbunden.`);
          }}>Von {c.firstName} trennen</Button>
        ))}
        {!isSelf && (
          <Button variant="danger" onPress={async () => {
            if (!(await confirm({
              title: `${u.name} aus dem Verein entfernen?`,
              message: "Rollen, Trainerstab und Kinder werden getrennt, künftige Dienste und Fahrten frei (Trainerstab und Eltern bekommen eine Mail). Das Konto bleibt bestehen.",
              confirm: "Entfernen", danger: true,
            }))) return;
            await run(() => api(`/admin/users/${u.id}/remove`, { method: "POST" }), `${u.name} gehört nicht mehr zum Verein.`);
          }}><UserMinus size={18} aria-hidden />Aus dem Verein entfernen</Button>
        )}
      </Actions>
      <p className={s.hint}>Trainerstab änderst du unter „Stammdaten“ beim Team.</p>
      <Actions><Button variant="plain" onPress={() => setOpen(false)}>Fertig</Button></Actions>
    </div>
  );
}
