"use client";
import { ROLE_DE as SHARED_ROLE_DE } from "@openhockey/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mail, Search } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, Loading, Notice, Segmented, SelectField, SrOnly, StatusPill, useConfirm, useToast, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { PersonActions } from "./PersonActions";

export interface U { id: string; name: string; email: string; status: "invited" | "active"; clubRoles: string[]; staff: { teamId: string; role: string }[]; children: { playerId: string; firstName: string; lastName: string }[]; player: { playerId: string; firstName: string; lastName: string } | null }
export interface Inv { id: string; email: string; name: string; expired: boolean; expiresAt: string }
export interface ListMeta { invitations: Inv[]; failedNotifications: number }
interface Page extends ListMeta { users: U[]; nextCursor: string | null }
interface Summary { total: number; active: number; invited: number; byRole: Record<string, number>; openInvitations: number }

export const ROLE_DE: Record<string, string> = SHARED_ROLE_DE;
const PAGE = 50;

type Status = "all" | "active" | "invited";
type Op = "reinvite" | "add:squad_manager" | "remove:squad_manager" | "add:admin" | "remove:admin" | "remove";
const OPS: { id: Op; label: string }[] = [
  { id: "reinvite", label: "Einladung erneut senden" },
  { id: "add:squad_manager", label: "Kaderverantwortlich geben" },
  { id: "remove:squad_manager", label: "Kaderverantwortlich entziehen" },
  { id: "add:admin", label: "Admin geben" },
  { id: "remove:admin", label: "Admin entziehen" },
  { id: "remove", label: "Aus dem Verein entfernen" },
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Personen der Verwaltung für große Vereine: Suche, Filter, seitenweise („Mehr laden“), Auswahl und Sammelaktionen.
 * Die API prüft alles (nur Admins, nur eigener Verein, letzte Admin-Person bleibt); hier geht es um die Bedienung.
 */
export function PersonList({ teams, meId, reloadKey, onMeta }: {
  teams: { id: string; name: string }[]; meId?: string; reloadKey: number; onMeta: (m: ListMeta) => void;
}) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [role, setRole] = useState("");
  const [teamId, setTeamId] = useState("");
  const [users, setUsers] = useState<U[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [op, setOp] = useState<Op>("reinvite");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const confirm = useConfirm();
  const toast = useToast();
  // Jede neue Abfrage (Filter, Neuladen) bekommt eine Nummer; eine spät ankommende „Mehr laden“-Seite der alten Abfrage wird verworfen.
  const gen = useRef(0);
  const metaRef = useRef(onMeta);
  metaRef.current = onMeta;

  // M12: Treffer der Suche verlinken auf /admin?q=<E-Mail>; das Suchfeld übernimmt den Begriff einmal beim Öffnen.
  useEffect(() => { const initial = new URLSearchParams(window.location.search).get("q"); if (initial) setQ(initial.slice(0, 200)); }, []);
  // Suche erst nach einer kurzen Pause, nicht bei jedem Buchstaben.
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 250); return () => clearTimeout(t); }, [q]);

  const params = useCallback((after?: string | null) => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (query) p.set("q", query);
    if (status !== "all") p.set("status", status);
    if (role) p.set("role", role);
    if (teamId) p.set("teamId", teamId);
    if (after) p.set("cursor", after);
    return p.toString();
  }, [query, status, role, teamId]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let stop = false;
    gen.current++;
    (async () => {
      try {
        const [page, sum] = await Promise.all([api<Page>(`/admin/users?${params()}`), api<Summary>("/admin/users/summary")]);
        if (stop) return;
        setUsers(page.users); setCursor(page.nextCursor); setSummary(sum); setErr("");
        setSelected((sel) => new Set([...sel].filter((id) => page.users.some((u) => u.id === id))));
        metaRef.current({ invitations: page.invitations, failedNotifications: page.failedNotifications });
      } catch (e: any) { if (!stop) setErr(e.message); }
    })();
    return () => { stop = true; };
  }, [params, reloadKey, tick]);

  async function more() {
    if (!cursor) return;
    const mine = gen.current;
    try {
      const page = await api<Page>(`/admin/users?${params(cursor)}`);
      if (mine !== gen.current) return;
      setUsers((l) => [...(l ?? []), ...page.users]); setCursor(page.nextCursor);
    } catch (e: any) { setErr(e.message); }
  }

  const teamName = (id: string) => teams.find((t) => t.id === id)?.name ?? "";
  const rolesOf = (u: U) => [
    ...u.clubRoles.map((r) => ROLE_DE[r]).filter(Boolean),
    ...u.staff.map((st) => `${ROLE_DE[st.role]} ${teamName(st.teamId)}`),
    ...(u.children.length ? [`Eltern von ${u.children.map((c) => c.firstName).join(", ")}`] : []),
    ...(u.player ? [`Spielerkonto von ${u.player.firstName} ${u.player.lastName}`] : []),
  ].join(" · ");

  const toggle = (id: string, on: boolean) => setSelected((sel) => { const n = new Set(sel); if (on) n.add(id); else n.delete(id); return n; });
  const allShown = !!users?.length && users.every((u) => selected.has(u.id));

  async function bulk() {
    setErr("");
    // Einladung erneut senden nur an Personen mit offener Einladung: aktive Konten brauchen keine (sonst bekommt bei „Alle auswählen“ der ganze Verein eine Mail).
    const active = op === "reinvite" ? [...selected].filter((id) => users?.find((u) => u.id === id)?.status !== "invited").length : 0;
    const ids = op === "reinvite" ? [...selected].filter((id) => users?.find((u) => u.id === id)?.status === "invited") : [...selected];
    if (op === "reinvite" && ids.length === 0) { setErr("Keine der ausgewählten Personen hat eine offene Einladung. Aktive Konten brauchen keine neue Einladung."); return; }
    const n = plural(ids.length, "Person", "Personen");
    const [kind, roleId] = op.includes(":") ? op.split(":") as ["add" | "remove", string] : [op, undefined];
    if (op === "remove" && meId && ids.includes(meId)) { setErr("Dich selbst kannst du nicht entfernen. Bitte dich aus der Auswahl nehmen."); return; }
    // Rückfrage nur, wenn Mails rausgehen oder es sich nicht zurücknehmen lässt.
    const ask = op === "reinvite" ? { title: `Einladung an ${n} erneut senden?`, message: `${n} mit offener Einladung ${ids.length === 1 ? "bekommt" : "bekommen"} eine E-Mail.${active ? ` ${plural(active, "Person hat", "Personen haben")} schon ein aktives Konto und ${active === 1 ? "bekommt" : "bekommen"} keine.` : ""}`, confirm: "Senden" }
      : op === "add:admin" ? { title: `${n} zum Admin machen?`, message: "Admins sehen alle Personen und Daten des Vereins und können alles ändern.", confirm: "Zum Admin machen" }
      : op === "remove" ? { title: `${n} aus dem Verein entfernen?`, message: "Rollen, Trainerstab und Kinder werden getrennt, künftige Dienste und Fahrten frei (Trainerstab und Eltern bekommen eine Mail). Die Konten bleiben bestehen.", confirm: "Entfernen", danger: true }
      : null;
    if (ask && !(await confirm(ask))) return;
    const body = kind === "add" || kind === "remove" && roleId
      ? { op: `club-role:${kind}`, role: roleId, userIds: ids }
      : { op, userIds: ids };
    setBusy(true); setErr("");
    try {
      const r = await api<{ changed: number; results: { userId: string; changed: boolean }[] }>("/admin/users/bulk", { method: "POST", body });
      const changed = r.results.filter((x) => x.changed).map((x) => x.userId);
      const label = OPS.find((o) => o.id === op)!.label;
      // Rückgängig nur, wo es sauber geht: Rolle geben, oder entziehen bei Personen, die danach noch zum Verein gehören.
      const stillIn = (id: string) => { const u = users?.find((x) => x.id === id); return !!u && u.clubRoles.filter((x) => x !== roleId).length + u.staff.length + u.children.length + (u.player ? 1 : 0) > 0; };
      const undo = changed.length && roleId && (kind === "add" || changed.every(stillIn))
        ? async () => { await api("/admin/users/bulk", { method: "POST", body: { op: `club-role:${kind === "add" ? "remove" : "add"}`, role: roleId, userIds: changed } }); refresh(); }
        : undefined;
      toast.show(op === "reinvite" ? `Einladung erneut an ${plural(changed.length, "Person", "Personen")} geschickt.`
        : `${label}: ${plural(changed.length, "Person", "Personen")} geändert${changed.length < ids.length ? `, ${ids.length - changed.length} schon so` : ""}.`, undo);
      setSelected(new Set());
      refresh();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  return (
    <>
      {summary && (
        <p className={s.lead} aria-live="polite">
          {plural(summary.total, "Person", "Personen")} · {summary.invited} eingeladen · {plural(summary.byRole.admin ?? 0, "Admin", "Admins")} · {summary.byRole.staff ?? 0} im Trainerstab · {summary.byRole.parent ?? 0} Eltern
        </p>
      )}
      <div className={s.filters} role="search" aria-label="Personen filtern">
        <div className={s.search}>
          <Search size={18} aria-hidden />
          <input type="search" placeholder="Name oder E-Mail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Personen suchen" />
        </div>
        <Segmented<Status> label="Kontostatus" value={status} onChange={setStatus}
          options={[{ id: "all", label: "Alle" }, { id: "active", label: "Aktiv" }, { id: "invited", label: "Eingeladen" }]} />
        <div className={s.two}>
          <SelectField label="Rolle" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Alle Rollen</option><option value="admin">Admin</option><option value="squad_manager">Kaderverantwortlich</option>
            <option value="staff">Trainerstab</option><option value="parent">Eltern</option><option value="player">Spielerkonto</option>
          </SelectField>
          <SelectField label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Alle Teams</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </SelectField>
        </div>
      </div>

      {err && selected.size === 0 && <Notice tone="error">{err}</Notice>}


      {!users ? <Loading lines={6} /> : users.length === 0 ? (
        <p className={s.hint}>Niemand passt zu dieser Suche. Andere Schreibweise oder weniger Filter probieren.</p>
      ) : (
        <ul className={s.list}>
          <li className={`${s.item} ${s.pickAll}`}>
            <label className={s.pick}>
              <input type="checkbox" checked={allShown} onChange={(e) => setSelected(e.target.checked ? new Set(users.map((u) => u.id)) : new Set())} />
              Alle angezeigten auswählen
            </label>
          </li>
          {users.map((u) => (
            <li key={u.id} className={s.item}>
              {/* Gruppe in der Zeile statt auf dem li selbst: eine Liste darf nur echte Listeneinträge enthalten. */}
              <div className={s.contents} role="group" aria-label={u.name}>
              <label className={s.pick}>
                <input type="checkbox" checked={selected.has(u.id)} onChange={(e) => toggle(u.id, e.target.checked)} />
                <SrOnly>{u.name} auswählen</SrOnly>
              </label>
              <div className={s.itemMain}>
                <span className={s.itemTitle}>{u.name}</span>
                <span className={s.sub}>{u.email}</span>
                {rolesOf(u) && <span className={s.sub}>{rolesOf(u)}</span>}
              </div>
              {u.status === "active" ? <StatusPill tone="success">aktiv</StatusPill> : <StatusPill tone="warning">eingeladen</StatusPill>}
              {u.status === "invited" && (
                <Actions><Button onPress={async () => {
                  try { await api("/admin/users/reinvite", { method: "POST", body: { userId: u.id } }); toast.show(`Einladung erneut an ${u.email} geschickt.`); }
                  catch (e: any) { setErr(e.message); }
                }}><Mail size={18} aria-hidden />Einladung erneut senden</Button></Actions>
              )}
              <PersonActions u={u} isSelf={u.id === meId} onDone={refresh} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {cursor && <Actions><Button onPress={more}>Mehr laden</Button></Actions>}
      {/* Nach der Liste, damit „sticky; bottom“ greift: beim Scrollen durch lange Listen bleibt die Leiste unten im Bild. */}
      {selected.size > 0 && (
        <div className={s.bulkBar} role="group" aria-label="Sammelaktion">
          <span className={s.itemTitle}>{plural(selected.size, "Person", "Personen")} ausgewählt</span>
          {err && <Notice tone="error">{err}</Notice>}
          <SelectField label="Aktion" value={op} onChange={(e) => setOp(e.target.value as Op)}>
            {OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </SelectField>
          <Actions>
            <Button variant={op === "remove" ? "danger" : "primary"} onPress={bulk} isDisabled={busy}>Ausführen</Button>
            <Button variant="plain" onPress={() => setSelected(new Set())}>Auswahl aufheben</Button>
          </Actions>
        </div>
      )}
      <WhoSees>Namen, E-Mails und Rollen sehen nur Admins des Vereins.</WhoSees>
    </>
  );
}
