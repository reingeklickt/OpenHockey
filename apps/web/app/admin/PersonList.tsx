"use client";
import { useTranslations } from "next-intl";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mail, Search } from "lucide-react";
import { api } from "../../lib/api";
import { Actions, Button, Loading, Notice, Segmented, SelectField, SrOnly, StatusPill, useConfirm, useToast, WhoSees } from "../../lib/ui";
import s from "../verwaltung.module.css";
import { PersonActions } from "./PersonActions";
import { localizedAt, ROLE_L } from "../../lib/labels";
import { tx } from "../../lib/locale";

export interface U { id: string; name: string; email: string; status: "invited" | "active"; clubRoles: string[]; staff: { teamId: string; role: string }[]; children: { playerId: string; firstName: string; lastName: string }[]; player: { playerId: string; firstName: string; lastName: string } | null; twoFactor: boolean; /** M27: laufende Mitgliedschaft mit Konto, die eigene oder die eines Kindes. */ member?: boolean }
export interface Inv { id: string; email: string; name: string; expired: boolean; expiresAt: string }
export interface ListMeta { invitations: Inv[]; failedNotifications: number }
interface Page extends ListMeta { users: U[]; nextCursor: string | null }
interface Summary { total: number; active: number; invited: number; byRole: Record<string, number>; openInvitations: number }

const PAGE = 50;

type Status = "all" | "active" | "invited";
type Op = "reinvite" | "add:squad_manager" | "remove:squad_manager" | "add:admin" | "remove:admin" | "remove";
const OPS_IDS = ["reinvite", "add:squad_manager", "remove:squad_manager", "add:admin", "remove:admin", "remove"] as const;
const OPS_L = localizedAt("personenliste.aktionen", ["reinvite", "addSquadManager", "removeSquadManager", "addAdmin", "removeAdmin", "remove"] as const);
const KEY_OF: Record<string, keyof typeof OPS_L> = { "reinvite": "reinvite", "add:squad_manager": "addSquadManager", "remove:squad_manager": "removeSquadManager", "add:admin": "addAdmin", "remove:admin": "removeAdmin", "remove": "remove" };
const opsList = () => OPS_IDS.map((id) => ({ id, label: OPS_L[KEY_OF[id]!] }));

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Personen der Verwaltung für große Vereine: Suche, Filter, seitenweise („Mehr laden“), Auswahl und Sammelaktionen.
 * Die API prüft alles (nur Admins, nur eigener Verein, letzte Admin-Person bleibt); hier geht es um die Bedienung.
 */
export function PersonList({ teams, meId, memberArea, reloadKey, onMeta }: {
  teams: { id: string; name: string }[]; meId?: string; memberArea?: boolean; reloadKey: number; onMeta: (m: ListMeta) => void;
}) {
  const tr = useTranslations("personenliste");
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
  // Aus „Rollen und Rechte“ kommt die Rolle mit (/admin?role=admin).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const initial = p.get("q"), r = p.get("role");
    if (initial) setQ(initial.slice(0, 200));
    if (r && ["admin", "squad_manager", "staff", "parent", "player", "member"].includes(r)) setRole(r);
  }, []);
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
    ...u.clubRoles.map((r) => (ROLE_L as Record<string, string>)[r]).filter(Boolean),
    ...u.staff.map((st) => `${(ROLE_L as Record<string, string>)[st.role]} ${teamName(st.teamId)}`),
    ...(u.children.length ? [tx()("personenliste.elternVon", { names: u.children.map((c) => c.firstName).join(", ") })] : []),
    ...(u.player ? [tx()("personenliste.spielerkontoVon", { name: `${u.player.firstName} ${u.player.lastName}` })] : []),
    ...(u.member ? [tx()("personenliste.mitgliedschaft")] : []),
  ].join("; ");

  const toggle = (id: string, on: boolean) => setSelected((sel) => { const n = new Set(sel); if (on) n.add(id); else n.delete(id); return n; });
  const allShown = !!users?.length && users.every((u) => selected.has(u.id));

  async function bulk() {
    setErr("");
    // Einladung erneut senden nur an Personen mit offener Einladung: aktive Konten brauchen keine (sonst bekommt bei „Alle auswählen“ der ganze Verein eine Mail).
    const active = op === "reinvite" ? [...selected].filter((id) => users?.find((u) => u.id === id)?.status !== "invited").length : 0;
    const ids = op === "reinvite" ? [...selected].filter((id) => users?.find((u) => u.id === id)?.status === "invited") : [...selected];
    if (op === "reinvite" && ids.length === 0) { setErr(tr("keineDerAusgewaehltenPersonen")); return; }
    const n = plural(ids.length, tr("person"), tr("personen"));
    const [kind, roleId] = op.includes(":") ? op.split(":") as ["add" | "remove", string] : [op, undefined];
    if (op === "remove" && meId && ids.includes(meId)) { setErr(tr("dichSelbstKannstDu")); return; }
    // Rückfrage nur, wenn Mails rausgehen oder es sich nicht zurücknehmen lässt.
    const ask = op === "reinvite" ? { title: tr("einladungAnErneutSenden", { n }), message: tr("reinviteFrage", { n, count: ids.length }) + (active ? ` ${tr("reinviteAktiv", { who: plural(active, tr("personHat"), tr("personenHaben")), count: active })}` : ""), confirm: tr("senden") }
      : op === "add:admin" ? { title: tr("zumAdminMachen", { n }), message: tr("adminsSehenAllePersonen"), confirm: tr("zumAdminMachen2") }
      : op === "remove" ? { title: tr("ausDemVereinEntfernen", { n }), message: tr("rollenTrainerstabUndKinder") + (users?.some((u) => ids.includes(u.id) && u.children.length) ? ` ${tr("karriereVorher")}` : ""), confirm: tr("entfernen"), danger: true }
      : null;
    if (ask && !(await confirm(ask))) return;
    const body = kind === "add" || kind === "remove" && roleId
      ? { op: `club-role:${kind}`, role: roleId, userIds: ids }
      : { op, userIds: ids };
    setBusy(true); setErr("");
    try {
      const r = await api<{ changed: number; results: { userId: string; changed: boolean }[] }>("/admin/users/bulk", { method: "POST", body });
      const changed = r.results.filter((x) => x.changed).map((x) => x.userId);
      const label = opsList().find((o) => o.id === op)!.label;
      // Rückgängig nur, wo es sauber geht: Rolle geben, oder entziehen bei Personen, die danach noch zum Verein gehören.
      const stillIn = (id: string) => { const u = users?.find((x) => x.id === id); return !!u && u.clubRoles.filter((x) => x !== roleId).length + u.staff.length + u.children.length + (u.player ? 1 : 0) > 0; };
      const undo = changed.length && roleId && (kind === "add" || changed.every(stillIn))
        ? async () => { await api("/admin/users/bulk", { method: "POST", body: { op: `club-role:${kind === "add" ? "remove" : "add"}`, role: roleId, userIds: changed } }); refresh(); }
        : undefined;
      toast.show(op === "reinvite" ? tr("einladungErneutAnGeschickt2", { v1: plural(changed.length, tr("person"), tr("personen")) })
        : tr("geaendertToast", { label, who: plural(changed.length, tr("person"), tr("personen")), rest: changed.length < ids.length ? tr("schonSo", { v1: ids.length - changed.length }) : "" }), undo);
      setSelected(new Set());
      refresh();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  return (
    <>
      {summary && (
        <p className={s.lead} aria-live="polite">
          {plural(summary.total, tr("person"), tr("personen"))}{tr("eingeladen", { invited: summary.invited })}{" "}{plural(summary.byRole.admin ?? 0, tr("admin"), tr("admins"))}, {summary.byRole.staff ?? 0}{" "}{tr("imTrainerstab")}{" "}{summary.byRole.parent ?? 0}{" "}{tr("eltern")}</p>
      )}
      <div className={s.filters} role="search" aria-label={tr("personenFiltern")}>
        <div className={s.search}>
          <Search size={18} aria-hidden />
          <input type="search" placeholder={tr("nameOderEMail")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("personenSuchen")} />
        </div>
        <Segmented<Status> label={tr("kontostatus")} value={status} onChange={setStatus}
          options={[{ id: "all", label: tr("alle") }, { id: "active", label: tr("aktiv") }, { id: "invited", label: tr("eingeladen2") }]} />
        <div className={s.two}>
          <SelectField label={tr("rolle")} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">{tr("alleRollen")}</option><option value="admin">{tr("admin")}</option><option value="squad_manager">{tr("kaderverantwortlich")}</option>
            <option value="staff">{tr("trainerstab")}</option><option value="parent">{tr("eltern")}</option><option value="player">{tr("spielerkonto")}</option>{memberArea && <option value="member">{tr("mitgliedschaft")}</option>}
          </SelectField>
          <SelectField label={tr("team")} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">{tr("alleTeams")}</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </SelectField>
        </div>
      </div>

      {err && selected.size === 0 && <Notice tone="error">{err}</Notice>}


      {!users ? <Loading lines={6} /> : users.length === 0 ? (
        <p className={s.hint}>{tr("niemandPasstZuDieser")}</p>
      ) : (
        <ul className={s.list}>
          <li className={`${s.item} ${s.pickAll}`}>
            <label className={s.pick}>
              <input type="checkbox" checked={allShown} onChange={(e) => setSelected(e.target.checked ? new Set(users.map((u) => u.id)) : new Set())} />{tr("alleAngezeigtenAuswaehlen")}</label>
          </li>
          {users.map((u) => (
            <li key={u.id} className={s.item}>
              {/* Gruppe in der Zeile statt auf dem li selbst: eine Liste darf nur echte Listeneinträge enthalten. */}
              <div className={s.contents} role="group" aria-label={u.name}>
              <label className={s.pick}>
                <input type="checkbox" checked={selected.has(u.id)} onChange={(e) => toggle(u.id, e.target.checked)} />
                <SrOnly>{tr("auswaehlen", { name: u.name })}</SrOnly>
              </label>
              <div className={s.itemMain}>
                <a href={`/admin/${u.id}`} className={s.itemTitle}>{u.name}</a>
                <span className={s.sub}>{u.email}</span>
                {rolesOf(u) && <span className={s.sub}>{rolesOf(u)}</span>}
              </div>
              {u.status === "active" ? <StatusPill tone="success">{tr("aktiv2")}</StatusPill> : <StatusPill tone="warning">{tr("eingeladen3")}</StatusPill>}
              {u.status === "invited" && (
                <Actions><Button onPress={async () => {
                  try { await api("/admin/users/reinvite", { method: "POST", body: { userId: u.id } }); toast.show(tr("einladungErneutAnGeschickt", { email: u.email })); }
                  catch (e: any) { setErr(e.message); }
                }}><Mail size={18} aria-hidden />{tr("einladungErneutSenden")}</Button></Actions>
              )}
              <PersonActions u={u} isSelf={u.id === meId} onDone={refresh} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {cursor && <Actions><Button onPress={more}>{tr("mehrLaden")}</Button></Actions>}
      {/* Nach der Liste, damit „sticky; bottom“ greift: beim Scrollen durch lange Listen bleibt die Leiste unten im Bild. */}
      {selected.size > 0 && (
        <div className={s.bulkBar} role="group" aria-label={tr("sammelaktion")}>
          <span className={s.itemTitle}>{plural(selected.size, tr("person"), tr("personen"))}{" "}{tr("ausgewaehlt")}</span>
          {err && <Notice tone="error">{err}</Notice>}
          <SelectField label={tr("aktion")} value={op} onChange={(e) => setOp(e.target.value as Op)}>
            {opsList().map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </SelectField>
          <Actions>
            <Button variant={op === "remove" ? "danger" : "primary"} onPress={bulk} isDisabled={busy}>{tr("ausfuehren")}</Button>
            <Button variant="plain" onPress={() => setSelected(new Set())}>{tr("auswahlAufheben")}</Button>
          </Actions>
        </div>
      )}
      <WhoSees>{tr("namenEMailsUnd")}</WhoSees>
    </>
  );
}
