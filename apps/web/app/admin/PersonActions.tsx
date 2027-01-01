"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ShieldCheck, UserMinus } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, Notice, SelectField, useConfirm, useToast } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { localizedAt } from "../../lib/labels";
import { tx } from "../../lib/locale";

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
  member?: boolean;
  player: { playerId: string } | null;
  /** #324: zweiter Faktor eingerichtet. */
  twoFactor: boolean;
}

// Kaderverantwortlich zuerst: die häufigere und kleinere Rolle steht oben in der Auswahl.
const CLUB_ROLES = localizedAt("verwaltung.aktionen.clubRoles", ["squad_manager", "admin"] as const) as Readonly<Record<string, string>>;

export function PersonActions({ u, isSelf, onDone }: { u: PersonForActions; isSelf: boolean; onDone: () => Promise<void> | void }) {
  const t = useTranslations("verwaltung.aktionen");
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

  if (!open) return <Actions><Button onPress={() => setOpen(true)} aria-expanded={false}><ShieldCheck size={18} aria-hidden />{t("rollenAendern")}</Button></Actions>;

  // Entziehen ist nur umkehrbar, solange die Person danach noch zum Verein gehört (sonst endet alles wie beim Entfernen).
  const othersLeft = (r: string) => u.clubRoles.filter((x) => x !== r).length + u.staff.length + u.children.length + (u.player ? 1 : 0) > 0;

  return (
    <div className={s.panel} role="group" aria-label={t("rollenVonAendern", { name: u.name })}>
      {err && <Notice tone="error">{err}</Notice>}
      <Actions>
        {u.clubRoles.filter((r) => CLUB_ROLES[r]).map((r) => (
          <Button key={r} onPress={() => run(() => roleApi(r, "DELETE"), t("istNichtMehr", { name: u.name, v2: CLUB_ROLES[r] ?? "" }),
            othersLeft(r) ? () => roleApi(r, "PUT") : undefined)}>{t("entziehen", { v1: CLUB_ROLES[r] ?? "" })}</Button>
        ))}
      </Actions>
      {missing.length > 0 && (
        <form className={s.two} onSubmit={async (e) => {
          e.preventDefault();
          const role = String(new FormData(e.currentTarget).get("role"));
          // Admin sieht und ändert alles im Verein: nicht mit einem versehentlichen Tipp vergeben.
          if (role === "admin" && !(await confirm({
            title: t("zumAdminMachen", { name: u.name }),
            message: t("adminsSehenAllePersonen"),
            confirm: t("zumAdminMachen2"),
          }))) return;
          await run(() => roleApi(role, "PUT"), tx()("verwaltung.aktionen.istJetzt", { name: u.name, role: CLUB_ROLES[role] ?? role }), () => roleApi(role, "DELETE"));
        }}>
          <SelectField label={t("vereinsrolle")} name="role">{missing.map((r) => <option key={r} value={r}>{CLUB_ROLES[r]}</option>)}</SelectField>
          <Actions><Button type="submit">{t("rolleGeben")}</Button></Actions>
        </form>
      )}
      <Actions>
        {u.children.map((c) => (
          <Button key={c.playerId} variant="plain" className={s.danger} onPress={async () => {
            if (!(await confirm({
              title: t("vonTrennen2", { name: u.name, firstName: c.firstName, lastName: c.lastName }),
              message: `${t("siehtDannSTermine", { name: u.name, firstName: c.firstName })} ${t("karriereVorher")}`,
              confirm: t("trennen"), danger: true,
            }))) return;
            await run(() => api(`/admin/users/${u.id}/children/${c.playerId}/end`, { method: "POST" }), tx()("verwaltung.aktionen.nichtMehrVerbunden", { name: u.name, child: c.firstName }));
          }}>{t("vonTrennen", { firstName: c.firstName })}</Button>
        ))}
        {!isSelf && u.twoFactor && (
          <Button variant="plain" className={s.danger} onPress={async () => {
            if (!(await confirm({ title: t("faktorZuruecksetzenFrage", { name: u.name }), message: t("faktorZuruecksetzenFolge"), confirm: t("zuruecksetzen"), danger: true }))) return;
            await run(() => api(`/admin/users/${u.id}/two-factor/reset`, { method: "POST" }), t("faktorZurueckgesetzt", { name: u.name }));
          }}>{t("faktorZuruecksetzen")}</Button>
        )}
        {!isSelf && (
          <Button variant="danger" onPress={async () => {
            if (!(await confirm({
              title: t("ausDemVereinEntfernen2", { name: u.name }),
              message: t("rollenTrainerstabUndKinder") + (u.member ? ` ${t("mitgliedschaftBleibt")}` : "") + (u.children.length ? ` ${t("karriereVorher")}` : ""),
              confirm: t("entfernen"), danger: true,
            }))) return;
            await run(() => api(`/admin/users/${u.id}/remove`, { method: "POST" }), tx()("verwaltung.aktionen.nichtMehrImVerein", { name: u.name }));
          }}><UserMinus size={18} aria-hidden />{t("ausDemVereinEntfernen")}</Button>
        )}
      </Actions>
      <p className={s.hint}>{t("trainerstabAenderstDuUnter")}</p>
      <Actions><Button variant="plain" onPress={() => setOpen(false)}>{t("fertig")}</Button></Actions>
    </div>
  );
}
