"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Undo2 } from "lucide-react";
import { api, type Me } from "../api";
import { ROLE_L } from "../labels";
import { Button } from "../ui/Button";
import s from "./shell.module.css";

interface SwitchRole { key: string; name: string | null; people: { id: string; name: string; detail: string | null }[] }
/** Gewählte Rolle dieses Tabs: Ein Konto kann mehrere Rollen haben, der Server kennt nur das Konto. */
const ROLE_KEY = "oh-test-role";

export const leaveRole = () => api("/role-switch/end", { method: "POST" });

/** Dieselbe Seite aus Sicht des neuen Kontos. Nur die Startseiten unterscheiden sich je Rolle, dort entscheidet „/“. */
function reopen() {
  if (["/start", "/me"].includes(window.location.pathname)) window.location.href = "/";
  else window.location.reload();
}

/** Nur Testsysteme (TEST_ROLE_SWITCH): Zeile über der Seite, um als andere Rolle weiterzumachen. Ein Tipp auf die Rolle genügt. */
export function RoleSwitch({ me, self }: { me: Me; self: string | null }) {
  const t = useTranslations("rollenwechsel");
  const [roles, setRoles] = useState<SwitchRole[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ roles: SwitchRole[] }>("/role-switch").then((r) => setRoles(r.roles), (e: Error) => setError(e.message)); }, []);

  const label = (r: SwitchRole) => (r.name !== null ? t("gruppe", { name: r.name }) : r.key === "parent" ? t("eltern") : r.key === "player" ? t("spieler") : (ROLE_L as Readonly<Record<string, string>>)[r.key] ?? r.key);
  const mine = self ? roles.filter((r) => r.people.some((p) => p.id === me.user.id)) : [];
  const current = mine.find((r) => r.key === sessionStorage.getItem(ROLE_KEY)) ?? mine[0];

  async function run(action: () => Promise<unknown>, role: string | null) {
    setBusy(true); setError("");
    try {
      await action();
      if (role) sessionStorage.setItem(ROLE_KEY, role); else sessionStorage.removeItem(ROLE_KEY);
      reopen();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const become = (userId: string, role: string) => run(() => api("/role-switch", { method: "POST", body: { userId } }), role);
  function pick(key: string) {
    const role = roles.find((r) => r.key === key);
    if (role) void become(role.people[0]!.id, key);
  }

  return (
    <section className={s.roleSwitch} aria-label={t("testsystem")}>
      <strong>{t("testsystem")}</strong>
      <label>{t("rolle")}
        <select value={current?.key ?? ""} disabled={busy || !roles.length} onChange={(e) => pick(e.target.value)}>
          {!current && <option value="" disabled>{self ? t("waehlen") : t("eigene")}</option>}
          {roles.map((r) => <option key={r.key} value={r.key}>{label(r)}</option>)}
        </select>
      </label>
      {current && (
        <label>{t("konto")}
          <select value={me.user.id} disabled={busy} onChange={(e) => void become(e.target.value, current.key)}>
            {current.people.map((p) => <option key={p.id} value={p.id}>{p.detail ? t("person", { name: p.name, detail: p.detail }) : p.name}</option>)}
          </select>
        </label>
      )}
      {self && <Button isDisabled={busy} onPress={() => void run(leaveRole, null)}><Undo2 size={18} aria-hidden />{t("zurueck", { name: self })}</Button>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
